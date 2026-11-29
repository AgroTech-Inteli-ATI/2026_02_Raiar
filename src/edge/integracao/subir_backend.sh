#!/usr/bin/env bash
# Sobe, nesta máquina, tudo o que o nó de borda precisa para entregar análises: PostgreSQL,
# migrações, porta HTTPS da rede local e a API (que fica em primeiro plano; Ctrl+C encerra).
# Requer Docker, Node.js 22+ e src/backend/.env preenchido (ver src/backend/README.md).
# O gateway usa a rede do host, então este script é para Linux.
#
# Uso, na raiz do repositório:  src/edge/integracao/subir_backend.sh
set -euo pipefail
cd "$(dirname "$0")/../../.."

[ -f src/backend/.env ] || { echo "Crie src/backend/.env a partir de .env.exemplo." >&2; exit 1; }
PORTA=$(sed -n 's/^PORT=//p' src/backend/.env)

docker compose -f src/backend/compose.yaml up -d --wait database
RAIAR_BACKEND_PORT=${PORTA:-3000} docker compose -f src/backend/gateway/compose.yaml up -d

cd src/backend
[ -d node_modules ] || npm ci
npm run build
npm run migrate:prod
exec npm start
