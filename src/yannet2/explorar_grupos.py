"""Localiza concentrações candidatas da CAM 7 com SAM 3 e ocupação local."""

import argparse
import json
from pathlib import Path
from time import perf_counter

import cv2
import numpy as np

from .comparar_sam3 import MODELO, pico_ram_mib
from .concentracao import (
    CONCENTRACAO,
    identificar_faixa,
    mascaras_por_nivel,
    resumir_faixas,
    resumir_ocupacao,
    salvar_niveis,
)
from .preparar import CONFIG, PASTA_MODELO, carregar_config, poligonos_faixas

LOCALIZACAO = carregar_config(CONFIG)[0]["localizacao"]
CONCEITOS = LOCALIZACAO["conceitos"]
ALTURAS = tuple(LOCALIZACAO["alturas"])
JANELAS = tuple(LOCALIZACAO["janelas"])
LIMIAR_SEMANTICO = LOCALIZACAO["limiar_semantico"]
LIMIAR_EXPLORATORIO = LOCALIZACAO["limiar_ocupacao"]
AREA_MINIMA_RELATIVA = LOCALIZACAO["area_minima_relativa"]
PRESERVAR_SEPARACAO = LOCALIZACAO["preservar_separacao"]


def calcular_concentracao(mapa_aves, area_util):
    """Calcula a ocupação local na escala e na perspectiva do quadro completo."""
    altura = mapa_aves.shape[0]
    ocupacao = ((mapa_aves >= LIMIAR_SEMANTICO) & area_util).astype(np.float32)
    escala = np.interp(np.linspace(0, 1, altura), ALTURAS, np.arange(len(JANELAS)))
    concentracao = np.zeros_like(ocupacao)
    for i, tamanho_relativo in enumerate(JANELAS):
        tamanho = 2 * round(tamanho_relativo * altura / 2) + 1
        media = cv2.boxFilter(ocupacao, -1, (tamanho, tamanho), borderType=cv2.BORDER_CONSTANT)
        peso = np.maximum(0, 1 - np.abs(escala - i)).astype(np.float32)
        concentracao += media * peso[:, None]
    return concentracao


def calcular_candidatos(mapa_aves, area_util, *, preservar_separacao=PRESERVAR_SEPARACAO):
    """Seleciona ocupação elevada; opcionalmente preserva as separações da máscara."""
    concentracao = calcular_concentracao(mapa_aves, area_util)
    candidatos = (concentracao >= LIMIAR_EXPLORATORIO) & area_util
    if preservar_separacao:
        candidatos &= mapa_aves >= LIMIAR_SEMANTICO
    return concentracao, candidatos


def extrair_focos(mapa_aves, area_util, *, preservar_separacao=PRESERVAR_SEPARACAO):
    """Agrupa médio e alto separadamente, preservando as diferenças dentro de um foco antigo."""
    altura = mapa_aves.shape[0]
    concentracao, candidatos = calcular_candidatos(
        mapa_aves, area_util, preservar_separacao=preservar_separacao
    )
    rotulos = np.zeros(mapa_aves.shape, dtype=np.int32)
    focos = []
    for nivel, mascara in mascaras_por_nivel(concentracao, candidatos).items():
        _, locais, stats, centros = cv2.connectedComponentsWithStats(mascara.astype(np.uint8))
        for i, (x, y, largura, h, area) in enumerate(stats[1:], 1):
            tamanho = altura * np.interp(centros[i, 1] / altura, ALTURAS, JANELAS)
            if area < AREA_MINIMA_RELATIVA * tamanho**2:
                continue
            indice = len(focos) + 1
            pixels = locais[y:y + h, x:x + largura] == i
            rotulos[y:y + h, x:x + largura][pixels] = indice
            valores = concentracao[y:y + h, x:x + largura][pixels]
            caixa = [int(x), int(y), int(x + largura), int(y + h)]
            focos.append({
                "id": indice,
                "caixa_xyxy": caixa,
                "area_pixels": int(area),
                "ocupacao_local_minima": float(valores.min()),
                "ocupacao_local_maxima": float(valores.max()),
                **resumir_ocupacao(valores),
                "nivel_concentracao": nivel,
                "faixa": identificar_faixa(caixa, mapa_aves.shape),
            })
    return concentracao, rotulos, focos


def salvar_focos(saida, quadro, mapa_aves, area_util, *, preservar_separacao=PRESERVAR_SEPARACAO):
    _, rotulos, focos = extrair_focos(
        mapa_aves, area_util, preservar_separacao=preservar_separacao
    )
    salvar_niveis(saida, quadro, rotulos, {f["id"]: f for f in focos})
    np.save(saida / "regioes.npy", rotulos)
    niveis = np.zeros(rotulos.shape, dtype=np.uint8)
    for foco in focos:
        niveis[rotulos == foco["id"]] = 1 if foco["nivel_concentracao"] == "medio" else 2
    if not cv2.imwrite(str(saida / "mascara-niveis.png"), niveis):
        raise OSError("Não foi possível salvar a máscara dos níveis.")
    resultado = {
        "versao_configuracao": LOCALIZACAO["versao"],
        "tipo": "concentracao_candidata",
        "limiar_exploratorio": LIMIAR_EXPLORATORIO,
        "limiar_semantico": LIMIAR_SEMANTICO,
        "preservar_separacao": preservar_separacao,
        "concentracao": CONCENTRACAO,
        "mascara_regioes": "regioes.npy",
        "codigos_mascara_niveis": {"0": "sem_marcacao", "1": "medio", "2": "alto"},
        "criterio_faixa": CONCENTRACAO["criterio_faixa"],
        "resumo_por_faixa": resumir_faixas(focos),
        "focos_sem_faixa": sum(foco["faixa"] is None for foco in focos),
        "focos": focos,
    }
    (saida / "focos.json").write_text(json.dumps(resultado, indent=2) + "\n", encoding="utf-8")


