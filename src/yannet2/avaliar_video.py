"""Avalia consistência temporal em amostras do vídeo, sem medir acurácia."""

import argparse
import hashlib
import json
import math
from pathlib import Path
from time import perf_counter

import cv2
import numpy as np
from PIL import Image

from .avaliar_caixas import iou
from .concentracao import resumir_faixas
from .explorar_grupos import mascara_area_util
from .preparar import PASTA_MODELO
from .refinar_atividade import CONFIG_ATIVIDADE, escala_local, selecionar
from .selecionar_nucleos import desenhar_nucleos

RAIZ = PASTA_MODELO.parents[1]


def escrever(path, dados):
    temporario = path.with_suffix(path.suffix + ".tmp")
    temporario.write_text(json.dumps(dados, ensure_ascii=False, indent=2, allow_nan=False) + "\n")
    temporario.replace(path)


def sha(path):
    with path.open("rb") as arquivo:
        return hashlib.file_digest(arquivo, "sha256").hexdigest()


def assinatura_detector():
    arquivos = ["refinar_atividade.py", "delimitar_grupos.py", "explorar_grupos.py",
                "concentracao.py", "preparar.py", "cam7.json"]
    return {nome: sha(PASTA_MODELO / nome) for nome in arquivos}


def plano_amostras(ancoras, raio, passo, contexto):
    if (not ancoras or not all(math.isfinite(a) for a in ancoras)
            or not math.isfinite(raio) or raio <= 0 or not math.isfinite(passo) or passo <= 0
            or not math.isfinite(contexto) or contexto <= 0):
        raise ValueError("Plano de amostragem inválido.")
    n = round(2 * raio / passo)
    if n < 2 or not math.isclose(n * passo, 2 * raio):
        raise ValueError("O passo precisa dividir a janela em ao menos dois intervalos.")
    ancoras = sorted(set(ancoras))
    if any(a - raio < contexto / 2 for a in ancoras):
        raise ValueError("O início da janela precisa conter todo o contexto temporal.")
    if any(b - a <= 2 * raio for a, b in zip(ancoras, ancoras[1:])):
        raise ValueError("As janelas de avaliação devem ser separadas.")
    return [{"id": f"j{a:g}-t{t:.3f}", "janela_s": a, "alvo_s": float(t)}
            for a in ancoras for t in np.linspace(a - raio, a + raio, n + 1)]


def iterar_eventos(captura, eventos):
    """Entrega o primeiro quadro com PTS >= alvo; nunca calcula índice por FPS."""
    eventos = sorted(eventos, key=lambda e: e[0])
    if any(not math.isfinite(t) or t < 0 for t, _ in eventos):
        raise ValueError("Alvos precisam ser finitos e não negativos.")
    k, anterior = 0, -1.0
    while k < len(eventos) and captura.grab():
        t = captura.get(cv2.CAP_PROP_POS_MSEC) / 1000
        if not math.isfinite(t) or t < anterior or t < 0:
            raise ValueError("O vídeo não fornece timestamps monotônicos válidos.")
        anterior = t
        pedidos = []
        while k < len(eventos) and eventos[k][0] <= t:
            pedidos.append(eventos[k][1])
            k += 1
        if pedidos:
            ok, quadro = captura.retrieve()
            if not ok:
                raise ValueError("Falha ao recuperar um quadro solicitado.")
            yield t, quadro, pedidos
    if k != len(eventos):
        raise ValueError(f"Vídeo terminou antes do alvo {eventos[k][0]:g}s.")


