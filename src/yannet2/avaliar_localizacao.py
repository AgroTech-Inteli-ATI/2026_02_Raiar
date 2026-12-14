"""Compara a união e a separação de focos sobre as mesmas máscaras do YanNet."""

import argparse
import hashlib
import json
from pathlib import Path
from time import perf_counter

import cv2
import numpy as np

from .comparar_sam3 import MODELO
from .explorar_grupos import (
    CONCEITOS,
    LIMIAR_SEMANTICO,
    extrair_focos,
    mascara_area_util,
    salvar_focos,
)
from .preparar import CONFIG, PASTA_MODELO


def escrever(caminho, dados):
    caminho.write_text(json.dumps(dados, ensure_ascii=False, indent=2) + "\n")


def ler_arquivo(caminho, sha256):
    conteudo = Path(caminho).read_bytes()
    if hashlib.sha256(conteudo).hexdigest() != sha256:
        raise ValueError(f"Arquivo alterado: {caminho}")
    return conteudo


def medir(mapa, area, focos, preservar):
    _, labels, _ = extrair_focos(mapa, area, preservar_separacao=preservar)
    _, semanticos = cv2.connectedComponents(((mapa >= LIMIAR_SEMANTICO) & area).astype(np.uint8))
    presencas, componentes, areas, areas_sem_suporte = {}, [], [], 0
    for foco in focos:
        x, y, x2, y2 = foco["caixa_xyxy"]
        w, h, i, tamanho = x2 - x, y2 - y, foco["id"], foco["area_pixels"]
        pixels = labels[y:y + h, x:x + w] == i
        partes = np.unique(semanticos[y:y + h, x:x + w][pixels])
        partes = partes[partes > 0]
        componentes.append(len(partes))
        for parte in partes:
            presencas[int(parte)] = presencas.get(int(parte), 0) + 1
        areas.append(int(tamanho))
        areas_sem_suporte += int(
            ((mapa[y:y + h, x:x + w] < LIMIAR_SEMANTICO) & pixels).sum()
        )
    return {
        "total_caixas": len(focos),
        "maior_regiao_px": max(areas, default=0),
        "pixels_candidatos": sum(areas),
        "pixels_sem_suporte_pct": round(100 * areas_sem_suporte / sum(areas), 2)
        if areas and sum(areas) else 0.0,
        "focos_com_varios_componentes_semanticos": sum(n > 1 for n in componentes),
        "componentes_semanticos_em_varias_caixas": sum(n > 1 for n in presencas.values()),
    }


def executar(args):
    manifesto = json.loads(args.manifesto.read_text())
    if args.saida.exists():
        raise ValueError("Escolha uma pasta de saída nova.")
    args.saida.mkdir(parents=True)
    escrever(args.saida / "experimento.json", {
        "manifesto": manifesto, "modelo": MODELO, "prompt": CONCEITOS["aves"],
        "config_camera": json.loads(CONFIG.read_text()),
        "observacoes": [
            "Os dois modos usam exatamente a mesma máscara, ROI, escala e limiares.",
            "Número de caixas e conectividade são diagnósticos, não medidas de acurácia.",
            "Componentes semânticos não representam contagem de aves nem verdade-terreno.",
            "A análise não confirma sobreposição física; os quadros reais não têm anotação.",
        ],
    })
    modelo = processor = None
    resultados = []
    painel = np.full((len(manifesto["imagens"]) * 340, 1280, 3), 255, dtype=np.uint8)
    for linha, registro in enumerate(manifesto["imagens"]):
        conteudo = ler_arquivo(registro["arquivo"], registro["sha256"])
        quadro = cv2.imdecode(np.frombuffer(conteudo, dtype=np.uint8), cv2.IMREAD_COLOR)
        if quadro is None:
            raise ValueError("Imagem inválida.")
        pasta = args.saida / registro["id"]
        pasta.mkdir()
        if registro.get("mapa"):
            ler_arquivo(registro["mapa"], registro["sha256_mapa"])
            mapa = np.load(registro["mapa"])
        else:
            import torch
            from torch.nn.functional import interpolate
            from transformers import Sam3Model, Sam3Processor

            if modelo is None:
                if args.dispositivo == "cuda" and not torch.cuda.is_available():
                    raise ValueError("CUDA indisponível.")
                torch.set_num_threads(4)
                cache = PASTA_MODELO / "outputs/cache-hf"
                processor = Sam3Processor.from_pretrained(
                    MODELO, cache_dir=cache, local_files_only=True
                )
                modelo = Sam3Model.from_pretrained(
                    MODELO, cache_dir=cache, local_files_only=True
                ).to(args.dispositivo).eval()
            print(f"{registro['id']}: segmentando quadro completo...", flush=True)
            inicio = perf_counter()
            inputs = processor(images=cv2.cvtColor(quadro, cv2.COLOR_BGR2RGB),
                               text=CONCEITOS["aves"], return_tensors="pt").to(args.dispositivo)
            with torch.inference_mode():
                previsao = modelo(**inputs)
                logits = interpolate(previsao.semantic_seg, size=quadro.shape[:2],
                                     mode="bilinear", align_corners=False)
                mapa = logits[0, 0].sigmoid().float().cpu().numpy()
            escrever(pasta / "inferencia.json", {"tempo_s": round(perf_counter() - inicio, 3)})
            del previsao, logits, inputs
        if mapa.shape != quadro.shape[:2] or not np.isfinite(mapa).all():
            raise ValueError("O mapa não corresponde à imagem.")
        area = mascara_area_util(quadro.shape[:2])
        mapa = np.where(area, mapa, 0)
        np.save(pasta / "aves.npy", mapa)
        for coluna, (modo, preservar) in enumerate((("anterior", False), ("separacao", True))):
            destino = pasta / modo
            destino.mkdir()
            salvar_focos(destino, quadro, mapa, area, preservar_separacao=preservar)
            focos = json.loads((destino / "focos.json").read_text())["focos"]
            registro_saida = {
                "imagem": registro["id"], "tipo": registro["tipo"], "modo": modo,
                **medir(mapa, area, focos, preservar),
            }
            resultados.append(registro_saida)
            previa = cv2.imread(str(destino / "focos.jpg"))
            escala = min(640 / previa.shape[1], 296 / previa.shape[0])
            previa = cv2.resize(previa, None, fx=escala, fy=escala)
            x, y = coluna * 640, linha * 340
            painel[y + 40:y + 40 + previa.shape[0], x:x + previa.shape[1]] = previa
            cv2.putText(painel, f"{registro['id']} | {modo} | {len(focos)} caixas",
                        (x + 8, y + 26), cv2.FONT_HERSHEY_SIMPLEX, .57, (20, 20, 20),
                        1, cv2.LINE_AA)
            print(f"{registro['id']}/{modo}: {len(focos)} caixas", flush=True)
        escrever(args.saida / "resultados.json", resultados)
    if not cv2.imwrite(str(args.saida / "comparacao.jpg"), painel):
        raise OSError("Falha ao salvar a comparação.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifesto", type=Path, required=True)
    parser.add_argument("--saida", type=Path, required=True)
    parser.add_argument("--dispositivo", choices=("cpu", "cuda"), default="cpu")
    args = parser.parse_args()
    try:
        executar(args)
    except (OSError, ValueError, RuntimeError) as erro:
        parser.exit(1, f"Avaliação interrompida: {erro}\n")


if __name__ == "__main__":
    main()
