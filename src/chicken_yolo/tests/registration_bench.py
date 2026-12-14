"""Bancada privada: leitor simulado, registro HTTP real e retorno do mesmo canal."""

import os
import tempfile
import threading
import time
from pathlib import Path

import numpy as np
import requests

from chicken_yolo.config import InferenceConfig
from chicken_yolo.domain import InferenceOutput
from chicken_yolo.live import CameraSpec, run_cameras
from chicken_yolo.pipeline import Pipeline
from chicken_yolo.registration import CameraRegistrar, bind_registered_frame
from chicken_yolo.storage import ResultStore
from chicken_yolo.sync import sync_pending

base = os.environ["BENCH_URL"]
token = os.environ["BENCH_NODE_TOKEN"]
admin = {"Authorization": "Bearer " + os.environ["BENCH_ADMIN_TOKEN"]}
camera = CameraSpec(
    "local-1", "rtsp://usuario:senha@dvr-ficticio/canal", interval_seconds=0.05,
    source_key="dvr-ficticio:canal-1", label="Canal 1",
)
registrar = CameraRegistrar([camera], base, token, interval=0.1)
online = threading.Event()
online.set()
stop = threading.Event()
processed = []
workspace = tempfile.TemporaryDirectory(prefix="raiar-registro-")
database = Path(workspace.name) / "results.sqlite3"


class Detector:
    metadata = {"id": "bancada", "sha256": "a" * 64}

    def predict(self, image, confidence=None):
        return InferenceOutput([], 0)


pipeline = Pipeline(InferenceConfig(), Detector(), calibration_id="v1")


class Capture:
    def isOpened(self):
        return online.is_set()

    def read(self):
        time.sleep(0.02)
        if online.is_set():
            return True, np.full((100, 100, 3), 120, dtype=np.uint8)
        return False, None

    def release(self):
        pass


def process(frame):
    if not bind_registered_frame(frame, registrar):
        return False
    if not processed:
        result = pipeline.process(frame)
        assert result["status"] == "valido"
        assert "rtsp" not in str(result) and "senha" not in str(result)
        with ResultStore(database, Path(workspace.name) / "output") as store:
            store.save(result)
    processed.append(frame.metadata["camera_id"])


def wait_for(predicate, timeout=12):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if predicate():
            return True
        time.sleep(0.05)
    raise AssertionError("Condição de registro não foi atingida.")


def get(path):
    response = requests.get(base + path, headers=admin, timeout=3)
    response.raise_for_status()
    return response.json()


thread = threading.Thread(
    target=run_cameras, args=([camera], process, stop),
    kwargs={"opener": lambda _: Capture(), "backoff_start": 0.05, "on_readers": registrar.start},
    daemon=True,
)
thread.start()
try:
    wait_for(lambda: any(
        item["source_key"] == camera.source_key for item in get("/camera-sources")["data"]
    ))
    assert processed == []  # nenhum quadro atribuído antes de posicionar a câmera
    source = next(
        item for item in get("/camera-sources")["data"] if item["source_key"] == camera.source_key
    )
    associate = requests.post(
        base + f"/camera-sources/{source['id']}/associate", headers=admin,
        json={"aviary_id": 1}, timeout=3,
    )
    associate.raise_for_status()
    camera_id = associate.json()["camera"]["id"]
    rename = requests.patch(
        base + f"/cameras/{camera_id}", headers=admin, json={"name": "Entrada"}, timeout=3,
    )
    rename.raise_for_status()
    plan = {"aviary_id": 1, "length_m": 100, "width_m": 56.25, "columns": 10, "rows": 6,
            "window_seconds": 15, "cameras": [{"camera_id": camera_id, "calibracao_id": "v1",
            "largura_px": 100, "altura_px": 100, "image": [[0, 0], [100, 0], [100, 100], [0, 100]],
            "plane": [[0, 56.25], [100, 56.25], [100, 0], [0, 0]]}]}
    saved = requests.put(base + "/aviaries/1/map-configuration", headers=admin, json=plan, timeout=3)
    saved.raise_for_status()
    wait_for(lambda: registrar.camera_id(camera.id) == camera_id and str(camera_id) in processed)
    synced = sync_pending(database, base + "/ingest-analyses", os.environ["BENCH_SYNC_TOKEN"])
    assert synced["accepted"] == 1 and synced["pending"] == 0
    assert any(
        row["camera_id"] == camera_id for row in get(f"/analyses?camera_id={camera_id}")["data"]
    )

    def state():
        return next(row for row in get("/camera-status")["data"] if row["id"] == camera_id)

    online.clear()
    wait_for(lambda: state()["source_status"] == "offline")
    online.set()
    wait_for(lambda: state()["source_status"] == "available")
    assert registrar.camera_id(camera.id) == camera_id
    assert state()["name"] == "Entrada"
    assert get("/aviaries/1/map-configuration")["cameras"] == plan["cameras"]

    class RestartedReader:
        def available(self):
            return True

    restarted = CameraRegistrar([camera], base, token)
    restarted.update_once({camera.id: RestartedReader()})
    assert restarted.camera_id(camera.id) == camera_id  # sem memória do processo anterior
    restarted.stop()
    print("Registro, associação, queda e reconexão: OK", flush=True)
finally:
    stop.set()
    thread.join(timeout=10)
    registrar.stop()
    workspace.cleanup()
    if thread.is_alive():
        raise RuntimeError("Leitor não encerrou.")
