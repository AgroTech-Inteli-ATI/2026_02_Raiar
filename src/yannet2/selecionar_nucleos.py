"""Seleção experimental de núcleos com máscara do SAM e contexto temporal."""

import argparse
import hashlib
import json
from pathlib import Path

import cv2
import numpy as np

from .concentracao import CORES, identificar_faixa, resumir_faixas
from .explorar_grupos import ALTURAS, JANELAS, mascara_area_util
from .preparar import PASTA_MODELO

CONFIG_NUCLEOS = PASTA_MODELO / "nucleos-cam7.json"


def variacao_temporal(video, instante, duracao, amostras):
    """Lê PTS em sequência para suportar a taxa variável da gravação da câmera."""
    if (not np.isfinite(instante) or not np.isfinite(duracao) or duracao <= 0
            or instante < duracao / 2 or amostras < 3):
        raise ValueError("O contexto temporal precisa de instante, duração e amostras válidos.")
    alvos = np.linspace(instante - duracao / 2, instante + duracao / 2, amostras)
    captura = cv2.VideoCapture(str(video))
    quadros, instantes = [], []
    try:
        if not captura.isOpened():
            raise ValueError("Não foi possível abrir o vídeo.")
        while captura.grab():
            t = captura.get(cv2.CAP_PROP_POS_MSEC) / 1000
            if t < alvos[len(quadros)]:
                continue
            ok, quadro = captura.retrieve()
            if not ok:
                raise ValueError("Falha ao ler um quadro do contexto.")
            cinza = cv2.cvtColor(quadro, cv2.COLOR_BGR2GRAY)
            quadros.append(cv2.GaussianBlur(cinza, (5, 5), 0))
            instantes.append(t)
            if len(quadros) == amostras:
                break
    finally:
        captura.release()
    if len(quadros) != amostras:
        raise ValueError("O vídeo não contém todo o contexto solicitado.")
    dados = np.stack(quadros).astype(np.float32)
    mediana = np.median(dados, axis=0)
    return np.mean(np.abs(dados - mediana), axis=0), instantes


