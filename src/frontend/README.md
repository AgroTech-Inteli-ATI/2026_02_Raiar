# Painel Raiar Orgânicos

Aplicação web em React, TypeScript e Vite para acompanhar alertas, câmeras, métricas do equipamento e a distribuição esquemática por câmera. O build gera arquivos estáticos. Em desenvolvimento, o Vite pode encaminhar chamadas à API local sem colocar o token no código do navegador.

## Requisitos

- Node.js 20.19 ou superior para o frontend.
- Node.js 22 ou superior para o backend.
- npm.
- Docker Desktop com Docker Compose para iniciar o banco local.

## Abrir sem backend

O modo demonstrativo usa alertas, câmeras, métricas e níveis de distribuição de exemplo. Nenhum dado de exemplo representa uma leitura real.

No PowerShell, entre na pasta do frontend e crie o arquivo de configuração local se ele ainda não existir:

```powershell
cd src/frontend
if (-not (Test-Path .env.local)) { Copy-Item .env.example .env.local }
notepad .env.local
```

No `.env.local`, deixe `VITE_API_BASE_URL` sem valor:

```dotenv
VITE_API_BASE_URL=
```

Salve o arquivo e inicie ou reinicie o Vite:

```powershell
npm install
npm run dev
```

Abra `http://localhost:5173/`. A ausência da variável, uma linha vazia ou uma linha com espaços ativa o modo demonstrativo. O Vite não cria o proxy da API nesse modo. Se `RAIAR_BACKEND_URL` estiver preenchida, isso não muda o comportamento enquanto `VITE_API_BASE_URL` estiver vazia. Depois de mudar o `.env.local`, reinicie o Vite.

## Abrir com backend local

Inicie o banco e o backend em um terminal:

```powershell
cd src/backend
docker compose up -d database
if (-not (Test-Path .env)) { Copy-Item .env.exemplo .env }
notepad .env
npm install
npm run migrate
npm run dev
```

No `.env` do backend, configure a conexão local indicada no README do backend. Crie valores locais aleatórios para `RAIAR_API_TOKEN` e `RAIAR_SYNC_TOKEN`, com pelo menos 32 caracteres. Não reutilize credenciais reais.

Em outro terminal, configure e inicie o frontend:

```powershell
cd src/frontend
if (-not (Test-Path .env.local)) { Copy-Item .env.example .env.local }
notepad .env.local
npm install
npm run dev
```

No `.env.local`, configure `VITE_API_BASE_URL=/api`, `RAIAR_BACKEND_URL=http://127.0.0.1:3000` e `RAIAR_DEV_API_TOKEN` com o mesmo valor local de `RAIAR_API_TOKEN` do backend. O token é lido pelo processo Node do Vite e enviado pelo proxy local. Não use `VITE_` para tokens, chaves ou senhas. Não registre credenciais em terminal, documentação, logs ou capturas de tela.

O proxy está disponível somente no servidor de desenvolvimento. O build estático não inclui esse proxy. Em produção, é necessário um proxy reverso HTTPS de mesma origem e autenticação adequada.

## O que cada aba mostra

### Alertas

O painel tenta consultar `GET /alerts?limit=100&offset=0`. O backend atual ainda não registra essa rota, então os três registros locais aparecem como exemplos. O aviso de demonstração permanece visível sempre que esses exemplos são exibidos. Uma resposta 404 mantém os exemplos e explica que os avisos não estão disponíveis naquele ambiente. Outros erros aparecem com a opção de tentar novamente.

O adaptador aceita respostas no formato `{ "alerts": [...] }` e no formato paginado `{ "data": [...], "pagination": { "limit": 100, "offset": 0, "has_more": false } }`. Quando `has_more` é verdadeiro, novas páginas são consultadas. Cada registro precisa ter `id`, `camera_id`, `aviary_id`, `datetime` e `alarm_type`. A imagem é opcional. Enquanto não houver uma rota de imagem, a interface usa somente uma ilustração marcada como exemplo. Ela nunca é apresentada como captura real.

Os filtros por câmera e data são enviados à API como `camera_id`, `from` e `to`. Os limites de data usam `YYYY-MM-DD` e `to` é exclusivo. A interface aplica os filtros localmente quando usa exemplos ou uma resposta legada sem paginação. Câmeras e nomes de aviários vêm da API quando ela está configurada e as consultas são autorizadas. Sem API, os filtros usam câmeras de exemplo.

O contrato esperado para `GET /alerts` aceita `camera_id`, `aviary_id`, `from`, `to`, `limit` e `offset`, e retorna `{ "data": [...], "pagination": { "limit": 100, "offset": 0, "has_more": false } }`. Também são aceitas respostas legadas no formato `{ "alerts": [...] }`. Cada item contém `id`, `camera_id`, `aviary_id`, `datetime` e `alarm_type`. O backend atual não registra `GET /alerts`; até a rota estar disponível, a interface conserva os exemplos e mostra o aviso correspondente.

### Mapa espacial

Na aba **Mapa do aviário**, o painel consulta `GET /aviaries/:id/spatial-map`. O horário escolhido vale para todo o aviário. Cada célula usa as posições de uma câmera calibrada e a camada de cobertura informa quantas câmeras válidas observaram a região. Os estados de cada câmera aparecem abaixo da planta. A configuração da projeção está no [README do backend](../backend/README.md).

