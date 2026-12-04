# Deploying TravelAgent on the home server (`studiaserver`)

TravelAgent runs on the same Ubuntu box as STUDIA, following the same conventions, fully isolated from it:

| | STUDIA | TravelAgent |
|---|---|---|
| Code | `/opt/studia-app` | `/opt/travelagent-app` |
| Data | `/srv/studia` | `/srv/travelagent` (`1000:1000`) |
| Secrets | `/etc/studia/stack.env` | `/etc/travelagent/stack.env` (`root:enzo`, `640`) |
| Docker network | `studia_studia_net` `172.28.0.0/24` | `travelagent_travelagent_net` `172.29.0.0/24` |
| Tunnel | `studia-linux` → `studia:8790` | `travelagent-linux` → `travelagent:3000` |
| Public URL | `studia.enzop.dev.br` | `travelagent.enzop.dev.br` |

No `ports:` are published to the host: the only way in is the Cloudflare Tunnel (UFW stays in charge of the host). The
container runs as UID `1000` (`node`), the same as `enzo`, so `/srv/travelagent` is readable without `sudo`.

---

## 1. Cloudflare (one time)

1. [Cloudflare One](https://one.dash.cloudflare.com/) → **Networks → Tunnels → Create a tunnel** → **Cloudflared**,
   name `travelagent-linux`. Copy the **token** (`eyJ...`); skip the "install connector" step (Docker runs it).
2. **Public Hostname → Add**: subdomain `travelagent`, domain `enzop.dev.br`, type **HTTP**, URL **`travelagent:3000`**.
3. `enzop.dev.br` → **Caching → Cache Rules**: extend the STUDIA rule (or add one) so that
   `hostname eq travelagent.enzop.dev.br and starts_with(http.request.uri.path, "/api/")` → **Bypass cache**.

## 2. Server (one time)

Over Tailscale: `ssh enzo@studiaserver`.

```bash
# Folders (need sudo)
sudo install -d -o enzo -g enzo /opt/travelagent-app
sudo install -d -o 1000 -g 1000 /srv/travelagent
sudo install -d -o root -g enzo -m 750 /etc/travelagent

# Code
git clone https://github.com/ep-creator/TravelAgent.git /opt/travelagent-app

# Secrets
sudo install -o root -g enzo -m 640 /dev/null /etc/travelagent/stack.env
sudo nano /etc/travelagent/stack.env
```

`/etc/travelagent/stack.env`:

```env
GOOGLE_GENERATIVE_AI_API_KEY=...
SERP_API_API_KEY=...            # optional (Google Flights/Hotels/Places)
CLOUDFLARED_TAG=2026.11.2       # same pinned version as STUDIA
CF_TUNNEL_TOKEN=eyJ...          # token of the travelagent-linux tunnel
```

*(Optional)* copy existing trips from the Windows PC (PowerShell):

```powershell
ssh enzo@studiaserver "mkdir -p /srv/travelagent/trips"
scp C:\Antigravity\TravelAgent\.data\trips\*.json enzo@studiaserver:/srv/travelagent/trips/
```

First start (builds the image and brings up app + tunnel):

```bash
cd /opt/travelagent-app && scripts/deploy.sh --tudo
```

Then open `https://travelagent.enzop.dev.br` → **`/setup`** creates the admin account (it claims any copied trips).
Invite others from **Convites** (`/admin`).

## 3. Updating

```bash
ssh enzo@studiaserver /opt/travelagent-app/scripts/deploy.sh
```

Pulls `main`, builds `travelagent:<git-sha>`, recreates only the app (the tunnel stays up), waits for `/api/health`,
and keeps the 3 newest images.

**Roll back:** `docker image ls travelagent`, then
`echo GIT_SHA=<old-sha> > /opt/travelagent-app/.versao && cd /opt/travelagent-app && docker compose --env-file /etc/travelagent/stack.env --env-file .versao up -d --no-deps travelagent`.

## 4. Operations

```bash
cd /opt/travelagent-app
alias ta='docker compose --env-file /etc/travelagent/stack.env --env-file .versao'
ta ps
ta logs --tail=100 travelagent
docker exec travelagent node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>r.text()).then(console.log)"
```

- **Data:** `/srv/travelagent` holds `travelagent.sqlite` (accounts, invites, token usage), `trips/` and `serp-cache/`.
- **Nightly backup** (04:00, after STUDIA's 03:30): `travelagent-backup.timer` copies the database consistently
  (`VACUUM INTO` inside the container), `trips/` and `serp-usage.json` into **STUDIA's restic repository** with tag
  `travelagent` (same password, and the weekly Windows copy brings it along). Keeps 14 daily / 8 weekly / 6 monthly.
  Install once: `cd /opt/travelagent-app && git pull --ff-only && sudo bash scripts/server/instalar-backup.sh`.
  Run now: `sudo systemctl start travelagent-backup.service`; log: `journalctl -u travelagent-backup.service -n 20`.
- **Restore** (as root, with `/etc/studia/backup.env` sourced):
  `restic restore latest --tag travelagent --target /tmp/ta-restore`, then
  `ta stop travelagent`, copy `/tmp/ta-restore/var/backups/travelagent-staging/travelagent/*` over `/srv/travelagent/`
  (delete the old `travelagent.sqlite-wal`/`-shm` first), `chown -R 1000:1000 /srv/travelagent`, `ta start travelagent`.
- **Quick manual backup** (consistent SQLite copy while running):
  `docker exec travelagent node -e "new (require('node:sqlite').DatabaseSync)('/app/data/travelagent.sqlite').exec(\"VACUUM INTO '/app/data/backup.sqlite'\")"`
  then `tar -czf ~/travelagent-$(date +%F).tar.gz -C /srv/travelagent backup.sqlite trips && rm /srv/travelagent/backup.sqlite`.
- **Cloudflare 502:** the public hostname must be `HTTP` → `travelagent:3000` (not `localhost`), and `ta ps` must show
  `travelagent` healthy.
- **`SQLITE_READONLY` / `EACCES`:** `sudo chown -R 1000:1000 /srv/travelagent && ta restart travelagent`.

