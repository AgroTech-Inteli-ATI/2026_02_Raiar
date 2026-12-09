"""Avalia localização nas caixas revisadas, sem tratar calibração como validação."""

import argparse
import hashlib
import json
import math
from pathlib import Path

from .preparar import PASTA_MODELO

REFERENCIAS = PASTA_MODELO / "referencias-concentracao-cam7.json"


def iou(a, b):
    for caixa in (a, b):
        if (len(caixa) != 4 or not all(math.isfinite(v) for v in caixa)
                or caixa[0] >= caixa[2] or caixa[1] >= caixa[3]):
            raise ValueError("Caixas devem ser finitas e ter área positiva.")
    intersecao = max(0, min(a[2], b[2]) - max(a[0], b[0])) * \
        max(0, min(a[3], b[3]) - max(a[1], b[1]))
    area = lambda c: (c[2] - c[0]) * (c[3] - c[1])
    return intersecao / (area(a) + area(b) - intersecao)


def avaliar(focos, referencias, limiar=.7):
    """Associa cada previsão a no máximo uma referência, sem depender dos IDs."""
    if not math.isfinite(limiar) or not 0 < limiar <= 1:
        raise ValueError("O limiar IoU deve estar entre zero e um.")
    if len(referencias) > 12:
        raise ValueError("Este avaliador é destinado a poucas caixas de calibração.")
    # Programação dinâmica sobre os subconjuntos de referências. Evita reutilizar
    # uma caixa grande como acerto de dois grupos próximos.
    estados = {0: (0.0, {})}
    for indice, foco in enumerate(focos):
        proximos = dict(estados)
        for mascara, (total, pares) in estados.items():
            for j, ref in enumerate(referencias):
                if mascara & (1 << j):
                    continue
                sobreposicao = iou(foco["caixa_xyxy"], ref["caixa_xyxy"])
                nova = mascara | (1 << j)
                proposta = (total + sobreposicao, {**pares, j: (indice, sobreposicao)})
                if nova not in proximos or proposta[0] > proximos[nova][0]:
                    proximos[nova] = proposta
        estados = proximos
    _, pares = max(estados.values(), key=lambda v: v[0])
    medidas = []
    for j, ref in enumerate(referencias):
        indice, sobreposicao = pares.get(j, (None, 0.0))
        foco = focos[indice] if indice is not None else None
        medidas.append({
            "referencia": ref["id"],
            "caixa_referencia_xyxy": ref["caixa_xyxy"],
            "id_previsao": foco.get("id", indice) if foco else None,
            "caixa_prevista_xyxy": foco["caixa_xyxy"] if foco else None,
            "iou": sobreposicao,
            "atinge_limiar": sobreposicao >= limiar,
        })
    return {
        "tipo": "avaliacao_de_calibracao; nao_e_validacao_independente",
        "limiar_iou_exploratorio": limiar,
        "todas_referencias_atingem_limiar": all(m["atinge_limiar"] for m in medidas),
        "medidas": medidas,
        "nota": "Previsões fora das referências revisadas não são avaliadas como acerto ou erro.",
    }


def carregar_referencias(caminho):
    dados = json.loads(caminho.read_text())
    revisao = dados["revisao_delimitacao_espacial_v3"]
    manual = revisao["proposta_manual_caixa_2"]
    if manual["estado"] != "referencia_manual_aprovada_pelo_usuario":
        raise ValueError("A referência manual ainda não foi aprovada.")
    caixas = [{"id": str(c["id"]), "caixa_xyxy": c["caixa_xyxy"]}
              for c in revisao["caixas"] if c["avaliacao"] == "aprovada_nesta_previa"]
    caixas.append({"id": "2", "caixa_xyxy": manual["caixa_proposta_xyxy"]})
    return revisao["foto_sha256"], sorted(caixas, key=lambda c: c["id"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--resultado", type=Path, required=True)
    parser.add_argument("--referencias", type=Path, default=REFERENCIAS)
    parser.add_argument("--limiar-iou", type=float, default=.7)
    parser.add_argument("--saida", type=Path, required=True)
    args = parser.parse_args()
    try:
        if args.saida.exists():
            raise ValueError("Escolha um arquivo de saída novo.")
        sha, referencias = carregar_referencias(args.referencias)
        resultado = json.loads(args.resultado.read_text())
        if resultado["foto_sha256"] != sha:
            raise ValueError("Essas caixas de referência pertencem a outra foto.")
        avaliacao = avaliar(resultado["focos"], referencias, args.limiar_iou)
        avaliacao.update({
            "foto_sha256": sha,
            "resultado_sha256": hashlib.sha256(args.resultado.read_bytes()).hexdigest(),
            "referencias_sha256": hashlib.sha256(args.referencias.read_bytes()).hexdigest(),
        })
        args.saida.parent.mkdir(parents=True, exist_ok=True)
        args.saida.write_text(json.dumps(avaliacao, ensure_ascii=False, indent=2) + "\n")
        print(json.dumps(avaliacao, ensure_ascii=False, indent=2))
    except (OSError, ValueError, KeyError) as erro:
        parser.exit(1, f"Avaliação interrompida: {erro}\n")


if __name__ == "__main__":
    main()
