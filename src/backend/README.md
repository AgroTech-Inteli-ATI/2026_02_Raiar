# Backend Raiar

API HTTP em Node.js 22+ e TypeScript, com PostgreSQL (local ou Supabase).
As dependencias sao independentes das bibliotecas de visao computacional.

## Executar localmente

Na pasta `src/backend`, no PowerShell:

```powershell
npm ci
Copy-Item .env.exemplo .env
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Edite `.env`: configure `DATABASE_URL` e substitua os dois tokens por segredos distintos.
O comando Node gera um segredo; execute-o novamente para obter o segundo.
Os valores de exemplo dos tokens sao recusados pelo servidor.

Se nao houver um banco de desenvolvimento, inicie o Docker Desktop e execute:

```powershell
docker compose up -d database
npm run migrate
npm run dev
```

O Compose fornece somente o PostgreSQL local, em `127.0.0.1:5432`; a API roda pelo Node
em `http://127.0.0.1:3000`. A senha padrao `raiar_local` serve apenas ao desenvolvimento.
Se alterar `POSTGRES_PASSWORD`, ajuste tambem `DATABASE_URL`.
Com um banco ja disponivel, pule o comando Docker.

Para Supabase, use uma connection string PostgreSQL direta ou do pooler em modo session,
com `DATABASE_SSL=true` e certificado confiavel. Nao use a URL HTTP de REST como `DATABASE_URL`.
`DATABASE_SSL` prevalece sobre a URL: parametros `ssl*` e `uselibpqcompat` sao removidos
antes de entregar a connection string ao driver. Com `true`, TLS e verificacao de
certificado permanecem obrigatorios, inclusive com `ssl=0` ou `ssl=no-verify` na URL.
Parametros `host` e `hostaddr` na query string sao recusados; informe o destino
somente na autoridade da URL. `DATABASE_SSL=false` e aceito apenas para localhost,
127.0.0.1 ou [::1], inclusive no acesso direto ao pool.
Se o provedor usar uma CA especifica, configure `NODE_EXTRA_CA_CERTS` antes de iniciar o Node.

## Migracoes e conexao

`src/database.ts` cria o pool PostgreSQL, limita conexoes e tempos de espera, usa parametros
nas consultas e garante rollback e liberacao do cliente em transacoes.

`npm run migrate` cria uma base vazia ou atualiza as tabelas existentes. Os SQLs canonicos
continuam em `../database/`; nao ha uma segunda copia dentro do backend.
O comando aplica `002` a `007` em ordem, com transacao, trava de migracao e checksums.
Uma instalacao anterior completa de `002` e reconhecida sem recriar suas tabelas.
Esquemas parciais ou migracoes registradas com checksum diferente interrompem a operacao.
O controle fica em `backend_internal.migration`, fora das tabelas publicas da API.

Aplique com um usuario autorizado a alterar o esquema. Para executar a API em producao,
prefira uma credencial de banco com apenas os acessos necessarios. As rotas nao aplicam DDL
nem migram o banco automaticamente na inicializacao.

```powershell
npm run check
npm test
npm run build
npm start
```

Depois do build, `npm run migrate:prod` executa as migracoes compiladas.
Os testes padrao usam PostgreSQL embarcado (PGlite), sem exigir Docker ou Supabase.
O teste do driver `pg` roda adicionalmente quando `TEST_DATABASE_URL` aponta para um banco
de teste vazio e exclusivo; o CI configura esse banco. Nunca use producao nessa variavel.

## Autenticacao

- `RAIAR_API_TOKEN`: credencial de servico com acesso de gestor aos cadastros e consultas.
  Use em integracoes de servidor e testes; nao embuta esse segredo no frontend.
- `RAIAR_SYNC_TOKEN`: credencial exclusiva de `POST /ingest-analyses`.
- Opcionalmente configure `SUPABASE_URL` e `SUPABASE_PUBLISHABLE_KEY` para receber JWT de
  usuarios do Supabase Auth. O backend valida o token no provedor a cada requisicao e le
  `app_metadata.role`: `gestor` ou `operador`. `user_metadata` nao concede permissoes.
  A equipe administra os papeis pelo Supabase; nao ha rota de autopromocao de usuario.