def preparar(args, config):
    if args.saida.exists():
        raise ValueError("Escolha uma pasta nova ou use --retomar.")
    contexto = config["contexto"]
    plano = plano_amostras(args.ancoras, args.raio, args.passo, contexto["duracao_s"])
    args.saida.mkdir(parents=True)
    manifesto = {
        "estado": "preparando_amostras", "video": str(args.video.resolve()),
        "video_sha256": sha(args.video), "configuracao": config,
        "config_sha256": sha(args.config), "alto": "nao_calibrado",
        "assinatura_detector": assinatura_detector(),
        "raio_janela_s": args.raio, "passo_s": args.passo, "amostras": plano,
        "panorama": [], "validacao_independente": False,
        "escopo": "Janelas amostradas; o restante do vídeo tem somente panorama visual sem inferência.",
    }
    escrever(args.saida / "manifesto.json", manifesto)
    eventos, contextos = [], {}
    for amostra in plano:
        pasta = args.saida / amostra["id"]
        pasta.mkdir()
        amostra["pasta"] = amostra["id"]
        eventos.append((amostra["alvo_s"], ("quadro", amostra["id"])))
        alvos = np.linspace(amostra["alvo_s"] - contexto["duracao_s"] / 2,
                            amostra["alvo_s"] + contexto["duracao_s"] / 2,
                            contexto["amostras"])
        contextos[amostra["id"]] = []
        for t in alvos:
            eventos.append((float(t), ("contexto", amostra["id"])))
    for t in [6, 60, 180, 300, 540, 660, 780, 900]:
        eventos.append((float(t), ("panorama", t)))
    por_id = {a["id"]: a for a in plano}
    captura = cv2.VideoCapture(str(args.video))
    try:
        if not captura.isOpened():
            raise ValueError("Não foi possível abrir o vídeo.")
        for t, quadro, pedidos in iterar_eventos(captura, eventos):
            cinza = None
            for tipo, ident in pedidos:
                if tipo == "contexto":
                    if cinza is None:
                        cinza = cv2.GaussianBlur(cv2.cvtColor(quadro, cv2.COLOR_BGR2GRAY), (5, 5), 0)
                    contextos[ident].append((t, cinza))
                elif tipo == "quadro":
                    pasta = args.saida / ident
                    if not cv2.imwrite(str(pasta / "quadro.png"), quadro):
                        raise OSError("Falha ao salvar quadro.")
                    por_id[ident].update(pts_s=t, foto_sha256=sha(pasta / "quadro.png"))
                else:
                    nome = f"panorama-{ident:g}s.jpg"
                    mini = cv2.resize(quadro, (640, 296), interpolation=cv2.INTER_AREA)
                    cv2.putText(mini, f'{ident:g}s - SEM INFERENCIA', (8, 24),
                                cv2.FONT_HERSHEY_SIMPLEX, .55, (0, 220, 255), 2)
                    if not cv2.imwrite(str(args.saida / nome), mini):
                        raise OSError("Falha ao salvar panorama.")
                    manifesto["panorama"].append({"alvo_s": ident, "pts_s": t, "arquivo": nome})
    finally:
        captura.release()
    for amostra in plano:
        valores = contextos.pop(amostra["id"])
        if len(valores) != contexto["amostras"]:
            raise ValueError("Contexto temporal incompleto.")
        dados = np.stack([q for _, q in valores]).astype(np.float32)
        mediana = np.median(dados, axis=0)
        variacao = np.mean(np.abs(dados - mediana), axis=0)
        pasta = args.saida / amostra["pasta"]
        np.save(pasta / "variacao.npy", variacao)
        amostra.update(contexto_pts_s=[t for t, _ in valores],
                       variacao_sha256=sha(pasta / "variacao.npy"))
        del dados, mediana, variacao, valores
    manifesto["estado"] = "amostras_preparadas"
    escrever(args.saida / "manifesto.json", manifesto)
    panorama = [cv2.imread(str(args.saida / p["arquivo"])) for p in manifesto["panorama"]]
    if panorama:
        linhas = [np.hstack(panorama[i:i + 2]) for i in range(0, len(panorama), 2)]
        cv2.imwrite(str(args.saida / "panorama-sem-inferencia.jpg"), np.vstack(linhas))
    print(f'{len(plano)} quadros e contextos extraídos por PTS.', flush=True)
    return manifesto


def _cache_revisado():
    caminho = PASTA_MODELO / "referencias-concentracao-cam7.json"
    refs = json.loads(caminho.read_text())
    retorno = []
    for q in refs["resumo_revisao_visual_atividade_v1"]["quadros"]:
        resultado = PASTA_MODELO / q["arquivo_resultado"]
        if sha(resultado) != q["resultado_sha256"]:
            raise ValueError("Um resultado revisado foi alterado.")
        d = json.loads(resultado.read_text())
        foto, mapa = RAIZ / d["foto"], RAIZ / d["mapa_aves"]
        if sha(foto) != d["foto_sha256"] or sha(mapa) != d["mapa_sha256"]:
            raise ValueError("Uma entrada revisada foi alterada.")
        retorno.append((q["segundo"], d, foto, mapa))
    return retorno


