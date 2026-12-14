"""Compara conceitos e exemplos visuais fixos, sem treinar os pesos do SAM 3."""

import argparse
import csv
import hashlib
import json
from pathlib import Path
from time import perf_counter

import cv2
import numpy as np

from .comparar_sam3 import MODELO, carregar_quadro, pico_ram_mib
from .explorar_grupos import (
    LIMIAR_EXPLORATORIO,
    mascara_area_util,
    salvar_focos,
    salvar_mapa,
)
from .preparar import PASTA_MODELO


def caixa_pixels(coordenadas, dimensoes):
    altura, largura = dimensoes
    coords = np.asarray(coordenadas, dtype=float)
    if coords.shape != (4,) or not np.isfinite(coords).all():
        raise ValueError("Uma caixa precisa de quatro coordenadas finitas.")
    if np.any((coords < 0) | (coords > 1)):
        raise ValueError("As coordenadas das caixas precisam estar entre 0 e 1.")
    x1, y1, x2, y2 = np.rint(coords * [largura, altura, largura, altura]).astype(int)
    if x1 >= x2 or y1 >= y2:
        raise ValueError("A caixa precisa ter largura e altura positivas.")
    return [int(x1), int(y1), int(x2), int(y2)]


def montar_apoio(imagens, config):
    largura, altura = config["resolucao"]
    h_apoio, intervalo = config["altura_apoio"], config["intervalo"]
    apoio = np.full((h_apoio + intervalo, largura, 3), 127, dtype=np.uint8)
    caixas = []
    for i, ref in enumerate(config["referencias"]):
        quadro = imagens[ref["imagem"]]
        x1, y1, x2, y2 = caixa_pixels(ref["caixa_xyxy_normalizada"], (altura, largura))
        recorte = quadro[y1:y2, x1:x2]
        fator = ref.get("escala", 1.0)
        if not np.isfinite(fator) or fator <= 0:
            raise ValueError("A escala do exemplo visual precisa ser positiva.")
        if fator != 1:
            recorte = cv2.resize(recorte, None, fx=fator, fy=fator,
                                 interpolation=cv2.INTER_CUBIC)
        h, w = recorte.shape[:2]
        centro_x = round((i + 0.5) * largura / len(config["referencias"]))
        x, y = centro_x - w // 2, (h_apoio - h) // 2
        if y < 0 or x < 0 or x + w > largura:
            raise ValueError("O recorte de referência não cabe na faixa de apoio.")
        apoio[y : y + h, x : x + w] = recorte
        caixas.append([x, y, x + w, y + h])
    return apoio, caixas


def medir_regioes(mapa, area_util, focos, regioes):
    resultado = {}
    for nome, coords in regioes.items():
        x1, y1, x2, y2 = caixa_pixels(coords, mapa.shape)
        area = area_util[y1:y2, x1:x2]
        pixels = mapa[y1:y2, x1:x2][area]
        caixas = [
            foco["caixa_xyxy"]
            for foco in focos
            if foco["caixa_xyxy"][0] < x2
            and foco["caixa_xyxy"][2] > x1
            and foco["caixa_xyxy"][1] < y2
            and foco["caixa_xyxy"][3] > y1
        ]
        resultado[nome] = {
            "caixa_inspecao_xyxy": [x1, y1, x2, y2],
            "cobertura_semantica_pct": round(float((pixels >= 0.5).mean() * 100), 2)
            if pixels.size
            else None,
            "probabilidade_media": round(float(pixels.mean()), 4) if pixels.size else None,
            "caixas_intersectantes": caixas,
        }
    return resultado


