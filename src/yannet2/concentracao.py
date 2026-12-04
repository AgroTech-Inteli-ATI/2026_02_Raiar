"""Classifica a ocupação aparente dos focos e associa suas caixas às faixas da CAM 7."""

import cv2
import numpy as np

from .preparar import CONFIG, carregar_config, poligonos_faixas

CAMERA, LINHAS = carregar_config(CONFIG)
CONCENTRACAO = CAMERA["concentracao"]
CORES = {"medio": (0, 200, 255), "alto": (70, 70, 230)}

if not 0 < CONCENTRACAO["limiar_medio"] < CONCENTRACAO["limiar_alto"] <= 1:
    raise ValueError("Os limiares de concentração devem ser crescentes e estar entre 0 e 1.")
if CONCENTRACAO["niveis_identificados"] != list(CORES):
    raise ValueError("Os níveis identificados devem ser médio e alto, nesta ordem.")


def classificar_ocupacao(valor):
    """Aplica limites fixos; o resultado não é uma probabilidade de amontoamento."""
    if not np.isfinite(valor) or not 0 <= valor <= 1:
        raise ValueError("A ocupação deve ser finita e estar entre 0 e 1.")
    if valor >= CONCENTRACAO["limiar_alto"]:
        return "alto"
    if valor >= CONCENTRACAO["limiar_medio"]:
        return "medio"
    return None


def mascaras_por_nivel(concentracao, suporte):
    """Classifica cada posição antes de agrupar; nenhum pixel tem dois níveis."""
    if concentracao.shape != suporte.shape or not np.isfinite(concentracao).all():
        raise ValueError("O mapa de concentração e seu suporte precisam ser válidos e alinhados.")
    medio, alto = CONCENTRACAO["limiar_medio"], CONCENTRACAO["limiar_alto"]
    return {
        "medio": suporte & (concentracao >= medio) & (concentracao < alto),
        "alto": suporte & (concentracao >= alto),
    }


def resumir_ocupacao(valores):
    valores = np.asarray(valores)
    if valores.size == 0 or not np.isfinite(valores).all():
        raise ValueError("O foco precisa ter medições finitas de ocupação.")
    if np.any((valores < 0) | (valores > 1)):
        raise ValueError("As medições de ocupação devem estar entre 0 e 1.")
    ocupacao = float(np.median(valores))
    return {
        "ocupacao_representativa": ocupacao,
        "ocupacao_local_mediana": float(np.median(valores)),
    }


def identificar_faixa(caixa, dimensoes):
    """Atribui cada foco inteiro pelo centro da caixa, inclusive se cruzar faixas."""
    x1, y1, x2, y2 = caixa
    centro = ((x1 + x2) / 2, (y1 + y2) / 2)
    for nome, poligono in zip(CAMERA["faixas"], poligonos_faixas(dimensoes, LINHAS), strict=True):
        # As fronteiras compartilhadas pertencem à primeira faixa, a da esquerda.
        if cv2.pointPolygonTest(poligono, centro, False) >= 0:
            return nome
    return None


def resumir_faixas(focos):
    resumo = {nome: {nivel: 0 for nivel in CORES} for nome in CAMERA["faixas"]}
    for foco in focos:
        if foco["faixa"] in resumo and foco["nivel_concentracao"] in CORES:
            resumo[foco["faixa"]][foco["nivel_concentracao"]] += 1
    return resumo


def salvar_niveis(saida, quadro, rotulos, focos_por_rotulo):
    camada = quadro.copy()
    for indice, foco in focos_por_rotulo.items():
        camada[rotulos == indice] = CORES[foco["nivel_concentracao"]]
    previa = cv2.addWeighted(quadro, 0.55, camada, 0.45, 0)
    for foco in focos_por_rotulo.values():
        x1, y1, x2, y2 = foco["caixa_xyxy"]
        cor = CORES[foco["nivel_concentracao"]]
        # Usa o formato efetivo da região; retângulos ficam somente nos dados exportados.
        indice = foco["id"]
        mascara = (rotulos[y1:y2, x1:x2] == indice).astype(np.uint8)
        contornos, _ = cv2.findContours(mascara, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
        cv2.drawContours(previa, contornos, -1, cor, 1, cv2.LINE_AA, offset=(x1, y1))
        texto = f"{foco['nivel_concentracao'].upper()} {100 * foco['ocupacao_representativa']:.1f}%"
        (w, h), _ = cv2.getTextSize(texto, cv2.FONT_HERSHEY_SIMPLEX, 0.43, 1)
        x = max(0, min(x1, quadro.shape[1] - w - 5))
        y = max(h + 4, y1 - 3)
        cv2.rectangle(previa, (x, y - h - 3), (x + w + 4, y + 3), (20, 20, 20), -1)
        cv2.putText(previa, texto, (x + 2, y), cv2.FONT_HERSHEY_SIMPLEX,
                    0.43, cor, 1, cv2.LINE_AA)
    medio, alto = 100 * CONCENTRACAO["limiar_medio"], 100 * CONCENTRACAO["limiar_alto"]
    legenda = f"OCUPACAO LOCAL | MEDIO {medio:g} a <{alto:g}% | ALTO >={alto:g}%"
    cv2.putText(previa, legenda, (12, 27), cv2.FONT_HERSHEY_SIMPLEX,
                0.55, (15, 15, 15), 3, cv2.LINE_AA)
    cv2.putText(previa, legenda, (12, 27), cv2.FONT_HERSHEY_SIMPLEX,
                0.55, (255, 255, 255), 1, cv2.LINE_AA)
    for nome in ("niveis.jpg", "focos.jpg"):
        if not cv2.imwrite(str(saida / nome), previa):
            raise OSError(f"Não foi possível salvar {nome}.")
