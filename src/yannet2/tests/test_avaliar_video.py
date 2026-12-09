import unittest

import numpy as np

from yannet2.avaliar_video import analisar_janela, associar, iterar_eventos, plano_amostras


def foco(ident=1, caixa=None):
    return {"id": ident, "caixa_xyxy": caixa or [100, 100, 200, 200]}


class CapturaFalsa:
    def __init__(self, pts):
        self.pts, self.indice = pts, -1

    def grab(self):
        self.indice += 1
        return self.indice < len(self.pts)

    def get(self, _):
        return self.pts[self.indice] * 1000

    def retrieve(self):
        return True, np.full((2, 2, 3), self.indice, dtype=np.uint8)


class AvaliarVideoTest(unittest.TestCase):
    def test_plano_tem_quinze_amostras_sem_associar_janelas_distantes(self):
        plano = plano_amostras([120, 420, 840], 4, 2, 12)
        self.assertEqual(len(plano), 15)
        self.assertEqual([a["alvo_s"] for a in plano[:5]], [116, 118, 120, 122, 124])
        self.assertEqual(len({a["janela_s"] for a in plano}), 3)
        with self.assertRaises(ValueError):
            plano_amostras([5], 4, 2, 12)

    def test_alvos_usam_pts_variavel_inclusive_dois_alvos_no_mesmo_quadro(self):
        captura = CapturaFalsa([0, .14, .27, .51])
        eventos = [(.1, "a"), (.24, "b"), (.25, "c"), (.5, "d")]
        obtidos = list(iterar_eventos(captura, eventos))
        self.assertEqual([p for p, _, _ in obtidos], [.14, .27, .51])
        self.assertEqual(obtidos[1][2], ["b", "c"])
        self.assertEqual(int(obtidos[1][1][0, 0, 0]), 2)

    def test_contexto_incompleto_nao_e_aceito_silenciosamente(self):
        with self.assertRaises(ValueError):
            list(iterar_eventos(CapturaFalsa([0, .1, .2]), [(.5, "faltante")]))

    def test_associacao_independe_da_numeracao_local(self):
        antes = [foco(1), foco(2, [300, 100, 400, 200])]
        depois = [foco(1, [300, 100, 400, 200]), foco(2)]
        pares = associar(antes, depois)
        self.assertEqual({(i, j) for i, j, _ in pares}, {(0, 1), (1, 0)})
        r = analisar_janela([{"pts_s": 10, "focos": antes},
                             {"pts_s": 12, "focos": depois}], 400)
        self.assertEqual([a["id_foco_local"] for a in r["trajetorias_de_associacao"][0]["amostras"]], [1, 2])

    def test_uma_proposta_nao_e_associada_a_dois_focos(self):
        atuais = [foco(1, [100, 100, 150, 200]), foco(2, [150, 100, 200, 200])]
        self.assertEqual(len(associar([foco()], atuais)), 1)

    def test_proposta_isolada_so_e_contada_no_interior_da_janela(self):
        def janela(focos):
            return [{"pts_s": i * 2, "focos": fs} for i, fs in enumerate(focos)]
        centro = analisar_janela(janela([[], [foco()], []]), 400)
        self.assertEqual(len(centro["associacoes_isoladas_internas"]), 1)
        self.assertEqual(centro["eventos_sem_correspondencia"], 2)
        for extremidade in ([[foco()], [], []], [[], [], [foco()]]):
            r = analisar_janela(janela(extremidade), 400)
            self.assertEqual(r["associacoes_isoladas_internas"], [])

    def test_mudanca_geometrica_e_sinal_de_revisao_sem_calcular_acuracia(self):
        amostras = [{"pts_s": 10, "focos": [foco()]},
                    {"pts_s": 12, "focos": [foco(9, [130, 125, 170, 175])]}]
        r = analisar_janela(amostras, 400)
        self.assertEqual(r["sinais_revisao_geometrica"], 1)
        self.assertNotIn("precisao", r)
        self.assertNotIn("recall", r)


if __name__ == "__main__":
    unittest.main()
