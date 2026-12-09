---
title: Manual de instalação e configuração
sidebar_label: Instalação e configuração
sidebar_position: 1
description: Guia para instalar o painel, a API e o detector da Raiar, configurar as câmeras e verificar a chegada das análises ao banco.
---

# Manual de instalação e configuração

Para conferir a instalação em um computador, suba o PostgreSQL, inicie a API e o painel, cadastre uma câmera de teste e processe uma imagem do repositório. O teste termina quando a API devolve a análise com o mesmo identificador gravado pelo detector. Para instalar no aviário, use depois as instruções de captura contínua no Raspberry Pi.

## O que instalar

| Onde | Ferramentas | Função |
| --- | --- | --- |
| Computador de desenvolvimento | Git, Node.js 22.12 ou superior e npm | Executar a API e o painel. Essa versão de Node atende também ao Vite e ao site de documentação. |
| Máquina do banco | Docker com o plugin Compose v2 e suporte a containers Linux, ou um PostgreSQL já disponível | O Compose de `src/backend` fornece PostgreSQL 16 para desenvolvimento. |
| Computador que fará o teste com imagem | uv e Python 3.12 | Executar o detector em CPU. O projeto aceita Python de 3.11 a 3.13 e fixa 3.12 em `.python-version`. |
| Nó de borda, para captura contínua | Docker com Compose v2, acesso à fonte de vídeo e armazenamento persistente | A imagem Docker inclui Python, FFmpeg e o detector. O equipamento de referência é um Raspberry Pi 4 de 4 GB com Linux ARM de 64 bits. |

O primeiro download das dependências, imagens e pesos exige acesso à internet. Os exemplos locais usam **PowerShell**. Os comandos da seção do Raspberry Pi usam **Bash**. Em cada novo terminal, comece na raiz do projeto.

```powershell
git clone https://github.com/AgroTech-Inteli-ATI/2026_02_Raiar.git
cd 2026_02_Raiar
node --version
npm --version
docker compose version
uv --version
```

Se você já tem o repositório, abra a pasta existente. No Windows, inicie o Docker Desktop e confira com `docker info` se o servidor responde. Se o PowerShell bloquear `npm.ps1`, use `npm.cmd` no lugar de `npm` nos comandos do guia.

Há dois arquivos Compose independentes. O da raiz executa **visão e sincronização**. O de `src/backend` executa **somente o banco**. A API e o painel têm seus próprios comandos e arquivos de configuração. Guarde os arquivos preenchidos (`.env`, `.env.local` e qualquer YAML com a senha do DVR) fora do controle de versão. Use os arquivos de exemplo apenas como modelos.

## Iniciar o banco e a API

No **terminal 1**, instale as dependências do backend e crie a configuração local.

```powershell
cd src/backend
npm ci
if (!(Test-Path .env)) { Copy-Item .env.exemplo .env }
```

Abra `src/backend/.env` em um editor. Mantenha os valores abaixo para o banco local e substitua os dois tokens do exemplo. Para gerar cada token, execute `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))" | Set-Clipboard` e cole o valor no editor. Execute o comando uma segunda vez para o outro token. A API exige dois valores diferentes de pelo menos 32 caracteres.

| Variável | Configuração local | Uso |
| --- | --- | --- |
| `DATABASE_URL` | `postgresql://raiar:raiar_local@127.0.0.1:5432/raiar` | Banco, usuário e senha do Compose de desenvolvimento. |
| `DATABASE_SSL` | `false` | Conexão local. O backend exige `true` para um banco remoto. |
| `HOST` e `PORT` | `127.0.0.1` e `3000` | Endereço em que a API recebe requisições. |
| `RAIAR_API_TOKEN` | Primeiro segredo gerado | Acesso de gestor aos cadastros e às consultas. |
| `RAIAR_SYNC_TOKEN` | Segundo segredo gerado | Autenticação do detector em `POST /ingest-analyses`. |

Se escolher outra senha antes da primeira inicialização, defina `POSTGRES_PASSWORD` no mesmo arquivo e ajuste `DATABASE_URL`. Em um volume já inicializado, a alteração no arquivo, por si só, não troca a senha do usuário PostgreSQL.

```powershell
docker compose up -d database
docker compose exec database pg_isready -U raiar -d raiar
npm run migrate
npm run dev
```

