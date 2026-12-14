# YanNet2: experimentos da Sprint 5

Histórico dos ajustes testados sobre a YanNet1: novas consultas ao SAM 3, delimitação por
núcleos, refinamento por atividade e tentativa de separar concentrações médias e altas. Os
ajustes não estabeleceram uma regra confiável e **não foram promovidos** à versão base, que
continua em [`src/yannet1/`](../yannet1/README.md).

## Organização

| Arquivo | Conteúdo |
| --- | --- |
| `explorar_grupos.py`, `concentracao.py` | Localização e classificação experimental da ocupação aparente. |
| `delimitar_grupos.py`, `selecionar_nucleos.py`, `refinar_atividade.py` | Delimitação espacial e refinamento por atividade. |
| `comparar_conceitos.py`, `revisar_referencias.py`, `diagnosticar_focos.py` | Comparação de consultas e revisão das referências visuais. |
| `avaliar_caixas.py`, `avaliar_localizacao.py`, `avaliar_video.py`, `calibrar_niveis.py` | Avaliação das caixas, da consistência temporal e dos limiares médio e alto. |
| `comparar_sprint4.py` | Reproduz as caixas da YanNet1 a partir de mapas salvos. |
| `*.json` | Configuração da CAM 7, referências revisadas e parâmetros dos experimentos. |
| `tests/` | Testes das rotinas de avaliação e delimitação. |

`ambiente.py`, `comparar_sam3.py`, `preparar.py` e `quadros.py` são cópias dos arquivos da
YanNet1; `preparar.py` e `quadros.py` leem a configuração da própria pasta.

## Execução

O ambiente é o mesmo descrito no [README da YanNet1](../yannet1/README.md), com
`src/yannet2/requirements-sam3.txt`. Os testes não carregam o SAM 3:

```bash
PYTHONPATH=src python -m pytest src/yannet2/tests
```

Os resultados e as limitações estão em [YanNet](../../docs/docs/tecnico/yannet.mdx#ajustes-yannet2).
