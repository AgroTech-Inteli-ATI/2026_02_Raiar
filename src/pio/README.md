# PIOFlow e YOLOPIO

Experimentos de detecção e contagem de galinhas a partir da base pública PIO: o PIOFlow, em
TensorFlow/Keras, e o YOLOPIO, um YOLO11n ajustado à base. A pasta também contém o
pós-processamento que converte as detecções do YOLOPIO em contagem por nível na câmera C1.

## Organização

| Caminho | Conteúdo |
| --- | --- |
| `PIOFlow.ipynb`, `YOLOPIO.ipynb` | Notebooks de treino e avaliação na base PIO. |
| `analise_imagens.ipynb` | Extração e inspeção dos quadros dos vídeos da Raiar. |
| `treinar_yolopio.py`, `validar_reproducao_pio.py` | Reprodução do treino do YOLOPIO e conferência na validação PIO. |
| `gerar_deteccoes.py`, `explorar_entrada.py`, `rodar_experimentos.py` | Detecções brutas e iterações do pós-processamento. |
| `avaliar_generalizacao.py`, `avaliar_video_inteiro.py`, `ajustar_final.py` | Validação temporal, teste noturno e ajuste final dos limiares. |
| `gerar_figuras.py`, `testar_video_novo.py` | Figuras da documentação e teste em um segundo vídeo. |
| `pos_processamento/` | Níveis, filtros, filtro temporal e métricas de contagem. |
| `relatorios/` | Resultados de cada experimento, em JSON e CSV. |
| `resultados/treinos_yolo11/pio_yolo11n/weights/best.pt` | Pesos treinados do YOLOPIO (cerca de 5 MB), versionados para reprodução. |

As mídias (`midias/`) e os demais resultados (`resultados/`) ficam fora do Git. A base PIO
deve ser extraída em `midias/PIO/data`. Os notebooks são entregues sem as imagens de saída;
as figuras finais estão na documentação.

## Execução

Com o ambiente da raiz preparado (`uv sync --frozen`), execute a partir de `src/pio/`:

```bash
python treinar_yolopio.py
PYTHONPATH=. pytest tests
```

Os comandos de cada etapa, os dados necessários e os resultados estão em
[PIOFlow e YOLOPIO](../../docs/docs/tecnico/pio.mdx#como-reproduzir).
