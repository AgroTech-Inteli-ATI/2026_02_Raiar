"""Reavalia a sprint 4 em mapas salvos, usando as métricas do avaliador arquivado.

Execute da raiz: PYTHONPATH=src src/yannet2/.venv/bin/python -m yannet1.avaliar_temporal
Não altera os arquivos históricos nem executa novas inferências do SAM 3.
"""

import argparse
import json
import platform
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, __version__ as pillow_version

from .explorar_grupos import ALTURAS, JANELAS, mascara_area_util, salvar_focos
from .preparar import PASTA_MODELO
from yannet2 import avaliar_video as anterior
from yannet2.explorar_grupos import mascara_area_util as mascara_anterior

REVISAO = "b1e92eac85106461e64734b3eb38e01435dc5f02"
HISTORICOS = {
    "explorar_grupos.py": "1c6273957591361ad3942bd50a4f800cc258bc48b6aa54f84af3b3774ec2f2c2",
    "preparar.py": "a4866f3b1755fdace6c5d6921e9ef365f470f11889e024195a9c0cfbaa16def0",
    "comparar_sam3.py": "71e48fb7f87135623cf98e1e1b40756574d29cbffde241f35bf9813fe9c9c60c",
    "cam7.json": "d3d4f0b095e1a78e30c0c78358704612deb5ab1f65cbe5d53ee187b8d082f49d",
}
ORIGEM = PASTA_MODELO.parent / "yannet2/outputs/avaliacao-temporal-cam7"


def conferir_cache(origem):
    """Recusa mudanças de detector, ROI ou associação entre foto e mapa."""
    for nome, esperado in HISTORICOS.items():
        if anterior.sha(PASTA_MODELO / nome) != esperado:
            raise ValueError(f"O arquivo histórico {nome} mudou.")
    manifesto = json.loads((origem / "manifesto.json").read_text())
    if manifesto["estado"] != "avaliacao_temporal_concluida":
        raise ValueError("A avaliação de origem precisa estar concluída.")
    if manifesto["assinatura_detector"] != anterior.assinatura_detector():
        raise ValueError("O detector arquivado mudou desde a criação do cache.")
    if tuple(anterior.escala_local.__globals__["ALTURAS"]) != ALTURAS or \
            tuple(anterior.escala_local.__globals__["JANELAS"]) != JANELAS:
        raise ValueError("As escalas das métricas não correspondem à sprint 4.")
    if anterior.sha(Path(manifesto["video"])) != manifesto["video_sha256"]:
        raise ValueError("O vídeo original mudou.")
    ids = [a["id"] for a in manifesto["amostras"]]
    if not ids or len(ids) != len(set(ids)):
        raise ValueError("Amostras ausentes ou repetidas.")
    for amostra in manifesto["amostras"]:
        pasta = (origem / amostra["pasta"]).resolve()
        if not pasta.is_relative_to(origem.resolve()):
            raise ValueError("Amostra fora da pasta de origem.")
        d = json.loads((pasta / "focos.json").read_text())
        if (anterior.sha(pasta / "quadro.png") != amostra["foto_sha256"]
                or d["foto_sha256"] != amostra["foto_sha256"]
                or anterior.sha(pasta / "aves.npy") != d["mapa_sha256"]
                or d["config_sha256"] != manifesto["config_sha256"]
                or any(d[k] != amostra[k] for k in ("id", "alvo_s", "pts_s", "janela_s"))):
            raise ValueError(f"Cache incompatível: {amostra['id']}.")
        quadro = cv2.imread(str(pasta / "quadro.png"))
        mapa = np.load(pasta / "aves.npy", allow_pickle=False)
        if (quadro is None or mapa.ndim != 2 or quadro.shape[:2] != mapa.shape
                or not np.isfinite(mapa).all() or np.any((mapa < 0) | (mapa > 1))):
            raise ValueError(f"Quadro ou mapa inválido: {amostra['id']}.")
        area = mascara_area_util(mapa.shape)
        if not np.array_equal(area, mascara_anterior(mapa.shape)):
            raise ValueError("O cache foi recortado com outra área útil.")
    return manifesto


