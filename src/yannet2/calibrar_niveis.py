"""Audita possíveis limiares médio/alto nas referências, preservando a localização."""

import argparse
import hashlib
import json
from pathlib import Path

import cv2
import numpy as np

from .avaliar_caixas import iou
from .explorar_grupos import calcular_concentracao, mascara_area_util
from .preparar import PASTA_MODELO

REFERENCIAS = PASTA_MODELO / "referencias-concentracao-cam7.json"
RAIZ_REPO = PASTA_MODELO.parents[1]
SENTIDOS = {
    "ocupacao_local_mediana": "crescente",
    "cobertura_retangulo": "crescente",
    "preenchimento_convexo": "crescente",
    "compacidade_contorno": "crescente",
    "fracao_buracos": "decrescente",
    "fracao_cor_quente": "decrescente",
    "densidade_bordas": "crescente",
}


def medir(mapa, mascara, caixa, imagem, limiar=.5):
    """Mede proxies de ocupação, continuidade e textura; não mede sobreposição física."""
    if (mapa.ndim != 2 or mascara.shape != mapa.shape or imagem.shape[:2] != mapa.shape
            or not np.isfinite(mapa).all() or np.any((mapa < 0) | (mapa > 1))):
        raise ValueError("Entradas desalinhadas ou mapa inválido.")
    if not 0 < limiar < 1:
        raise ValueError("O limiar semântico deve estar entre zero e um.")
    x1, y1, x2, y2 = caixa
    if not 0 <= x1 < x2 <= mapa.shape[1] or not 0 <= y1 < y2 <= mapa.shape[0]:
        raise ValueError("Caixa inválida.")
    mascara = mascara.astype(bool)
    suporte = ((mapa >= limiar) & mascara).astype(np.uint8)
    contornos, _ = cv2.findContours(suporte, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not mascara.any() or not contornos:
        raise ValueError("A região não contém suporte semântico suficiente para medir.")
    hull = np.zeros(mapa.shape, dtype=np.uint8)
    cv2.fillConvexPoly(hull, cv2.convexHull(np.concatenate(contornos)), 1)
    preenchida = np.zeros_like(suporte)
    cv2.drawContours(preenchida, contornos, -1, 1, -1)
    area = int(suporte.sum())
    perimetro = sum(cv2.arcLength(c, True) for c in contornos)
    # Deslocar as probabilidades equivale a variar o corte do mapa binário,
    # mantendo os mesmos tamanhos de janela e a mesma região de avaliação.
    ajustado = np.clip(mapa + (.5 - limiar), 0, 1)
    ocupacao = calcular_concentracao(ajustado, mascara_area_util(mapa.shape))
    recorte = imagem[y1:y2, x1:x2]
    hsv = cv2.cvtColor(recorte, cv2.COLOR_BGR2HSV)
    h, s, v = cv2.split(hsv)
    quente = (h <= 30) & (s >= 60) & (v >= 30) & (v <= 230)
    bordas = cv2.Canny(cv2.cvtColor(recorte, cv2.COLOR_BGR2GRAY), 60, 120)
    return {
        "ocupacao_local_mediana": float(np.median(ocupacao[mascara])),
        "cobertura_retangulo": area / ((x2 - x1) * (y2 - y1)),
        "preenchimento_convexo": area / max(area, int(hull.sum())),
        "compacidade_contorno": min(1.0, float(4 * np.pi * area / max(perimetro**2, 1))),
        "fracao_buracos": 1 - area / max(area, int(preenchida.sum())),
        "fracao_cor_quente": float(quente.mean()),
        "densidade_bordas": float((bordas > 0).mean()),
    }


def analisar_limiar(casos, metrica, sentido):
    """Exige separação monotônica de todas as referências e suas variações."""
    if sentido not in {"crescente", "decrescente"}:
        raise ValueError("Sentido de concentração inválido.")
    medios = [c for c in casos if c["classe_referencia"] == "medio"]
    altos = [c for c in casos if c["classe_referencia"] == "alto_sintetico"]
    if not medios or not altos:
        raise ValueError("São necessárias referências de médio e alto sintético.")
    sinal = 1 if sentido == "crescente" else -1

    def limites(variacoes):
        negativos = [sinal * v[metrica] for c in medios for v in c[variacoes]]
        positivos = [sinal * v[metrica] for c in altos for v in c[variacoes]]
        if not np.isfinite(negativos + positivos).all():
            raise ValueError("Métricas não finitas.")
        return max(negativos), min(positivos)

    for c in casos:
        if not c["variacoes"]:
            raise ValueError("Cada referência deve incluir ao menos a medição base.")
    base = [{**c, "base": [c["variacoes"][0]]} for c in casos]
    # Uma separação só na medição original pode desaparecer sob discretização.
    neg_base = max(sinal * c["base"][0][metrica] for c in base if c["classe_referencia"] == "medio")
    pos_base = min(sinal * c["base"][0][metrica] for c in base if c["classe_referencia"] == "alto_sintetico")
    neg, pos = limites("variacoes")
    separa = pos > neg
    return {
        "metrica": metrica,
        "sentido_para_alto": sentido,
        "margem_base": float(pos_base - neg_base),
        "separa_medicao_base": pos_base > neg_base,
        "margem_com_variacoes": float(pos - neg),
        "separa_todas_variacoes": separa,
        "limiar_candidato": float(sinal * (neg + pos) / 2) if separa else None,
        "regra_validada": False,
        "nota": "Separação no conjunto de referência não valida a classe alta em dados reais.",
    }


def _ler_resultado(caminho, sha_resultado=None):
    if sha_resultado and hashlib.sha256(caminho.read_bytes()).hexdigest() != sha_resultado:
        raise ValueError("Um resultado revisado foi alterado.")
    d = json.loads(caminho.read_text())
    foto = RAIZ_REPO / d["foto"]
    mapa = RAIZ_REPO / d["mapa_aves"]
    for arquivo, sha in [(foto, d["foto_sha256"]), (mapa, d["mapa_sha256"])]:
        if hashlib.sha256(arquivo.read_bytes()).hexdigest() != sha:
            raise ValueError("Uma entrada do experimento foi alterada.")
    im = cv2.imread(str(foto))
    m = np.load(mapa, allow_pickle=False)
    rotulos = np.load(caminho.parent / "regioes.npy", allow_pickle=False)
    if im is None or im.shape[:2] != m.shape or rotulos.shape != m.shape:
        raise ValueError("Entradas inválidas ou desalinhadas.")
    return d, im, m, rotulos


def executar(args):
    refs = json.loads(args.referencias.read_text())
    if args.saida.exists():
        raise ValueError("Escolha uma pasta de saída nova.")
    # Os IDs só associam a medição ao resultado revisado: não entram na regra.
    entradas = []
    for q in refs["resumo_revisao_visual_atividade_v1"]["quadros"]:
        caminho = PASTA_MODELO / q["arquivo_resultado"]
        d, im, m, rotulos = _ler_resultado(caminho, q["resultado_sha256"])
        for foco in d["focos"]:
            if foco["id"] in q["focos_aprovados"]:
                entradas.append((f"real-{q['segundo']}s-{foco['id']}", "medio", foco,
                                 d, im, m, rotulos))
    ref_alto = next(c for c in refs["casos"] if c["id"] == "sintetico-alto")
    caminho = PASTA_MODELO / "outputs/refinamento-atividade-v1-cam7/sintetico-02/focos.json"
    d, im, m, rotulos = _ler_resultado(caminho)
    if d["foto_sha256"] != ref_alto["sha256"]:
        raise ValueError("A imagem alta não corresponde à referência autorizada.")
    foco = max(d["focos"], key=lambda f: iou(f["caixa_xyxy"], ref_alto["caixa_xyxy"]))
    if iou(foco["caixa_xyxy"], ref_alto["caixa_xyxy"]) <= 0:
        raise ValueError("Nenhum foco intersecta a referência alta.")
    entradas.append(("sintetico-02-central", "alto_sintetico", foco, d, im, m, rotulos))
    casos = []
    for nome, classe, foco, d, imagem, mapa, rotulos in entradas:
        variacoes = []
        for escala, limiar in [(1, .5), (1, .45), (1, .55), (.75, .5), (1.25, .5)]:
            h, w = mapa.shape
            dims = (round(w * escala), round(h * escala))
            mm = cv2.resize(mapa, dims, interpolation=cv2.INTER_LINEAR)
            mascara = cv2.resize((rotulos == foco["id"]).astype(np.uint8), dims,
                                  interpolation=cv2.INTER_NEAREST).astype(bool)
            ii = cv2.resize(imagem, dims, interpolation=cv2.INTER_AREA if escala < 1 else cv2.INTER_LINEAR)
            caixa = np.rint(np.array(foco["caixa_xyxy"]) * escala).astype(int).tolist()
            medidas = medir(mm, mascara, caixa, ii, limiar)
            variacoes.append({"escala": escala, "limiar_semantico": limiar, **medidas})
        casos.append({"id": nome, "classe_referencia": classe,
                      "foto_sha256": d["foto_sha256"], "id_foco_local": foco["id"],
                      "caixa_xyxy": foco["caixa_xyxy"], "variacoes": variacoes})
    diagnosticos = [analisar_limiar(casos, metrica, sentido)
                   for metrica, sentido in SENTIDOS.items()]
    robustos = [d["metrica"] for d in diagnosticos if d["separa_todas_variacoes"]]
    dados = {
        "estado": "auditoria_de_calibracao; nenhuma_regra_promovida",
        "validacao_independente": False,
        "regra_alto_validada": False,
        "regra_promovida": False,
        "referencias_sha256": hashlib.sha256(args.referencias.read_bytes()).hexdigest(),
        "medios_reais": sum(c["classe_referencia"] == "medio" for c in casos),
        "altos_sinteticos": sum(c["classe_referencia"] == "alto_sintetico" for c in casos),
        "metricas_com_separacao_sob_variacoes": robustos,
        "diagnosticos": diagnosticos,
        "casos": casos,
        "limites": [
            "Uma referência alta sintética não representa uma amostra de amontoamentos reais.",
            "As variações testam sensibilidade de discretização e limiar; não são novos exemplos independentes.",
            "Cor quente é uma hipótese de aparência do piso e não uma segmentação validada do chão.",
            "Densidade de bordas depende de escala, contraste e geração/compressão da imagem.",
            "Nenhuma dessas métricas mede sobreposição física ou risco de mortalidade.",
        ],
    }
    args.saida.mkdir(parents=True)
    (args.saida / "calibracao.json").write_text(json.dumps(dados, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({k: v for k, v in dados.items() if k != "casos"}, ensure_ascii=False, indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--referencias", type=Path, default=REFERENCIAS)
    parser.add_argument("--saida", type=Path, required=True)
    try:
        executar(parser.parse_args())
    except (OSError, ValueError, KeyError, StopIteration) as erro:
        parser.exit(1, f"Auditoria interrompida: {erro}\n")


if __name__ == "__main__":
    main()