def escrever_json(caminho, dados):
    caminho.write_text(json.dumps(dados, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def painel_detalhes(saida, config, manifesto, regioes):
    imagens = manifesto["imagens"]
    variantes = config["variantes"]
    nomes = {
        "original": "esquerda",
        "sintetico-01": "esquerda",
        "sintetico-02": "central",
        "sintetico-03": "direita",
    }
    w, h, cabecalho = 360, 230, 58
    referencias_positivas = {
        ref["imagem"] for ref in config["referencias"] if ref["rotulo"] == 1
    }
    painel = np.full(
        ((len(variantes) + 1) * h + cabecalho, len(imagens) * w, 3), 255, dtype=np.uint8
    )
    for coluna, registro in enumerate(imagens):
        ident = registro["id"]
        texto = ident + (" (referencia)" if ident in referencias_positivas else "")
        cv2.putText(painel, texto, (coluna * w + 8, 24), cv2.FONT_HERSHEY_SIMPLEX,
                    0.47, (20, 20, 20), 1, cv2.LINE_AA)
        coords = np.array(regioes[nomes[ident]]) + [-0.035, -0.035, 0.035, 0.035]
        altura, largura = config["resolucao"][::-1]
        x1, y1, x2, y2 = caixa_pixels(np.clip(coords, 0, 1), (altura, largura))
        for linha, variante in enumerate([None, *variantes]):
            base = saida / ident
            arquivo = (
                base / "entrada.png" if variante is None else base / variante["id"] / "focos.jpg"
            )
            quadro = cv2.imread(str(arquivo))
            if quadro is None:
                continue
            recorte = quadro[y1:y2, x1:x2]
            escala = min((w - 12) / recorte.shape[1], (h - 32) / recorte.shape[0])
            recorte = cv2.resize(recorte, None, fx=escala, fy=escala)
            x, y = coluna * w + 6, cabecalho + linha * h + 26
            painel[y : y + recorte.shape[0], x : x + recorte.shape[1]] = recorte
            rotulo = "entrada" if variante is None else variante["id"]
            cv2.putText(painel, rotulo, (x, y - 7), cv2.FONT_HERSHEY_SIMPLEX,
                        0.47, (20, 20, 20), 1, cv2.LINE_AA)
    if not cv2.imwrite(str(saida / "comparacao-detalhes.jpg"), painel):
        raise OSError("Não foi possível salvar o painel comparativo.")


def executar(args):
    import torch
    import transformers
    from torch.nn.functional import interpolate
    from transformers import Sam3Model, Sam3Processor

    if args.saida.exists():
        raise ValueError(f"A saída {args.saida} já existe. Escolha uma pasta nova.")
    if args.dispositivo == "cuda" and not torch.cuda.is_available():
        raise ValueError("CUDA indisponível.")
    config = json.loads(args.config.read_text(encoding="utf-8"))
    if args.sem_apoio:
        config["referencias"] = []
        config["altura_apoio"] = 0
        config["intervalo"] = 0
        config["variantes"] = [v for v in config["variantes"] if not v["referencias"]]
    if args.variante:
        disponiveis = {v["id"] for v in config["variantes"]}
        if set(args.variante) - disponiveis:
            raise ValueError(f"Variantes disponíveis nesta configuração: {sorted(disponiveis)}")
        config["variantes"] = [v for v in config["variantes"] if v["id"] in args.variante]
    manifesto = json.loads(args.manifesto.read_text(encoding="utf-8"))
    entrada = Path(manifesto["entrada"])
    # carregar_quadro valida o SHA-256 antes de decodificar cada arquivo.
    imagens = {
        r["id"]: cv2.resize(
            carregar_quadro(entrada / "manifesto.json", r), tuple(config["resolucao"])
        )
        for r in manifesto["imagens"]
    }
    apoio, caixas = montar_apoio(imagens, config)
    deslocamento = apoio.shape[0]
    altura, largura = imagens[manifesto["imagens"][0]["id"]].shape[:2]
    area_util = mascara_area_util((altura, largura))
    args.saida.mkdir(parents=True)
    experimento = {
        "modelo": MODELO,
        "configuracao": config,
        "manifesto_origem": manifesto,
        "config_sha256": hashlib.sha256(args.config.read_bytes()).hexdigest(),
        "faixas_sha256": hashlib.sha256((PASTA_MODELO / "cam7.json").read_bytes()).hexdigest(),
        "dispositivo": args.dispositivo,
        "threads": args.threads,
        "sem_apoio": args.sem_apoio,
        "variantes_solicitadas": args.variante,
        "torch": torch.__version__,
        "transformers": transformers.__version__,
        "limiar_semantico": 0.5,
        "limiar_ocupacao": LIMIAR_EXPLORATORIO,
        "preservar_separacao": False,
        "caixas_apoio_xyxy": caixas,
        "deslocamento_quadro_y": deslocamento,
        "observacoes": [
            "As caixas de prompt ficam apenas na faixa de apoio, nunca na imagem consultada.",
            "Todas as variantes recebem a mesma composição de entrada.",
            "A faixa de apoio, quando usada, muda a entrada em relação ao experimento anterior.",
            "As imagens que fornecem referências não são testes independentes dessas referências.",
            "As regiões de inspeção são aproximadas; cobertura não é acurácia ou recall.",
            "A ocupação é calculada sobre o conceito de cada variante, com parâmetros fixos.",
            "A ausência de amontoamento no original foi informada, não anotada por especialista.",
        ],
        "fontes": [
            "https://huggingface.co/docs/transformers/model_doc/sam3",
            "https://arxiv.org/abs/2604.05433",
        ],
    }
    escrever_json(args.saida / "experimento.json", experimento)
    for ident, quadro in imagens.items():
        pasta = args.saida / ident
        pasta.mkdir()
        cv2.imwrite(str(pasta / "entrada.png"), quadro)
        cv2.imwrite(str(pasta / "composicao.png"), np.concatenate([apoio, quadro]))

    torch.set_num_threads(args.threads)
    cache = PASTA_MODELO / "outputs" / "cache-hf"
    print(f"Carregando {MODELO} em {args.dispositivo}...", flush=True)
    processor = Sam3Processor.from_pretrained(MODELO, cache_dir=cache, local_files_only=True)
    modelo = Sam3Model.from_pretrained(MODELO, cache_dir=cache, local_files_only=True)
    modelo = modelo.to(args.dispositivo).eval()
    resultados = []
    with torch.inference_mode():
        for ident, quadro in imagens.items():
            composicao = np.concatenate([apoio, quadro])
            inputs = processor(
                images=cv2.cvtColor(composicao, cv2.COLOR_BGR2RGB), return_tensors="pt"
            )
            inicio = perf_counter()
            print(f"{ident}: codificando imagem...", flush=True)
            visao = modelo.get_vision_features(
                pixel_values=inputs.pixel_values.to(args.dispositivo)
            )
            if args.dispositivo == "cuda":
                torch.cuda.synchronize()
            tempo_visao = round(perf_counter() - inicio, 3)
            for variante in config["variantes"]:
                indices = variante["referencias"]
                kwargs = {"text": variante["texto"], "return_tensors": "pt"}
                if indices:
                    kwargs.update(
                        original_sizes=[composicao.shape[:2]],
                        input_boxes=[[caixas[i] for i in indices]],
                        input_boxes_labels=[[config["referencias"][i]["rotulo"] for i in indices]],
                    )
                prompts = processor(**kwargs).to(args.dispositivo)
                # original_sizes serve ao processor; não é um argumento do modelo.
                prompts.pop("original_sizes", None)
                inicio = perf_counter()
                previsao = modelo(vision_embeds=visao, **prompts)
                logits = interpolate(
                    previsao.semantic_seg,
                    size=composicao.shape[:2],
                    mode="bilinear",
                    align_corners=False,
                )
                mapa = logits[0, 0, deslocamento:].sigmoid().float().cpu().numpy()
                tempo_prompt = round(perf_counter() - inicio, 3)
                pasta = args.saida / ident / variante["id"]
                pasta.mkdir()
                pixels = salvar_mapa(pasta, "conceito", quadro, mapa, area_util)
                salvar_focos(pasta, quadro, mapa, area_util, preservar_separacao=False)
                focos = json.loads((pasta / "focos.json").read_text())["focos"]
                registro = {
                    "imagem": ident,
                    "variante": variante["id"],
                    "tempo_visao_s": tempo_visao,
                    "tempo_prompt_s": tempo_prompt,
                    "total_caixas": len(focos),
                    "cobertura_area_util_pct": round(pixels / int(area_util.sum()) * 100, 2),
                    "regioes": medir_regioes(
                        mapa, area_util, focos,
                        manifesto["regioes_editadas_aproximadas_xyxy_normalizado"],
                    ),
                    "pico_ram_mib": pico_ram_mib(),
                }
                resultados.append(registro)
                escrever_json(args.saida / "resultados.json", resultados)
                print(
                    f"{ident}/{variante['id']}: {len(focos)} caixas; "
                    f"{registro['cobertura_area_util_pct']}% da área útil; "
                    f"{tempo_prompt:.1f}s", flush=True,
                )
                del previsao, logits, prompts
            del visao

    campos = [
        "imagem", "variante", "regiao", "cobertura_semantica_pct",
        "probabilidade_media", "caixas_intersectantes", "total_caixas",
    ]
    with (args.saida / "comparacao.csv").open("w", encoding="utf-8", newline="") as arquivo:
        escritor = csv.DictWriter(arquivo, fieldnames=campos)
        escritor.writeheader()
        for registro in resultados:
            for regiao, medidas in registro["regioes"].items():
                escritor.writerow({
                    "imagem": registro["imagem"], "variante": registro["variante"],
                    "regiao": regiao, "cobertura_semantica_pct": medidas["cobertura_semantica_pct"],
                    "probabilidade_media": medidas["probabilidade_media"],
                    "caixas_intersectantes": len(medidas["caixas_intersectantes"]),
                    "total_caixas": registro["total_caixas"],
                })
    painel_detalhes(
        args.saida, config, manifesto,
        manifesto["regioes_editadas_aproximadas_xyxy_normalizado"],
    )
    print(f"Comparação salva em {args.saida}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--manifesto", type=Path,
        default=PASTA_MODELO / "outputs/comparacao-sinteticos-cam7/experimento.json",
    )
    parser.add_argument("--config", type=Path, default=PASTA_MODELO / "conceitos-cam7.json")
    parser.add_argument("--saida", type=Path, default=PASTA_MODELO / "outputs/conceitos-cam7")
    parser.add_argument("--dispositivo", choices=("cpu", "cuda"), default="cpu")
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--sem-apoio", action="store_true",
                        help="Testa apenas textos, sem acrescentar recortes de referência.")
    parser.add_argument("--variante", action="append",
                        help="ID da variante a executar; pode ser repetido.")
    args = parser.parse_args()
    if args.threads < 1:
        parser.error("O número de threads precisa ser positivo.")
    try:
        executar(args)
    except (KeyError, IndexError, OSError, ValueError, RuntimeError) as erro:
        parser.exit(1, f"Comparação interrompida: {erro}\n")


if __name__ == "__main__":
    main()