Para testar o fluxo local com dados sintéticos, instale as dependências dos dois pacotes Node e as dependências Python de captura (`numpy`, `opencv-python`, `PyYAML` e `requests`). Da raiz do repositório, execute `npm run map:bench --prefix src/backend -- --serve` e abra `http://127.0.0.1:4180/#mapa`. Pode indicar o executável Python da sua venv em `PYTHON`. A bancada usa o pipeline Python, fila SQLite, backend HTTP e banco PostgreSQL embarcado em memória com as migrações do produto. Ctrl+C encerra a sessão. O mesmo comando sem `-- --serve` executa somente a verificação.

Sem API configurada, a aba abre uma demonstração com três capturas fictícias em uma planta estimada de 64 × 12 m. O horário escolhido vale para todas as câmeras. É possível consultar a distribuição das aves, a cobertura de cada ponto e ampliar a planta. No exemplo das 09:30, a câmera C4 está sem imagem e a C3 continua cobrindo a área compartilhada. Para revisar, abra `http://127.0.0.1:4173/#mapa`.

### Configuração

Com a API configurada, a lista consulta `GET /cameras` e `GET /aviaries`, incluindo todas as páginas. Os nomes, os aviários e os estados ativo ou inativo vêm do backend. Sem API, mostra câmeras de exemplo. Cada cartão apresenta uma caixa para incluir a câmera no acompanhamento visual.

A seleção é guardada em `localStorage` dentro de `try/catch`. Ela afeta somente a interface deste navegador. Não altera o cadastro no backend e não envia `PATCH /cameras`. Se o armazenamento local estiver indisponível, a seleção continua funcionando até a página ser fechada.

Não há rota para obter o quadro atual da câmera. O cartão mostra “Prévia indisponível neste ambiente”.

O backend atual não registra rotas de métricas. Por isso, os valores continuam sendo exemplos, mesmo quando as câmeras e os aviários vêm de dados reais. O rótulo “Valor de exemplo” acompanha cada cartão demonstrativo. Os dados esperados são:

- Raspberry: `collected_at`, `temperature_c`, `cpu_usage_pct`, `memory_used_bytes` e `memory_total_bytes`.
- Modelo: `measured_at`, `model_version`, `inference_latency_p95_ms`, `processed_fps` e `target_fps`.

Os caminhos esperados são `GET /raspberry/metrics` e `GET /model/metrics`. Resposta 404 mantém valores de exemplo. Outros erros são mostrados para não confundir uma falha de consulta com dado real.

Cada métrica apresenta unidade e horário da coleta. Uma coleta com mais de cinco minutos aparece como desatualizada. Esse prazo é uma referência provisória de interface, não um limite operacional aprovado.

As faixas mostradas para temperatura, processador e memória também são referências provisórias:

- Temperatura: até 69 °C normal, de 70 °C a 79 °C atenção e 80 °C ou mais alta.
- Processador e memória: abaixo de 80% normal, de 80% a 89% atenção e 90% ou mais alta.

Latência, imagens analisadas por segundo e meta aparecem sem faixa numérica de normalidade. O botão “i” de cada métrica abre uma explicação em português simples e pode ser acionado por teclado.

### Mapa do aviário

A aba mostra uma grade esquemática de cartões, um por câmera, com níveis baixo, médio e alto. Ela não contém planta física nem coordenadas. Quando a rota não estiver disponível, os níveis são exemplos e ficam identificados como tal.

O backend atual contém o cálculo isolado de concentração, mas não registra `GET /distribution/cameras` em `app.ts`. O cliente espera uma resposta paginada com `camera_id`, `average_visible_birds`, `valid_analysis_count`, `last_analysis_at` e `concentration` (`baixa`, `média` ou `alta`). As faixas dependem dos limites configurados no serviço e são provisórias; não representam uma referência operacional aprovada. Câmeras sem análise válida aparecem sem nível.

## Estado das integrações

`GET /health` informa se o serviço responde. A interface informa separadamente se as consultas protegidas de câmeras e aviários foram concluídas. Um serviço respondendo com falha de autorização continua sendo indicado como acessível, enquanto as consultas protegidas mostram seu próprio estado. O navegador não chama `GET /ready`.

As consultas de câmeras e aviários dependem de autenticação válida no proxy local. O banco de dados local precisa estar inicializado e com as migrações aplicadas. A aplicação não implementa tela de login.

## Verificações locais

Com as dependências instaladas na pasta `src/frontend`, execute:

```powershell
npm run typecheck
npm test
npm run build
```

O build gera os arquivos estáticos em `src/frontend/dist/`. Para servir o build localmente:

```powershell
npm run preview
```

O preview abre em `http://localhost:4173/`. Ele não inclui o proxy de desenvolvimento.

## Acessibilidade e layout

As abas aceitam as setas esquerda e direita, Home e End. O foco do teclado permanece visível nos controles. As explicações das métricas usam o elemento nativo de detalhes para permitir abertura pelo teclado. A interface se adapta a telas estreitas com cartões em uma coluna.

## Variáveis locais

O arquivo `.env.example` contém os nomes das variáveis usadas pelo Vite:

- `VITE_API_BASE_URL` define o caminho da API usado pelo navegador. Deixe vazio para o modo demonstrativo.
- `RAIAR_BACKEND_URL` define o endereço local do backend lido pelo processo Node do Vite.
- `RAIAR_DEV_API_TOKEN` contém somente um token local de desenvolvimento, lido pelo proxy Node. Não o publique.

O arquivo `.env.local` é local e não deve ser versionado.
