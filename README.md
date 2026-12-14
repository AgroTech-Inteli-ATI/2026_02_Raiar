# Raiar Orgânicos — AgroTech Inteli

Projeto da AgroTech Inteli com a Raiar Orgânicos para acompanhar, por visão computacional, a
distribuição das aves visíveis nos níveis do Jump Start durante a recria.

O sistema lê as câmeras do aviário em um nó de borda (Raspberry Pi), detecta as aves, guarda
as análises em uma fila local e as envia a uma API. O painel web consulta a API e mostra o
mapa do aviário e o estado das câmeras.

**Documentação completa:** <https://agrotech-inteli-ati.github.io/2026_02_Raiar/>
(fonte em [`docs/`](docs/)).

## Por onde começar

| Se você quer… | Leia |
| --- | --- |
| Entender a solução, o escopo e os resultados | [A solução e seu escopo](docs/docs/index.mdx) e [Resultados e validação](docs/docs/resultados.mdx) |
| Instalar a API, o painel e o detector e testar uma análise de ponta a ponta | [Manual de instalação e configuração](docs/docs/instalacao.md) |
| Preparar o Raspberry Pi e a captura no aviário | [Dispositivo de borda](docs/docs/tecnico/dispositivo.mdx) e [Captura e operação](docs/docs/tecnico/captura-operacao.mdx) |
| Saber o que falta para a operação em campo | [Próximos passos](docs/docs/proximos-passos.md) |
| Avaliar custos e retorno | [Análise financeira](docs/docs/apoio/financeiro.mdx) |

## Estrutura do repositório

```text
.
├── compose.yaml            # Serviços do nó de borda: vision, sync e DVR simulado
├── compose.usb.yaml        # Override para câmera USB (/dev/video0)
├── .env.exemplo            # Variáveis do nó de borda (copie para .env)
├── docker/                 # Dockerfiles do detector (raiar/vision) e da RaiarNet
├── docs/                   # Site de documentação (Docusaurus)
├── src/
│   ├── backend/            # API HTTP (Node.js, Fastify, PostgreSQL)
│   ├── frontend/           # Painel web (React, Vite)
│   ├── database/           # Esquema e migrações SQL do PostgreSQL
│   ├── chicken_yolo/       # Detector YOLO do nó de borda: captura, contagem e envio
│   ├── edge/               # Scripts de preparação do Raspberry Pi
│   ├── raiarnet/           # Modelo de contagem por nível construído do zero
│   ├── pio/                # Experimentos PIOFlow e YOLOPIO e pós-processamento
│   ├── yannet1/            # YanNet: localização de agrupamentos (versão base)
│   └── yannet2/            # YanNet: experimentos da Sprint 5
├── supabase/               # Edge Function de ingestão (alternativa à API)
├── pyproject.toml, uv.lock # Pacote Python do detector e dependências fixadas
├── CONTRIBUTING.md         # Padrões da documentação
└── LICENSE
```

Cada pasta de `src/`, `docker/` e `supabase/` tem um README próprio com o conteúdo e os
comandos daquele componente.

## Requisitos

