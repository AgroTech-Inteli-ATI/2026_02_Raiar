"""Registro periódico das fontes locais, sem transmitir endereços de vídeo ou credenciais."""

import re
import sqlite3
import threading
from hashlib import sha256
from pathlib import Path
from urllib.parse import urlsplit

import requests

from .config import fingerprint


def registration_url(base: str) -> str:
    parsed = urlsplit(base)
    loopback = parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1", "::1"}
    if (
        not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment
        or not (parsed.scheme == "https" or loopback)
    ):
        raise ValueError("O registro exige HTTPS ou HTTP em localhost, sem credenciais na URL.")
    return base.rstrip("/") + "/node/camera-sources"


def source_key(camera) -> str:
    key = camera.source_key or camera.id
    if not re.fullmatch(r"[A-Za-z0-9_.:/-]{1,200}", key) or "://" in key:
        raise ValueError("Informe uma chave estável de câmera, sem URL ou credenciais.")
    return key


def bind_frame(frame, camera_id: int):
    """Usa o ID atribuído pelo backend na análise e na identidade do quadro."""
    frame.extra["local_camera_id"] = frame.metadata["camera_id"]
    frame.metadata["camera_id"] = str(camera_id)
    # A análise sincronizada usa apenas o ID da câmera, nunca endereço ou caminho do DVR.
    frame.metadata["arquivo_ref"] = f"camera:{camera_id}"
    frame.metadata["video_origem_ref"] = None
    frame.metadata.pop("quadro_id", None)
    frame.metadata["quadro_id"] = fingerprint(frame.metadata)


def bind_registered_frame(frame, registrar):
    camera_id = registrar.camera_id(frame.metadata["camera_id"])
    if camera_id is None:
        return False
    bind_frame(frame, camera_id)
    return True


class CameraRegistrar:
    """Mantém a associação local enquanto a plataforma ou o stream estão indisponíveis."""

    def __init__(self, cameras, base_url, token, post=None, interval=5, on_status=None,
                 mapping_database: Path | None = None):
        self.url = registration_url(base_url)
        if not re.fullmatch(r"[A-Za-z0-9_-]{32,256}", token):
            raise ValueError("A credencial do Raspberry deve ter ao menos 32 caracteres válidos.")
        self.token = token
        self.cameras = [camera for camera in cameras if camera.enabled]
        keys = [source_key(camera) for camera in self.cameras]
        if len(keys) != len(set(keys)):
            raise ValueError("As chaves de câmera devem ser únicas no Raspberry.")
        if any(
            camera.label is not None
            and (not camera.label.strip() or len(camera.label) > 255 or "://" in camera.label)
            for camera in self.cameras
        ):
            raise ValueError("Use um nome de câmera sem endereço de vídeo.")
        self.post = post or requests.post
        self.interval = interval
        self.on_status = on_status
        self._last_warning = None
        self._stop = threading.Event()
        self._lock = threading.Lock()
        self._ids: dict[str, int] = {}
        self._thread = None
        self._database = mapping_database
        self._scope = sha256((self.url + '\0' + token).encode('utf-8')).hexdigest()
        if self._database is not None:
            self._database.parent.mkdir(parents=True, exist_ok=True)
            with sqlite3.connect(self._database) as connection:
                connection.execute('''CREATE TABLE IF NOT EXISTS camera_registration_cache (
                    scope TEXT NOT NULL, source_key TEXT NOT NULL, camera_id INTEGER NOT NULL,
                    PRIMARY KEY(scope, source_key))''')
                saved = dict(connection.execute('SELECT source_key, camera_id FROM camera_registration_cache WHERE scope=?',
                                                (self._scope,)).fetchall())
            self._ids = {camera.id: saved[source_key(camera)] for camera in self.cameras
                         if source_key(camera) in saved and isinstance(saved[source_key(camera)], int)
                         and saved[source_key(camera)] > 0}

    def _remember(self, camera, camera_id):
        if self._database is not None:
            with sqlite3.connect(self._database, timeout=10) as connection:
                if camera_id is None:
                    connection.execute('DELETE FROM camera_registration_cache WHERE scope=? AND source_key=?',
                                       (self._scope, source_key(camera)))
                else:
                    connection.execute('''INSERT INTO camera_registration_cache(scope,source_key,camera_id)
                        VALUES (?,?,?) ON CONFLICT(scope,source_key) DO UPDATE SET camera_id=excluded.camera_id''',
                        (self._scope, source_key(camera), camera_id))
        with self._lock:
            if camera_id is None:
                self._ids.pop(camera.id, None)
            else:
                self._ids[camera.id] = camera_id

    def _forget_all(self):
        if self._database is not None:
            with sqlite3.connect(self._database, timeout=10) as connection:
                connection.execute('DELETE FROM camera_registration_cache WHERE scope=?', (self._scope,))
        with self._lock:
            self._ids.clear()

    def camera_id(self, local_id):
        with self._lock:
            return self._ids.get(local_id)

    def _warning(self, message):
        if message != self._last_warning and self.on_status:
            self.on_status(message or "Registro de câmeras restabelecido.")
        self._last_warning = message

    def update_once(self, readers):
        for camera in self.cameras:
            if self._stop.is_set():
                return
            payload = {
                "source_key": source_key(camera),
                "label": camera.label or f"Câmera {source_key(camera)}",
                "available": readers[camera.id].available(),
            }
            try:
                response = self.post(
                    self.url, json=payload, headers={"Authorization": f"Bearer {self.token}"},
                    timeout=(2, 3), allow_redirects=False,
                )
                if response.status_code in (401, 403):
                    self._forget_all()
                    self._warning("Credencial do Raspberry rejeitada pelo registro.")
                    return
                if 400 <= response.status_code < 500:
                    self._remember(camera, None)
                    self._warning("Registro de uma câmera recusado pelo servidor.")
                    continue
                response.raise_for_status()
                if not 200 <= response.status_code < 300:
                    self._warning("Servidor de registro não retornou uma confirmação válida.")
                    continue
                result = response.json()
                camera_id = result.get("camera_id")
                if camera_id is not None and (
                    isinstance(camera_id, bool) or not isinstance(camera_id, int) or camera_id <= 0
                ):
                    self._remember(camera, None)
                    self._warning("Servidor de registro enviou uma associação inválida.")
                    continue
                self._remember(camera, camera_id)
                if self._last_warning:
                    self._warning(None)
            except (requests.RequestException, ValueError, TypeError, AttributeError, sqlite3.Error):
                # Sem imprimir exceções HTTP: podem conter URL, cabeçalhos ou dados locais.
                self._warning("Servidor de registro indisponível; nova tentativa automática.")
                continue

    def start(self, readers):
        def run():
            while not self._stop.is_set():
                self.update_once(readers)
                self._stop.wait(self.interval)

        self._thread = threading.Thread(target=run, daemon=True, name="camera-registration")
        self._thread.start()

    def stop(self):
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=6)
