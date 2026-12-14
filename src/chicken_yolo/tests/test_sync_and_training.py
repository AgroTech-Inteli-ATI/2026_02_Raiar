import json
import sqlite3
import sys
from types import SimpleNamespace

import numpy as np
import pytest
import requests
import yaml
from conftest import FakeDetector

from chicken_yolo.config import InferenceConfig, file_hash
from chicken_yolo.detector import YOLODetector, resolve_weights
from chicken_yolo.pipeline import Pipeline
from chicken_yolo.storage import ResultStore
from chicken_yolo.sync import drain_pending, sync_pending
from chicken_yolo.training import export_model, train_model


def store_frames(tmp_path, frame):
    database = tmp_path / "results.sqlite3"
    with ResultStore(database, tmp_path / "exports") as store:
        rows = [Pipeline(InferenceConfig(), FakeDetector()).process(frame) for _ in range(2)]
        for row in rows:
            store.save(row)
    return database, rows


def test_only_server_acknowledged_records_leave_pending_queue(tmp_path, frame):
    database, rows = store_frames(tmp_path, frame)

    def post(url, **kwargs):
        assert len(kwargs["json"]["analyses"]) == 2
        return SimpleNamespace(
            status_code=200,
            raise_for_status=lambda: None,
            json=lambda: {"accepted_analysis_ids": [rows[0]["analise_id"]]},
        )

    assert sync_pending(database, "http://127.0.0.1/results", post=post) == {
        "sent": 2,
        "accepted": 1,
        "pending": 1,
    }

    def confirm_remaining(url, **kwargs):
        assert len(kwargs["json"]["analyses"]) == 1
        return SimpleNamespace(
            status_code=200,
            raise_for_status=lambda: None,
            json=lambda: {"accepted_analysis_ids": [rows[1]["analise_id"]]},
        )

    assert (
        sync_pending(database, "http://127.0.0.1/results", post=confirm_remaining)["pending"] == 0
    )


def test_server_rejections_are_reported_and_stay_pending(tmp_path, frame):
    database, rows = store_frames(tmp_path, frame)

    def post(url, **kwargs):
        return SimpleNamespace(
            status_code=200,
            raise_for_status=lambda: None,
            json=lambda: {
                "accepted_analysis_ids": [rows[0]["analise_id"]],
                "rejected": [{"id": rows[1]["analise_id"], "reason": "camera_nao_cadastrada"}],
            },
        )

    result = sync_pending(database, "http://127.0.0.1/results", post=post)
    assert result["pending"] == 1 and result["rejected_count"] == 1
    assert result["rejected"][0]["reason"] == "camera_nao_cadastrada"


def reply(accepted, rejected=()):
    return SimpleNamespace(
        status_code=200,
        raise_for_status=lambda: None,
        json=lambda: {"accepted_analysis_ids": accepted, "rejected": list(rejected)},
    )


def accept_all(sizes):
    def post(url, **kwargs):
        sizes.append(len(kwargs["json"]["analyses"]))
        return reply([item["analise_id"] for item in kwargs["json"]["analyses"]])

    return post


def test_batch_is_limited_by_size_and_oversized_item_goes_alone(tmp_path, frame):
    database, rows = store_frames(tmp_path, frame)
    one = len(json.dumps(rows[0]))
    sizes = []

    result = sync_pending(
        database, "https://example.test/results", post=accept_all(sizes), max_batch_bytes=one + 50
    )
    assert sizes == [1] and result["pending"] == 1

    sync_pending(
        database, "https://example.test/results", post=accept_all(sizes), max_batch_bytes=1
    )
    assert sizes == [1, 1]


def test_drain_sends_every_batch_in_one_cycle(tmp_path, frame):
    database, _ = store_frames(tmp_path, frame)
    sizes = []
    result = drain_pending(
        database, "https://example.test/results", batch_size=1, post=accept_all(sizes)
    )
    assert sizes == [1, 1]
    assert result == {"sent": 2, "accepted": 2, "pending": 0, "batches": 2}