def selecionar(mapa, area_util, variacao, config, *, somente_geometria=False):
    if config.get("politica_niveis") != "medio_provisorio":
        raise ValueError("Use a política revisada: solidez não é um classificador válido de alto.")
    if mapa.ndim != 2 or mapa.shape != area_util.shape or not np.isfinite(mapa).all():
        raise ValueError("Mapa e área útil precisam ser válidos e alinhados.")
    if not somente_geometria and variacao is None:
        raise ValueError("O modo temporal exige uma medida de variação.")
    if variacao is not None and (
        variacao.shape != mapa.shape or not np.isfinite(variacao).all() or (variacao < 0).any()
    ):
        raise ValueError("A variação precisa ser finita, não negativa e alinhada ao mapa.")
    if np.any((mapa < 0) | (mapa > 1)):
        raise ValueError("O mapa deve conter probabilidades entre 0 e 1.")
    altura, largura = mapa.shape
    suporte = (mapa >= config["limiar_semantico"]) & area_util
    distancia = cv2.distanceTransform(suporte.astype(np.uint8), cv2.DIST_L2, 5)
    escala = altura * np.interp(np.linspace(0, 1, altura), ALTURAS, JANELAS)
    nucleo = (distancia / escala[:, None] >= config["distancia_relativa_minima"]) & suporte
    _, originais = cv2.connectedComponents(nucleo.astype(np.uint8))
    ativos = nucleo.copy()
    if not somente_geometria:
        ativos &= variacao >= config["variacao_minima"]
    k = max(1, round(config["fechamento_px_em_1920"] * largura / 1920))
    k = k if k % 2 else k + 1
    ativos = cv2.morphologyEx(
        ativos.astype(np.uint8), cv2.MORPH_CLOSE,
        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)),
    ).astype(bool) & suporte
    _, locais, stats, centros = cv2.connectedComponentsWithStats(ativos.astype(np.uint8))
    rotulos = np.zeros(mapa.shape, dtype=np.int32)
    focos = []
    for i, (x, y, w, h, area) in enumerate(stats[1:], 1):
        if area < config["area_minima_fracao_quadro"] * altura * largura:
            continue
        pixels = locais[y:y + h, x:x + w] == i
        pais = np.unique(originais[y:y + h, x:x + w][pixels])
        pais = pais[pais > 0]
        estrutura = np.isin(originais, pais).astype(np.uint8)
        contornos, _ = cv2.findContours(estrutura, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        if not contornos:
            continue
        pontos = np.concatenate(contornos)
        area_estrutura = int(estrutura.sum())
        area_fecho = cv2.contourArea(cv2.convexHull(pontos))
        solidez = area_estrutura / max(area_fecho, area_estrutura)
        indice = len(focos) + 1
        rotulos[y:y + h, x:x + w][pixels] = indice
        caixa = [int(x), int(y), int(x + w), int(y + h)]
        focos.append({
            "id": indice,
            "caixa_xyxy": caixa,
            "centro_xy": centros[i].tolist(),
            "area_nucleo_px": int(area),
            "solidez_estrutura": solidez,
            "nivel_concentracao": "medio",
            "nivel_provisorio": True,
            "criterio_nivel": "medio_provisorio_sem_regra_de_alto_validada",
            "variacao_temporal_verificada": not somente_geometria,
            "fracao_nucleo_com_variacao": float(
                (variacao[y:y + h, x:x + w][pixels] >= config["variacao_minima"]).mean()
            ) if variacao is not None else None,
            "faixa": identificar_faixa(caixa, mapa.shape),
        })
    return rotulos, focos


def desenhar_nucleos(quadro, focos):
    previa = quadro.copy()
    for foco in focos:
        x1, y1, x2, y2 = foco["caixa_xyxy"]
        cor = CORES[foco["nivel_concentracao"]]
        cv2.rectangle(previa, (x1, y1), (x2 - 1, y2 - 1), cor, 2, cv2.LINE_AA)
        provisorio = "*" if foco.get("nivel_provisorio") else ""
        texto = f"{foco['id']} - {foco['nivel_concentracao'].upper()}{provisorio}"
        cv2.putText(previa, texto, (x1, max(15, y1 - 6)), cv2.FONT_HERSHEY_SIMPLEX,
                    .5, (0, 0, 0), 3, cv2.LINE_AA)
        cv2.putText(previa, texto, (x1, max(15, y1 - 6)), cv2.FONT_HERSHEY_SIMPLEX,
                    .5, cor, 1, cv2.LINE_AA)
    return previa


def executar(args, *, seletor=selecionar, tipo="nucleo_experimental"):
    config = json.loads(args.config.read_text())
    if args.saida.exists():
        raise ValueError("Escolha uma pasta de saída nova.")
    quadro = cv2.imread(str(args.foto))
    mapa = np.load(args.mapa_aves)
    if quadro is None or quadro.shape[:2] != mapa.shape:
        raise ValueError("A imagem e o mapa precisam ter as mesmas dimensões.")
    instantes, variacao = [], None
    if args.variacao:
        variacao = np.load(args.variacao)
    elif args.video:
        if args.segundo is None:
            raise ValueError("Informe --segundo para extrair o contexto do vídeo.")
        c = config["contexto"]
        variacao, instantes = variacao_temporal(
            args.video, args.segundo, c["duracao_s"], c["amostras"]
        )
    rotulos, focos = seletor(mapa, mascara_area_util(mapa.shape), variacao, config,
                            somente_geometria=args.somente_geometria)
    args.saida.mkdir(parents=True)
    np.save(args.saida / "regioes.npy", rotulos)
    if variacao is not None:
        np.save(args.saida / "variacao.npy", variacao)
    previa = desenhar_nucleos(quadro, focos)
    if not cv2.imwrite(str(args.saida / "focos.jpg"), previa):
        raise OSError("Falha ao salvar a prévia.")
    resultado = {
        "tipo": tipo,
        "configuracao": config,
        "somente_geometria": args.somente_geometria,
        "contexto_instantes_s": instantes,
        "contexto_arquivo": str(args.variacao) if args.variacao else None,
        "variacao_sha256": hashlib.sha256(args.variacao.read_bytes()).hexdigest()
        if args.variacao else None,
        "video": str(args.video) if args.video else None,
        "segundo_solicitado": args.segundo,
        "foto": str(args.foto), "mapa_aves": str(args.mapa_aves),
        "foto_sha256": hashlib.sha256(args.foto.read_bytes()).hexdigest(),
        "mapa_sha256": hashlib.sha256(args.mapa_aves.read_bytes()).hexdigest(),
        "resumo_por_faixa": resumir_faixas(focos),
        "focos": focos,
    }
    (args.saida / "focos.json").write_text(json.dumps(resultado, ensure_ascii=False, indent=2)
                                         + "\n", encoding="utf-8")
    print(f"{len(focos)} núcleos experimentais salvos em {args.saida}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--foto", type=Path, required=True)
    parser.add_argument("--mapa-aves", type=Path, required=True)
    parser.add_argument("--config", type=Path, default=CONFIG_NUCLEOS)
    parser.add_argument("--saida", type=Path, required=True)
    contexto = parser.add_mutually_exclusive_group(required=True)
    contexto.add_argument("--variacao", type=Path, help="Mapa temporal previamente calculado.")
    contexto.add_argument("--video", type=Path)
    contexto.add_argument("--somente-geometria", action="store_true",
                          help="Referência estática exploratória, sem validar o filtro temporal.")
    parser.add_argument("--segundo", type=float)
    args = parser.parse_args()
    try:
        executar(args)
    except (OSError, ValueError, RuntimeError) as erro:
        parser.exit(1, f"Seleção interrompida: {erro}\n")


if __name__ == "__main__":
    main()
