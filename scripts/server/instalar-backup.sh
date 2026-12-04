#!/usr/bin/env bash
# Instala o backup noturno do TravelAgent e roda o primeiro. Uso (uma vez):
#   cd /opt/travelagent-app && git pull --ff-only && sudo bash scripts/server/instalar-backup.sh
# Usa o repositório restic e a senha do STUDIA (/etc/studia/backup.env): o backup do STUDIA precisa estar instalado.
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "Rode com sudo: sudo bash $0" >&2; exit 1; }
AQUI=$(cd "$(dirname "$0")" && pwd)
[ -r /etc/studia/backup.env ] || { echo "Falta /etc/studia/backup.env (instale o backup do STUDIA antes)." >&2; exit 1; }
[ -x /usr/local/sbin/studia-alerta.sh ] || { echo "Falta /usr/local/sbin/studia-alerta.sh." >&2; exit 1; }

install -m 750 "$AQUI/travelagent-backup.sh" /usr/local/sbin/travelagent-backup.sh
install -m 644 "$AQUI/travelagent-backup.service" "$AQUI/travelagent-backup.timer" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now travelagent-backup.timer

# Primeiro backup e conferência
systemctl start travelagent-backup.service
journalctl -u travelagent-backup.service -n 12 --no-pager -o cat
echo
set -a
source /etc/studia/backup.env
set +a
restic snapshots --compact --tag travelagent
restic ls latest --tag travelagent | head -20
echo
systemctl list-timers travelagent-backup.timer studia-backup.timer --no-pager
echo "Pronto: backup do TravelAgent todo dia às 04:00 em $RESTIC_REPOSITORY (tag travelagent)."
