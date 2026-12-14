# YanNet1: versão base da entrega

Localiza concentrações candidatas de pintinhos na CAM 7 a partir do mapa semântico do SAM 3,
com pesos pré-treinados e sem treino. Esta é a versão adotada na entrega final: ela gera caixas
candidatas com a ocupação local máxima, sem atribuir as classes médio ou alto.

## Organização

| Arquivo | Conteúdo |
| --- | --- |
| `explorar_grupos.py` | Regra de ocupação e formação das caixas candidatas. |
| `avaliar_temporal.py` | Comparação temporal com a YanNet2 sobre mapas já calculados. Reutiliza as métricas de `yannet2.avaliar_video`. |
| `preparar.py`, `quadros.py` | Faixas da câmera e extração dos quadros de desenvolvimento. |
| `ambiente.py`, `comparar_sam3.py` | Verificação do ambiente e comparação das consultas ao SAM 3. |
| `cam7.json` | Faixas da CAM 7 em coordenadas normalizadas. |
| `piloto_sam3.ipynb` | Notebook do piloto, para execução local ou no Colab. |

`ambiente.py`, `comparar_sam3.py`, `preparar.py` e `quadros.py` têm cópias idênticas em
`src/yannet2/`. As cópias são mantidas de propósito: `preparar.py` e `quadros.py` usam a pasta
do próprio pacote para ler `cam7.json` e gravar as saídas, e cada versão tem sua configuração.
Mantê-las separadas preserva a reprodução de cada versão.

## Execução

Use Python 3.12 e um ambiente próprio, porque o SAM 3 exige dependências diferentes das do
detector. O acesso ao modelo `facebook/sam3` no Hugging Face precisa ser solicitado com a
própria conta. Na raiz do repositório:

```bash
python3.12 -m venv src/yannet1/.venv
source src/yannet1/.venv/bin/activate
python -m pip install --index-url https://download.pytorch.org/whl/cpu torch==2.15.0 torchvision==0.29.2
python -m pip install -r src/yannet1/requirements-sam3.txt
hf auth login
PYTHONPATH=src python -m yannet1.explorar_grupos --foto src/yannet1/referencia-cam7.png \
  --saida src/yannet1/outputs/cam7-reproducao --dispositivo cpu
```

A foto, o vídeo e as saídas (`outputs/`) não entram no Git. O método, os resultados e as
limitações estão em [YanNet](../../docs/docs/tecnico/yannet.mdx).