Envie `Authorization: Bearer VALOR`. Gestor pode manter os quatro cadastros; operador
consulta todos e altera dispositivos/cameras. A unica rota publica e `GET /health`.
`GET /ready` verifica acesso ao banco e exige autenticacao; `GET /me` retorna identidade e papel.
Use HTTPS e mesma origem/reverse proxy na publicacao; o backend nao abre CORS irrestrito.

## Rotas

| Recurso | Operacoes |
| --- | --- |
| `/raspberries` | GET com filtros `active`, `limit`, `offset`; POST |
| `/aviaries` | GET com `current_lot_id`, `limit`, `offset`; POST |
| `/cameras` | GET com `raspberry_id`, `aviary_id`, `active`, `limit`, `offset`; POST |
| `/lots` | GET com `archived`, `limit`, `offset`; POST |
| Cada cadastro `/:id` | GET e PATCH; nao ha exclusao fisica |
| `/aviaries/:id/lot-assignments` | GET do historico; POST da troca de lote com instante efetivo |
| `/ingest-analyses` | POST no contrato `schema_version: 1` do sincronizador existente |
| `/analyses` | GET com `camera_id`, `aviary_id`, `lot_id`, `status`, `lot_association_status`, `from`, `to`, `limit`, `offset` |
| `/aviaries/:id/spatial-map` | GET da distribuição espacial com o instante de captura `at` opcional |
| `/analyses/:id` | GET da analise, contagens por nivel e payload completo |

Listas retornam `{data: [...], pagination: {limit, offset, has_more}}`, ordenadas por ID nos
cadastros e por captura/processamento/ID nas analises. O limite padrao e 50 e o maximo e 100.
Os filtros temporais usam captura: `from` inclusivo e `to` exclusivo, ambos com fuso.
Capturas de horario desconhecido ficam fora dos filtros temporais e aparecem no fim da lista sem filtro.

Exemplo de cadastro:

```powershell
$headers = @{ Authorization = "Bearer $env:RAIAR_API_TOKEN" }
$body = @{
  name = 'Lote piloto'
  age_days_reference = 10
  age_reference_date = '2026-11-01'
  age_reference_source = 'Registro informado pela Raiar'
} | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:3000/lots `
  -Headers $headers -ContentType application/json -Body $body
```

O servidor carrega `.env` para si; o exemplo pressupoe que o token tambem esteja definido
em `$env:RAIAR_API_TOKEN` na sessao PowerShell.
Cadastre dispositivo, lote e aviario antes da camera, usando os IDs retornados pelo servidor.

- Dispositivo: `name`, `hostname`; opcionais `model`, `active` (padrao `true`).
- Aviario: `name`, `number` positivo, `type` (`rearing`/`normal`); opcionais `box_identifiers`,
  `registration_date`, `timezone` (padrao `America/Sao_Paulo`) e `current_lot_id`.
- Camera: `raspberry_id`, `aviary_id`; opcionais `name`, `model`, `active` (padrao `true`).
  O vinculo entre o ID da camera e o aviario e permanente, protegido pela migracao
  `006` tambem em SQL direto e Supabase. Ao mover a camera fisica, cadastre um novo
  ID no aviario de destino e configure o no para usa-lo somente nas novas capturas.
  Preserve o ID antigo nos resultados pendentes e mantenha esse cadastro ativo ate
  confirmar o envio de toda a fila; depois, desative-o. O servidor nao conhece a
  fila offline e por isso recusa mudar `aviary_id` mesmo sem analises recebidas.
- Lote: `name`; opcionais os tres campos de idade e `archived_at` (instante com fuso).
  Idade, data e origem devem estar todos preenchidos ou todos nulos.

PATCH altera somente campos enviados. `active=false` desativa; `archived_at=null` restaura
um lote arquivado. Uma nova referencia de idade pode ser enviada completa, ou atualizada
parcialmente se o registro final continuar consistente.
Entradas com campos desconhecidos, nomes vazios, boxes repetidos, fuso inexistente ou idade
negativa sao recusadas. Respostas: 201 criacao; 200 consulta/atualizacao; 401 autenticacao;
403 perfil; 404 inexistente; 409 duplicidade/referencia; 422 validacao; 503 indisponibilidade.
Erros usam `{error: {code, message, details?}}`, sem SQL ou credenciais.

## Ocupacao do aviario e lote de cada captura

`aviary_lot_assignment` guarda `aviary_id`, `lot_id`, `started_at`, `ended_at`,
`recorded_at` e a origem do cadastro. Os intervalos incluem o inicio e excluem o fim:
uma captura no instante exato da troca pertence ao lote novo. O banco impede sobreposicoes
por aviario e por lote, inclusive em gravacoes concorrentes.

Para registrar o inicio ou a troca com o horario real, envie como gestor:

```http
POST /aviaries/1/lot-assignments
Authorization: Bearer TOKEN_DO_GESTOR
Content-Type: application/json

