"""Fila de sincronização durável; confirmar somente IDs aceitos pelo servidor."""

import json
import sqlite3
from hashlib import sha256
from pathlib import Path
from urllib.parse import urlparse

import requests

from .domain import utc_now

# O backend recusa corpos acima de 5 MiB (bodyLimit); a folga cobre o envelope do JSON.
# Sem este teto, um lote de quadros cheios recebe HTTP 413 e é reenviado igual para sempre.
MAX_BATCH_BYTES = 4 * 1024 * 1024
# No modo drain, lotes seguidos sem nenhum aceite antes de desistir até o próximo ciclo.
MAX_FRUITLESS_BATCHES = 5


def _fit_bytes(rows: list, max_bytes: int) -> tuple[list, list]:
    """Maior prefixo de `rows` que cabe em `max_bytes`; um item grande demais segue sozinho."""
    selected, items, size = [], [], 0
    for row in rows:
        item = json.loads(row[1])
        size += len(json.dumps(item)) + 2  # mesma serialização usada pelo requests
        if selected and size > max_bytes:
            break
        selected.append(row)
        items.append(item)
    return selected, items


def sync_pending(
    database: Path,
    url: str,
    token: str | None = None,
    batch_size: int = 100,
    post=None,
    max_batch_bytes: int = MAX_BATCH_BYTES,
    skip: set[str] | None = None,
    after: tuple[str, str] | None = None,
    cursor_key: str | None = None,
) -> dict:
    """Enviar um lote. IDs em `skip` ficam fora deste envio, e os enviados são somados a ele."""
    parsed = urlparse(url)
    if parsed.scheme != "https" and not (
        parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1", "::1"}
    ):
        raise ValueError("Endpoint deve usar HTTPS; HTTP é permitido apenas em localhost.")
    if (
        parsed.username
        or parsed.password
        or not parsed.hostname
        or batch_size < 1
        or max_batch_bytes < 1
    ):
        raise ValueError("Endpoint ou tamanho de lote inválido.")
    if not database.is_file():
        raise FileNotFoundError("Histórico local não encontrado.")
    with sqlite3.connect(database) as connection:
        connection.execute("""CREATE TABLE IF NOT EXISTS sync_receipts (
            analise_id TEXT PRIMARY KEY, synced_at TEXT NOT NULL)""")
        if cursor_key:
            connection.execute("""CREATE TABLE IF NOT EXISTS sync_cursors (
                destination TEXT PRIMARY KEY, processado_em TEXT NOT NULL, analise_id TEXT NOT NULL)""")
        rows = connection.execute(
            """SELECT a.analise_id, a.payload, a.processado_em FROM analyses a
            LEFT JOIN sync_receipts s ON a.analise_id = s.analise_id
            WHERE s.analise_id IS NULL AND (? IS NULL OR (a.processado_em, a.analise_id) > (?, ?))
            ORDER BY a.processado_em, a.analise_id LIMIT ?""",
            (after[0] if after else None, *(after or (None, None)), batch_size + len(skip or ())),
        ).fetchall()
        rows = [row for row in rows if row[0] not in (skip or ())][:batch_size]
        rows, analyses = _fit_bytes(rows, max_batch_bytes)
        if skip is not None:
            skip.update(row[0] for row in rows)
        accepted, rejected = [], []
        if rows:
            headers = {"Authorization": f"Bearer {token}"} if token else {}
            response = (post or requests.post)(
                url,
                json={"schema_version": 1, "analyses": analyses},
                headers=headers,
                timeout=30,
                allow_redirects=False,
            )
            response.raise_for_status()
            if not 200 <= response.status_code < 300:
                raise ValueError("Sincronização requer resposta HTTP 2xx sem redirecionamento.")
            body = response.json()
            accepted = body.get("accepted_analysis_ids")
            sent = {row[0] for row in rows}
            if not isinstance(accepted, list) or any(
                not isinstance(v, str) or v not in sent for v in accepted
            ):
                raise ValueError("Servidor deve confirmar apenas IDs presentes no lote enviado.")
            accepted = sorted(set(accepted))
            rejected = body.get("rejected") if isinstance(body.get("rejected"), list) else []
            connection.executemany(
                "INSERT OR IGNORE INTO sync_receipts VALUES (?, ?)",
                [(value, utc_now()) for value in accepted],
            )
            if cursor_key:
                connection.execute("""INSERT INTO sync_cursors(destination, processado_em, analise_id)
                    VALUES (?, ?, ?) ON CONFLICT(destination) DO UPDATE SET
                    processado_em=excluded.processado_em, analise_id=excluded.analise_id""",
                    (cursor_key, rows[-1][2], rows[-1][0]))
        pending = connection.execute("""SELECT count(*) FROM analyses a
            LEFT JOIN sync_receipts s ON a.analise_id = s.analise_id
            WHERE s.analise_id IS NULL""").fetchone()[0]
    result = {"sent": len(rows), "accepted": len(accepted), "pending": pending}
    if cursor_key and rows:
        result["_cursor"] = (rows[-1][2], rows[-1][0])
    if rejected:
        # O servidor recusou itens (por exemplo, câmera não cadastrada); o motivo vem aqui
        # porque o nó os mantém pendentes e só o servidor sabe por que recusou.
        result["rejected_count"] = len(rejected)
        result["rejected"] = rejected[:10]
    return result


def drain_pending(
    database: Path,
    url: str,
    token: str | None = None,
    batch_size: int = 100,
    post=None,
    max_batch_bytes: int = MAX_BATCH_BYTES,
) -> dict:
    """Enviar lotes em sequência até a fila acabar, para recuperar o atraso após uma queda.

    Cada análise é tentada uma vez por ciclo, então as recusadas não seguram as mais novas.
    Falhas de rede ou HTTP interrompem o ciclo; o que já foi confirmado permanece confirmado.
    """
    if not database.is_file():
        raise FileNotFoundError("Histórico local não encontrado.")
    cursor_key = sha256(url.encode('utf-8')).hexdigest()
    with sqlite3.connect(database) as connection:
        connection.execute("""CREATE TABLE IF NOT EXISTS sync_cursors (
            destination TEXT PRIMARY KEY, processado_em TEXT NOT NULL, analise_id TEXT NOT NULL)""")
        cursor = connection.execute('SELECT processado_em, analise_id FROM sync_cursors WHERE destination=?',
                                    (cursor_key,)).fetchone()
    total = {"sent": 0, "accepted": 0, "pending": 0, "batches": 0}
    rejected, rejected_count, fruitless = [], 0, 0
    while fruitless < MAX_FRUITLESS_BATCHES:
        result = sync_pending(
            database, url, token, batch_size, post, max_batch_bytes, after=cursor, cursor_key=cursor_key
        )
        total["pending"] = result["pending"]
        if not result["sent"]:
            with sqlite3.connect(database) as connection:
                connection.execute('DELETE FROM sync_cursors WHERE destination=?', (cursor_key,))
            break
        cursor = result["_cursor"]
        total["sent"] += result["sent"]
        total["accepted"] += result["accepted"]
        total["batches"] += 1
        rejected_count += result.get("rejected_count", 0)
        rejected.extend(result.get("rejected", []))
        fruitless = 0 if result["accepted"] else fruitless + 1
        if not result["pending"]:
            with sqlite3.connect(database) as connection:
                connection.execute('DELETE FROM sync_cursors WHERE destination=?', (cursor_key,))
            break
    if rejected_count:
        total["rejected_count"] = rejected_count
        total["rejected"] = rejected[:10]
    return total
