"""Separa os efeitos da segmentação e da concentração em dois recortes da CAM 7."""

import argparse
import hashlib
import json
from pathlib import Path
from time import perf_counter

import cv2
import numpy as np

from .comparar_sam3 import MODELO, pico_ram_mib
from .explorar_grupos import (
    CONCEITOS,
    JANELAS,
    LIMIAR_EXPLORATORIO,
    extrair_focos,
    mascara_area_util,
    salvar_focos,
)
from .preparar import PASTA_MODELO

CASOS = (
    {"id": "normal", "imagem": "original", "caixa_xyxy": [140, 428, 780, 812]},
    {"id": "sintetico", "imagem": "sintetico-02", "caixa_xyxy": [685, 408, 1325, 792]},
)


def escrever_json(caminho, dados):
    caminho.write_text(json.dumps(dados, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def salvar_imagem(caminho, quadro):
    if not cv2.imwrite(str(caminho), quadro):
        raise OSError(f"Não foi possível salvar {caminho}.")


def preparar_recorte(quadro, caixa):
    x1, y1, x2, y2 = caixa
    if not 0 <= x1 < x2 <= quadro.shape[1] or not 0 <= y1 < y2 <= quadro.shape[0]:
        raise ValueError("O recorte precisa estar contido na imagem.")
    recorte = quadro[y1:y2, x1:x2].copy()
    h, w = recorte.shape[:2]
    lado = max(h, w)
    cima, esquerda = (lado - h) // 2, (lado - w) // 2
    entrada = np.full((lado, lado, 3), 127, dtype=np.uint8)
    entrada[cima : cima + h, esquerda : esquerda + w] = recorte
    return recorte, entrada, (esquerda, cima)


def diagnosticar(saida, quadro, mapa, caixa, *, preservar_separacao=False):
    """Reutiliza o pós-processamento anterior nas coordenadas do quadro completo."""
    saida.mkdir()
    x1, y1, x2, y2 = caixa
    recorte = quadro[y1:y2, x1:x2]
    area = mascara_area_util(quadro.shape[:2])
    ocupacao = (mapa >= 0.5) & area
    concentracao, rotulos_focos, _ = extrair_focos(
        mapa, area, preservar_separacao=preservar_separacao
    )
    candidatos = rotulos_focos > 0
    salvar_focos(saida, quadro, mapa, area, preservar_separacao=preservar_separacao)
    focos = json.loads((saida / "focos.json").read_text())["focos"]
    _, componentes, stats, _ = cv2.connectedComponentsWithStats(ocupacao.astype(np.uint8))
    # Ignora focos que não chegam a tocar o recorte inspecionado.
    focos = [f for f in focos if f["caixa_xyxy"][0] < x2 and f["caixa_xyxy"][2] > x1
             and f["caixa_xyxy"][1] < y2 and f["caixa_xyxy"][3] > y1]
    detalhes = []
    for foco in focos:
        indice = foco["id"]
        pixels = rotulos_focos[y1:y2, x1:x2] == indice
        partes = np.unique(componentes[y1:y2, x1:x2][pixels])
        detalhes.append({
            **foco,
            "componentes_semanticos_intersectados": int(np.count_nonzero(partes)),
            "pixels_sem_aves_pct": round(
                float((~ocupacao[y1:y2, x1:x2][pixels]).mean() * 100), 2
            ),
        })
    mascara = ocupacao[y1:y2, x1:x2]
    local_rotulos = componentes[y1:y2, x1:x2]
    contagens = np.bincount(local_rotulos[mascara], minlength=len(stats))[1:]
    total = int(mascara.sum())
    raio = max(2 * round(j * quadro.shape[0] / 2) + 1 for j in JANELAS) // 2
    interior = np.zeros_like(mascara)
    interior[raio:-raio, raio:-raio] = True
    interno = interior & area[y1:y2, x1:x2]
    resultado = {
        "caixa_inspecao_xyxy": caixa,
        "preservar_separacao": preservar_separacao,
        "cobertura_semantica_pct": round(float(mascara.mean() * 100), 2),
        "maior_componente_pct_dos_pixels_segmentados": round(
            float(contagens.max() / total * 100), 2
        ) if total else 0.0,
        "total_caixas_intersectantes": len(focos),
        "focos": detalhes,
        "margem_conservadora_para_bordas_px": raio,
        "concentracao_media_interior": round(
            float(concentracao[y1:y2, x1:x2][interno].mean()), 4
        ) if interno.any() else None,
    }
    camada = recorte.copy()
    camada[mascara] = (80, 230, 90)
    previa = cv2.addWeighted(recorte, 0.55, camada, 0.45, 0)
    caixas = recorte.copy()
    for foco in focos:
        a, b, c, d = foco["caixa_xyxy"]
        cv2.rectangle(caixas, (a - x1, b - y1), (c - x1 - 1, d - y1 - 1),
                      (0, 220, 255), 2, cv2.LINE_AA)
    calor = cv2.applyColorMap(
        np.rint(concentracao[y1:y2, x1:x2] * 255).astype(np.uint8), cv2.COLORMAP_TURBO
    )
    salvar_imagem(saida / "entrada.jpg", recorte)
    salvar_imagem(saida / "mascara.jpg", previa)
    salvar_imagem(saida / "mascara-binaria.png", mascara.astype(np.uint8) * 255)
    salvar_imagem(saida / "concentracao.jpg", calor)
    salvar_imagem(saida / "candidatos.png", candidatos[y1:y2, x1:x2].astype(np.uint8) * 255)
    salvar_imagem(saida / "caixas.jpg", caixas)
    np.save(saida / "concentracao.npy", concentracao[y1:y2, x1:x2])
    escrever_json(saida / "diagnostico.json", resultado)
    return resultado


def montar_painel(saida, modo):
    largura, altura = 400, 300
    painel = np.full((len(CASOS) * altura, largura * 4, 3), 255, dtype=np.uint8)
    etapas = (("entrada", "Entrada"), ("mascara", "Mascara SAM"),
              ("concentracao", "Concentracao: azul baixa / vermelho alta"),
              ("caixas", "Caixas atuais"))
    for linha, caso in enumerate(CASOS):
        pasta = saida / caso["id"] / modo
        for coluna, (arquivo, titulo) in enumerate(etapas):
            imagem = cv2.imread(str(pasta / f"{arquivo}.jpg"))
            imagem = cv2.resize(imagem, (400, 240))
            x, y = coluna * largura, linha * altura
            painel[y + 52 : y + 292, x : x + 400] = imagem
            cv2.putText(painel, f"{caso['id']} | {titulo}", (x + 7, y + 25),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.42, (20, 20, 20), 1, cv2.LINE_AA)
    salvar_imagem(saida / f"comparacao-{modo}.jpg", painel)


def aplicar_ajuste(saida):
    experimento = json.loads((saida / "experimento.json").read_text())
    resultados = json.loads((saida / "resultados.json").read_text())
    if any((saida / caso["id"] / "ajuste").exists() for caso in experimento["casos"]):
        raise ValueError("O ajuste já foi aplicado nesta pasta.")
    for caso in experimento["casos"]:
        conteudo = Path(caso["arquivo"]).read_bytes()
        if hashlib.sha256(conteudo).hexdigest() != caso["sha256"]:
            raise ValueError("A imagem usada pelo diagnóstico foi alterada.")
        quadro = cv2.imdecode(np.frombuffer(conteudo, dtype=np.uint8), cv2.IMREAD_COLOR)
        if quadro is None:
            raise ValueError("Não foi possível ler a imagem do diagnóstico.")
        pasta = saida / caso["id"]
        x1, y1, x2, y2 = caso["caixa_xyxy"]
        mapa = np.zeros(quadro.shape[:2], dtype=np.float32)
        mapa[y1:y2, x1:x2] = np.load(pasta / "aves-recorte.npy")
        resultados[caso["id"]]["ajuste"] = diagnosticar(
            pasta / "ajuste", quadro, mapa, caso["caixa_xyxy"], preservar_separacao=True
        )
    experimento["ajuste"] = {
        "regra": "Agrupar médio e alto separadamente, com suporte da máscara de aves.",
        "limite": "Pode fragmentar grupos cuja segmentação esteja incompleta.",
        "estado": "experimental; não classifica sobreposição física",
    }
    escrever_json(saida / "resultados.json", resultados)
    escrever_json(saida / "experimento.json", experimento)
    montar_painel(saida, "ajuste")
    painel = np.full((600, 1200, 3), 255, dtype=np.uint8)
    for linha, caso in enumerate(CASOS):
        for coluna, (modo, titulo) in enumerate((
            (None, "Entrada"), ("recorte", "Caixas anteriores"), ("ajuste", "Caixas com ajuste")
        )):
            arquivo = "entrada.jpg" if modo is None else "caixas.jpg"
            pasta = saida / caso["id"] / (modo or "recorte")
            imagem = cv2.resize(cv2.imread(str(pasta / arquivo)), (400, 240))
            x, y = coluna * 400, linha * 300
            painel[y + 52 : y + 292, x : x + 400] = imagem
            cv2.putText(painel, f"{caso['id']} | {titulo}", (x + 7, y + 25),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.46, (20, 20, 20), 1, cv2.LINE_AA)
    salvar_imagem(saida / "antes-depois-caixas.jpg", painel)


def executar(args):
    import torch
    import transformers
    from torch.nn.functional import interpolate
    from transformers import Sam3Model, Sam3Processor

    if args.saida.exists():
        raise ValueError("Escolha uma pasta de saída nova.")
    if args.dispositivo == "cuda" and not torch.cuda.is_available():
        raise ValueError("CUDA indisponível.")
    base = PASTA_MODELO / "outputs/comparacao-sinteticos-cam7"
    manifesto = json.loads((base / "experimento.json").read_text())
    imagens, dados = {}, []
    for caso in CASOS:
        registro = next(r for r in manifesto["imagens"] if r["id"] == caso["imagem"])
        caminho = Path(manifesto["entrada"]) / registro["arquivo"]
        conteudo = caminho.read_bytes()
        if hashlib.sha256(conteudo).hexdigest() != registro["sha256"]:
            raise ValueError(f"A imagem {caminho.name} mudou desde o teste anterior.")
        quadro = cv2.imdecode(np.frombuffer(conteudo, dtype=np.uint8), cv2.IMREAD_COLOR)
        if quadro is None:
            raise ValueError(f"Não foi possível ler {caminho}.")
        imagens[caso["id"]] = quadro
        dados.append({**caso, "arquivo": str(caminho), "sha256": registro["sha256"]})
    args.saida.mkdir(parents=True)
    escrever_json(args.saida / "experimento.json", {
        "casos": dados, "modelo": MODELO, "conceitos": CONCEITOS,
        "torch": torch.__version__, "transformers": transformers.__version__,
        "dispositivo": args.dispositivo, "threads": 4,
        "limiar_semantico": 0.5, "limiar_concentracao": LIMIAR_EXPLORATORIO,
        "observacoes": [
            "O SAM recebe recortes com preenchimento cinza quadrado, preservando a proporção.",
            "As janelas de concentração mantêm escala e posição no quadro original.",
            "Fora do recorte não há previsão nova; as bordas podem afetar a concentração.",
            "Componentes são partes de máscara; não representam contagem de aves.",
            "O caso normal e o sintético estão em posições diferentes da mesma câmera.",
            "Os componentes são calculados no mapa completo disponível em cada modo.",
            "Não há verdade-terreno para precisão, recall ou validação de amontoamento físico.",
        ],
    })
    resultados = {}
    for caso in CASOS:
        pasta = args.saida / caso["id"]
        pasta.mkdir()
        quadro = imagens[caso["id"]]
        mapa = np.load(base / caso["imagem"] / "aves.npy")
        resultados[caso["id"]] = {"quadro": diagnosticar(
            pasta / "quadro", quadro, mapa, caso["caixa_xyxy"]
        )}
    torch.set_num_threads(4)
    cache = PASTA_MODELO / "outputs/cache-hf"
    processor = Sam3Processor.from_pretrained(MODELO, cache_dir=cache, local_files_only=True)
    modelo = Sam3Model.from_pretrained(MODELO, cache_dir=cache, local_files_only=True)
    modelo = modelo.to(args.dispositivo).eval()
    with torch.inference_mode():
        for caso in CASOS:
            quadro = imagens[caso["id"]]
            caixa = caso["caixa_xyxy"]
            x1, y1, x2, y2 = caixa
            recorte, entrada, (esquerda, cima) = preparar_recorte(quadro, caixa)
            pasta = args.saida / caso["id"]
            salvar_imagem(pasta / "entrada-sam.png", entrada)
            inputs = processor(images=cv2.cvtColor(entrada, cv2.COLOR_BGR2RGB),
                               return_tensors="pt")
            inicio = perf_counter()
            print(f"{caso['id']}: codificando recorte...", flush=True)
            visao = modelo.get_vision_features(
                pixel_values=inputs.pixel_values.to(args.dispositivo)
            )
            if args.dispositivo == "cuda":
                torch.cuda.synchronize()
            tempos = {"visao_s": round(perf_counter() - inicio, 3)}
            for nome, texto in CONCEITOS.items():
                inicio = perf_counter()
                prompts = processor(text=texto, return_tensors="pt").to(args.dispositivo)
                previsao = modelo(vision_embeds=visao, **prompts)
                logits = interpolate(previsao.semantic_seg, size=entrada.shape[:2],
                                     mode="bilinear", align_corners=False)
                mapa = logits[0, 0].sigmoid().float().cpu().numpy()
                mapa = mapa[cima : cima + recorte.shape[0], esquerda : esquerda + recorte.shape[1]]
                np.save(pasta / f"{nome}-recorte.npy", mapa)
                tempos[nome + "_s"] = round(perf_counter() - inicio, 3)
                if nome == "aves":
                    completo = np.zeros(quadro.shape[:2], dtype=np.float32)
                    completo[y1:y2, x1:x2] = mapa
                    resultados[caso["id"]]["recorte"] = diagnosticar(
                        pasta / "recorte", quadro, completo, caixa
                    )
                print(f"{caso['id']}/{texto}: mapa salvo.", flush=True)
                del previsao, logits
            resultados[caso["id"]]["tempos"] = tempos
            escrever_json(args.saida / "resultados.json", resultados)
            del visao
    escrever_json(args.saida / "execucao.json", {"pico_ram_mib": pico_ram_mib()})
    for modo in ("quadro", "recorte"):
        montar_painel(args.saida, modo)
    aplicar_ajuste(args.saida)
    print(f"Diagnóstico salvo em {args.saida}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--saida", type=Path,
                        default=PASTA_MODELO / "outputs/diagnostico-focos-cam7")
    parser.add_argument("--dispositivo", choices=("cpu", "cuda"), default="cpu")
    parser.add_argument(
        "--aplicar-ajuste", action="store_true",
        help="Compara o ajuste nos mapas já salvos, sem executar o SAM novamente.",
    )
    args = parser.parse_args()
    try:
        if args.aplicar_ajuste:
            aplicar_ajuste(args.saida)
        else:
            executar(args)
    except (OSError, ValueError, RuntimeError) as erro:
        parser.exit(1, f"Diagnóstico interrompido: {erro}\n")


if __name__ == "__main__":
    main()