| Componente | Requisitos |
| --- | --- |
| API, painel e documentação | Node.js 22.12 ou superior e npm (versão em [`.nvmrc`](.nvmrc)) |
| Banco local | Docker com Docker Compose |
| Detector e modelos | Python 3.11 a 3.13 (referência: 3.12, em [`.python-version`](.python-version)) e [uv](https://docs.astral.sh/uv/) |
| Nó de borda | Raspberry Pi 4 com Arch Linux ARM e Docker |

Os comandos abaixo usam bash. O [manual de instalação](docs/docs/instalacao.md) traz o roteiro
completo, inclusive o teste de ponta a ponta.

## Executar localmente

### API e banco

```bash
cd src/backend
npm ci
cp .env.exemplo .env          # preencha os dois tokens com segredos distintos
docker compose up -d database
npm run migrate
npm run dev                   # http://127.0.0.1:3000
```

Detalhes de configuração, rotas e autenticação em [`src/backend/README.md`](src/backend/README.md).

### Painel

```bash
cd src/frontend
npm ci
cp .env.exemplo .env.local    # deixe VITE_API_BASE_URL vazia para o modo demonstrativo
npm run dev                   # http://localhost:5173
```

Para usar a API local, preencha `RAIAR_DEV_API_TOKEN` com o mesmo valor de `RAIAR_API_TOKEN`
do backend. Veja [`src/frontend/README.md`](src/frontend/README.md).

### Detector

Na raiz do repositório:

```bash
uv sync --frozen
uv run --frozen chicken-yolo prepare-model
uv run --frozen chicken-yolo predict --source caminho/para/imagem.jpg
```

O comando informa a pasta com `results.jsonl`, `counts.csv` e as imagens anotadas; o histórico
fica em `outputs/results.sqlite3`. O modelo padrão é o
[PoultryVision](https://huggingface.co/Williamsanderson/PoultryVision); `prepare-model coco`
prepara a variante genérica. A contagem por nível exige zonas calibradas para a câmera; sem
elas, o detector informa a quantidade de aves e mantém o nível indeterminado. Veja
[`src/chicken_yolo/README.md`](src/chicken_yolo/README.md).

### Documentação

```bash
cd docs
npm ci
npm run start                 # servidor local com recarga automática
npm run build                 # falha se houver link, âncora ou imagem quebrada
```

## Execução com Docker

O `compose.yaml` da raiz descreve os serviços do nó de borda. Todos usam a imagem
`raiar/vision`, construída a partir de [`docker/chicken-yolo/Dockerfile`](docker/chicken-yolo/Dockerfile).

| Serviço | Profile | O que faz |
| --- | --- | --- |
| `vision` | `captura` | Executa `raiar-vision run`: lê as câmeras (RTSP, USB ou arquivo) e grava uma análise por câmera a cada intervalo na fila SQLite. |
| `sync` | sempre ativo | Envia as análises pendentes ao receptor a cada 300 segundos; falhas de rede não encerram o laço. |
| `dvr-sim` e `dvr-sim-feed` | `simulacao` | DVR de teste: um servidor RTSP que repete um vídeo de `src/raiarnet/img` como se fosse uma câmera. |

### Configuração

```bash
cp .env.exemplo .env
chmod 600 .env
sudo install -d -o 1000 -g 1000 -m 0750 /opt/raiar/data /opt/raiar/config /opt/raiar/models
```

O `.env` guarda a URL RTSP do DVR e o token de sincronização: mantenha-o fora do Git. As
variáveis estão comentadas em [`.env.exemplo`](.env.exemplo). O receptor padrão
(`RAIAR_SYNC_URL`) é a rota `POST /ingest-analyses` da API; a
[Edge Function do Supabase](supabase/README.md) é a alternativa. Os dados do SQLite e as saídas
ficam em `/opt/raiar/data`, que sobrevive à recriação dos containers. Para várias câmeras, crie
`/opt/raiar/config/cameras.yaml` (formato no [manual](docs/docs/instalacao.md)).

Não compartilhe a saída de `docker compose config` nem de `docker inspect` sem remover as
variáveis: elas contêm credenciais.

### Testar com o DVR simulado

```bash
RAIAR_CAMERA_SOURCE=rtsp://dvr-sim:8554/camera1 \
  docker compose --profile captura --profile simulacao up -d --build dvr-sim dvr-sim-feed vision
docker compose --profile captura --profile simulacao logs -f vision
```

Os logs mostram linhas com `camera=...`, `status=...` e `aves=...`. Encerre com
`docker compose --profile captura --profile simulacao down`.

### Câmera real

```bash
docker compose --profile captura up -d --build                                # DVR por RTSP
docker compose -f compose.yaml -f compose.usb.yaml --profile captura up -d    # câmera USB
```

Para RTSP, prefira o substream H.264 de cada canal, para reduzir o uso de CPU do Raspberry Pi.
Para USB, defina `RAIAR_CAMERA_SOURCE=/dev/video0` e `VIDEO_GID` com o resultado de
`getent group video | cut -d: -f3`; somente o override USB concede acesso ao dispositivo.

`MODELO` (padrão `coco`) escolhe os pesos embutidos durante o build; ao mudá-lo, reconstrua a
imagem. Um checkpoint próprio pode ser colocado em `/opt/raiar/models`, montado somente para
leitura no container, e indicado com `--weights`.

### Imagem para o Raspberry Pi

Para construir em um computador x86 e levar a imagem ARM64 ao Raspberry Pi:

```bash
docker buildx build --platform linux/arm64 --build-arg MODELO=coco \
  -f docker/chicken-yolo/Dockerfile -t raiar/vision:0.1.0 --load .
docker save raiar/vision:0.1.0 | gzip | ssh raiar@IP_DA_RASPBERRY 'gunzip | docker load'
```

No Raspberry Pi, use a mesma `RAIAR_TAG` no `.env`. O procedimento completo, os limites de CPU
e memória e as alternativas de build estão em [Serviços no nó de borda](docs/docs/tecnico/servicos.mdx).

## Testes

| Componente | Comandos |
| --- | --- |
| Detector (`chicken_yolo`) | `uv run --frozen pytest` e `uv run --frozen ruff check src` |
| API (`src/backend`) | `npm run check`, `npm test` e `npm run build` |
| Painel (`src/frontend`) | `npm test` e `npm run build` |
| Pós-processamento PIO (`src/pio`) | `PYTHONPATH=. pytest tests` |
| YanNet2 (`src/yannet2`) | `PYTHONPATH=src python -m pytest src/yannet2/tests`, a partir da raiz |
| Edge Function (`supabase`) | `deno test supabase/functions/ingest-analyses/handler_test.ts` |
| Documentação (`docs`) | `npm run build` |

O CI do GitHub executa os testes da API a cada mudança em `src/backend` ou `src/database` e
publica a documentação a cada push na `main`.

## Modelos de visão computacional

| Modelo | Pasta | Estado |
| --- | --- | --- |
| Detector YOLO pré-treinado | [`src/chicken_yolo`](src/chicken_yolo/README.md) | Usado no nó de borda e na imagem `raiar/vision`. |
| RaiarNet | [`src/raiarnet`](src/raiarnet/README.md) | Modelo construído do zero e avaliado na câmera C1; fora da imagem do nó. |
| PIOFlow e YOLOPIO | [`src/pio`](src/pio/README.md) | Experimentos na base PIO e pós-processamento por nível. |
| YanNet | [`src/yannet1`](src/yannet1/README.md) e [`src/yannet2`](src/yannet2/README.md) | Protótipo de localização de agrupamentos com SAM 3. |

As condições e os limites de cada avaliação estão em
[Resultados e validação](docs/docs/resultados.mdx). Os pesos baixados, os dados e as saídas dos
experimentos não entram no Git, com exceção dos pesos do YOLOPIO, versionados para reprodução.

## Licença

Distribuído sob a licença MIT. Veja [`LICENSE`](LICENSE).
