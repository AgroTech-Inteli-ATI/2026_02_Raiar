#!/usr/bin/env bash
# Liga um nó de borda já provisionado ao backend desta máquina, por HTTPS na rede local.
# Faz backup da configuração do nó, envia o código do sync, reconstrói a imagem e recria os
# serviços. Não apaga o histórico local (results.sqlite3).
#
# Pré-requisitos: backend no ar, gateway no ar (src/backend/gateway) e câmera cadastrada
# (src/edge/integracao/cadastrar_no.mjs).
#
# Uso, na raiz do repositório:
#   NO=raiar@192.168.0.37 CHAVE=~/.ssh/raiar_edge_ed25519 CAMERA_ID=1 \
#     src/edge/integracao/conectar_no.sh
set -euo pipefail

NO=${NO:?Defina NO=usuario@ip-do-no}
CHAVE=${CHAVE:-$HOME/.ssh/raiar_edge_ed25519}
CAMERA_ID=${CAMERA_ID:?Defina CAMERA_ID com o camera.id cadastrado}
TAG=${TAG:-0.2.0}
PORTA_GATEWAY=${PORTA_GATEWAY:-8443}
ENV_BACKEND=${ENV_BACKEND:-src/backend/.env}
DESTINO=${DESTINO:-/opt/raiar/src}

[ -f "$ENV_BACKEND" ] || { echo "Não encontrei $ENV_BACKEND" >&2; exit 1; }
TOKEN=$(sed -n 's/^RAIAR_SYNC_TOKEN=//p' "$ENV_BACKEND")
[ -n "$TOKEN" ] || { echo "RAIAR_SYNC_TOKEN ausente em $ENV_BACKEND" >&2; exit 1; }

# IP desta máquina na rota até o nó (pode ser forçado com BACKEND_IP).
BACKEND_IP=${BACKEND_IP:-$(ip -4 route get "${NO#*@}" | sed -n 's/.* src \([0-9.]*\).*/\1/p')}
[ -n "$BACKEND_IP" ] || { echo "Não consegui descobrir o IP desta máquina; defina BACKEND_IP" >&2; exit 1; }

remoto() { ssh -i "$CHAVE" -o IdentitiesOnly=yes -o BatchMode=yes "$NO" "$@"; }
copiar() { scp -q -i "$CHAVE" -o IdentitiesOnly=yes -o BatchMode=yes "$1" "$NO:$2"; }

echo "== 1/5 autoridade certificadora do gateway"
CA=$(mktemp)
trap 'rm -f "$CA"' EXIT
docker compose -f src/backend/gateway/compose.yaml cp \
  gateway:/data/caddy/pki/authorities/local/root.crt "$CA"

echo "== 2/5 backup da configuração do nó"
BACKUP=/opt/raiar/backup-$(date +%Y%m%d-%H%M%S)
remoto "set -e; umask 077; mkdir -p $BACKUP /opt/raiar/certs
  cd $DESTINO
  cp -a .env compose.yaml src/chicken_yolo/sync.py src/chicken_yolo/cli.py $BACKUP/
  [ ! -f compose.mock.yaml ] || cp -a compose.mock.yaml $BACKUP/
  echo \"backup em $BACKUP\""

echo "== 3/5 arquivos da integração"
copiar compose.yaml "$DESTINO/compose.yaml"
remoto "mkdir -p $DESTINO/src/edge"
copiar src/edge/compose.backend.yaml "$DESTINO/src/edge/compose.backend.yaml"
copiar src/chicken_yolo/sync.py "$DESTINO/src/chicken_yolo/sync.py"
copiar src/chicken_yolo/cli.py "$DESTINO/src/chicken_yolo/cli.py"
copiar "$CA" /opt/raiar/certs/backend-ca.crt
# O contêiner roda com o UID 1000 e precisa ler o certificado (que é público).
remoto "chmod 755 /opt/raiar/certs && chmod 644 /opt/raiar/certs/backend-ca.crt"

echo "== 4/5 imagem raiar/vision:$TAG (no Raspberry Pi 4 pode levar vários minutos)"
remoto "cd $DESTINO && RAIAR_TAG=$TAG docker compose --profile captura build vision 2>&1 | tail -n 5"

echo "== 5/5 .env do nó e recriação dos serviços"
# O token vai pela entrada padrão, para não aparecer na lista de processos nem no terminal.
printf '%s\n' "$TOKEN" | remoto "set -e; umask 077; cd $DESTINO
  read -r token
  definir() {
    grep -v \"^\$1=\" .env > .env.novo || true
    printf '%s=%s\n' \"\$1\" \"\$2\" >> .env.novo
    mv .env.novo .env
  }
  definir RAIAR_SYNC_URL https://raiar-backend:$PORTA_GATEWAY/ingest-analyses
  definir RAIAR_SYNC_TOKEN \"\$token\"
  definir RAIAR_BACKEND_IP $BACKEND_IP
  definir RAIAR_CAMERA_ID $CAMERA_ID
  definir RAIAR_TAG $TAG
  definir COMPOSE_FILE compose.yaml:src/edge/compose.backend.yaml
  # O backend falso da Sprint 3 aceitava tudo sem gravar; fica parado, não removido.
  docker stop raiar-mock-sync >/dev/null 2>&1 || true
  # Mantém os serviços que já existiam (captura e, na bancada, o DVR simulado).
  perfis='--profile captura'
  if grep -q '^RAIAR_CAMERA_SOURCE=rtsp://dvr-sim:' .env; then perfis=\"\$perfis --profile simulacao\"; fi
  docker compose \$perfis up -d
  docker compose \$perfis ps --format '{{.Service}} {{.Image}} {{.Status}}'"

echo "== pronto. Acompanhe com: ssh $NO 'cd $DESTINO && docker compose logs -f sync'"
