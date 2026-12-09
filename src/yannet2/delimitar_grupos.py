"""Delimita grupos pela máscara espacial e usa variação apenas para confirmá-los."""

import argparse
from pathlib import Path

import cv2
import numpy as np

from .concentracao import identificar_faixa
from .explorar_grupos import ALTURAS, JANELAS
from .preparar import PASTA_MODELO
from .selecionar_nucleos import executar

CONFIG_DELIMITACAO = PASTA_MODELO / "delimitacao-cam7.json"


def _validar(mapa, area_util, variacao, config, somente_geometria):
    if (mapa.ndim != 2 or not mapa.size or mapa.shape != area_util.shape
            or not np.isfinite(mapa).all() or np.any((mapa < 0) | (mapa > 1))):
        raise ValueError("Mapa e área útil precisam ser válidos e alinhados.")
    if not somente_geometria and variacao is None:
        raise ValueError("O modo temporal exige variação para confirmar os grupos.")
    if variacao is not None and (variacao.shape != mapa.shape
                                or not np.isfinite(variacao).all() or (variacao < 0).any()):
        raise ValueError("A variação precisa ser finita, não negativa e alinhada ao mapa.")
    if config.get("politica_niveis") != "medio_provisorio":
        raise ValueError("Esta alternativa ainda não tem uma regra validada para alto.")
    for campo in ("limiar_semantico", "fracao_pico_interior", "area_interior_minima_relativa"):
        if not np.isfinite(config[campo]) or not 0 < config[campo] <= 1:
            raise ValueError(f"Fração inválida: {campo}.")
    for campo in ("distancia_relativa_minima", "area_minima_fracao_quadro",
                  "expansao_relativa", "fechamento_px_em_1920", "variacao_minima",
                  "fechamento_ativo_px_em_1920", "area_ativa_minima_fracao_quadro",
                  "uniao_interiores_relativa", "area_fragmento_relativa_janela"):
        if not np.isfinite(config[campo]) or config[campo] <= 0:
            raise ValueError(f"Parâmetro inválido: {campo}.")


def _caixa(mascara):
    ys, xs = np.where(mascara)
    return [int(xs.min()), int(ys.min()), int(xs.max() + 1), int(ys.max() + 1)]


def _interiores(interior, escala, config):
    """Separa interiores grandes e anexa fragmentos pequenos apenas a vizinhos próximos."""
    ys, _ = np.where(interior)
    raio = max(1, round(float(escala[ys].mean()) * config["uniao_interiores_relativa"]))
    distancia = cv2.distanceTransform((~interior).astype(np.uint8), cv2.DIST_L2, 5)
    n, partes = cv2.connectedComponents((distancia <= raio).astype(np.uint8))
    grupos = []
    for parte in range(1, n):
        pixels = interior & (partes == parte)
        ys, _ = np.where(pixels)
        tamanho = float(escala[ys].mean())
        grupos.append((parte, int(pixels.sum()), tamanho))
    grandes = [p for p, area, tamanho in grupos
               if area >= config["area_fragmento_relativa_janela"] * tamanho**2]
    if not grandes:
        grandes = [max(grupos, key=lambda g: g[1])[0]]
    destinos = {p: p for p, _, _ in grupos}
    proximidades = {
        p: cv2.distanceTransform((~(interior & (partes == p))).astype(np.uint8),
                                cv2.DIST_L2, 5) for p in grandes
    }
    for parte, _, tamanho in grupos:
        if parte in grandes:
            continue
        pixels = interior & (partes == parte)
        vizinho = min(grandes, key=lambda p: float(proximidades[p][pixels].min()))
        if float(proximidades[vizinho][pixels].min()) <= tamanho * config["expansao_relativa"]:
            destinos[parte] = vizinho
    for destino in sorted(set(destinos.values())):
        ids = [p for p, d in destinos.items() if d == destino]
        yield interior & np.isin(partes, ids)