def inferir(args, manifesto):
    modelo = processor = None
    config = manifesto["configuracao"]
    cache = _cache_revisado()
    inicio_total = perf_counter()
    novas = 0
    completo = True
    for indice, amostra in enumerate(manifesto["amostras"], 1):
        pasta = args.saida / amostra["pasta"]
        resultado = pasta / "focos.json"
        if sha(pasta / "quadro.png") != amostra["foto_sha256"] or \
                sha(pasta / "variacao.npy") != amostra["variacao_sha256"]:
            raise ValueError("Uma amostra preparada foi alterada.")
        if resultado.exists():
            d = json.loads(resultado.read_text())
            if (d["config_sha256"] != manifesto["config_sha256"]
                    or d["foto_sha256"] != amostra["foto_sha256"]
                    or d["variacao_sha256"] != amostra["variacao_sha256"]
                    or sha(pasta / "aves.npy") != d["mapa_sha256"]):
                raise ValueError("Checkpoint incompatível com as entradas atuais.")
            continue
        quadro = cv2.imread(str(pasta / "quadro.png"))
        mapa, origem_cache = None, None
        for segundo, d, foto, arquivo_mapa in cache:
            if (math.isclose(amostra["alvo_s"], segundo) and d["configuracao"] == config
                    and np.array_equal(quadro, cv2.imread(str(foto)))):
                mapa = np.load(arquivo_mapa, allow_pickle=False)
                origem_cache = str(arquivo_mapa)
                break
        inicio = perf_counter()
        if mapa is None:
            if args.limite_novas_inferencias is not None and novas >= args.limite_novas_inferencias:
                completo = False
                break
            import torch
            from torch.nn.functional import interpolate
            from transformers import Sam3Model, Sam3Processor

            if modelo is None:
                torch.set_num_threads(4)
                hf = PASTA_MODELO / "outputs/cache-hf"
                print('Carregando SAM 3 local na CPU...', flush=True)
                processor = Sam3Processor.from_pretrained('facebook/sam3', cache_dir=hf, local_files_only=True)
                modelo = Sam3Model.from_pretrained('facebook/sam3', cache_dir=hf, local_files_only=True).eval()
            print(f'[{indice}/{len(manifesto["amostras"])}] Inferindo {amostra["alvo_s"]:g}s...', flush=True)
            inputs = processor(images=cv2.cvtColor(quadro, cv2.COLOR_BGR2RGB),
                               text="chicks", return_tensors="pt")
            with torch.inference_mode():
                previsao = modelo(**inputs)
                logits = interpolate(previsao.semantic_seg, size=quadro.shape[:2],
                                     mode="bilinear", align_corners=False)
                mapa = logits[0, 0].sigmoid().float().cpu().numpy()
            del inputs, previsao, logits
            novas += 1
        area = mascara_area_util(mapa.shape)
        mapa = np.where(area, mapa, 0)
        np.save(pasta / "aves.npy", mapa)
        variacao = np.load(pasta / "variacao.npy", allow_pickle=False)
        rotulos, focos = selecionar(mapa, area, variacao, config)
        np.save(pasta / "regioes.npy", rotulos)
        previa = desenhar_nucleos(quadro, focos)
        texto = f'AMOSTRA {amostra["pts_s"]:.3f}s | ALTO NAO CALIBRADO'
        cv2.rectangle(previa, (0, 0), (quadro.shape[1], 37), (20, 20, 20), -1)
        cv2.putText(previa, texto, (10, 25), cv2.FONT_HERSHEY_SIMPLEX, .65, (255, 255, 255), 1)
        if not cv2.imwrite(str(pasta / "focos.jpg"), previa):
            raise OSError("Falha ao salvar prévia.")
        faixas = resumir_faixas(focos)
        for valores in faixas.values():
            valores["alto"] = None
        d = {**amostra, "focos": focos, "config_sha256": manifesto["config_sha256"],
             "mapa_sha256": sha(pasta / "aves.npy"), "mapa_cache": origem_cache,
             "resumo_por_faixa": faixas, "alto": "nao_calibrado",
             "fracao_area_util_marcada": float((rotulos > 0).sum() / area.sum()),
             "tempo_inferencia_posprocessamento_s": round(perf_counter() - inicio, 3)}
        escrever(resultado, d)
        print(f'[{indice}/{len(manifesto["amostras"])}] {amostra["alvo_s"]:g}s: {len(focos)} focos; '
              f'{d["tempo_inferencia_posprocessamento_s"]:.1f}s; cache={origem_cache is not None}', flush=True)
    manifesto["estado"] = "inferencia_concluida" if completo else "inferencia_parcial"
    duracao = round(perf_counter() - inicio_total, 3)
    manifesto.setdefault("tempos_execucoes_inferencia_s", []).append(duracao)
    manifesto["tempo_etapa_inferencia_s"] = sum(manifesto["tempos_execucoes_inferencia_s"])
    escrever(args.saida / "manifesto.json", manifesto)
    return completo


