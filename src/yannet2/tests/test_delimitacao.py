"""Verifica a independência entre confirmação temporal e geometria do grupo."""

import json
import unittest

import numpy as np

from yannet2.delimitar_grupos import CONFIG_DELIMITACAO, selecionar


class DelimitacaoTest(unittest.TestCase):
    def setUp(self):
        self.config = json.loads(CONFIG_DELIMITACAO.read_text())
        self.mapa = np.zeros((400, 400), dtype=np.float32)
        self.mapa[150:250, 150:250] = 1
        self.area = np.ones(self.mapa.shape, dtype=bool)
        self.variacao = np.full(self.mapa.shape, 20, dtype=np.float32)

    def test_movimento_muda_de_lugar_sem_recortar_o_mesmo_grupo(self):
        esquerda_quieta = self.variacao.copy()
        esquerda_quieta[:, :180] = 0
        direita_quieta = self.variacao.copy()
        direita_quieta[:, 220:] = 0
        r1, f1 = selecionar(self.mapa, self.area, esquerda_quieta, self.config)
        r2, f2 = selecionar(self.mapa, self.area, direita_quieta, self.config)
        self.assertEqual(len(f1), 1)
        self.assertEqual(len(f2), 1)
        np.testing.assert_array_equal(r1, r2)
        self.assertEqual(f1[0]["caixa_xyxy"], f2[0]["caixa_xyxy"])
        self.assertTrue(((r1 > 0) & (esquerda_quieta == 0)).any())

    def test_vizinho_parado_nao_altera_limites_do_grupo_confirmado(self):
        self.mapa[:] = 0
        self.mapa[150:250, 100:195] = 1
        self.mapa[150:250, 207:302] = 1
        # Aproxima as propostas sem juntar seus núcleos; força disputa por pixels.
        config = {**self.config, "expansao_relativa": 2.0,
                  "fechamento_px_em_1920": 100}
        r1, f1 = selecionar(self.mapa, self.area, self.variacao, config)
        self.assertEqual(len(f1), 2)
        so_esquerda = self.variacao.copy()
        so_esquerda[:, 200:] = 0
        r2, f2 = selecionar(self.mapa, self.area, so_esquerda, config)
        self.assertEqual(len(f2), 1)
        np.testing.assert_array_equal(r1 == 1, r2 == 1)
        self.assertEqual(f1[0]["caixa_xyxy"], f2[0]["caixa_xyxy"])
        for f in f1:
            self.assertEqual(int((r1 == f["id"]).sum()), f["area_grupo_px"])

    def test_expansao_respeita_area_util(self):
        self.area[:, :185] = False
        rotulos, focos = selecionar(self.mapa, self.area, self.variacao, self.config)
        self.assertEqual(len(focos), 1)
        self.assertFalse(rotulos[~self.area].any())
        self.assertGreaterEqual(focos[0]["caixa_xyxy"][0], 185)

    def test_ponte_estreita_nao_produz_caixa_unica_nem_confirmacao_distante(self):
        self.mapa[:] = 0
        self.mapa[180:270, 60:150] = 1
        self.mapa[180:270, 230:320] = 1
        self.mapa[210:240, 150:230] = 1
        _, focos = selecionar(self.mapa, self.area, self.variacao, self.config)
        self.assertEqual(len(focos), 2)
        for foco in focos:
            x1, _, x2, _ = foco["caixa_xyxy"]
            self.assertLess(x2 - x1, 200)
        so_esquerda = self.variacao.copy()
        so_esquerda[:, 200:] = 0
        _, confirmados = selecionar(self.mapa, self.area, so_esquerda, self.config)
        self.assertEqual(len(confirmados), 1)
        self.assertEqual(confirmados[0]["caixa_xyxy"], focos[0]["caixa_xyxy"])

    def test_ausencia_de_variacao_omite_grupo_mas_geometria_e_explicita(self):
        rotulos, focos = selecionar(self.mapa, self.area, np.zeros_like(self.mapa), self.config)
        self.assertFalse(rotulos.any())
        self.assertEqual(focos, [])
        _, focos = selecionar(self.mapa, self.area, None, self.config,
                             somente_geometria=True)
        self.assertEqual(len(focos), 1)
        self.assertFalse(focos[0]["variacao_temporal_verificada"])
        self.assertIsNone(focos[0]["fracao_nucleo_com_variacao"])
        self.assertEqual(focos[0]["nivel_concentracao"], "medio")
        self.assertTrue(focos[0]["nivel_provisorio"])

    def test_entrada_invalida_nao_produz_grupos(self):
        for variacao in (None, np.zeros((2, 2)), np.full(self.mapa.shape, np.nan),
                         np.full(self.mapa.shape, -1)):
            with self.assertRaises(ValueError):
                selecionar(self.mapa, self.area, variacao, self.config)
        with self.assertRaises(ValueError):
            selecionar(self.mapa, self.area, self.variacao,
                       {**self.config, "fracao_pico_interior": 0})


if __name__ == "__main__":
    unittest.main()
