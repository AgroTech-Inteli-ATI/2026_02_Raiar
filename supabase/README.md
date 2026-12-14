# Edge Function de ingestão (Supabase)

`functions/ingest-analyses/` é uma **alternativa** à rota `POST /ingest-analyses` da API em
`src/backend`. Ela recebe os lotes de análises enviados pelo serviço `sync` do nó de borda,
confere o token e grava os dados pela função SQL `ingest_analyses`. Use-a quando o banco estiver
no Supabase e a API não estiver publicada. A API continua sendo o caminho recomendado, porque
faz a validação completa de coerência dos resultados.

| Arquivo | Conteúdo |
| --- | --- |
| `index.ts` | Ponto de entrada; usa a chave de serviço injetada pela plataforma. |
| `handler.ts` | Validação do token, do método e do formato do lote. |
| `handler_test.ts` | Testes do manipulador em Deno. |

## Publicação

1. Aplique `src/database/schema.sql` e as migrações no banco do projeto Supabase.
2. Defina o segredo: `supabase secrets set RAIAR_SYNC_TOKEN=VALOR_SECRETO`.
3. Publique: `supabase functions deploy ingest-analyses --no-verify-jwt`.
4. No `.env` do nó, use
   `RAIAR_SYNC_URL=https://PROJECT_REF.supabase.co/functions/v1/ingest-analyses` e o mesmo
   `RAIAR_SYNC_TOKEN`.

A chave de serviço do Supabase fica só na função e nunca vai para o Raspberry Pi.

## Testes

```bash
deno test supabase/functions/ingest-analyses/handler_test.ts
```

Detalhes em [Backend e banco de dados](../docs/docs/tecnico/backend.mdx).
