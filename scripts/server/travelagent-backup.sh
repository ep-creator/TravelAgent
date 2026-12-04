#!/usr/bin/env bash
# Backup noturno do TravelAgent (travelagent-backup.timer, 04:00), como root no host. Instalar em /usr/local/sbin/
# com scripts/server/instalar-backup.sh.
#
#  1. O banco: VACUUM INTO dentro do contêiner, como uid 1000 (cópia consistente com o app rodando). Abrir o SQLite
#     como root aqui criaria -wal/-shm de root e trancaria o app fora do próprio banco.
#  2. O resto (trips/, serp-usage.json): rsync sem o banco vivo e sem serp-cache/ (só cache, refaz sozinho).
#  3. -> restic no MESMO repositório do STUDIA (/etc/studia/backup.env), com a tag travelagent: mesma senha, e a
#     cópia semanal do Windows (copiar-backup-para-pc.ps1) já leva junto.
set -euo pipefail

set -a
source /etc/studia/backup.env   # RESTIC_REPOSITORY, RESTIC_PASSWORD; opcionais: COPIA_GRUPO, ALERTA_URL
set +a
DADOS=/srv/travelagent
CONTEINER=travelagent
STAGING=/var/backups/travelagent-staging
ALERTA=/usr/local/sbin/studia-alerta.sh

falhou() { "$ALERTA" "Backup do TravelAgent falhou (linha $1)" || true; }
trap 'falhou $LINENO' ERR

if ! docker inspect -f '{{.State.Running}}' "$CONTEINER" 2>/dev/null | grep -q true; then
  "$ALERTA" "Backup do TravelAgent: contêiner $CONTEINER não está rodando"
  exit 1
fi

rm -rf "$STAGING" "$DADOS/_backup"
install -d -m 700 "$STAGING"

# 1. Banco consistente (VACUUM INTO não aceita destino existente: _backup acabou de ser apagado)
docker exec "$CONTEINER" node -e '
  const { mkdirSync } = require("node:fs");
  const { DatabaseSync } = require("node:sqlite");
  mkdirSync("/app/data/_backup", { recursive: true });
  const db = new DatabaseSync("/app/data/travelagent.sqlite");
  db.exec("PRAGMA busy_timeout = 15000");
  db.exec("VACUUM INTO '\''/app/data/_backup/travelagent.sqlite'\''");
  db.close();
'

# 2. Arquivos + a cópia do banco
rsync -a \
  --exclude='/travelagent.sqlite*' --exclude='/_backup/' --exclude='/serp-cache/' --exclude='*.tmp' \
  "$DADOS/" "$STAGING/travelagent/"
cp "$DADOS/_backup/travelagent.sqlite" "$STAGING/travelagent/travelagent.sqlite"
rm -rf "$DADOS/_backup"

# 3. restic (--retry-lock: se o backup do STUDIA ainda estiver no prune, espera em vez de falhar)
restic backup --retry-lock 30m --tag travelagent --host studiaserver "$STAGING"   # nome antigo do servidor, de propósito: mudar quebraria o forget
restic forget --retry-lock 30m --prune --tag travelagent --keep-daily 14 --keep-weekly 8 --keep-monthly 6
if [[ "$RESTIC_REPOSITORY" == /* && -n "${COPIA_GRUPO:-}" ]]; then
  chgrp -R "$COPIA_GRUPO" "$RESTIC_REPOSITORY"
  chmod -R g+rX,g-w,o-rwx "$RESTIC_REPOSITORY"
fi
rm -rf "$STAGING"   # cópia sem criptografia: não fica no disco

echo "backup ok: travelagent"