def associar(anteriores, atuais, limiar=.2):
    """Associação geométrica um a um; não representa identidade física do grupo."""
    if not 0 < limiar <= 1 or len(anteriores) > 15:
        raise ValueError("Limiar inválido ou excesso de propostas para associação exata.")
    estados = {0: (0, 0.0, [])}
    for j, foco in enumerate(atuais):
        proximos = dict(estados)
        for mascara, (n, soma, pares) in estados.items():
            for i, anterior in enumerate(anteriores):
                score = iou(anterior["caixa_xyxy"], foco["caixa_xyxy"])
                if mascara & (1 << i) or score < limiar:
                    continue
                nova = mascara | (1 << i)
                valor = (n + 1, soma + score, pares + [(i, j, score)])
                if nova not in proximos or valor[:2] > proximos[nova][:2]:
                    proximos[nova] = valor
        estados = proximos
    return max(estados.values(), key=lambda v: v[:2])[2]


def analisar_janela(amostras, altura, limiar=.2):
    if not amostras or any(b["pts_s"] <= a["pts_s"] for a, b in zip(amostras, amostras[1:])):
        raise ValueError("Amostras devem ter timestamps estritamente crescentes.")
    transicoes, trajetorias = [], {}
    ids = list(range(1, len(amostras[0]["focos"]) + 1))
    proximo = len(ids) + 1
    historia = {}
    for ident in ids:
        trajetorias[ident] = [0]
        historia[ident] = [{"pts_s": amostras[0]["pts_s"],
                            "id_foco_local": amostras[0]["focos"][ident - 1]["id"]}]
    for k, (a, b) in enumerate(zip(amostras, amostras[1:]), 1):
        pares = associar(a["focos"], b["focos"], limiar)
        usados_a = {i for i, _, _ in pares}
        usados_b = {j for _, j, _ in pares}
        novos_ids = [None] * len(b["focos"])
        medidas = []
        for i, j, score in pares:
            ident = ids[i]
            novos_ids[j] = ident
            trajetorias[ident].append(k)
            historia[ident].append({"pts_s": b["pts_s"], "id_foco_local": b["focos"][j]["id"]})
            c1, c2 = a["focos"][i]["caixa_xyxy"], b["focos"][j]["caixa_xyxy"]
            centro1 = np.array([(c1[0] + c1[2]) / 2, (c1[1] + c1[3]) / 2])
            centro2 = np.array([(c2[0] + c2[2]) / 2, (c2[1] + c2[3]) / 2])
            deslocamento = float(np.linalg.norm(centro2 - centro1))
            escala = escala_local(altura, float((centro1[1] + centro2[1]) / 2))
            area = lambda c: (c[2] - c[0]) * (c[3] - c[1])
            razao = area(c2) / area(c1)
            refinado_antes = a["focos"][i].get("refinamento_atividade", {}).get("aplicado", False)
            refinado_agora = b["focos"][j].get("refinamento_atividade", {}).get("aplicado", False)
            medidas.append({"id_associacao": ident, "id_anterior": a["focos"][i]["id"],
                            "id_atual": b["focos"][j]["id"], "iou": score,
                            "deslocamento_px": deslocamento, "deslocamento_janelas": deslocamento / escala,
                            "razao_area_caixa": razao,
                            "refinamento_alternou": refinado_antes != refinado_agora,
                            "sinal_revisao": score < .5 or deslocamento / escala > .5 or not 2/3 <= razao <= 1.5})
        for j in range(len(b["focos"])):
            if j not in usados_b:
                novos_ids[j] = proximo
                trajetorias[proximo] = [k]
                historia[proximo] = [{"pts_s": b["pts_s"], "id_foco_local": b["focos"][j]["id"]}]
                proximo += 1
        transicoes.append({"de_pts_s": a["pts_s"], "para_pts_s": b["pts_s"],
                           "associacoes": medidas,
                           "propostas_sem_correspondencia_anterior": [f["id"] for j, f in enumerate(b["focos"]) if j not in usados_b],
                           "propostas_sem_correspondencia_seguinte": [f["id"] for i, f in enumerate(a["focos"]) if i not in usados_a]})
        ids = novos_ids
    isoladas = [ident for ident, presencas in trajetorias.items()
                if len(presencas) == 1 and 0 < presencas[0] < len(amostras) - 1]
    scores = [m["iou"] for t in transicoes for m in t["associacoes"]]
    return {"contagens": [len(a["focos"]) for a in amostras], "transicoes": transicoes,
            "iou_mediana_associacoes": float(np.median(scores)) if scores else None,
            "associacoes_isoladas_internas": isoladas,
            "trajetorias_de_associacao": [{"id_associacao": ident, "amostras": h,
                                           "isolada_interna": ident in isoladas} for ident, h in historia.items()],
            "eventos_sem_correspondencia": sum(len(t["propostas_sem_correspondencia_anterior"]) +
                                                len(t["propostas_sem_correspondencia_seguinte"]) for t in transicoes),
            "sinais_revisao_geometrica": sum(m["sinal_revisao"] for t in transicoes for m in t["associacoes"]),
            "alternancias_refinamento": sum(m["refinamento_alternou"] for t in transicoes for m in t["associacoes"])}


