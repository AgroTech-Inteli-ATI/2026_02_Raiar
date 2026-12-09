import unittest

import numpy as np

from yannet2.calibrar_niveis import analisar_limiar, medir


def caso(classe, valores):
    return {"classe_referencia": classe,
            "variacoes": [{"sinal": v} for v in valores]}


class CalibrarNiveisTest(unittest.TestCase):
    def test_medio_mais_ocupado_que_alto_impede_limiar_crescente(self):
        casos = [caso("medio", [.95]), caso("alto_sintetico", [.65])]
        r = analisar_limiar(casos, "sinal", "crescente")
        self.assertFalse(r["separa_medicao_base"])
        self.assertIsNone(r["limiar_candidato"])

    def test_sinal_de_piso_nao_pode_ter_sentido_invertido_para_forcar_acerto(self):
        casos = [caso("medio", [.02]), caso("alto_sintetico", [.32])]
        r = analisar_limiar(casos, "sinal", "decrescente")
        self.assertFalse(r["separa_todas_variacoes"])
        self.assertLess(r["margem_com_variacoes"], 0)

    def test_separacao_apenas_na_imagem_original_nao_gera_limiar_robusto(self):
        casos = [caso("medio", [.20, .25]), caso("alto_sintetico", [.22, .19])]
        r = analisar_limiar(casos, "sinal", "crescente")
        self.assertTrue(r["separa_medicao_base"])
        self.assertFalse(r["separa_todas_variacoes"])
        self.assertIsNone(r["limiar_candidato"])

    def test_separacao_nas_referencias_nao_valida_regra_para_casos_reais(self):
        casos = [caso("medio", [.40, .42]), caso("alto_sintetico", [.80, .79])]
        r = analisar_limiar(casos, "sinal", "crescente")
        self.assertTrue(r["separa_todas_variacoes"])
        self.assertGreater(r["limiar_candidato"], .42)
        self.assertLess(r["limiar_candidato"], .79)
        self.assertFalse(r["regra_validada"])

    def test_ausencia_de_uma_das_classes_impede_calibracao(self):
        with self.assertRaises(ValueError):
            analisar_limiar([caso("medio", [.5])], "sinal", "crescente")

    def test_buraco_interno_na_mascara_e_medido_como_espaco(self):
        mapa = np.zeros((100, 100), dtype=np.float32)
        mascara = np.zeros_like(mapa, dtype=bool)
        mascara[20:80, 20:80] = True
        mapa[mascara] = 1
        mapa[40:60, 40:60] = 0
        imagem = np.zeros((100, 100, 3), dtype=np.uint8)
        r = medir(mapa, mascara, [20, 20, 80, 80], imagem)
        self.assertAlmostEqual(r["fracao_buracos"], 400 / 3600)
        self.assertAlmostEqual(r["preenchimento_convexo"], 3200 / 3600)


if __name__ == "__main__":
    unittest.main()
