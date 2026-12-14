"""Refina propostas verticais alongadas por concentração local de atividade."""

import argparse
from copy import deepcopy
from pathlib import Path

import cv2
import numpy as np

from .concentracao import identificar_faixa
from .delimitar_grupos import selecionar as selecionar_espacial
from .explorar_grupos import ALTURAS, JANELAS
from .preparar import PASTA_MODELO
from .selecionar_nucleos import executar

CONFIG_ATIVIDADE = PASTA_MODELO / "refinamento-atividade-cam7.json"


def escala_local(altura, y):
    return float(altura * np.interp(y / altura, ALTURAS, JANELAS))


def _validar(config):
    r = config["refinamento_atividade"]
    for campo in ("largura_relativa_janela", "altura_relativa_janela",
                  "sigma_fracao_janela", "area_ativa_minima_relativa_janela"):
        if not np.isfinite(r[campo]) or r[campo] <= 0:
            raise ValueError(f"Parâmetro de refinamento inválido: {campo}.")
    if not np.isfinite(r["alongamento_vertical_minimo"]) or r["alongamento_vertical_minimo"] <= 1:
        raise ValueError("O alongamento mínimo deve ser maior que um.")
    for campo in ("quantil_corte_variacao", "cobertura_semantica_minima"):
        if not np.isfinite(r[campo]) or not 0 < r[campo] <= 1:
            raise ValueError(f"Fração de refinamento inválida: {campo}.")
    return r