def mascara_area_util(dimensoes):
    _, linhas = carregar_config(CONFIG)
    area_util = np.zeros(dimensoes, dtype=np.uint8)
    for poligono in poligonos_faixas(dimensoes, linhas):
        cv2.fillPoly(area_util, [poligono], 1)
    return area_util.astype(bool)


def salvar_mapa(saida, nome, quadro, probabilidade, area_util):
    mascara = (probabilidade >= LIMIAR_SEMANTICO) & area_util
    camada = quadro.copy()
    camada[mascara] = (80, 230, 90)
    previa = cv2.addWeighted(quadro, 0.55, camada, 0.45, 0)
    if not cv2.imwrite(str(saida / f"{nome}.jpg"), previa):
        raise OSError(f"Não foi possível salvar a prévia de {nome}.")
    np.save(saida / f"{nome}.npy", np.where(area_util, probabilidade, 0))
    return int(mascara.sum())


def executar(foto, saida, dispositivo, *, preservar_separacao=PRESERVAR_SEPARACAO):
    import torch
    from torch.nn.functional import interpolate
    from transformers import Sam3Model, Sam3Processor

    quadro = cv2.imread(str(foto))
    if quadro is None:
        raise ValueError(f"Não foi possível ler {foto}.")
    if saida.exists():
        raise ValueError(f"Escolha uma pasta de saída nova. {saida} já existe.")
    if dispositivo == "cuda" and not torch.cuda.is_available():
        raise ValueError("CUDA indisponível.")

    dimensoes = quadro.shape[:2]
    area_util = mascara_area_util(dimensoes)
    torch.set_num_threads(4)
    cache = PASTA_MODELO / "outputs" / "cache-hf"
    processor = Sam3Processor.from_pretrained(MODELO, cache_dir=cache)
    modelo = Sam3Model.from_pretrained(MODELO, cache_dir=cache).to(dispositivo).eval()
    inputs = processor(images=cv2.cvtColor(quadro, cv2.COLOR_BGR2RGB), return_tensors="pt")
    saida.mkdir(parents=True)
    resumo = {
        "fonte": foto.name, "modelo": MODELO, "dispositivo": dispositivo, "mapas": {},
        "localizacao": {**LOCALIZACAO, "preservar_separacao": preservar_separacao},
        "concentracao": CONCENTRACAO,
    }
    with torch.inference_mode():
        inicio = perf_counter()
        print("Processando a foto da CAM 7...", flush=True)
        imagem = modelo.get_vision_features(pixel_values=inputs.pixel_values.to(dispositivo))
        if dispositivo == "cuda":
            torch.cuda.synchronize()
        resumo["tempo_imagem_s"] = round(perf_counter() - inicio, 3)
        for nome, texto in CONCEITOS.items():
            inicio = perf_counter()
            texto_inputs = processor(text=texto, return_tensors="pt").to(dispositivo)
            resultado = modelo(vision_embeds=imagem, **texto_inputs)
            logits = interpolate(
                resultado.semantic_seg, size=dimensoes, mode="bilinear", align_corners=False
            )
            mapa = logits[0, 0].sigmoid().float().cpu().numpy()
            tempo = round(perf_counter() - inicio, 3)
            pixels = salvar_mapa(saida, nome, quadro, mapa, area_util)
            resumo["mapas"][nome] = {"texto": texto, "tempo_s": tempo, "pixels_ativos": pixels}
            if nome == "aves":
                salvar_focos(
                    saida, quadro, mapa, area_util, preservar_separacao=preservar_separacao
                )
            print(f"{texto}: {tempo:.3f} s; mapa salvo em {saida / (nome + '.jpg')}", flush=True)
    resumo["pico_ram_mib"] = pico_ram_mib()
    (saida / "execucao.json").write_text(
        json.dumps(resumo, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--foto", type=Path, default=PASTA_MODELO / "referencia-cam7.png")
    parser.add_argument("--saida", type=Path, default=PASTA_MODELO / "outputs" / "cam7-foto-piloto")
    parser.add_argument("--dispositivo", choices=("cpu", "cuda"), default="cpu")
    modos = parser.add_mutually_exclusive_group()
    modos.add_argument(
        "--preservar-separacao", action="store_true",
        help="Impede conexões por pixels fora da máscara de aves (configuração final).",
    )
    modos.add_argument(
        "--unir-regioes", dest="preservar_separacao", action="store_false",
        help="Permite conexão fora da máscara de aves, para comparação.",
    )
    parser.set_defaults(preservar_separacao=PRESERVAR_SEPARACAO)
    args = parser.parse_args()
    try:
        executar(
            args.foto, args.saida, args.dispositivo,
            preservar_separacao=args.preservar_separacao,
        )
    except (ImportError, OSError, ValueError, RuntimeError) as erro:
        parser.exit(1, f"Experimento interrompido: {erro}\n")


if __name__ == "__main__":
    main()