{"lot_id": 2, "effective_at": "2026-11-12T10:00:00-03:00"}
```

`lot_id: null` encerra a ocupacao sem iniciar outra. `effective_at` exige fuso e nao pode
estar no futuro. A operacao fecha o intervalo anterior e atualiza `current_lot_id` na mesma
transacao. Uma troca que reescreva periodos anteriores ou invalide analises ja associadas
e recusada. Repetir a associacao ao mesmo lote preserva o intervalo existente.
`GET /aviaries/1/lot-assignments` permite consultar os periodos e e acessivel ao operador.

O POST do aviario com `current_lot_id` e o PATCH desse campo continuam disponiveis:
um trigger registra a troca no instante do comando. Para informar um inicio passado no
cadastro inicial, crie o aviario sem lote e use a rota acima com a data confirmada.
Alteracoes por SQL ou pelo Supabase tambem passam pelo trigger. A funcao SQL
`assign_aviary_lot(aviary_id, lot_id, effective_at)` oferece a mesma operacao transacional.

A ingestao resolve o lote por `capturado_em`, independentemente da ordem e do atraso do envio.
Se o no informar `lote_id`, ele precisa corresponder a ocupacao encontrada; divergencias
retornam `lote_divergente`. Nao ha fallback para o lote atual do cadastro.
As consultas retornam `lot_assignment_id` e `lot_association_status`:

| Status | Significado |
| --- | --- |
| `matched` | Lote encontrado no historico para o instante de captura |
| `no_capture_time` | Horario desconhecido; `lot_id` permanece nulo |
| `no_occupancy` | Nao ha ocupacao conhecida nesse instante; `lot_id` permanece nulo |
| `legacy_unverified` | Resultado existente antes da migracao, preservado para revisao |

A migracao `005` inicia o historico do lote atual apenas no instante da migracao, com
origem `migration_snapshot`. Ela nao infere datas pela idade do lote, pelo cadastro do
aviario ou pelo recebimento de resultados antigos. Os resultados anteriores nao sao
reescritos automaticamente. Para completar periodos anteriores, o responsavel pelo banco
deve cadastrar intervalos confirmados em `aviary_lot_assignment`, respeitando os intervalos
ja registrados, e revisar separadamente os resultados sem associacao ou legados.

## Conectar o no de borda

Mantenha o pipeline existente e aponte `RAIAR_SYNC_URL` para
`https://SEU_BACKEND/ingest-analyses`, usando o mesmo `RAIAR_SYNC_TOKEN` no no e no servidor.
O sincronizador exige HTTPS fora de localhost. `camera_id` deve corresponder ao ID numerico
de uma camera cadastrada. A chave de servico do Supabase nao vai para o no.

A resposta preserva `accepted_analysis_ids` e `rejected`. Itens invalidos sao isolados;
somente IDs persistidos sao confirmados. Reenvio identico nao duplica analise nem niveis;
mesmo ID com outro conteudo retorna `analise_id_conflitante`. Novas analises de uma camera
ou dispositivo desativado sao recusadas; reenvios identicos ja gravados continuam confirmados.
Os motivos incluem `item_invalido`, `camera_nao_cadastrada`, `camera_inativa`,
`dispositivo_inativo`, `lote_divergente` e `capturado_em_invalido`.