def test_drain_tries_each_record_once_so_rejections_do_not_block_newer_ones(tmp_path, frame):
    database, _ = store_frames(tmp_path, frame)
    seen = []

    def reject_first(url, **kwargs):
        item = kwargs["json"]["analyses"][0]["analise_id"]
        seen.append(item)
        if len(seen) == 1:
            return reply([], [{"id": item, "reason": "camera_inativa"}])
        return reply([item])

    result = drain_pending(
        database, "https://example.test/results", batch_size=1, post=reject_first
    )
    assert len(seen) == len(set(seen)) == 2
    assert result["accepted"] == 1 and result["pending"] == 1 and result["rejected_count"] == 1


def test_drain_resumes_after_five_rejected_batches_and_retries_them_after_wrap(tmp_path):
    database = tmp_path / 'results.sqlite3'
    with sqlite3.connect(database) as connection:
        connection.execute('CREATE TABLE analyses (analise_id TEXT PRIMARY KEY, payload TEXT, processado_em TEXT)')
        connection.executemany('INSERT INTO analyses VALUES (?, ?, ?)',
            [(f'{i:04d}', json.dumps({'analise_id': f'{i:04d}'}), f'{i:04d}') for i in range(501)])
    seen = []
    def post(url, **kwargs):
        ids = [item['analise_id'] for item in kwargs['json']['analyses']]
        seen.extend(ids)
        return reply([item for item in ids if item == '0500'])
    first = drain_pending(database, 'https://example.test/results', batch_size=100, post=post)
    assert first['sent'] == 500 and first['accepted'] == 0
    second = drain_pending(database, 'https://example.test/results', batch_size=100, post=post)
    assert second['accepted'] == 1 and seen[500] == '0500'
    third = drain_pending(database, 'https://example.test/results', batch_size=100, post=post)
    assert third['sent'] == 500 and seen[501] == '0000'


def test_offline_failure_preserves_pending_records(tmp_path, frame):
    database, _ = store_frames(tmp_path, frame)

    def offline(*args, **kwargs):
        raise requests.ConnectionError("offline")

    with pytest.raises(requests.ConnectionError):
        sync_pending(database, "https://example.test/results", post=offline)

    def no_ack(*args, **kwargs):
        return SimpleNamespace(
            status_code=200,
            raise_for_status=lambda: None,
            json=lambda: {"accepted_analysis_ids": []},
        )

    assert sync_pending(database, "https://example.test/results", post=no_ack)["pending"] == 2


def test_invalid_ack_and_external_plain_http_are_rejected(tmp_path, frame):
    database, _ = store_frames(tmp_path, frame)
    with pytest.raises(ValueError, match="HTTPS"):
        sync_pending(database, "http://example.test/results")

    def post(*args, **kwargs):
        return SimpleNamespace(
            status_code=200,
            raise_for_status=lambda: None,
            json=lambda: {"accepted_analysis_ids": ["unrelated-id"]},
        )

    with pytest.raises(ValueError, match="confirmar"):
        sync_pending(database, "https://example.test/results", post=post)


def test_training_preserves_pretrained_origin_and_reserved_dataset(prepared_dataset, monkeypatch):
    root, dataset, _ = prepared_dataset
    pretrained = root / "src/chicken_yolo/models/pretrained/coco"
    pretrained.mkdir(parents=True)
    weights = pretrained / "base.pt"
    weights.write_bytes(b"fake-checkpoint-only-for-tests")
    (pretrained / "metadata.json").write_text(
        json.dumps(
            {
                "weights": str(weights),
                "sha256": file_hash(weights),
                "id": "coco",
            }
        ),
        encoding="utf-8",
    )
    calls = []

    class FakeYOLO:
        def __init__(self, path, task):
            assert path == str(weights)

        def train(self, **kwargs):
            calls.append(kwargs)
            save = root / "runs/fake-training"
            (save / "weights").mkdir(parents=True)
            (save / "weights/best.pt").write_bytes(b"fake-trained-checkpoint")
            self.trainer = SimpleNamespace(save_dir=save)

    monkeypatch.setitem(sys.modules, "ultralytics", SimpleNamespace(YOLO=FakeYOLO))
    config = root / "training.yaml"
    config.write_text(
        yaml.safe_dump(
            {
                "model": "coco",
                "weights": None,
                "dataset": str(dataset / "dataset.yaml"),
                "epochs": 1,
            }
        ),
        encoding="utf-8",
    )
    metadata = train_model(config)
    assert calls[0]["data"] == str(dataset / "dataset.yaml")
    assert metadata["source_model"]["sha256"] == file_hash(weights)
    assert metadata["status"] == "aguardando_avaliacao"
    assert metadata["dataset"]["counts"]["test"] == 2
    assert (root / metadata["weights"]).is_file()