def refinar(rotulos, focos, mapa, area_util, variacao, config):
    """Não cria focos: recorta somente uma proposta existente com evidência local."""
    r = _validar(config)
    if (rotulos.shape != mapa.shape or area_util.shape != mapa.shape or mapa.ndim != 2
            or not mapa.size or not np.isfinite(mapa).all()
            or np.any((mapa < 0) | (mapa > 1))):
        raise ValueError("Regiões, área útil e mapa devem ser válidos e alinhados.")
    if variacao is not None and (variacao.shape != mapa.shape
                                or not np.isfinite(variacao).all() or (variacao < 0).any()):
        raise ValueError("A variação deve ser finita, não negativa e alinhada.")
    altura, largura = mapa.shape
    novos = rotulos.copy()
    resultados = deepcopy(focos)
    suporte = (mapa >= config["limiar_semantico"]) & area_util.astype(bool)
    for foco in resultados:
        status = {"aplicado": False}
        x1, y1, x2, y2 = foco["caixa_xyxy"]
        bw, bh = x2 - x1, y2 - y1
        if not 0 <= x1 < x2 <= largura or not 0 <= y1 < y2 <= altura:
            raise ValueError("Caixa fora da imagem.")
        if bh / bw <= r["alongamento_vertical_minimo"]:
            status["motivo"] = "proposta_nao_alongada"
        elif variacao is None:
            status["motivo"] = "sem_contexto_temporal"
        else:
            original = rotulos == foco["id"]
            pixels = original & suporte
            if not pixels.any():
                status["motivo"] = "sem_suporte_semantico"
                foco["refinamento_atividade"] = status
                continue
            corte = float(np.quantile(variacao[original], r["quantil_corte_variacao"]))
            energia = np.maximum(np.minimum(variacao, corte) - config["variacao_minima"], 0)
            energia = (energia * pixels).astype(np.float32)
            tamanho = escala_local(altura, (y1 + y2) / 2)
            sx = r["largura_relativa_janela"] * tamanho * r["sigma_fracao_janela"]
            sy = r["altura_relativa_janela"] * tamanho * r["sigma_fracao_janela"]
            resposta = cv2.GaussianBlur(energia, (0, 0), sx, sigmaY=sy,
                                       borderType=cv2.BORDER_CONSTANT)
            centros = np.zeros(mapa.shape, dtype=bool)
            centros[y1:y2, x1:x2] = True
            centros &= area_util.astype(bool)
            resposta[~centros] = -1
            _, pico, _, (px, py) = cv2.minMaxLoc(resposta)
            tamanho = escala_local(altura, py)
            nw = max(1, round(r["largura_relativa_janela"] * tamanho))
            nh = max(1, round(r["altura_relativa_janela"] * tamanho))
            if pico <= 0:
                status["motivo"] = "sem_atividade_local"
            elif nw >= bw or nh >= bh:
                status["motivo"] = "janela_nao_reduz_ambas_dimensoes"
            else:
                nx = max(0, min(largura - nw, px - nw // 2))
                ny = max(0, min(altura - nh, py - nh // 2))
                caixa = [nx, ny, nx + nw, ny + nh]
                regiao = np.zeros(mapa.shape, dtype=bool)
                regiao[ny:ny + nh, nx:nx + nw] = True
                regiao &= original & area_util.astype(bool)
                cobertura = float((regiao & suporte).sum() / (nw * nh))
                ativos = (regiao & suporte & (variacao >= config["variacao_minima"]))
                _, _, stats, _ = cv2.connectedComponentsWithStats(ativos.astype(np.uint8))
                area_ativa = int(stats[1:, cv2.CC_STAT_AREA].max()) if len(stats) > 1 else 0
                minimo = r["area_ativa_minima_relativa_janela"] * tamanho**2
                if cobertura < r["cobertura_semantica_minima"]:
                    status["motivo"] = "cobertura_semantica_insuficiente"
                elif area_ativa < minimo:
                    status["motivo"] = "atividade_local_insuficiente"
                else:
                    antes = deepcopy(foco)
                    novos[original] = 0
                    novos[regiao] = foco["id"]
                    ys, xs = np.where(regiao)
                    # As métricas do núcleo antigo ficam na proposta inicial.
                    # A região final é uma janela compacta, com outro critério.
                    for campo in ("caixa_nucleo_xyxy", "area_nucleo_px", "pico_espessura_relativa",
                                  "raio_expansao_px", "fracao_nucleo_com_variacao",
                                  "area_maior_nucleo_ativo_px"):
                        foco.pop(campo, None)
                    foco.update({
                        "caixa_xyxy": caixa,
                        "centro_xy": [float(xs.mean()), float(ys.mean())],
                        "area_grupo_px": int(regiao.sum()),
                        "criterio_caixa": "janela_compacta_calibrada_sobre_pico_de_atividade_temporal",
                        "faixa": identificar_faixa(caixa, mapa.shape),
                        "proposta_espacial_inicial": antes,
                    })
                    status = {
                        "aplicado": True,
                        "pico_atividade_xy": [px, py],
                        "energia_media_no_pico": pico,
                        "corte_variacao": corte,
                        "cobertura_semantica": cobertura,
                        "area_ativa_conexa_px": area_ativa,
                        "area_ativa_minima_px": minimo,
                        "dimensoes_janela_px": [nw, nh],
                        "interpretacao": "localizacao_por_atividade; nao_confirma_sobreposicao_fisica",
                    }
        foco["refinamento_atividade"] = status
    return novos, resultados


def selecionar(mapa, area_util, variacao, config, *, somente_geometria=False):
    rotulos, focos = selecionar_espacial(mapa, area_util, variacao, config,
                                       somente_geometria=somente_geometria)
    return refinar(rotulos, focos, mapa, area_util,
                   None if somente_geometria else variacao, config)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--foto", type=Path, required=True)
    parser.add_argument("--mapa-aves", type=Path, required=True)
    parser.add_argument("--config", type=Path, default=CONFIG_ATIVIDADE)
    parser.add_argument("--saida", type=Path, required=True)
    contexto = parser.add_mutually_exclusive_group(required=True)
    contexto.add_argument("--variacao", type=Path)
    contexto.add_argument("--video", type=Path)
    contexto.add_argument("--somente-geometria", action="store_true")
    parser.add_argument("--segundo", type=float)
    try:
        executar(parser.parse_args(), seletor=selecionar, tipo="grupo_refinado_por_atividade_experimental")
    except (OSError, ValueError, RuntimeError, KeyError) as erro:
        parser.exit(1, f"Refinamento interrompido: {erro}\n")


if __name__ == "__main__":
    main()