A Edge Function em `../../supabase/functions/` permanece como alternativa de entrada e usa
a mesma funcao SQL atualizada por `005`. O vinculo historico vale tambem nessa entrada.
A validacao completa de coerencia dos resultados
e feita nesta API; para utiliza-la, direcione o no ao backend.

## Limites desta entrega

O token de sincronizacao ainda e compartilhado entre os nos, sem autorizacao por camera.
Historico anterior a `005` depende de datas de ocupacao confirmadas; a migracao preserva
as evidencias existentes sem adivinhar o lote de capturas antigas.
Esta entrega cobre os quatro cadastros aprovados, ingestao e consulta de resultados.
Configuracao remota de coleta, agregacao historica, telemetria, geracao de alertas e
retencao de imagens nao foram implementadas.


## Mapa de calor do aviário

A análise v1 aceita um campo opcional `espacial`. Ele contém a resolução do quadro, a versão da calibração e a posição de cada detecção em pixels. A origem da imagem fica no canto superior esquerdo. O servidor aceita as bordas da imagem e até 10.000 pontos por análise. Uma captura válida com zero detecções envia `pontos: []`. Envie o bloco somente quando houver horário de captura e uma posição para cada detecção incluída em `quantidade_aves_visiveis`. O PostgreSQL guarda o campo junto ao restante da análise em `analysis.payload`.

Exemplo de fragmento de uma análise com duas detecções:

```json
{"espacial":{"largura_px":640,"altura_px":480,"calibracao_id":"bancada-v1","pontos":[[245.5,310],[98,403.5]]}}
```

### Configurar a projeção

A página do mapa também permite criar aviários e cadastrar câmeras associadas a um Raspberry existente. O posicionamento pode ser salvo em `PUT /aviaries/:id/map-configuration` pelo perfil gestor; `GET` na mesma rota recupera a configuração. A migração `008_mapa_aviario.sql` adiciona o armazenamento no banco. O editor usa uma área de referência relativa: os valores internos de `length_m` e `width_m` não representam medidas confirmadas do aviário.

O cadastro de câmera na página ainda não configura a fonte de vídeo no Raspberry nem sincroniza a versão de calibração com o dispositivo. A bancada local usa imagens de exemplo e processamento separado. Para uso com câmeras reais, é necessário integrar a fonte, distribuir a calibração e validar o alinhamento em campo. O editor preserva as dimensões, a janela de captura e as calibrações existentes, e salva apenas os aviários alterados. A posição visual do aviário é salva em `layout`; movê-lo inteiro não altera os pontos físicos. Uma câmera posicionada fora da área calibrada fica em `uncalibrated_cameras` e não contribui para a distribuição até ser calibrada. A configuração não preserva versões anteriores: cada captura anterior à última alteração física fica sem projeção, mesmo quando outra câmera da mesma janela tem captura posterior.

O mapa lista fontes disponíveis em `GET /camera-sources` e as associa a um aviário em `POST /camera-sources/:id/associate`. O processo `vision` pode anunciar periodicamente os canais configurados, usando uma credencial própria para cada Raspberry. O registro envia apenas uma chave estável, um nome e o estado de leitura; a URL RTSP, as credenciais do DVR e as imagens permanecem no nó. Quando a leitura cai, o canal fica indisponível. Ao voltar com a mesma chave no mesmo Raspberry, o backend devolve o ID da câmera já associada, preservando o nome e a posição. Fontes sem comunicação por dois minutos deixam de ser consideradas disponíveis.

O registro anuncia as fontes presentes na configuração do nó; ele não descobre automaticamente canais desconhecidos do DVR. O processo de captura e a plataforma precisam estar em execução, e a conexão com o backend deve usar HTTPS, salvo HTTP em localhost. Antes de associar um canal no mapa, seus quadros não são atribuídos a nenhuma câmera. A sincronização das análises continua usando a credencial e o endpoint de ingestão separados.

O nó guarda no SQLite a última associação confirmada, sem salvar a credencial no cadastro. Isso permite retomar a captura após reinício offline. A fila registra a posição do último lote processado para que recusas sucessivas não impeçam o envio dos itens seguintes; os itens recusados continuam pendentes e voltam a ser tentados quando a fila completa uma volta.

