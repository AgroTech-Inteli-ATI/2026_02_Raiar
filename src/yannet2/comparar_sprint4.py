"""Reproduz as caixas da sprint 4 usando mapas salvos, sem carregar pesos."""

import argparse
import hashlib
import json
from pathlib import Path

import cv2
import numpy as np

from .explorar_grupos import mascara_area_util

# Parâmetros congelados de a2531c4: não herdar os limiares atuais de classes.
REVISAO = "a2531c4"
ALTURAS = (0.0, 0.28, 0.50, 0.70, 1.0)
JANELAS = (0.033, 0.05, 0.08, 0.12, 0.15)


def extrair_sprint4(mapa, area_util):
    """Reproduz salvar_focos de a2531c4, incluindo o filtro original de área."""
    altura = mapa.shape[0]
    ocupacao = ((mapa >= .5) & area_util).astype(np.float32)
    escala = np.interp(np.linspace(0, 1, altura), ALTURAS, np.arange(len(JANELAS)))
    concentracao = np.zeros_like(ocupacao)
    for i, tamanho_relativo in enumerate(JANELAS):
        tamanho = 2 * round(tamanho_relativo * altura / 2) + 1
        media = cv2.boxFilter(ocupacao, -1, (tamanho, tamanho),
                              borderType=cv2.BORDER_CONSTANT)
        peso = np.maximum(0, 1 - np.abs(escala - i)).astype(np.float32)
        concentracao += media * peso[:, None]
    candidatos = (concentracao >= .42) & area_util
    _, rotulos, stats, centros = cv2.connectedComponentsWithStats(candidatos.astype(np.uint8))
    focos = []
    for i, (x, y, w, h, area) in enumerate(stats[1:], 1):
        tamanho = altura * np.interp(centros[i, 1] / altura, ALTURAS, JANELAS)
        if area < .07 * tamanho**2:
            continue
        regiao = rotulos == i
        focos.append({
            "caixa_xyxy": [int(x), int(y), int(x + w), int(y + h)],
            "ocupacao_local_maxima": round(float(concentracao[regiao].max()), 3),
        })
    return focos


def desenhar(quadro, focos):
    previa = quadro.copy()
    for i, foco in enumerate(focos, 1):
        x1, y1, x2, y2 = foco["caixa_xyxy"]
        cor = (0, 220, 255)
        cv2.rectangle(previa, (x1, y1), (x2 - 1, y2 - 1), cor, 2, cv2.LINE_AA)
        texto = f"{i} - CANDIDATO"
        cv2.putText(previa, texto, (x1, max(15, y1 - 6)),
                    cv2.FONT_HERSHEY_SIMPLEX, .5, (0, 0, 0), 3, cv2.LINE_AA)
        cv2.putText(previa, texto, (x1, max(15, y1 - 6)),
                    cv2.FONT_HERSHEY_SIMPLEX, .5, cor, 1, cv2.LINE_AA)
    return previa


def executar(args):
    if args.saida.exists():
        raise ValueError("Escolha uma pasta de saída nova.")
    quadro = cv2.imread(str(args.foto))
    mapa = np.load(args.mapa_aves, allow_pickle=False)
    if (quadro is None or mapa.ndim != 2 or quadro.shape[:2] != mapa.shape
            or not np.isfinite(mapa).all() or np.any((mapa < 0) | (mapa > 1))):
        raise ValueError("A foto e o mapa de probabilidades precisam ser válidos e alinhados.")
    focos = extrair_sprint4(mapa, mascara_area_util(mapa.shape))
    args.saida.mkdir(parents=True)
    if not cv2.imwrite(str(args.saida / "focos.jpg"), desenhar(quadro, focos)):
        raise OSError("Falha ao salvar prévia.")
    dados = {
        "tipo": "candidato_sem_classificacao",
        "revisao_algoritmo": REVISAO,
        "limiar_ocupacao": .42,
        "foto": str(args.foto),
        "foto_sha256": hashlib.sha256(args.foto.read_bytes()).hexdigest(),
        "mapa_aves": str(args.mapa_aves),
        "mapa_sha256": hashlib.sha256(args.mapa_aves.read_bytes()).hexdigest(),
        "nota": "Caixas da regra antiga, sem classes. Reutiliza a área útil da CAM 7.",
        "focos": focos,
    }
    (args.saida / "focos.json").write_text(
        json.dumps(dados, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{len(focos)} candidatos da sprint 4 salvos em {args.saida}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--foto", type=Path, required=True)
    parser.add_argument("--mapa-aves", type=Path, required=True)
    parser.add_argument("--saida", type=Path, required=True)
    try:
        executar(parser.parse_args())
    except (OSError, ValueError) as erro:
        parser.exit(1, f"Comparação interrompida: {erro}\n")


if __name__ == "__main__":
    main()