def diagnosticar_filtro(args, manifesto, *, salvar=True):
    """Reconstitui candidatos espaciais para explicar descartes, sem alterar saídas."""
    from .delimitar_grupos import selecionar as selecionar_espacial
    from .explorar_grupos import ALTURAS, JANELAS

    config = manifesto["configuracao"]
    diagnosticos = []
    for amostra in manifesto["amostras"]:
        pasta = args.saida / amostra["pasta"]
        mapa = np.load(pasta / "aves.npy", allow_pickle=False)
        variacao = np.load(pasta / "variacao.npy", allow_pickle=False)
        resultado = json.loads((pasta / "focos.json").read_text())
        area = mascara_area_util(mapa.shape)
        rotulos, propostas = selecionar_espacial(mapa, area, variacao, config, somente_geometria=True)
        suporte = (mapa >= config["limiar_semantico"]) & area
        distancia = cv2.distanceTransform(suporte.astype(np.uint8), cv2.DIST_L2, 5)
        h, w = mapa.shape
        escala = h * np.interp(np.linspace(0, 1, h), ALTURAS, JANELAS)
        nucleos = suporte & (distancia / escala[:, None] >= config["distancia_relativa_minima"])
        _, _, stats_nucleos, _ = cv2.connectedComponentsWithStats(nucleos.astype(np.uint8))
        maior_nucleo = int(stats_nucleos[1:, cv2.CC_STAT_AREA].max()) if len(stats_nucleos) > 1 else 0
        k = max(1, round(config["fechamento_ativo_px_em_1920"] * w / 1920))
        if k % 2 == 0:
            k += 1
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))
        minimo = config["area_ativa_minima_fracao_quadro"] * h * w
        candidatos = []
        for proposta in propostas:
            nucleo = nucleos & (rotulos == proposta["id"])
            ativos = cv2.morphologyEx((nucleo & (variacao >= config["variacao_minima"])).astype(np.uint8),
                                     cv2.MORPH_CLOSE, kernel).astype(bool) & suporte
            _, _, stats, _ = cv2.connectedComponentsWithStats(ativos.astype(np.uint8))
            maior = int(stats[1:, cv2.CC_STAT_AREA].max()) if len(stats) > 1 else 0
            finais = [f for f in resultado["focos"] if f.get("proposta_espacial_inicial", f)["caixa_xyxy"]
                      == proposta["caixa_xyxy"]]
            candidatos.append({"caixa_espacial_xyxy": proposta["caixa_xyxy"],
                               "area_ativa_conexa_px": maior, "minimo_ativo_px": minimo,
                               "margem_area_ativa_px": maior - minimo,
                               "confirmado_temporalmente": maior >= minimo,
                               "reconstituicao_coerente": bool(finais) == (maior >= minimo),
                               "ids_finais_correspondentes": [f["id"] for f in finais]})
        diagnosticos.append({"alvo_s": amostra["alvo_s"], "pts_s": amostra["pts_s"],
                            "pixels_semanticos_area_util": int(suporte.sum()),
                            "maior_nucleo_espacial_px": maior_nucleo,
                            "minimo_nucleo_espacial_px": config["area_minima_fracao_quadro"] * h * w,
                            "candidatos_espaciais": len(propostas), "focos_finais": len(resultado["focos"]),
                            "candidatos_sem_confirmacao_temporal": sum(not c["confirmado_temporalmente"] for c in candidatos),
                            "candidatos": candidatos})
    if salvar:
        escrever(args.saida / "diagnostico-filtro-temporal.json", {
            "interpretacao": "Candidatos espaciais sem confirmação de atividade não são falsos negativos confirmados.",
            "amostras": diagnosticos})
    return diagnosticos