A migração `014_historico_atividade_camera.sql` registra os intervalos de atividade de cada câmera. Uma análise feita em um intervalo registrado continua aceita após a retirada; uma captura no período inativo é recusada. Em análises anteriores ao início do histórico, `camera_activation_status: legacy_unverified` identifica que a atividade naquele instante não pôde ser confirmada. Os cadastros antigos sem fonte vinculada podem ser retirados e restaurados sem apagar as análises.

#### Autorizar um Raspberry para registrar fontes

1. Aplique as migrações do backend e cadastre o Raspberry. No computador do gestor, gere uma credencial em um arquivo privado, sem exibi-la no terminal:

   ```bash
   umask 077
   python3 - <<'PY'
   import os, secrets
   from pathlib import Path
   path = Path('raiar-node-token.env')
   fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
   with os.fdopen(fd, 'w') as file:
       file.write('RAIAR_NODE_TOKEN=' + secrets.token_urlsafe(32) + '\n')
   PY
   ```

2. Na sessão do gestor, configure `RAIAR_API_TOKEN` sem colá-lo em chats e `RAIAR_REGISTRY_URL` com a URL HTTPS do backend. Carregue o arquivo privado e autorize o Raspberry pelo ID cadastrado. A URL deve apontar para o backend Fastify, não para a Edge Function de ingestão:

   ```bash
   set -a
   . ./raiar-node-token.env
   set +a
   python -m chicken_yolo.provision_node --url "$RAIAR_REGISTRY_URL" --raspberry-id 1
   ```

   O comando lê as credenciais do ambiente, não as imprime e recusa redirecionamentos. A credencial do gestor não deve ser instalada no Raspberry. Provisionar outra credencial para o mesmo Raspberry revoga a anterior. O backend armazena somente o hash da credencial do nó.

3. Transfira o arquivo privado ao Raspberry por um canal seguro e mantenha suas permissões restritas. Configure `RAIAR_REGISTRY_URL` e uma `RAIAR_CAMERA_KEY` estável em `.env`. No diretório do projeto, carregue o arquivo privado no ambiente antes de iniciar o Compose:

   ```bash
   set -a
   . /opt/raiar/config/raiar-node-token.env
   set +a
   docker compose --profile captura up -d vision
   ```

   Para várias câmeras, defina uma chave por canal em `/opt/raiar/config/cameras.yaml`:

   ```yaml
   cameras:
     - id: canal-local-1
       source_key: dvr-principal:canal-1
       label: Canal 1
       source: rtsp://USUARIO:SENHA@IP_DO_DVR:554/CAMINHO_DO_CANAL_1
       interval_seconds: 5
     - id: canal-local-2
       source_key: dvr-principal:canal-2
       label: Canal 2
       source: rtsp://USUARIO:SENHA@IP_DO_DVR:554/CAMINHO_DO_CANAL_2
       interval_seconds: 5
   ```

   As URLs e credenciais reais devem ficar somente no arquivo privado do Raspberry. Não use a URL como `source_key` ou `label`. A chave precisa permanecer igual após reinicializações e para câmeras já cadastradas deve ser a mesma do registro existente. Sem `source_key`, o `id` local é usado como chave. Em modo automático, o ID local não precisa ser o ID da câmera no banco. O ID do backend é obtido depois que o operador posiciona a fonte no mapa. Sem `RAIAR_REGISTRY_URL` e `RAIAR_NODE_TOKEN`, continua valendo o modo anterior, em que o `id` precisa ser o ID do banco.

Para reproduzir a integração sem DVR, execute `PYTHON=/caminho/do/python src/backend/node_modules/.bin/tsx src/backend/scripts/registration-bench.ts` na raiz. A bancada usa backend local, quadros sintéticos e uma queda simulada. Não substitui a validação com Raspberry, DVR e rede reais.

