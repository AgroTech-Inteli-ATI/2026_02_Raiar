#!/usr/bin/env bash
# Coloca o YOLOPIO no nó e, se VIDEO for informado, usa esse arquivo no DVR simulado.
# Execute depois de conectar_no.sh. O .env do nó é copiado antes de ser alterado.
#
# Uso, na raiz do repositório:
#   NO=raiar@IP_DO_PI CAMERA_ID=2 VIDEO="/caminho/gravacao.mp4" src/edge/integracao/usar_yolopio.sh
#
# O vídeo é convertido nesta máquina (requer ffmpeg) para H.264 a 10 fps, sem áudio e na
# resolução original. Gravações da Raiar não devem ser adicionadas ao repositório.
set -euo pipefail

NO=${NO:?Defina NO=usuario@ip-do-no}
CHAVE=${CHAVE:-$HOME/.ssh/raiar_edge_ed25519}
CAMERA_ID=${CAMERA_ID:?Defina CAMERA_ID com o camera.id cadastrado}
VIDEO=${VIDEO:-}
# Tarja sobre o contador "7/19" que o aplicativo do celular grava na imagem (x:y:l:a em pixels).
TARJA=${TARJA-915:835:95:50}
INTERVALO=${INTERVALO:-30}
DESTINO=${DESTINO:-/opt/raiar/src}
PESOS=src/modelos_PIO/resultados/treinos_yolo11/pio_yolo11n/weights/best.pt

remoto() { ssh -i "$CHAVE" -o IdentitiesOnly=yes -o BatchMode=yes "$NO" "$@"; }
copiar() { scp -q -i "$CHAVE" -o IdentitiesOnly=yes -o BatchMode=yes "$1" "$NO:$2"; }
[ -f "$PESOS" ] || { echo "Pesos não encontrados: $PESOS" >&2; exit 1; }

echo "== 1/4 backup do .env do nó"
remoto "cd $DESTINO && cp -a .env /opt/raiar/env-antes-yolopio-\$(date +%Y%m%d-%H%M%S)"

echo "== 2/4 pesos e configuração"
remoto "mkdir -p /opt/raiar/models/pio /opt/raiar/config && chmod 755 /opt/raiar/models/pio"
copiar "$PESOS" /opt/raiar/models/pio/best.pt
copiar src/edge/yolopio/cam7.yaml /opt/raiar/config/yolopio-cam7.yaml
copiar src/edge/compose.yolopio.yaml "$DESTINO/src/edge/compose.yolopio.yaml"
remoto "chmod 644 /opt/raiar/models/pio/best.pt /opt/raiar/config/yolopio-cam7.yaml"

SIM=""
if [ -n "$VIDEO" ]; then
  echo "== 3/4 vídeo do DVR simulado"
  TMP=$(mktemp -d)
  trap 'rm -rf "$TMP"' EXIT
  filtro="fps=10"
  [ -z "$TARJA" ] || filtro="$filtro,drawbox=x=$(echo "$TARJA" | cut -d: -f1):y=$(echo "$TARJA" | cut -d: -f2):w=$(echo "$TARJA" | cut -d: -f3):h=$(echo "$TARJA" | cut -d: -f4):color=gray:t=fill"
  ffmpeg -hide_banner -loglevel error -i "$VIDEO" -vf "$filtro" -an -c:v libx264 -profile:v main \
    -preset medium -crf 23 -g 20 -bf 0 -pix_fmt yuv420p "$TMP/dvr.mp4"
  SIM=dvr-yolopio.mp4
  remoto "mkdir -p /opt/raiar/sim"
  copiar "$TMP/dvr.mp4" "/opt/raiar/sim/$SIM"
  remoto "chmod 644 /opt/raiar/sim/$SIM"
else
  echo "== 3/4 sem VIDEO: a fonte do nó não muda"
fi

echo "== 4/4 .env e recriação dos serviços"
remoto "set -e; umask 077; cd $DESTINO
  definir() {
    grep -v \"^\$1=\" .env > .env.novo || true
    printf '%s=%s\n' \"\$1\" \"\$2\" >> .env.novo
    mv .env.novo .env
  }
  arquivos=\$(sed -n 's/^COMPOSE_FILE=//p' .env); arquivos=\${arquivos:-compose.yaml}
  case \":\$arquivos:\" in
    *:src/edge/compose.yolopio.yaml:*) ;;
    *) arquivos=\$arquivos:src/edge/compose.yolopio.yaml ;;
  esac
  definir COMPOSE_FILE \"\$arquivos\"
  definir RAIAR_CAMERA_ID $CAMERA_ID
  definir RAIAR_INTERVAL_SECONDS $INTERVALO
  [ -z '$SIM' ] || definir RAIAR_SIM_VIDEO '$SIM'
  perfis='--profile captura'
  if grep -q '^RAIAR_CAMERA_SOURCE=rtsp://dvr-sim:' .env; then perfis=\"\$perfis --profile simulacao\"; fi
  docker compose \$perfis up -d
  docker compose \$perfis ps --format '{{.Service}} {{.Image}} {{.Status}}'"
echo "== pronto. Acompanhe com: ssh $NO 'cd $DESTINO && docker compose logs -f vision'"
