# Banco de dados

SQL canônico do PostgreSQL usado pela API em `src/backend` e pela Edge Function em
`supabase/`. Não há cópia desses arquivos dentro do backend.

| Caminho | Conteúdo |
| --- | --- |
| `schema.sql` | Esquema inicial: `raspberry`, `lot`, `aviary`, `camera` e `alerts`. Faz o papel da migração inicial. |
| `migrations/002_*.sql` a `migrations/014_*.sql` | Extensões aplicadas em ordem: análises, ingestão, histórico de ocupação, mapa do aviário, fontes de câmera e registro do Raspberry. |
| `tests/dados_cadastro.sql` | Verificações das regras de cadastro, revertidas ao final. |

A numeração começa em `002` porque `schema.sql` corresponde à migração inicial. Em um banco
vazio, `npm run migrate` (em `src/backend`) aplica `schema.sql` e depois as migrações, com
transação, trava e checksum de cada arquivo. Não altere uma migração já aplicada: crie um novo
arquivo com o próximo número e acrescente-o à lista `migrationFiles` em
`src/backend/src/migrate.ts`.

Para executar as verificações em um banco de teste já migrado:

```bash
psql -v ON_ERROR_STOP=1 -f src/database/tests/dados_cadastro.sql
```

Os campos e as regras estão em [Backend e banco de dados](../../docs/docs/tecnico/backend.mdx).