def selecionar(mapa, area_util, variacao, config, *, somente_geometria=False):
    _validar(mapa, area_util, variacao, config, somente_geometria)
    altura, largura = mapa.shape
    suporte = (mapa >= config["limiar_semantico"]) & area_util.astype(bool)
    escala = altura * np.interp(np.linspace(0, 1, altura), ALTURAS, JANELAS)
    distancia = cv2.distanceTransform(suporte.astype(np.uint8), cv2.DIST_L2, 5)
    espessura = distancia / escala[:, None]
    nucleos = (espessura >= config["distancia_relativa_minima"]) & suporte
    _, originais, stats, _ = cv2.connectedComponentsWithStats(nucleos.astype(np.uint8))
    k = max(1, round(config["fechamento_px_em_1920"] * largura / 1920))
    if k % 2 == 0:
        k += 1
    apoio = cv2.morphologyEx(
        suporte.astype(np.uint8), cv2.MORPH_CLOSE,
        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)),
    ).astype(bool) & area_util.astype(bool)

    # Toda a geometria e a disputa por pixels são resolvidas sem consultar movimento.
    # Um candidato não confirmado também limita a expansão do vizinho.
    donos = np.zeros(mapa.shape, dtype=np.int32)
    custo = np.full(mapa.shape, np.inf, dtype=np.float32)
    propostas = []
    for original, (_, _, _, _, area) in enumerate(stats[1:], 1):
        if area < config["area_minima_fracao_quadro"] * altura * largura:
            continue
        nucleo = originais == original
        pico = float(espessura[nucleo].max())
        interior = nucleo & (espessura >= pico * config["fracao_pico_interior"])
        # Uma ponta mínima não deve estender a caixa até outro trecho do corredor.
        _, pedacos, st_pedacos, _ = cv2.connectedComponentsWithStats(interior.astype(np.uint8))
        manter = np.flatnonzero(st_pedacos[:, cv2.CC_STAT_AREA] >=
                               config["area_interior_minima_relativa"] * interior.sum())
        manter = manter[manter > 0]
        interior = np.isin(pedacos, manter)
        ys, _ = np.where(interior)
        if not len(ys):
            continue
        for semente in _interiores(interior, escala, config):
            ys, _ = np.where(semente)
            raio = max(1, round(float(escala[ys].mean()) * config["expansao_relativa"]))
            proximidade = cv2.distanceTransform((~semente).astype(np.uint8), cv2.DIST_L2, 5)
            alcance = (proximidade <= raio) & apoio
            _, conexos = cv2.connectedComponents(alcance.astype(np.uint8))
            sementes = np.unique(conexos[semente])
            sementes = sementes[sementes > 0]
            regiao = np.isin(conexos, sementes)
            indice = len(propostas) + 1
            melhor = regiao & (proximidade < custo)
            donos[melhor] = indice
            custo[melhor] = proximidade[melhor]
            propostas.append((original, indice, pico, raio))

    rotulos = np.zeros(mapa.shape, dtype=np.int32)
    focos = []
    k_ativo = max(1, round(config["fechamento_ativo_px_em_1920"] * largura / 1920))
    if k_ativo % 2 == 0:
        k_ativo += 1
    kernel_ativo = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k_ativo, k_ativo))
    for original, indice, pico, raio in propostas:
        # Confirmação local: movimento em outro trecho do mesmo componente antigo
        # não pode confirmar uma proposta distante.
        nucleo = (originais == original) & (donos == indice)
        if not nucleo.any():
            continue
        fracao_ativa = float((variacao[nucleo] >= config["variacao_minima"]).mean()) \
            if variacao is not None else None
        area_ativa = None
        if not somente_geometria:
            ativos = nucleo & (variacao >= config["variacao_minima"])
            ativos = cv2.morphologyEx(ativos.astype(np.uint8), cv2.MORPH_CLOSE,
                                     kernel_ativo).astype(bool) & suporte
            _, _, estatisticas, _ = cv2.connectedComponentsWithStats(ativos.astype(np.uint8))
            area_ativa = int(estatisticas[1:, cv2.CC_STAT_AREA].max()) \
                if len(estatisticas) > 1 else 0
            if area_ativa < config["area_ativa_minima_fracao_quadro"] * altura * largura:
                continue
        regiao = donos == indice
        if not regiao.any():
            continue
        caixa = _caixa(regiao)
        ys, xs = np.where(regiao)
        id_foco = len(focos) + 1
        rotulos[regiao] = id_foco
        focos.append({
            "id": id_foco,
            "caixa_xyxy": caixa,
            "centro_xy": [float(xs.mean()), float(ys.mean())],
            "area_grupo_px": int(regiao.sum()),
            "caixa_nucleo_xyxy": _caixa(nucleo),
            "area_nucleo_px": int(nucleo.sum()),
            "pico_espessura_relativa": pico,
            "raio_expansao_px": raio,
            "criterio_caixa": "mascara_espacial_com_expansao_limitada; sem_recorte_por_movimento",
            "fracao_nucleo_com_variacao": fracao_ativa,
            "area_maior_nucleo_ativo_px": area_ativa,
            "variacao_temporal_verificada": not somente_geometria,
            "nivel_concentracao": "medio",
            "nivel_provisorio": True,
            "criterio_nivel": "medio_provisorio_sem_regra_de_alto_validada",
            "faixa": identificar_faixa(caixa, mapa.shape),
        })
    return rotulos, focos


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--foto", type=Path, required=True)
    parser.add_argument("--mapa-aves", type=Path, required=True)
    parser.add_argument("--config", type=Path, default=CONFIG_DELIMITACAO)
    parser.add_argument("--saida", type=Path, required=True)
    contexto = parser.add_mutually_exclusive_group(required=True)
    contexto.add_argument("--variacao", type=Path)
    contexto.add_argument("--video", type=Path)
    contexto.add_argument("--somente-geometria", action="store_true")
    parser.add_argument("--segundo", type=float)
    try:
        executar(parser.parse_args(), seletor=selecionar, tipo="grupo_espacial_experimental")
    except (OSError, ValueError, RuntimeError) as erro:
        parser.exit(1, f"Delimitação interrompida: {erro}\n")


if __name__ == "__main__":
    main()
