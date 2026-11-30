import time

import pytest
import requests

from chicken_yolo.config import fingerprint
from chicken_yolo.live import CameraSpec, LatestFrameReader, make_frame
from chicken_yolo.registration import CameraRegistrar, bind_frame, registration_url
from chicken_yolo import provision_node


class Reader:
    online = False

    def available(self):
        return self.online


class Response:
    def __init__(self, status=200, camera_id=None):
        self.status_code = status
        self.camera_id = camera_id

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError("falha de teste")

    def json(self):
        return {"source_id": 12, "camera_id": self.camera_id}


def test_registration_keeps_mapping_through_outage_and_clears_after_unassignment():
    camera = CameraSpec("local-1", "rtsp://admin:segredo@dvr/canal", source_key="dvr-1:canal-1")
    reader = Reader()
    requests_sent = []
    responses = iter([Response(camera_id=23), requests.ConnectionError("offline"),
                      Response(camera_id=23), Response(camera_id=None)])

    def post(url, **kwargs):
        requests_sent.append((url, kwargs))
        response = next(responses)
        if isinstance(response, Exception):
            raise response
        return response

    registrar = CameraRegistrar([camera], "http://127.0.0.1:3000", "a" * 40, post=post)
    readers = {camera.id: reader}
    registrar.update_once(readers)
    assert registrar.camera_id(camera.id) == 23
    assert requests_sent[0][1]["json"]["available"] is False
    reader.online = True
    registrar.update_once(readers)
    assert registrar.camera_id(camera.id) == 23  # rede caiu, sem inventar associação nova
    registrar.update_once(readers)
    assert requests_sent[-1][1]["json"]["available"] is True
    assert registrar.camera_id(camera.id) == 23
    registrar.update_once(readers)
    assert registrar.camera_id(camera.id) is None
    assert all(
        "rtsp" not in str(request[1]["json"]) and "segredo" not in str(request[1]["json"])
        for request in requests_sent
    )
    assert all(request[1]["allow_redirects"] is False for request in requests_sent)


def test_revoked_credential_clears_cached_associations():
    camera = CameraSpec("1", "rtsp://dvr/canal")
    responses = iter([Response(camera_id=9), Response(status=401)])
    registrar = CameraRegistrar([camera], "https://backend.example", "a" * 40,
                                post=lambda *args, **kwargs: next(responses))
    registrar.update_once({"1": Reader()})
    assert registrar.camera_id("1") == 9
    registrar.update_once({"1": Reader()})
    assert registrar.camera_id("1") is None


def test_registration_rejects_unsafe_addresses_credentials_and_duplicate_keys():
    with pytest.raises(ValueError):
        registration_url("http://192.168.1.2:3000")
    with pytest.raises(ValueError):
        registration_url("https://user:senha@backend.example")
    with pytest.raises(ValueError):
        CameraRegistrar(
            [CameraSpec("1", "x", source_key="rtsp://user:senha@dvr")],
            "https://backend.example", "a" * 40,
        )
    with pytest.raises(ValueError):
        CameraRegistrar(
            [CameraSpec("1", "x", label="rtsp://user:senha@dvr")],
            "https://backend.example", "a" * 40,
        )
    with pytest.raises(ValueError):
        CameraRegistrar(
            [CameraSpec("1", "x", source_key="canal"), CameraSpec("2", "y", source_key="canal")],
            "https://backend.example", "a" * 40,
        )


def test_binding_uses_backend_camera_id_in_frame_fingerprint():
    import numpy as np
    frame = make_frame(
        CameraSpec("canal-1", "rtsp://usuario:senha@dvr/canal"),
        np.zeros((2, 2, 3), dtype=np.uint8),
    )
    before = frame.metadata["quadro_id"]
    bind_frame(frame, 23)
    assert frame.metadata["camera_id"] == "23"
    assert frame.metadata["arquivo_ref"] == "camera:23"
    assert "rtsp" not in str(frame.metadata) and "senha" not in str(frame.metadata)
    assert frame.metadata["quadro_id"] != before
    assert frame.metadata["quadro_id"] == fingerprint(
        {key: value for key, value in frame.metadata.items() if key != "quadro_id"}
    )


def test_reader_availability_expires_when_stream_stalls():
    reader = LatestFrameReader("test")
    with reader._lock:
        reader._connected = True
        reader._last_frame_monotonic = time.monotonic()
    assert reader.available()
    with reader._lock:
        reader._last_frame_monotonic = time.monotonic() - 16
    assert not reader.available()
    with reader._lock:
        reader._connected = False
        reader._last_frame_monotonic = time.monotonic()
    assert not reader.available()


def test_provision_does_not_print_credentials_or_allow_redirects(monkeypatch, capsys):
    monkeypatch.setenv("RAIAR_API_TOKEN", "a" * 40)
    monkeypatch.setenv("RAIAR_NODE_TOKEN", "b" * 40)
    sent = []

    def post(url, **kwargs):
        sent.append((url, kwargs))
        return Response(status=204)

    monkeypatch.setattr(provision_node.requests, "post", post)
    assert provision_node.main(["--url", "http://127.0.0.1:3000", "--raspberry-id", "1"]) == 0
    captured = capsys.readouterr()
    assert "a" * 40 not in captured.out + captured.err
    assert "b" * 40 not in captured.out + captured.err
    assert sent[0][1]["allow_redirects"] is False
    assert provision_node.main(["--url", "http://192.0.2.1", "--raspberry-id", "1"]) == 1
    assert len(sent) == 1