Espere o `pg_isready` informar `accepting connections` antes de migrar. O migrador cria o esquema inicial em um banco vazio e aplica as migrações disponíveis em ordem. Em uma instalação existente, faça backup antes da atualização. Use um usuário com permissão para alterar o esquema. Uma nova execução sobre o banco atualizado informa `Banco atualizado.`. Deixe a API em execução.

No **terminal 2**, na raiz, verifique tanto o processo HTTP quanto o acesso ao banco. O Node lê o segredo do arquivo e o PowerShell o mantém na variável usada pelo cabeçalho.

```powershell
$api = 'http://127.0.0.1:3000'
$apiToken = node --env-file=src/backend/.env -p "process.env.RAIAR_API_TOKEN"
$headers = @{ Authorization = "Bearer $apiToken" }
Invoke-RestMethod "$api/health"
Invoke-RestMethod "$api/ready" -Headers $headers
```

A primeira resposta deve conter `status: ok`. A segunda também deve conter `database: connected`. Mantenha esse terminal aberto para os cadastros e o teste de envio.

## Cadastrar a origem dos dados

Em uma **base de desenvolvimento vazia**, execute o bloco abaixo no terminal 2. Ele cria um dispositivo, um lote, um aviário de recria e uma câmera vinculada aos IDs devolvidos pela API. Se já houver cadastros, consulte `GET /raspberries`, `/lots`, `/aviaries` e `/cameras` com o mesmo cabeçalho e reutilize os registros corretos.

```powershell
function Novo-Cadastro($recurso, $dados) {
    Invoke-RestMethod "$api/$recurso" -Method Post -Headers $headers -ContentType 'application/json' -Body ($dados | ConvertTo-Json)
}
$no = Novo-Cadastro 'raspberries' @{ name = 'No de teste'; hostname = 'raiar-teste' }
$lote = Novo-Cadastro 'lots' @{ name = 'Lote de teste' }
$aviario = Novo-Cadastro 'aviaries' @{ name = 'Aviario de teste'; number = 1; type = 'rearing'; current_lot_id = $lote.id }
$camera = Novo-Cadastro 'cameras' @{ name = 'Camera de teste'; raspberry_id = $no.id; aviary_id = $aviario.id }
$camera.id
```

Guarde o **ID numérico da câmera**. A ingestão usa esse ID para localizar o aviário e consulta o histórico de ocupação no instante da captura para identificar o lote. Uma câmera física transferida para outro aviário precisa de um novo cadastro. Preserve o ID anterior até enviar a fila de capturas daquele local. [Cadastros e histórico de ocupação](../tecnico/backend.mdx).

## Abrir o painel

No **terminal 3**, prepare o frontend.

```powershell
cd src/frontend
npm ci
if (!(Test-Path .env.local)) { Copy-Item .env.example .env.local }
```

Em `src/frontend/.env.local`, mantenha `VITE_API_BASE_URL=/api` e `RAIAR_BACKEND_URL=http://127.0.0.1:3000`. Copie o valor de `RAIAR_API_TOKEN` do backend para `RAIAR_DEV_API_TOKEN`. O proxy do Vite acrescenta esse token ao encaminhar a chamada para a API. Reserve o prefixo `VITE_` para valores públicos, pois essas variáveis podem entrar no código entregue ao navegador.

```powershell
npm run dev
```

Abra `http://localhost:5173/`. O indicador de conexão usa `/health`, e os filtros carregam aviários e câmeras da API. Confira se os nomes recém-cadastrados aparecem. A aba de alertas ainda exibe exemplos porque o backend não oferece `GET /alerts`. Para conferir uma captura real, use a consulta da próxima seção. [Dashboard e integração disponível](../painel/visao-geral.mdx).

## Verificar uma análise de ponta a ponta

Use o **terminal 2**, na raiz, com uma cópia de desenvolvimento do projeto. O ensaio cria uma fila SQLite separada para a imagem de teste e envia apenas essa fila ao destino indicado.

```powershell
uv python install 3.12
uv sync --frozen
uv run --frozen chicken-yolo prepare-model
$imagem = 'src/raiarnet/img/WhatsApp Image 2026-09-29 at 12.54.55.jpeg'
$ensaio = 'outputs/ensaio-' + [guid]::NewGuid().ToString()
New-Item -ItemType Directory -Path $ensaio | Out-Null
$config = "$ensaio/inference.yaml"
(Get-Content src/chicken_yolo/configs/inference.yaml) -replace '^database:.*', "database: $ensaio/results.sqlite3" | Set-Content $config
$saida = "$ensaio/resultado"
uv run --frozen chicken-yolo predict --config "$config" --source "$imagem" --camera-id $camera.id --output "$saida"
```

