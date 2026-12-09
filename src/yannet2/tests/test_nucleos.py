"""Verifica o seletor experimental sem pesos, vídeos ou imagens particulares."""

import json
import unittest

import numpy as np

from yannet2.selecionar_nucleos import CONFIG_NUCLEOS, selecionar


class NucleosTest(unittest.TestCase):
    def setUp(self):
        self.config = json.loads(CONFIG_NUCLEOS.read_text())
        self.mapa = np.zeros((400, 400), dtype=np.float32)
        self.mapa[40:140, 40:140] = 1
        self.area = np.ones(self.mapa.shape, dtype=bool)
        self.variacao = np.full(self.mapa.shape, 20, dtype=np.float32)

    def test_modo_temporal_exige_contexto(self):
        with self.assertRaises(ValueError):
            selecionar(self.mapa, self.area, None, self.config)

    def test_nucleo_compacto_com_contexto_e_selecionado(self):
        rotulos, focos = selecionar(self.mapa, self.area, self.variacao, self.config)
        self.assertEqual(len(focos), 1)
        self.assertTrue(focos[0]["variacao_temporal_verificada"])
        # Um grupo compacto não pode virar alto só pela forma da máscara.
        self.assertEqual(focos[0]["nivel_concentracao"], "medio")
        self.assertTrue(focos[0]["nivel_provisorio"])
        self.assertFalse(rotulos[self.mapa == 0].any())
        self.assertEqual(int((rotulos > 0).sum()), focos[0]["area_nucleo_px"])

    def test_l_estendido_nao_e_classificado_como_compacto(self):
        self.mapa[:] = 0
        self.mapa[180:350, 170:210] = 1
        self.mapa[310:350, 170:340] = 1
        _, focos = selecionar(self.mapa, self.area, self.variacao, self.config)
        self.assertEqual(len(focos), 1)
        self.assertEqual(focos[0]["nivel_concentracao"], "medio")

    def test_grupo_parado_e_omitido_limitacao_explicita(self):
        rotulos, focos = selecionar(self.mapa, self.area, np.zeros_like(self.mapa), self.config)
        self.assertEqual(focos, [])
        self.assertFalse(rotulos.any())

    def test_geometria_sozinha_fica_identificada_como_nao_verificada(self):
        _, focos = selecionar(self.mapa, self.area, None, self.config, somente_geometria=True)
        self.assertEqual(len(focos), 1)
        self.assertFalse(focos[0]["variacao_temporal_verificada"])
        self.assertIsNone(focos[0]["fracao_nucleo_com_variacao"])

    def test_pontos_pequenos_e_area_invalida_nao_geram_nucleos(self):
        _, focos = selecionar(self.mapa, np.zeros_like(self.area), self.variacao, self.config)
        self.assertEqual(focos, [])
        self.mapa[:] = 0
        self.mapa[200, 200] = 1
        _, focos = selecionar(self.mapa, self.area, self.variacao, self.config)
        self.assertEqual(focos, [])

    def test_contexto_invalido_nao_e_aceito(self):
        for variacao in (np.zeros((2, 2)), np.full(self.mapa.shape, np.nan),
                         np.full(self.mapa.shape, -1)):
            with self.assertRaises(ValueError):
                selecionar(self.mapa, self.area, variacao, self.config)

    def test_politica_antiga_de_solidez_e_rejeitada(self):
        config = dict(self.config)
        config.pop("politica_niveis")
        config["solidez_alta"] = .85
        with self.assertRaises(ValueError):
            selecionar(self.mapa, self.area, self.variacao, config)


if __name__ == "__main__":
    unittest.main()