def resumir(args, manifesto):
    janelas = {}
    for amostra in manifesto["amostras"]:
        pasta = args.saida / amostra["pasta"]
        d = json.loads((pasta / "focos.json").read_text())
        janelas.setdefault(amostra["janela_s"], []).append((d, pasta))
    resumos = []
    for janela, valores in janelas.items():
        altura = cv2.imread(str(valores[0][1] / "quadro.png")).shape[0]
        resumo = analisar_janela([d for d, _ in valores], altura, args.iou_minimo)
        resumo["janela_central_s"] = janela
        resumos.append(resumo)
        imagens, miniaturas = [], []
        for d, pasta in valores:
            quadro = cv2.imread(str(pasta / "quadro.png"))
            mini = cv2.resize(quadro, (960, 444), interpolation=cv2.INTER_AREA)
            sx, sy = 960 / quadro.shape[1], 444 / quadro.shape[0]
            for foco in d["focos"]:
                x1, y1, x2, y2 = np.rint(np.array(foco["caixa_xyxy"]) * [sx, sy, sx, sy]).astype(int)
                cv2.rectangle(mini, (x1, y1), (x2 - 1, y2 - 1), (0, 200, 255), 2)
                texto = f'{foco["id"]} - MEDIO*'
                cv2.putText(mini, texto, (x1, max(16, y1 - 5)), cv2.FONT_HERSHEY_SIMPLEX,
                            .5, (0, 0, 0), 3, cv2.LINE_AA)
                cv2.putText(mini, texto, (x1, max(16, y1 - 5)), cv2.FONT_HERSHEY_SIMPLEX,
                            .5, (0, 200, 255), 1, cv2.LINE_AA)
            cv2.rectangle(mini, (0, 0), (960, 30), (20, 20, 20), -1)
            cv2.putText(mini, f'AMOSTRA {d["pts_s"]:.3f}s | ALTO NAO CALIBRADO', (10, 22),
                        cv2.FONT_HERSHEY_SIMPLEX, .55, (255, 255, 255), 1, cv2.LINE_AA)
            footer = np.full((28, 960, 3), 20, dtype=np.uint8)
            cv2.putText(footer, 'PREVIA DE AMOSTRAS | IDs LOCAIS | NAO ANALISA TODOS OS QUADROS',
                        (10, 20), cv2.FONT_HERSHEY_SIMPLEX, .47, (255, 255, 255), 1)
            mini = np.vstack([mini, footer])
            imagens.append(Image.fromarray(cv2.cvtColor(mini, cv2.COLOR_BGR2RGB)))
            miniaturas.append(cv2.resize(mini, (640, 315), interpolation=cv2.INTER_AREA))
        imagens[0].save(args.saida / f'janela-{janela:g}s.gif', save_all=True,
                        append_images=imagens[1:], duration=round(manifesto["passo_s"] * 1000),
                        loop=0, disposal=2)
        cv2.imwrite(str(args.saida / f'janela-{janela:g}s.jpg'), np.vstack(miniaturas))
    relatorio = {
        "tipo": "consistencia_temporal_por_amostragem",
        "alto": "nao_calibrado", "validacao_independente": False,
        "amostras": len(manifesto["amostras"]), "janelas": resumos,
        "iou_minimo_associacao": args.iou_minimo,
        "diagnostico_filtro": "diagnostico-filtro-temporal.json",
        "limites": [
            "Cada imagem analisada recebe inferência própria ou mapa de entrada pixel-idêntica revisada; não há propagação de caixas entre amostras.",
            "As associações são geométricas, não identidades físicas de grupos ou aves.",
            "Ausência de associação, mudanças de caixa e propostas isoladas são sinais de revisão, não falsos positivos ou negativos confirmados.",
            "Intervalos de dois segundos podem ocultar mudanças rápidas entre amostras.",
            "As três janelas não representam avaliação integral dos 15 minutos da gravação.",
            "Sem anotações temporais, não se estimam precisão, recall, risco ou desempenho da classe alta.",
        ],
    }
    diagnosticar_filtro(args, manifesto)
    escrever(args.saida / "avaliacao-temporal.json", relatorio)
    manifesto["estado"] = "avaliacao_temporal_concluida"
    escrever(args.saida / "manifesto.json", manifesto)
    print(json.dumps({"amostras": relatorio["amostras"], "janelas": [
        {k: v for k, v in j.items() if k not in {"transicoes", "trajetorias_de_associacao"}}
        for j in resumos]}, ensure_ascii=False), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--video", type=Path, required=True)
    parser.add_argument("--saida", type=Path, required=True)
    parser.add_argument("--config", type=Path, default=CONFIG_ATIVIDADE)
    parser.add_argument("--ancoras", type=float, nargs="+", default=[120, 420, 840])
    parser.add_argument("--raio", type=float, default=4)
    parser.add_argument("--passo", type=float, default=2)
    parser.add_argument("--iou-minimo", type=float, default=.2)
    parser.add_argument("--retomar", action="store_true")
    parser.add_argument("--limite-novas-inferencias", type=int,
                        help="Limita o lote de inferências novas; use --retomar para continuar.")
    args = parser.parse_args()
    try:
        if not 0 < args.iou_minimo <= 1:
            raise ValueError("Limiar IoU inválido.")
        if args.limite_novas_inferencias is not None and args.limite_novas_inferencias < 1:
            raise ValueError("O lote deve conter ao menos uma inferência nova.")
        config = json.loads(args.config.read_text())
        if args.retomar:
            manifesto = json.loads((args.saida / "manifesto.json").read_text())
            if manifesto["config_sha256"] != sha(args.config) or manifesto["video_sha256"] != sha(args.video):
                raise ValueError("Vídeo ou configuração mudaram desde a preparação.")
            if manifesto["assinatura_detector"] != assinatura_detector():
                raise ValueError("A implementação do detector mudou desde a preparação.")
            if manifesto["estado"] == "preparando_amostras":
                raise ValueError("A preparação não terminou; escolha uma saída nova.")
        else:
            manifesto = preparar(args, config)
        if inferir(args, manifesto):
            resumir(args, manifesto)
        else:
            print('Lote salvo. Use --retomar para continuar as amostras pendentes.', flush=True)
    except (OSError, ValueError, KeyError, RuntimeError) as erro:
        parser.exit(1, f"Avaliação temporal interrompida: {erro}\n")


if __name__ == "__main__":
    main()
