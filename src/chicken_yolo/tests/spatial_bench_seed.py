"""Bancada local: dois conjuntos de detecções sintéticas alimentam o produtor e o sync reais.

Executar na raiz do repositório com PYTHONPATH=src, RAIAR_SYNC_URL apontando para o
Fastify em loopback e RAIAR_SYNC_TOKEN definido no ambiente. O argumento é uma pasta vazia
para a fila SQLite. As coordenadas em metros abaixo pertencem apenas à planta de teste.
"""

import argparse
import json
import os
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlparse

import numpy as np
import requests

from chicken_yolo.config import InferenceConfig
from chicken_yolo.domain import Detection, Frame, InferenceOutput
from chicken_yolo.pipeline import Pipeline
from chicken_yolo.storage import ResultStore
from chicken_yolo.sync import drain_pending

# Planta 24 × 12 m. C1 vê x=0..16 e C2 vê x=8..24, ambas com y=12 no topo.
FIRST = [(4.5, 3.5), (10.5, 6.5), (11.5, 6.5), (20.5, 7.5)]
LATEST = [
    (2.5, 8.5), (10.25, 3.25), (10.5, 3.5), (10.75, 3.75),
    (11.25, 3.25), (11.5, 3.5), (19.5, 8.5),
]
MOMENTS = [
    ("10:00:00", {1: FIRST, 2: FIRST}),
    ("10:01:00", {1: []}),
    ("10:02:00", {1: LATEST, 2: LATEST}),
]


def camera_detections(camera, positions):
    origin = 0 if camera == 1 else 8
    result = []
    for x, y in positions:
        if not origin <= x <= origin + 16:
            continue
        px, py = (x - origin) * 40, (12 - y) * 40
        result.append(Detection((px - 3, py - 8, px + 3, py), .9, 0, "chicken"))
    return result


def seed(folder: Path):
    url = os.environ["RAIAR_SYNC_URL"]
    if urlparse(url).hostname not in {"127.0.0.1", "::1", "localhost"}:
        raise ValueError("A bancada precisa de um backend local.")
    token = os.environ["RAIAR_SYNC_TOKEN"]
    database = folder / "results.sqlite3"
    if database.exists():
        raise ValueError("Informe uma pasta nova para a fila da bancada.")
    image = np.full((480, 640, 3), 100, dtype=np.uint8)
    model = SimpleNamespace(metadata={"sha256": "0" * 64, "id": "bancada-sintetica"})
    pipeline = Pipeline(InferenceConfig(), model, calibration_id="bancada-v1")
    with ResultStore(database, folder / "export") as store:
        for time, cameras in MOMENTS:
            for camera, positions in cameras.items():
                frame = Frame(image, {
                    "quadro_id": f"bancada-c{camera}-{time}",
                    "camera_id": str(camera),
                    "capturado_em": f"2026-01-15T{time}Z",
                })
                detections = camera_detections(camera, positions)
                result = pipeline.process(frame, InferenceOutput(detections, 0))
                assert result["status"] == "valido"
                assert len(result["espacial"]["pontos"]) == len(detections)
                store.save(result)

    # O servidor confirma o primeiro lote, mas o nó não recebe o recibo. O envio seguinte
    # passa novamente pelo endpoint HTTP com os mesmos UUIDs antes de retirar os itens da fila.
    def lost_receipt(address, **kwargs):
        response = requests.post(address, **kwargs)
        response.raise_for_status()
        assert len(response.json()["accepted_analysis_ids"]) == 5, response.json()
        raise requests.ConnectionError("recibo perdido na bancada")

    try:
        drain_pending(database, url, token, post=lost_receipt)
    except requests.ConnectionError as exc:
        if str(exc) != "recibo perdido na bancada":
            raise
    drained = drain_pending(database, url, token)
    repeated = drain_pending(database, url, token)
    assert drained["accepted"] == 5 and drained["pending"] == 0, drained
    assert repeated["sent"] == 0, repeated
    print(json.dumps({"confirmed": drained["accepted"], "pending": drained["pending"],
                      "sent_after_retry": repeated["sent"]}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("storage_dir", type=Path)
    seed(parser.parse_args().storage_dir)
