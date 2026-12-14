import json

import numpy as np
import pytest
from conftest import FakeDetector

from chicken_yolo.config import InferenceConfig
from chicken_yolo.domain import Detection, Frame
from chicken_yolo.pipeline import Pipeline
from chicken_yolo.registration import bind_frame
from chicken_yolo.storage import ResultStore


def test_levels_and_indeterminate_have_correct_denominator(frame, zones):
    detector = FakeDetector(
        [
            Detection((10, 10, 30, 30), 0.9, 0, "chicken"),
            Detection((10, 60, 30, 80), 0.9, 0, "chicken"),
            Detection((10, 30, 30, 50), 0.9, 0, "chicken"),
        ]
    )
    result = Pipeline(InferenceConfig(), detector, zones).process(frame)
    assert result["status"] == "valido"
    assert result["contagens_por_nivel"] == {"superior": 1, "inferior": 1}
    assert result["percentuais_por_nivel"] == {"superior": 50, "inferior": 50}
    assert result["quantidade_aves_visiveis"] == 3
    assert result["quantidade_sem_nivel"] == 1
    assert result["detections"][2]["motivo_indeterminado"] == "fronteira"


def test_empty_valid_frame_has_zero_counts_and_null_percentages(frame, zones):
    result = Pipeline(InferenceConfig(), FakeDetector(), zones).process(frame)
    assert result["contagens_por_nivel"] == {"superior": 0, "inferior": 0}
    assert result["percentuais_por_nivel"] == {"superior": None, "inferior": None}
    assert result["status"] == "valido"


def test_registered_camera_keeps_local_zone_calibration_and_backend_identity(frame, zones):
    local_id = frame.metadata["camera_id"]
    assert local_id == zones.camera_id
    bind_frame(frame, 123)
    result = Pipeline(InferenceConfig(), FakeDetector(), zones).process(frame)
    assert result["status"] == "valido"
    assert result["camera_id"] == "123"
    assert "local_camera_id" not in result


def test_failed_inference_is_not_a_zero_count(frame, zones):
    result = Pipeline(InferenceConfig(), FakeDetector(error="CPU failure"), zones).process(frame)
    assert result["status"] == "falha_processamento"
    assert result["quantidade_aves_visiveis"] is None
    assert result["contagens_por_nivel"] == {"superior": None, "inferior": None}
    assert result["detections"] == []


@pytest.mark.parametrize("kind", ["dark", "camera", "aspect", "decode", "manual"])
def test_inadequate_frames_never_call_detector(frame, zones, kind):
    if kind == "dark":
        frame.image[:] = 0
    elif kind == "camera":
        frame.metadata["camera_id"] = "different-camera"
    elif kind == "aspect":
        frame.image = np.full((100, 200, 3), 120, dtype=np.uint8)
    elif kind == "decode":
        frame = Frame(None, frame.metadata, "decode error")
    else:
        frame.manual_quality = "nao_avaliavel"
    detector = FakeDetector()
    result = Pipeline(InferenceConfig(), detector, zones).process(frame)
    assert result["status"] == "imagem_inadequada"
    assert result["quantidade_aves_visiveis"] is None
    assert detector.calls == []


def test_no_zones_preserves_raw_class_and_unknown_capture_time(frame, detection):
    result = Pipeline(InferenceConfig(), FakeDetector([detection])).process(frame)
    assert result["detections"][0]["class_name"] == "bird"
    assert result["quantidade_sem_nivel"] == 1
    assert result["contagens_por_nivel"] == {}
    assert result["capturado_em"] is None


def test_storage_idempotence_and_reprocessing_history(tmp_path, frame, zones):
    pipeline = Pipeline(InferenceConfig(), FakeDetector(), zones)
    first, second = pipeline.process(frame), pipeline.process(frame)
    assert first["analise_id"] != second["analise_id"]
    with ResultStore(tmp_path / "results.sqlite3", tmp_path / "export") as store:
        assert store.save(first)
        assert not store.save(first)
        assert store.save(second)
        assert store.connection.execute("SELECT count(*) FROM analyses").fetchone()[0] == 2
    exported = [
        json.loads(line) for line in (tmp_path / "export/results.jsonl").read_text().splitlines()
    ]
    assert len(exported) == 2
    assert len((tmp_path / "export/counts.csv").read_text().splitlines()) == 5


def test_spatial_points_require_calibration_and_capture_time(frame, detection):
    detector = FakeDetector([detection])
    cfg = InferenceConfig()
    calibrated = Pipeline(cfg, detector, calibration_id="piso-v1")
    assert "espacial" not in calibrated.process(frame)
    frame.metadata["capturado_em"] = "2026-01-01T08:00:00Z"
    assert "espacial" not in Pipeline(cfg, detector).process(frame)
    assert calibrated.process(frame)["espacial"] == {
        "calibracao_id": "piso-v1", "largura_px": 100, "altura_px": 100, "pontos": [[20, 30]]
    }


def test_spatial_zero_uses_empty_list_and_unmeasured_omits_it(frame):
    frame.metadata["capturado_em"] = "2026-01-01T08:00:00Z"
    pipeline = Pipeline(InferenceConfig(), FakeDetector(), calibration_id="piso-v1")
    assert pipeline.process(frame)["espacial"]["pontos"] == []
    assert "espacial" not in pipeline.process(frame, inference_error="erro de leitura")
    frame.manual_quality = "nao_avaliavel"
    assert "espacial" not in pipeline.process(frame)


def test_spatial_requires_one_in_bounds_point_per_visible_detection(frame, detection):
    frame.metadata["capturado_em"] = "2026-01-01T08:00:00Z"
    outside = Detection((50, 80, 70, 101), 0.8, 0, "chicken")
    detector = FakeDetector([detection, outside])
    pipeline = Pipeline(InferenceConfig(), detector, calibration_id="piso-v1")
    result = pipeline.process(frame)
    assert result["quantidade_aves_visiveis"] == 2 and "espacial" not in result
    assert result["motivo_sem_espacial"] == "caixa_fora_da_imagem"
    # A borda inferior pertence à imagem; uma detecção abaixo do limiar não entra no mapa.
    detector.detections = [
        Detection((10.5, 80, 19, 100), 0.8, 0, "chicken"),
        Detection((10, 10, 30, 30), 0.01, 0, "chicken"),
    ]
    assert pipeline.process(frame)["espacial"]["pontos"] == [[14.75, 100]]


def test_excess_spatial_points_do_not_make_valid_count_partial(frame, detection):
    frame.metadata["capturado_em"] = "2026-01-01T08:00:00Z"
    detector = FakeDetector([detection] * 10001)
    result = Pipeline(InferenceConfig(), detector, calibration_id="piso-v1").process(frame)
    assert result["quantidade_aves_visiveis"] == 10001 and "espacial" not in result
    assert result["motivo_sem_espacial"] == "limite_pontos_excedido"