def painel(quadro, focos, titulo, pts):
    """A mesma renderização nas duas versões evita favorecer uma delas."""
    mini = cv2.resize(quadro, (640, 296), interpolation=cv2.INTER_AREA)
    sx, sy = 640 / quadro.shape[1], 296 / quadro.shape[0]
    for ident, foco in enumerate(focos, 1):
        x1, y1, x2, y2 = np.rint(np.array(foco["caixa_xyxy"]) * [sx, sy, sx, sy]).astype(int)
        cv2.rectangle(mini, (x1, y1), (x2 - 1, y2 - 1), (0, 220, 255), 1, cv2.LINE_AA)
        pos = (x1, max(38, y1 - 3))
        cv2.putText(mini, str(ident), pos, cv2.FONT_HERSHEY_SIMPLEX, .4, (0, 0, 0), 3)
        cv2.putText(mini, str(ident), pos, cv2.FONT_HERSHEY_SIMPLEX, .4, (0, 220, 255), 1)
    barra = np.full((32, 640, 3), 20, dtype=np.uint8)
    cv2.putText(barra, f'{titulo} | {pts:.3f}s | {len(focos)} caixas', (8, 22),
                cv2.FONT_HERSHEY_SIMPLEX, .47, (255, 255, 255), 1, cv2.LINE_AA)
    return np.vstack([barra, mini])


def analisar(janelas, origem, saida, passo, iou_minimo):
    resumos, comparacoes, ancoras = [], [], []
    for janela, valores in sorted(janelas.items()):
        altura = valores[0]["altura"]
        novo = anterior.analisar_janela([v["novo"] for v in valores], altura, iou_minimo)
        antigo = anterior.analisar_janela([v["anterior"] for v in valores], altura, iou_minimo)
        resumos.append({"janela_central_s": janela, **novo})
        comparacoes.append({"janela_central_s": janela, "yannet1": novo, "yannet2": antigo})
        imagens, quadros = [], []
        for v in valores:
            quadro = cv2.imread(str(origem / v["pasta"] / "quadro.png"))
            pts = v["novo"]["pts_s"]
            par = np.hstack([painel(quadro, v["novo"]["focos"], "YanNet1 - sprint 4", pts),
                             painel(quadro, v["anterior"]["focos"], "YanNet2 - arquivado", pts)])
            rodape = np.full((28, 1280, 3), 20, dtype=np.uint8)
            cv2.putText(rodape, 'QUADROS AMOSTRADOS A CADA 2s | IDs LOCAIS | SEM CLASSIFICAR MEDIO/ALTO NA SPRINT 4',
                        (8, 19), cv2.FONT_HERSHEY_SIMPLEX, .43, (255, 255, 255), 1)
            par = np.vstack([par, rodape])
            imagens.append(Image.fromarray(cv2.cvtColor(par, cv2.COLOR_BGR2RGB)))
            quadros.append(par)
        imagens[0].save(saida / f"comparacao-{janela:g}s.gif", save_all=True,
                        append_images=imagens[1:], duration=round(passo * 1000), loop=0, disposal=2)
        if not cv2.imwrite(str(saida / f"comparacao-{janela:g}s.jpg"), np.vstack(quadros)):
            raise OSError("Falha ao salvar a comparação estática.")
        central = min(range(len(valores)), key=lambda i: abs(valores[i]["novo"]["alvo_s"] - janela))
        ancoras.append(quadros[central])
    if not cv2.imwrite(str(saida / "comparacao-ancoras.jpg"), np.vstack(ancoras)):
        raise OSError("Falha ao salvar o painel das âncoras.")
    return resumos, comparacoes


