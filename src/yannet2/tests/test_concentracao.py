"""Verifica níveis operacionais, agregação robusta e associação às faixas."""

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

from yannet2.concentracao import (
    CAMERA,
    CONCENTRACAO,
    LINHAS,
    classificar_ocupacao,
    identificar_faixa,
    mascaras_por_nivel,
    resumir_faixas,
    resumir_ocupacao,
)
from yannet2.explorar_grupos import calcular_concentracao, extrair_focos, salvar_focos
from yannet2.preparar import poligonos_faixas


class ConcentracaoTest(unittest.TestCase):
    def test_limites_sao_inclusivos_no_nivel_superior(self):
        medio, alto = CONCENTRACAO["limiar_medio"], CONCENTRACAO["limiar_alto"]
        for valor, esperado in ((0, None), (np.nextafter(medio, 0), None),
                                (medio, "medio"), (np.nextafter(alto, 0), "medio"),
                                (alto, "alto"), (1, "alto")):
            with self.subTest(valor=valor):
                self.assertEqual(classificar_ocupacao(valor), esperado)

    def test_um_pico_nao_promove_as_posicoes_ao_redor(self):
        valores = np.full((100, 100), 0.5)
        valores[50, 50] = 0.95
        mascaras = mascaras_por_nivel(valores, np.ones(valores.shape, dtype=bool))
        self.assertEqual(int(mascaras["alto"].sum()), 1)
        self.assertFalse(mascaras["medio"].any())
        with patch("yannet2.explorar_grupos.calcular_candidatos", return_value=(
            valores, np.ones(valores.shape, dtype=bool)
        )):
            _, rotulos, focos = extrair_focos(valores, np.ones(valores.shape, dtype=bool))
        self.assertEqual(focos, [])  # O ponto isolado é menor que a área mínima.
        self.assertFalse(rotulos.any())

    def test_medicoes_invalidas_nao_recebem_um_nivel(self):
        for valor in (float("nan"), float("inf"), -0.1, 1.1):
            with self.subTest(valor=valor):
                with self.assertRaises(ValueError):
                    classificar_ocupacao(valor)
        with self.assertRaises(ValueError):
            resumir_ocupacao([])

    def test_mesma_ocupacao_mantem_nivel_em_diferentes_alturas(self):
        # Faixas finas de pixels ocupados simulam frações de área constantes.
        # As janelas de concentração mudam com y; a classe deve permanecer estável.
        for ocupacao, esperado in ((0.5, None), (0.7, "medio"), (0.9, "alto")):
            mapa = np.tile((np.arange(900) % 10 < ocupacao * 10), (600, 1)).astype(np.float32)
            concentracao = calcular_concentracao(mapa, np.ones(mapa.shape, dtype=bool))
            for y in (120, 300, 480):
                with self.subTest(ocupacao=ocupacao, y=y):
                    resumo = resumir_ocupacao(concentracao[y - 10:y + 10, 300:600])
                    self.assertEqual(classificar_ocupacao(resumo["ocupacao_representativa"]),
                                     esperado)

    def test_caixa_que_cruza_faixas_e_atribuida_pelo_centro(self):
        dimensoes = (1000, 1000)
        poligonos = poligonos_faixas(dimensoes, LINHAS)
        for nome, poligono in zip(CAMERA["faixas"], poligonos, strict=True):
            # Um ponto entre as duas bordas da mesma linha do polígono.
            x = float((poligono[3, 0] + poligono[-4, 0]) / 2)
            y = float(poligono[3, 1])
            caixa = [x - 250, y - 20, x + 250, y + 20]
            self.assertEqual(identificar_faixa(caixa, dimensoes), nome)

    def test_fronteira_compartilhada_tem_atribuicao_deterministica(self):
        dimensoes = (1000, 1000)
        x, y = poligonos_faixas(dimensoes, LINHAS)[0][-4]
        self.assertEqual(identificar_faixa([x - 10, y - 10, x + 10, y + 10], dimensoes),
                         "esquerda")
        self.assertIsNone(identificar_faixa([0, 0, 2, 2], dimensoes))

    def test_resumo_conta_focos_por_nivel_e_faixa(self):
        resumo = resumir_faixas([
            {"faixa": "esquerda", "nivel_concentracao": "alto"},
            {"faixa": "esquerda", "nivel_concentracao": "medio"},
            {"faixa": "central", "nivel_concentracao": "alto"},
        ])
        self.assertEqual(resumo["esquerda"], {"medio": 1, "alto": 1})
        self.assertEqual(resumo["central"]["alto"], 1)
        self.assertEqual(sum(resumo["direita"].values()), 0)

    def test_nivel_e_faixa_sao_exportados_com_a_previa(self):
        mapa = np.ones((400, 400), dtype=np.float32)
        quadro = np.zeros((400, 400, 3), dtype=np.uint8)
        with tempfile.TemporaryDirectory() as pasta:
            saida = Path(pasta)
            salvar_focos(saida, quadro, mapa, np.ones(mapa.shape, dtype=bool))
            resultado = json.loads((saida / "focos.json").read_text())
            altos = [f for f in resultado["focos"] if f["nivel_concentracao"] == "alto"]
            self.assertEqual(len(altos), 1)
            foco = altos[0]
            self.assertEqual(foco["nivel_concentracao"], "alto")
            self.assertEqual(foco["faixa"], "central")
            self.assertEqual(resultado["resumo_por_faixa"]["central"]["alto"], 1)
            self.assertTrue((saida / "niveis.jpg").is_file())
            self.assertTrue((saida / "regioes.npy").is_file())
            self.assertNotIn("baixo", resultado["resumo_por_faixa"]["central"])

    def test_niveis_sao_exclusivos_e_nucleo_alto_nao_promove_regiao_media(self):
        concentracao = np.full((100, 220), 0.7)
        concentracao[20:80, 20:90] = 0.9
        concentracao[20:80, 130:200] = 0.9
        concentracao[40:60, 95:125] = 0.5
        suporte = np.ones(concentracao.shape, dtype=bool)
        mascaras = mascaras_por_nivel(concentracao, suporte)
        self.assertFalse((mascaras["medio"] & mascaras["alto"]).any())
        self.assertFalse(mascaras["medio"][40:60, 95:125].any())
        self.assertFalse(mascaras["alto"][40:60, 95:125].any())
        with patch("yannet2.explorar_grupos.calcular_candidatos", return_value=(
            concentracao, suporte
        )):
            _, rotulos, focos = extrair_focos(concentracao, suporte)
        self.assertEqual(sum(f["nivel_concentracao"] == "alto" for f in focos), 2)
        self.assertFalse(rotulos[40:60, 95:125].any())
        for foco in focos:
            valores = concentracao[rotulos == foco["id"]]
            self.assertTrue(all(classificar_ocupacao(v) == foco["nivel_concentracao"]
                                for v in valores))

    def test_baixo_nao_gera_regiao_caixa_ou_contagem(self):
        ocupacao = np.full((100, 100), 0.55)
        suporte = np.ones(ocupacao.shape, dtype=bool)
        with tempfile.TemporaryDirectory() as pasta:
            saida = Path(pasta)
            with patch("yannet2.explorar_grupos.calcular_candidatos",
                       return_value=(ocupacao, suporte)):
                salvar_focos(saida, np.zeros((100, 100, 3), dtype=np.uint8),
                             np.ones(ocupacao.shape), suporte)
            resultado = json.loads((saida / "focos.json").read_text())
            self.assertEqual(resultado["focos"], [])
            self.assertFalse(np.load(saida / "regioes.npy").any())
            for resumo in resultado["resumo_por_faixa"].values():
                self.assertEqual(resumo, {"medio": 0, "alto": 0})


if __name__ == "__main__":
    unittest.main()