O modelo local padrão é **PoultryVision**. O resumo deve indicar um quadro processado. A pasta indicada em `$saida` contém `results.jsonl`, `counts.csv` e `annotated/`. Com zonas ainda sem calibração, o detector registra a contagem visível sem distribuí-la por nível. O exemplo omite a hora de captura porque o horário original da foto não foi confirmado. Para material com horário conhecido, informe `--captured-at` com data, hora e fuso.

```powershell
$registro = Get-Content -Raw "$saida/results.jsonl" | ConvertFrom-Json
$env:RAIAR_SYNC_TOKEN = node --env-file=src/backend/.env -p "process.env.RAIAR_SYNC_TOKEN"
uv run --frozen chicken-yolo sync --database "$ensaio/results.sqlite3" --url "$api/ingest-analyses"
Invoke-RestMethod "$api/analyses/$($registro.analise_id)" -Headers $headers |
    Select-Object id, camera_id, aviary_id, status, lot_association_status
```

Em uma fila nova com uma imagem válida, espere `sent: 1`, `accepted: 1` e `pending: 0`. O `id` da consulta deve ser igual a `analise_id` no JSONL e `camera_id` deve ser o do cadastro. Para uma captura sem horário, o estado esperado do vínculo com o lote é `no_capture_time`. Esse teste usa HTTP de loopback porque o sincronizador e a API estão no mesmo computador.

## Configurar a captura contínua no nó de borda

Para um Raspberry Pi novo, siga o procedimento do cartão e do primeiro boot. O roteiro identifica o disco que será formatado, prepara o Arch Linux ARM, habilita Docker e configura os grupos de acesso à câmera. As etapas seguintes começam com Docker operacional e uma cópia do repositório no nó. [Provisionamento do Raspberry Pi 4](../tecnico/dispositivo.mdx).

Na raiz do projeto, prepare os diretórios persistentes. O processo do container usa UID e GID `1000`. Restrinja a leitura dos arquivos que contenham senhas e assegure que o UID 1000 consiga ler a configuração e gravar os resultados.

```bash
sudo install -d -o 1000 -g 1000 -m 0750 /opt/raiar/data /opt/raiar/config /opt/raiar/models
umask 077
test -f .env || cp .env.exemplo .env
chmod 600 .env
```

Edite o **`.env` da raiz** no nó. O Compose exige valores para `RAIAR_CAMERA_SOURCE`, `RAIAR_SYNC_URL` e `RAIAR_SYNC_TOKEN` ao interpretar a configuração. Configure-os mesmo quando iniciar somente a captura.

| Variável | Valor ou critério |
| --- | --- |
| `RAIAR_CAMERA_SOURCE` | URL RTSP do canal do DVR, `/dev/video0` no Linux ou `rtsp://dvr-sim:8554/camera1` para simular. |
| `RAIAR_CAMERA_ID` | ID numérico da câmera ativa cadastrada no backend. |
| `RAIAR_INTERVAL_SECONDS` | Intervalo de amostragem em segundos. Padrão e mínimo de `5` por câmera. |
| `RAIAR_SYNC_URL` | URL HTTPS do receptor acessível **a partir do container**, por exemplo `https://api.seu-dominio.example/ingest-analyses`. Dentro do container, `127.0.0.1` aponta para o próprio container. |
| `RAIAR_SYNC_TOKEN` | Mesmo segredo configurado no receptor de ingestão. |
| `RAIAR_DATA` e `RAIAR_CONFIG` | Por padrão, `/opt/raiar/data` recebe a fila SQLite e as saídas, e `/opt/raiar/config` é montado em `/app/config` para leitura. |
| `RAIAR_ZONES` | Opcional. Caminho de um arquivo calibrado dentro do container, por exemplo `/app/config/zonas-1.yaml`. Deixe vazio no primeiro teste. |
| `MODELO` e `RAIAR_TAG` | O Compose usa `coco` e a tag `0.1.0` por padrão. Para usar PoultryVision, defina `MODELO=poultryvision` e reconstrua a imagem. Os pesos selecionados entram no build. |

### Simular o DVR antes de conectar uma câmera