Meça o comprimento e a largura da planta. Para cada câmera, identifique quatro pontos do piso em metros e as posições correspondentes na imagem usada pelo detector. Use o mesmo referencial em metros para todas as câmeras. Os pontos devem percorrer o contorno de um quadrilátero convexo na mesma sequência em `image` e `plane`. O quadrilátero também delimita a área que aquela câmera pode representar. Desconsidere áreas ocultas ou em alturas diferentes do plano calibrado.

Grave as medições em um JSON e indique o caminho em `RAIAR_MAP_CONFIG` no ambiente do **backend**. No dispositivo, associe a câmera ao mesmo `calibracao_id`. Reinicie o backend após editar o arquivo. Se mudar a posição, a resolução ou o recorte da imagem, atribua uma nova versão à calibração e mantenha as anteriores para consultar o histórico. A versão tem até 128 caracteres. O arquivo abaixo usa **medidas fictícias para bancada**.

```json
{
  "aviaries": [{
    "aviary_id": 1, "length_m": 4, "width_m": 2, "columns": 4, "rows": 2, "window_seconds": 10,
    "cameras": [{
      "camera_id": 1, "calibracao_id": "bancada-v1", "largura_px": 640, "altura_px": 480,
      "image": [[0,0],[640,0],[640,480],[0,480]],
      "plane": [[0,2],[2,2],[2,0],[0,0]]
    }]
  }]
}
```

Escolha a janela de acordo com a diferença de tempo aceitável entre as capturas (de 1 a 300 segundos). Use relógios sincronizados e valide a projeção com pontos de referência diferentes dos usados na calibração antes de interpretar o mapa em campo.

### Consultar uma captura

`GET /aviaries/:id/spatial-map` exige a mesma autenticação de leitura das análises. A resposta usa a captura mais recente registrada no aviário. `available_times` lista até 24 instantes distintos, do mais recente ao mais antigo. Para rever um deles, envie o valor ISO completo como parâmetro `at`, codificado na URL. Cada câmera contribui com o quadro mais recente entre `at - window_seconds` e `at`, inclusive. Imagens sem horário e capturas com horário futuro ficam fora da consulta. Se o último quadro da câmera nessa janela for inválido, sua área depende das outras câmeras com observação válida.

A grade tem `rows` × `columns` células, com a primeira linha junto ao maior Y e colunas em ordem crescente de X. A área de uma célula pertence às câmeras cujos quadriláteros incluem seu centro. `coverage` traz a quantidade de câmeras que a observaram naquela captura. Quando há sobreposição, a câmera válida de menor ID fornece a intensidade da célula. `cells` guarda a contagem dessa fonte dividida pela maior contagem de célula do mesmo mapa. Assim, `0` identifica uma célula observada sem detecções e `null`, uma célula sem observação. A escala de cores é relativa a cada captura e não expressa aves/m².

A resposta inclui as dimensões `length_m` e `width_m`, o instante de referência `captured_at`, a janela em `window_seconds` e os IDs, nomes e horários individuais em `cameras`. Os estados possíveis são `observed` (contribuição válida), `missing` (sem registro na janela), `invalid` (quadro inadequado ou análise inconsistente) e `uncalibrated` (ausência de observação espacial ou de calibração compatível). Sem configuração para o aviário, a consulta devolve as dimensões nulas e a grade vazia. Uma análise anterior à extensão continua disponível em `/analyses`.

Para conferir a calibração antes de colocá-la em uso, separe marcas do piso que não participaram do ajuste. Crie um arquivo de referências com `aviary_id`, `camera_id`, `calibracao_id`, `tolerance_m` e a lista `references`. Cada entrada contém `image: [x_px,y_px]` e `plane: [x_m,y_m]`. Use marcas em posições diferentes, inclusive na cobertura compartilhada. Defina a tolerância com a equipe que fará a ronda.

```sh
npm run map:verify -- /caminho/planta.json /caminho/referencias.json
```

O relatório informa o erro de cada marca e o maior erro em metros. O comando retorna 0 se todas atendem à tolerância, 1 se há erro acima dela e 2 se os dados de entrada são inválidos.

Os arquivos `tests/fixtures/mapa-bancada.json` e `tests/fixtures/marcas-bancada.json` formam um exemplo executável. A tolerância do exemplo vale somente para os dados sintéticos.
