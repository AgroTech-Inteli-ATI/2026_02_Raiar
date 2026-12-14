import json
import unittest
from copy import deepcopy

import numpy as np

from yannet2.refinar_atividade import CONFIG_ATIVIDADE, refinar


class RefinarAtividadeTest(unittest.TestCase):
    def setUp(self):
        self.config = json.loads(CONFIG_ATIVIDADE.read_text())
        self.rotulos = np.zeros((400, 600), dtype=np.int32)
        self.rotulos[100:360, 200:330] = 1
        self.mapa = (self.rotulos > 0).astype(np.float32)
        self.area = np.ones(self.mapa.shape, dtype=bool)
        yy, xx = np.indices(self.mapa.shape)
        self.variacao = (3 + 30 * np.exp(-((xx - 280)**2 / (2 * 18**2)
                                         + (yy - 300)**2 / (2 * 22**2)))).astype(np.float32)
        self.focos = [{"id": 1, "caixa_xyxy": [200, 100, 330, 360],
                       "nivel_concentracao": "medio", "nivel_provisorio": True,
                       "area_grupo_px": int((self.rotulos > 0).sum())}]

    def executar(self, variacao=None):
        return refinar(self.rotulos, self.focos, self.mapa, self.area,
                       self.variacao if variacao is None else variacao, self.config)

    def test_refina_regiao_existente_sem_criar_pixels_ou_alterar_entrada(self):
        antes = deepcopy(self.focos)
        rotulos, focos = self.executar()
        foco = focos[0]
        self.assertTrue(foco["refinamento_atividade"]["aplicado"])
        px, py = foco["refinamento_atividade"]["pico_atividade_xy"]
        self.assertLessEqual(abs(px - 280), 3)
        self.assertLessEqual(abs(py - 300), 3)
        x1, y1, x2, y2 = foco["caixa_xyxy"]
        self.assertLess(x2 - x1, 130)
        self.assertLess(y2 - y1, 260)
        self.assertFalse(rotulos[self.rotulos == 0].any())
        self.assertEqual(int((rotulos == 1).sum()), foco["area_grupo_px"])
        self.assertEqual(self.focos, antes)

    def test_refinamento_acompanha_grupo_deslocado_sem_coordenada_fixa(self):
        _, primeiro = self.executar()
        dx = 150
        focos = deepcopy(self.focos)
        focos[0]["caixa_xyxy"] = [350, 100, 480, 360]
        _, segundo = refinar(np.roll(self.rotulos, dx, axis=1), focos,
                             np.roll(self.mapa, dx, axis=1), self.area,
                             np.roll(self.variacao, dx, axis=1), self.config)
        esperado = np.array(primeiro[0]["caixa_xyxy"]) + [dx, 0, dx, 0]
        np.testing.assert_array_equal(segundo[0]["caixa_xyxy"], esperado)

    def test_dimensoes_acompanham_a_resolucao(self):
        _, pequenos = self.executar()
        ampliar = lambda a: np.repeat(np.repeat(a, 2, axis=0), 2, axis=1)
        focos = deepcopy(self.focos)
        focos[0]["caixa_xyxy"] = [400, 200, 660, 720]
        _, grandes = refinar(ampliar(self.rotulos), focos, ampliar(self.mapa),
                             ampliar(self.area), ampliar(self.variacao), self.config)
        self.assertTrue(grandes[0]["refinamento_atividade"]["aplicado"])
        np.testing.assert_allclose(np.array(grandes[0]["caixa_xyxy"]) / 2,
                                   pequenos[0]["caixa_xyxy"], atol=1)

    def test_proposta_nao_alongada_e_preservada_mesmo_com_vizinho_muito_ativo(self):
        self.rotulos[50:130, 400:500] = 2
        self.mapa[self.rotulos == 2] = 1
        self.variacao[self.rotulos == 2] = 100
        self.focos.append({"id": 2, "caixa_xyxy": [400, 50, 500, 130],
                           "nivel_concentracao": "medio", "nivel_provisorio": True})
        rotulos, focos = self.executar()
        self.assertTrue(focos[0]["refinamento_atividade"]["aplicado"])
        self.assertFalse(focos[1]["refinamento_atividade"]["aplicado"])
        self.assertEqual(focos[1]["caixa_xyxy"], self.focos[1]["caixa_xyxy"])
        np.testing.assert_array_equal(rotulos == 2, self.rotulos == 2)

    def test_pixel_isolado_muito_ativo_nao_desloca_o_grupo(self):
        _, esperado = self.executar()
        variacao = self.variacao.copy()
        variacao[120, 205] = 10000
        _, obtido = self.executar(variacao)
        np.testing.assert_allclose(obtido[0]["caixa_xyxy"], esperado[0]["caixa_xyxy"], atol=1)

    def test_sem_contexto_ou_sem_atividade_preserva_proposta_inicial(self):
        for variacao in (None, np.zeros_like(self.variacao)):
            rotulos, focos = refinar(self.rotulos, self.focos, self.mapa, self.area,
                                    variacao, self.config)
            np.testing.assert_array_equal(rotulos, self.rotulos)
            self.assertEqual(focos[0]["caixa_xyxy"], self.focos[0]["caixa_xyxy"])
            self.assertFalse(focos[0]["refinamento_atividade"]["aplicado"])


if __name__ == "__main__":
    unittest.main()