Para testar só a captura, use a fonte simulada e mantenha os valores fictícios de sincronização do arquivo de exemplo. Os comandos abaixo iniciam apenas os três serviços necessários. O alimentador repete o vídeo H.264 fornecido em `src/raiarnet/img`. Para outro vídeo compatível, defina `RAIAR_SIM_DIR` como a pasta no host e `RAIAR_SIM_VIDEO` como o nome do arquivo.

```bash
docker compose --profile captura --profile simulacao config -q
docker compose --profile captura build vision
docker compose --profile captura --profile simulacao up -d dvr-sim dvr-sim-feed vision
docker compose --profile captura --profile simulacao logs -f vision
```

Procure linhas com `camera=...`, `status=...` e `aves=...`. Uma contagem zero pode ser um resultado válido. Saia dos logs com `Ctrl+C` e confira `/opt/raiar/data/live/results.jsonl` e `/opt/raiar/data/results.sqlite3` se manteve o diretório padrão. Para encerrar a simulação antes de trocar de fonte, execute `docker compose --profile captura --profile simulacao down`. [Teste do DVR e significado dos logs](../tecnico/captura-operacao.mdx).

### Usar um DVR real ou câmera USB

Para **RTSP**, obtenha o endereço do canal, uma credencial de leitura e o caminho do fluxo no DVR. Use, se disponível, o substream H.264. Configure `RAIAR_CAMERA_SOURCE=rtsp://USUARIO:SENHA@IP_DO_DVR:554/CAMINHO_DO_CANAL` com os valores reais no arquivo privado, ajuste o ID e a URL HTTPS do receptor e inicie a captura com envio.

```bash
docker compose --profile captura up -d --build
docker compose --profile captura ps
docker compose --profile captura logs --tail 30 vision sync
```

Para **USB no Linux**, confirme o dispositivo com `v4l2-ctl --list-devices`. O arquivo adicional do repositório mapeia `/dev/video0`. Defina `RAIAR_CAMERA_SOURCE=/dev/video0` e copie o número retornado por `getent group video | cut -d: -f3` para `VIDEO_GID` no `.env`. Use os dois arquivos Compose nas operações desse modo.

```bash
docker compose -f compose.yaml -f compose.usb.yaml --profile captura up -d --build
```

Para **mais de uma câmera**, crie `cameras.yaml` dentro de `RAIAR_CONFIG` no host. Quando presente, esse arquivo passa a definir as fontes no lugar da câmera individual do ambiente. Mantenha `RAIAR_CAMERA_SOURCE` preenchida para o Compose. No exemplo abaixo, substitua os IDs pelos respectivos cadastros.

```yaml
cameras:
  - id: 12
    source: "rtsp://USUARIO:SENHA@IP_DO_DVR:554/CANAL_1"
    interval_seconds: 5
    zones: /app/config/zonas-12.yaml
  - id: 13
    source: "rtsp://USUARIO:SENHA@IP_DO_DVR:554/CANAL_2"
    enabled: false
```

Omita `zones` até calibrar o enquadramento. Use `src/chicken_yolo/configs/cameras/camera-example.yaml` como molde, ajuste a resolução de referência e os polígonos normalizados e grave o ID como **texto** (por exemplo, `camera_id: "12"`). Marque `calibrated: true` após revisar as zonas daquela câmera. Para recarregar o YAML, execute `docker compose --profile captura restart vision`. Para aplicar mudanças no `.env`, use novamente `up -d` com o mesmo perfil e os mesmos arquivos Compose.

O serviço `sync` tenta enviar até 100 análises por ciclo, a cada 300 segundos. Só os IDs confirmados pelo receptor saem da fila de pendências. Após o primeiro ciclo, consulte `GET /analyses?camera_id=12` com o token da API e o ID real. Compare o ID da análise recebida com o JSONL do nó. Se a API central estiver no computador de desenvolvimento e ainda não houver um endpoint HTTPS acessível ao nó, use o teste local da seção anterior para verificar o envio.

## Publicação e serviços opcionais

