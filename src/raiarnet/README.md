# RaiarNet

Modelo de identificação e contagem direta de aves nos níveis N0, N1 e N2 do Jump Start,
escrito do zero em PyTorch, sem pesos pré-treinados. Foi treinado e avaliado na câmera C1.
Não faz parte da imagem `raiar/vision`; o Dockerfile próprio está em
[`docker/raiarnet/`](../../docker/raiarnet/).

## Organização

| Pasta | Conteúdo |
| --- | --- |
| `preprocessing/` | Realce dos quadros, máscaras e regiões de interesse por nível. |
| `models/` | Arquitetura, perdas, decodificação e inferência (`predict.py`). |
| `training/` | Conjunto de dados e laço de treino. |
| `evaluation/` | Métricas, benchmark contra o Chicken-YOLO e figuras. |
| `labeling/` | Rotulagem assistida: extração de quadros, propostas e anotação por pontos. |
| `baseline/` | Reimplementação do Chicken-YOLO sobre o YOLO11n, usada como comparação. |
| `configs/` | Calibração dos níveis da câmera C1, partições do conjunto e configurações de dados. |
| `reports/` | Resultados das avaliações e relatório do piloto com o vídeo da Raiar. |
| `img/` | Vídeos e fotos recebidos da Raiar, usados no piloto e no DVR simulado do Compose. |

`data/`, `runs/` e `outputs/` guardam dados e resultados locais e não entram no Git.

## Execução

Com o ambiente da raiz preparado (`uv sync --frozen`), execute dentro de `src/raiarnet/`:

```bash
python -m training.train_raiarnet --name r1 --iters 3000
python -m models.predict --source video.mp4 --weights runs/raiarnet/r1/best.pt --out outputs/c1
python -m evaluation.benchmark --raiarnet runs/raiarnet/r1/best.pt
```

O checkpoint `best.pt` não está no Git: ele é produzido pelo treino. O método, a anotação, os
resultados e as limitações estão em [RaiarNet: método e reprodução](../../docs/docs/tecnico/raiarnet.mdx).
