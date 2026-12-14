# Detector de aves (`chicken_yolo`)

Pacote Python que detecta as aves visíveis com YOLO pré-treinado, conta as aves por nível
quando a câmera tem zonas calibradas, grava o histórico em SQLite e envia as análises ao
backend. É o código que roda no nó de borda dentro da imagem `raiar/vision`
([`docker/chicken-yolo/Dockerfile`](../../docker/chicken-yolo/Dockerfile)).

## Instalação

Na raiz do repositório, com Python 3.11 a 3.13 e [uv](https://docs.astral.sh/uv/):

```bash
uv sync --frozen
uv run --frozen chicken-yolo prepare-model
```

`chicken-yolo` e `raiar-vision` são o mesmo comando. `chicken-yolo --help` lista os
subcomandos:

| Subcomando | Uso |
| --- | --- |
| `prepare-model` | Baixa e registra os pesos (`poultryvision` ou `coco`). |
| `predict` | Processa uma imagem, um vídeo ou uma pasta local. |
| `run` | Captura câmeras continuamente (RTSP, USB ou arquivo) e grava uma análise por intervalo. |
| `sync` | Envia ao backend as análises pendentes do SQLite local. |
| `extract`, `crop`, `prepare-dataset` | Extração de quadros, recortes e preparação de dados para treino. |
| `train`, `evaluate`, `benchmark`, `export` | Ajuste fino, avaliação com referências revisadas, medição de recursos e exportação. |

## Organização

| Caminho | Conteúdo |
| --- | --- |
| `cli.py` | Entrada da linha de comando. |
| `detector.py`, `pipeline.py`, `zones.py` | Inferência, montagem da análise e contagem por nível. |
| `capture.py`, `live.py` | Leitura contínua das câmeras. |
| `storage.py`, `sync.py` | Histórico SQLite e envio ao backend. |
| `registration.py`, `provision_node.py` | Registro das fontes de câmera e credencial do Raspberry. |
| `configs/` | Configurações de inferência, treino, dataset e exemplo de zonas de câmera. |
| `models/registry.yaml` | Registro dos modelos; os pesos baixados ficam em `models/pretrained/` e não entram no Git. |
| `notebooks/` | Notebook de visualização das detecções. |
| `tests/` | Testes automatizados e bancadas de integração com o backend. |

## Testes

```bash
uv run --frozen pytest
uv run --frozen ruff check src
```

A documentação completa está em [Detecção de aves com YOLO](../../docs/docs/tecnico/yolo.mdx)
e em [Captura e operação](../../docs/docs/tecnico/captura-operacao.mdx).