| Componente | Configuração |
| --- | --- |
| API em servidor | Em `src/backend`, execute `npm ci`, `npm run build`, `npm run migrate:prod` e `npm start`. Mantenha `src/database/` na mesma estrutura relativa ao backend. Configure um proxy reverso HTTPS e um processo supervisionado para a API. |
| PostgreSQL remoto ou Supabase | Em `DATABASE_URL`, use uma conexão PostgreSQL direta ou um pooler em modo *session*. Defina `DATABASE_SSL=true`. Se o provedor exigir uma CA própria, configure `NODE_EXTRA_CA_CERTS` antes de executar as migrações e a API. |
| Autenticação de usuários | Para aceitar JWT do Supabase, configure juntas `SUPABASE_URL` (HTTPS) e `SUPABASE_PUBLISHABLE_KEY` no backend. O papel vem de `app_metadata.role` e pode ser `gestor` ou `operador`. |
| Painel estático | Em `src/frontend`, execute `npm ci` e `npm run build`. Publique `dist/` e configure `/api` na mesma origem para encaminhar as requisições ao backend, retirando o prefixo. O painel ainda não implementa login. Para expor consultas protegidas, integre autenticação de usuário no servidor e preserve as permissões. O token de gestor do proxy local dá acesso administrativo e deve ficar fora do navegador e de proxies públicos sem autenticação. |
| Ingestão pela Edge Function | Como alternativa ao endpoint Node, aplique as migrações no banco do projeto Supabase, configure o segredo `RAIAR_SYNC_TOKEN` da função e publique `ingest-analyses` com validação do token próprio. No nó, use `https://PROJECT_REF.supabase.co/functions/v1/ingest-analyses`. A chave de serviço fica na função. [Publicação da função de ingestão](../tecnico/backend.mdx). |
| Site da documentação | Em `docs`, execute `npm ci` e `npm run start -- --port 3001`. Abra `http://localhost:3001/2026_02_Raiar/`. A porta 3001 permite manter a API na 3000. `npm run build` gera o site estático em `docs/build/`. |

Os notebooks e modelos experimentais têm dependências e dados próprios. Para abrir o notebook do detector, execute na raiz `uv sync --frozen --group notebooks` e `uv run --frozen --group notebooks jupyter lab src/chicken_yolo/notebooks/visualizar-deteccoes.ipynb`. A RaiarNet usa um checkpoint `best.pt` obtido separadamente. YOLOPIO e YanNet têm roteiros próprios para reproduzir os ensaios. [RaiarNet](../tecnico/raiarnet.mdx) · [YOLOPIO](../tecnico/pio.mdx) · [YanNet](../tecnico/yannet.mdx).

## Diagnóstico e encerramento

| Sintoma | Onde verificar e como corrigir |
| --- | --- |
| A API encerra na partida ou a migração falha | Em `src/backend`, confira `docker compose ps`, `pg_isready`, credenciais, TLS e permissão do usuário do banco. Para esquema parcial ou checksum divergente, revise o histórico antes de reaplicar a migração. |
| `/health` funciona, mas os cadastros retornam 401 | Confira os tokens da API e do proxy do Vite. Reinicie o frontend após editar `.env.local`. Para testar o banco, use `/ready` autenticado. |
| O Compose pede uma variável ou inicia apenas `sync` | Confira se o terminal está na raiz e se o `.env` da raiz está completo. Use `--profile captura` para iniciar `vision`. Valide com `config -q`, que evita imprimir as credenciais interpoladas. |
| A captura repete tentativas ou não grava o SQLite | Confira o canal RTSP e a rede do nó, ou o dispositivo e o grupo `video` para USB. Verifique espaço livre e escrita do UID 1000 em `RAIAR_DATA`. |
| A fila cresce ou o envio retorna itens rejeitados | Leia `docker compose logs --tail 30 sync`. Verifique HTTPS, certificado, token de ingestão e o motivo em `rejected`. Para `camera_nao_cadastrada`, confira o ID. Para `camera_inativa` ou `dispositivo_inativo`, confira os cadastros. Preserve o SQLite para o reenvio. |
| A análise chega sem distribuição por nível | Confira o caminho do YAML dentro do container, o ID textual da câmera, a calibração e a proporção da imagem. Uma fila sincronizada confirma a entrega dos dados. A qualidade das contagens depende de validação com imagens do aviário. |

Para encerrar, use `Ctrl+C` nos terminais do Vite e da API. Em `src/backend`, `docker compose stop database` para o PostgreSQL e conserva o volume. Na raiz, `docker compose --profile captura down` encerra a borda RTSP. Se usou USB ou simulação, repita os arquivos e perfis correspondentes no comando `down`. Preserve o volume `postgres-data` e o diretório `RAIAR_DATA` para retomar com os mesmos cadastros e análises.
