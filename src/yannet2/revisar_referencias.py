"""Inspeciona a segmentação dos recortes classificados pelo usuário, com os pesos fixos."""

import argparse
import hashlib
import json
from pathlib import Path
from time import perf_counter

import cv2
import numpy as np

from .comparar_sam3 import MODELO
from .diagnosticar_focos import preparar_recorte, salvar_imagem
from .preparar import PASTA_MODELO

PROMPTS = {"aves": "chicks", "pilha": "pile of chicks"}


def executar(args):
    import torch
    from torch.nn.functional import interpolate
    from transformers import Sam3Model, Sam3Processor

    referencias = json.loads(args.referencias.read_text())
    if args.caso:
        disponiveis = {c["id"] for c in referencias["casos"]}
        if set(args.caso) - disponiveis:
            raise ValueError(f"Casos disponíveis: {sorted(disponiveis)}")
        referencias["casos"] = [c for c in referencias["casos"] if c["id"] in args.caso]
    prompts_config = (
        {f"prompt-{i:02d}": texto for i, texto in enumerate(args.prompt, 1)}
        if args.prompt else PROMPTS
    )
    if args.saida.exists():
        raise ValueError("Escolha uma pasta de saída nova.")
    quadros = {}
    for caso in referencias["casos"]:
        conteudo = (PASTA_MODELO / caso["arquivo"]).read_bytes()
        if hashlib.sha256(conteudo).hexdigest() != caso["sha256"]:
            raise ValueError("Uma imagem de referência foi alterada.")
        quadros[caso["id"]] = cv2.imdecode(
            np.frombuffer(conteudo, dtype=np.uint8), cv2.IMREAD_COLOR
        )
        if quadros[caso["id"]] is None:
            raise ValueError("Imagem inválida.")
    args.saida.mkdir(parents=True)
    (args.saida / "referencias.json").write_text(json.dumps(referencias, indent=2) + "\n")
    torch.set_num_threads(4)
    cache = PASTA_MODELO / "outputs/cache-hf"
    processor = Sam3Processor.from_pretrained(MODELO, cache_dir=cache, local_files_only=True)
    modelo = Sam3Model.from_pretrained(MODELO, cache_dir=cache, local_files_only=True).eval()
    resultados = []
    with torch.inference_mode():
        for caso in referencias["casos"]:
            recorte, entrada, (x0, y0) = preparar_recorte(
                quadros[caso["id"]], caso["caixa_xyxy"]
            )
            pasta = args.saida / caso["id"]
            pasta.mkdir()
            salvar_imagem(pasta / "entrada.png", recorte)
            inputs = processor(images=cv2.cvtColor(entrada, cv2.COLOR_BGR2RGB),
                               return_tensors="pt")
            inicio = perf_counter()
            print(f"{caso['id']}: codificando recorte...", flush=True)
            visao = modelo.get_vision_features(pixel_values=inputs.pixel_values)
            tempo_visao = perf_counter() - inicio
            for nome, texto in prompts_config.items():
                prompts = processor(text=texto, return_tensors="pt")
                inicio = perf_counter()
                previsao = modelo(vision_embeds=visao, **prompts)
                logits = interpolate(previsao.semantic_seg, size=entrada.shape[:2],
                                     mode="bilinear", align_corners=False)
                mapa = logits[0, 0].sigmoid().float().cpu().numpy()
                mapa = mapa[y0:y0 + recorte.shape[0], x0:x0 + recorte.shape[1]]
                np.save(pasta / f"{nome}.npy", mapa)
                camada = recorte.copy()
                camada[mapa >= .5] = (80, 230, 90)
                salvar_imagem(pasta / f"{nome}.jpg",
                              cv2.addWeighted(recorte, .55, camada, .45, 0))
                registro = {
                    "caso": caso["id"], "prompt": texto,
                    "presenca_conceito": float(previsao.presence_logits.sigmoid().item()),
                    "area_segmentada_pct": float((mapa >= .5).mean() * 100),
                    "probabilidade_semantica_media": float(mapa.mean()),
                    "tempo_visao_s": round(tempo_visao, 3),
                    "tempo_prompt_s": round(perf_counter() - inicio, 3),
                }
                resultados.append(registro)
                (args.saida / "resultados.json").write_text(
                    json.dumps(resultados, ensure_ascii=False, indent=2) + "\n"
                )
                print(json.dumps(registro, ensure_ascii=False), flush=True)
                del previsao, logits
            del visao


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--referencias", type=Path,
                        default=PASTA_MODELO / "referencias-concentracao-cam7.json")
    parser.add_argument("--saida", type=Path,
                        default=PASTA_MODELO / "outputs/revisao-referencias-sam3-cam7")
    parser.add_argument("--caso", action="append", help="ID do caso a revisar; pode ser repetido.")
    parser.add_argument("--prompt", action="append", help="Texto a comparar; pode ser repetido.")
    args = parser.parse_args()
    try:
        executar(args)
    except (OSError, ValueError, RuntimeError) as erro:
        parser.exit(1, f"Revisão interrompida: {erro}\n")


if __name__ == "__main__":
    main()
