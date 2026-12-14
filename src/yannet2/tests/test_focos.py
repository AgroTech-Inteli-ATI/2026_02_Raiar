"""Verifica a separação de focos sem depender dos pesos ou das imagens locais."""

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import cv2
import numpy as np

from yannet2.explorar_grupos import LOCALIZACAO, calcular_candidatos, main, salvar_focos


class SeparacaoFocosTest(unittest.TestCase):
    def focos(self, mapa, preservar_separacao):
        quadro = np.zeros((*mapa.shape, 3), dtype=np.uint8)
        area_util = np.ones(mapa.shape, dtype=bool)
        with tempfile.TemporaryDirectory() as pasta:
            saida = Path(pasta)
            salvar_focos(
                saida, quadro, mapa, area_util, preservar_separacao=preservar_separacao
            )
            return json.loads((saida / "focos.json").read_text())["focos"]

    def test_espaco_vazio_nao_une_duas_regioes_densas(self):
        mapa = np.zeros((400, 400), dtype=np.float32)
        mapa[240:340, 100:190] = 1
        mapa[240:340, 202:292] = 1
        area = np.ones(mapa.shape, dtype=bool)
        _, unidos = calcular_candidatos(mapa, area, preservar_separacao=False)
        _, separados_pixels = calcular_candidatos(mapa, area, preservar_separacao=True)
        self.assertEqual(cv2.connectedComponents(unidos.astype(np.uint8))[0] - 1, 1)
        self.assertEqual(cv2.connectedComponents(separados_pixels.astype(np.uint8))[0] - 1, 2)
        separados = self.focos(mapa, True)
        self.assertGreaterEqual(len(separados), 2)
        caixas = sorted(foco["caixa_xyxy"] for foco in separados)
        self.assertTrue(all(c[2] <= 190 or c[0] >= 202 for c in caixas))
        _, candidatos = calcular_candidatos(
            mapa, np.ones(mapa.shape, dtype=bool), preservar_separacao=True
        )
        self.assertFalse(candidatos[:, 190:202].any())

    def test_regiao_conectada_com_buraco_permanece_um_foco(self):
        mapa = np.zeros((400, 400), dtype=np.float32)
        mapa[200:350, 90:310] = 1
        mapa[260:270, 195:205] = 0
        for preservar in (False, True):
            altos = [f for f in self.focos(mapa, preservar) if f["nivel_concentracao"] == "alto"]
            self.assertEqual(len(altos), 1)

    def test_sem_aves_nao_produz_focos(self):
        mapa = np.zeros((400, 400), dtype=np.float32)
        self.assertEqual(self.focos(mapa, False), [])
        self.assertEqual(self.focos(mapa, True), [])

    def test_configuracao_final_preserva_separacao_por_padrao(self):
        mapa = np.zeros((400, 400), dtype=np.float32)
        mapa[240:340, 100:190] = 1
        mapa[240:340, 202:292] = 1
        area = np.ones(mapa.shape, dtype=bool)
        _, padrao = calcular_candidatos(mapa, area)
        _, separado = calcular_candidatos(mapa, area, preservar_separacao=True)
        _, anterior = calcular_candidatos(mapa, area, preservar_separacao=False)
        self.assertTrue(LOCALIZACAO["preservar_separacao"])
        np.testing.assert_array_equal(padrao, separado)
        self.assertTrue(anterior[:, 190:202].any())
        self.assertFalse(padrao[:, 190:202].any())

    def test_cli_permite_reproduzir_a_configuracao_anterior(self):
        for argumentos, esperado in (([], True), (["--unir-regioes"], False),
                                      (["--preservar-separacao"], True)):
            with self.subTest(argumentos=argumentos):
                with patch("sys.argv", ["yannet", *argumentos]):
                    with patch("yannet2.explorar_grupos.executar") as executar:
                        main()
                        self.assertIs(executar.call_args.kwargs["preservar_separacao"], esperado)


if __name__ == "__main__":
    unittest.main()
