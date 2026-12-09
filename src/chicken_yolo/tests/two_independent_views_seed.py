"""Bancada com duas imagens fictícias independentes, sem correspondência validada."""
import json
import os
import sys
from pathlib import Path
from time import perf_counter


def local_only(event, args):
    if event == "socket.connect":
        address = args[1]
        if not isinstance(address, tuple) or address[0] not in {"127.0.0.1", "::1"}:
            raise PermissionError("Somente conexões locais são permitidas")


sys.addaudithook(local_only)

from chicken_yolo.capture import read_image
from chicken_yolo.config import InferenceConfig, SlicingConfig
from chicken_yolo.detector import YOLODetector
from chicken_yolo.domain import Frame, utc_now
from chicken_yolo.pipeline import Pipeline
from chicken_yolo.storage import ResultStore
from chicken_yolo.sync import drain_pending

root = Path.cwd()
folder = Path(sys.argv[1])
cfg = InferenceConfig(
    model="coco",
    weights="src/modelos_PIO/resultados/treinos_yolo11/pio_yolo11n/weights/best.pt",
    allowed_classes=("galinha",), device="cpu", confidence=.25, iou=.6, imgsz=640,
    max_det=1000, slicing=SlicingConfig(enabled=True, height=640, width=640, overlap=.2),
)
detector = YOLODetector(cfg, root)
instant = utc_now()
results = []
camera_specs = json.loads(os.environ["TEST_CAMERAS_JSON"]) if "TEST_CAMERAS_JSON" in os.environ else [
    {"id": camera, "path": os.environ[f"TEST_CAMERA_{camera}"]} for camera in (1, 2)
]
with ResultStore(folder / "results.sqlite3", folder / "export") as store:
    for item in camera_specs:
        camera = item["id"]
        image = read_image(Path(item["path"]))
        frame = Frame(image, {"quadro_id": f"bancada-{camera}-{instant}", "camera_id": str(camera),
                              "capturado_em": instant})
        start = perf_counter()
        result = Pipeline(cfg, detector, calibration_id=os.environ.get("TEST_CALIBRATION_ID", "ficticia-aproximada-v1")).process(frame)
        assert result["status"] == "valido", result.get("motivo_status")
        assert result.get("espacial") is not None
        store.save(result)
        results.append({"camera": camera, "detections": result["quantidade_aves_visiveis"],
                        "seconds": round(perf_counter() - start, 3)})
sync = drain_pending(folder / "results.sqlite3", os.environ["RAIAR_SYNC_URL"],
                     os.environ["RAIAR_SYNC_TOKEN"])
assert sync["accepted"] == len(camera_specs) and sync["pending"] == 0, sync
print(json.dumps({"views": results, "accepted": sync["accepted"], "capture_time": instant}), flush=True)
