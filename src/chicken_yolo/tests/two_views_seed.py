"""Duas vistas derivadas de um mesmo quadro local. Geometria artificial para teste."""
import json
import os
import cv2
import sys
from pathlib import Path
from time import perf_counter

# A inferência não pode contatar nenhum serviço; o sync apenas acessa a bancada em loopback.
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
photo = Path(os.environ["TEST_IMAGE"])
image = read_image(photo)
height, width = image.shape[:2]
if (width, height) != (1920, 1080):
    raise ValueError("A bancada espera um quadro de 1920 por 1080 pixels.")
if os.environ.get("SEED_IMAGES_ONLY") == "1":
    for camera, left in ((1, 0), (2, 640)):
        assert cv2.imwrite(str(folder / f"camera-{camera}.jpg"), image[:, left:left + 1280])
    sys.exit(0)
cfg = InferenceConfig(model="coco",
    weights="src/modelos_PIO/resultados/treinos_yolo11/pio_yolo11n/weights/best.pt",
    allowed_classes=("galinha",), device="cpu", confidence=.25, iou=.6, imgsz=640,
    max_det=1000, slicing=SlicingConfig(enabled=True, height=640, width=640, overlap=.2))
detector = YOLODetector(cfg, root)
capture_time = utc_now()
results = []
with ResultStore(folder / "results.sqlite3", folder / "export") as store:
    for camera, left in ((1, 0), (2, 640)):
        view = image[:, left:left + 1280].copy()
        assert cv2.imwrite(str(folder / f"camera-{camera}.jpg"), view)
        frame = Frame(view, {
            "quadro_id": f"duas-vistas-{camera}", "camera_id": str(camera),
            "capturado_em": capture_time,
        })
        start = perf_counter()
        analysis = Pipeline(cfg, detector, calibration_id="duas-vistas-v1").process(frame)
        assert analysis["status"] == "valido", analysis.get("motivo_status")
        assert analysis.get("espacial") is not None
        store.save(analysis)
        results.append({"camera": camera, "detections": analysis["quantidade_aves_visiveis"],
                        "inference_seconds": round(analysis["inference_ms"] / 1000, 3),
                        "elapsed_seconds": round(perf_counter() - start, 3)})
sync = drain_pending(folder / "results.sqlite3", os.environ["RAIAR_SYNC_URL"], os.environ["RAIAR_SYNC_TOKEN"])
assert sync["accepted"] == 2 and sync["pending"] == 0, sync
print(json.dumps({"source": photo.name, "views": results, "accepted": sync["accepted"],
                  "capture_time": capture_time, "weights_sha256": detector.metadata["sha256"]}), flush=True)