def test_detector_filters_chickens_by_name_and_excludes_eggs(tmp_path, monkeypatch):
    weights = tmp_path / "best.pt"
    weights.write_bytes(b"fake-only-for-tests")
    calls = []

    class FakeYOLO:
        names = {0: "chicken", 1: "egg"}
        task = "detect"

        def __init__(self, *args, **kwargs):
            pass

        def predict(self, *args, **kwargs):
            calls.append(kwargs)
            data = SimpleNamespace(
                cpu=lambda: SimpleNamespace(tolist=lambda: [[1, 2, 3, 4, 0.9, 0]])
            )
            return [SimpleNamespace(boxes=SimpleNamespace(data=data))]

    monkeypatch.setitem(sys.modules, "ultralytics", SimpleNamespace(YOLO=FakeYOLO))
    detector = YOLODetector(InferenceConfig(weights=str(weights)), tmp_path)
    result = detector.predict(np.zeros((10, 10, 3), dtype=np.uint8))
    assert calls[0]["classes"] == [0]
    assert result.detections[0].class_name == "chicken"


def test_exported_model_loads_with_its_own_hash_beside_checkpoint_metadata(tmp_path, monkeypatch):
    weights = tmp_path / "best.pt"
    weights.write_bytes(b"checkpoint")
    (tmp_path / "metadata.json").write_text(
        json.dumps(
            {
                "weights": str(weights),
                "sha256": file_hash(weights),
                "id": "trained",
            }
        ),
        encoding="utf-8",
    )
    artifact = tmp_path / "best.onnx"

    class FakeYOLO:
        def __init__(self, *args, **kwargs):
            pass

        def export(self, **kwargs):
            artifact.write_bytes(b"exported-model")
            return str(artifact)

    monkeypatch.setitem(sys.modules, "ultralytics", SimpleNamespace(YOLO=FakeYOLO))
    assert export_model(weights, "onnx") == str(artifact)
    path, metadata = resolve_weights(tmp_path, "unused", str(artifact))
    assert path == artifact
    assert metadata["sha256"] == file_hash(artifact)
    assert metadata["source_model"]["sha256"] == file_hash(weights)


def test_spatial_and_legacy_results_survive_retry_together(tmp_path, frame, detection):
    frame.metadata.update(camera_id="7", capturado_em="2026-01-02T09:00:00Z")
    database = tmp_path / "results.sqlite3"
    cfg = InferenceConfig()
    detector = FakeDetector([detection])
    spatial = Pipeline(cfg, detector, calibration_id="piso-c7-v1").process(frame)
    legacy = Pipeline(cfg, detector).process(frame)
    with ResultStore(database, tmp_path / "export") as store:
        store.save(spatial)
        store.save(legacy)

    def retry(url, **kwargs):
        assert url.endswith("/ingest-analyses")
        assert kwargs["json"]["schema_version"] == 1
        rows = kwargs["json"]["analyses"]
        assert rows[0]["espacial"] == spatial["espacial"] and "espacial" not in rows[1]
        if not attempts:
            attempts.append(1)
            raise requests.ConnectionError("offline")
        return reply([row["analise_id"] for row in rows])

    attempts = []
    url = "http://127.0.0.1/ingest-analyses"
    with pytest.raises(requests.ConnectionError):
        drain_pending(database, url, post=retry)
    assert drain_pending(database, url, post=retry)["accepted"] == 2
    assert drain_pending(database, url, post=retry)["sent"] == 0
