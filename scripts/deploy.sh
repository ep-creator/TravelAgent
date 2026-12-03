#!/usr/bin/env bash
# Atualiza o TravelAgent no servidor: git pull -> imagem nova marcada com o commit -> recria só o app (o túnel fica de
# pé) -> confere a saúde -> guarda as 3 imagens mais novas para poder voltar.
# Uso (como enzo, em /opt/travelagent-app):  scripts/deploy.sh
# Primeira vez (sobe também o túnel):          scripts/deploy.sh --tudo
set -euo pipefail

RAIZ=$(cd "$(dirname "$0")/.." && pwd)    # /opt/travelagent-app
cd "$RAIZ"
ENV_FILE=${ENV_FILE:-/etc/travelagent/stack.env}
VERSAO="$RAIZ/.versao"                    # GIT_SHA da imagem no ar (fora do Git)
compose() { docker compose --env-file "$ENV_FILE" --env-file "$VERSAO" "$@"; }

[ -r "$ENV_FILE" ] || { echo "ERRO: não consigo ler $ENV_FILE (veja docs/DEPLOY-HOME-SERVER.md)." >&2; exit 1; }
[ -f "$VERSAO" ] || echo "GIT_SHA=local" > "$VERSAO"

# 1. Código novo e imagem marcada com o commit
git pull --ff-only
GIT_SHA=$(git rev-parse --short HEAD)
export GIT_SHA
compose build travelagent

# 2. Recria o app; o cloudflared só na primeira vez (--tudo) ou se não estiver rodando
if [ "${1:-}" = "--tudo" ]; then
  compose up -d
else
  compose up -d --no-deps travelagent
fi

# 3. Espera ficar saudável (até 90 s)
estado=ausente
for _ in $(seq 1 45); do
  estado=$(docker inspect -f '{{.State.Health.Status}}' travelagent 2>/dev/null || echo ausente)
  [ "$estado" = healthy ] && break
  sleep 2
done
if [ "$estado" != healthy ]; then
  echo "ERRO: travelagent não ficou saudável ($estado). Veja 'docker logs travelagent' e 'Voltar versão' no docs/DEPLOY-HOME-SERVER.md." >&2
  exit 1
fi
echo "GIT_SHA=$GIT_SHA" > "$VERSAO"
echo "travelagent: saudável em travelagent:$GIT_SHA"

# 4. Mantém as 3 imagens mais novas (a do ar e duas para voltar); as em uso não saem
docker image ls travelagent --format '{{.Repository}}:{{.Tag}}' | tail -n +4 | xargs -r docker image rm 2>/dev/null || true