def executar(origem, saida, iou_minimo=.2):
    if not np.isfinite(iou_minimo) or not 0 < iou_minimo <= 1:
        raise ValueError("IoU precisa estar entre zero e um.")
    if saida.exists():
        raise ValueError("Escolha uma pasta de saída nova.")
    manifesto = conferir_cache(origem)
    saida.mkdir(parents=True)
    janelas, amostras = {}, []
    for a in manifesto["amostras"]:
        fonte, destino = origem / a["pasta"], saida / a["pasta"]
        destino.mkdir()
        quadro = cv2.imread(str(fonte / "quadro.png"))
        mapa = np.load(fonte / "aves.npy", allow_pickle=False)
        # Chama diretamente a função histórica, sem copiar nem ajustar sua regra.
        salvar_focos(destino, quadro, mapa, mascara_area_util(mapa.shape))
        bruto = json.loads((destino / "focos.json").read_text())
        novo = {k: a[k] for k in ("id", "alvo_s", "pts_s", "janela_s")}
        novo.update(focos=[{"id": i, **f} for i, f in enumerate(bruto["focos"], 1)])
        amostras.append({**novo, "foto": str((fonte / "quadro.png").resolve()),
                         "foto_sha256": a["foto_sha256"], "mapa": str((fonte / "aves.npy").resolve()),
                         "mapa_sha256": anterior.sha(fonte / "aves.npy"),
                         "resultado_sha256": anterior.sha(destino / "focos.json")})
        janelas.setdefault(a["janela_s"], []).append({"novo": novo,
            "anterior": json.loads((fonte / "focos.json").read_text()),
            "altura": quadro.shape[0], "pasta": a["pasta"]})
    for valores in janelas.values():
        valores.sort(key=lambda v: v["novo"]["pts_s"])
    resumos, comparacoes = analisar(janelas, origem, saida, manifesto["passo_s"], iou_minimo)
    # Com os mesmos critérios, a reanálise da versão arquivada deve ser idêntica.
    arquivado = json.loads((origem / "avaliacao-temporal.json").read_text())
    igualdade = None
    if iou_minimo == arquivado["iou_minimo_associacao"]:
        igualdade = [c["yannet2"] for c in comparacoes] == [
            {k: v for k, v in j.items() if k != "janela_central_s"} for j in arquivado["janelas"]]
        if not igualdade:
            raise ValueError("A reanálise temporal não reproduziu o relatório arquivado.")
    relatorio = {
        "estado": "concluido", "tipo": "consistencia_temporal_por_amostragem",
        "revisao_sprint4": REVISAO, "arquivos_historicos_sha256": HISTORICOS,
        "manifesto_origem": str((origem / "manifesto.json").resolve()),
        "manifesto_origem_sha256": anterior.sha(origem / "manifesto.json"),
        "video_sha256": manifesto["video_sha256"],
        "avaliador_compartilhado_sha256": {nome: anterior.sha(Path(anterior.__file__).parent / nome)
            for nome in ("avaliar_video.py", "avaliar_caixas.py", "refinar_atividade.py")},
        "script_avaliacao_sha256": anterior.sha(Path(__file__)),
        "ambiente": {"python": platform.python_version(), "numpy": np.__version__,
                     "opencv": cv2.__version__, "pillow": pillow_version},
        "novas_inferencias_sam3": 0, "cache_e_area_util_conferidos": True,
        "metricas_yannet2_reproduzidas": igualdade, "validacao_independente": False,
        "classificacao_yannet1": "candidatos_sem_classes", "alto": "nao_calibrado",
        "passo_alvo_s": manifesto["passo_s"], "iou_minimo_associacao": iou_minimo,
        "amostras": amostras, "janelas": resumos, "comparacao": comparacoes,
        "limites": [
            "São 15 quadros em três janelas de oito segundos; não é avaliação integral do vídeo.",
            "Os mapas por quadro são reaproveitados, com hashes e área útil verificados; não há novas inferências nem propagação de caixas.",
            "As mesmas cenas participaram dos ajustes anteriores; esta comparação não é teste independente.",
            "Associações usam apenas geometria e não representam identidade de aves ou grupos.",
            "Mudanças, caixas sem associação e quadros sem caixas não confirmam acertos ou erros.",
            "Mais caixas e ausência de quadros vazios não comprovam melhor desempenho.",
            "A estabilidade de uma caixa pode refletir uma região ampla que agrupa concentrações distintas.",
            "A sprint 4 não atribui médio ou alto; não se valida sobreposição física nem risco.",
            "Os GIFs apresentam cinco quadros espaçados por dois segundos, não vídeo contínuo.",
        ],
    }
    anterior.escrever(saida / "avaliacao-temporal.json", relatorio)
    print(json.dumps({"saida": str(saida), "amostras": len(amostras), "janelas": [
        {"centro_s": c["janela_central_s"], **{modelo: {
            k: c[modelo][k] for k in ("contagens", "iou_mediana_associacoes",
                "eventos_sem_correspondencia", "sinais_revisao_geometrica", "associacoes_isoladas_internas")}
            for modelo in ("yannet1", "yannet2")}} for c in comparacoes]}, ensure_ascii=False, indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origem", type=Path, default=ORIGEM)
    parser.add_argument("--saida", type=Path, default=PASTA_MODELO / "outputs/avaliacao-temporal-cam7")
    parser.add_argument("--iou-minimo", type=float, default=.2)
    args = parser.parse_args()
    try:
        executar(args.origem.resolve(), args.saida.resolve(), args.iou_minimo)
    except (OSError, ValueError, KeyError, RuntimeError) as erro:
        parser.exit(1, f"Avaliação interrompida: {erro}\n")


if __name__ == "__main__":
    main()
