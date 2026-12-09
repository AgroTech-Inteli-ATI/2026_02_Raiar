import unittest

from yannet2.avaliar_caixas import avaliar


class AvaliarCaixasTest(unittest.TestCase):
    def test_contagem_correta_nao_compensa_caixas_fora_do_grupo(self):
        refs = [{"id": "grupo", "caixa_xyxy": [20, 20, 40, 40]}]
        previsoes = [{"id": 1, "caixa_xyxy": [0, 0, 100, 100]}]
        resultado = avaliar(previsoes, refs)
        self.assertFalse(resultado["todas_referencias_atingem_limiar"])
        self.assertAlmostEqual(resultado["medidas"][0]["iou"], .04)

    def test_uma_caixa_nao_pode_acertar_dois_grupos(self):
        refs = [{"id": "a", "caixa_xyxy": [0, 0, 10, 10]},
                {"id": "b", "caixa_xyxy": [5, 0, 15, 10]}]
        resultado = avaliar([{"id": 1, "caixa_xyxy": [0, 0, 15, 10]}], refs, .6)
        self.assertFalse(resultado["todas_referencias_atingem_limiar"])
        self.assertEqual(sum(m["atinge_limiar"] for m in resultado["medidas"]), 1)

    def test_associacao_nao_depende_da_ordem_ou_id_da_previsao(self):
        refs = [{"id": "a", "caixa_xyxy": [0, 0, 10, 10]},
                {"id": "b", "caixa_xyxy": [20, 20, 30, 30]}]
        previsoes = [{"id": 93, "caixa_xyxy": [20, 20, 30, 30]},
                     {"id": 14, "caixa_xyxy": [0, 0, 10, 10]}]
        resultado = avaliar(previsoes, refs)
        self.assertTrue(resultado["todas_referencias_atingem_limiar"])
        self.assertEqual([m["id_previsao"] for m in resultado["medidas"]], [14, 93])


if __name__ == "__main__":
    unittest.main()
