# Deploying TravelAgent on an Ubuntu Home Server (Tailscale + Cloudflare Tunnel)

Complete step-by-step guide to deploy **TravelAgent** on your **Ubuntu Server** via **Tailscale SSH**, expose it over HTTPS using **Cloudflare Tunnel**, and manage invite-only accounts + per-user Gemini token usage.

---

## Step 1 — Connect to your Ubuntu server over Tailscale

From your Windows PowerShell (or any device on your Tailscale tailnet):

```powershell
ssh <your-ubuntu-user>@<tailscale-machine-name-or-100.x.y.z>
```

Check Ubuntu version and verify you have internet access:

```bash
lsb_release -a
```

---

## Step 2 — Install Git, Docker Engine, and Docker Compose on Ubuntu

If Docker and Git are not installed yet on your Ubuntu server, install the official Docker Engine + Compose plugin:

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git

sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc

echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu \
  $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

Allow your Ubuntu user to run Docker without `sudo`:

```bash
sudo usermod -aG docker $USER
newgrp docker
docker compose version
```

---

## Step 3 — Clone the repository from GitHub

```bash
cd ~
git clone https://github.com/ep-creator/TravelAgent.git
cd TravelAgent
```

> **If your repository is private:** use an SSH deploy key (`git clone git@github.com:ep-creator/TravelAgent.git`) or enter a GitHub Personal Access Token (`repo` read scope) as the password when HTTPS prompts for credentials.

---

## Step 4 — Create the Cloudflare Tunnel in Cloudflare Zero Trust

1. Open [Cloudflare One / Zero Trust](https://one.dash.cloudflare.com/) → **Networks → Connectors (Tunnels)** → **Create a tunnel**.
2. Choose **Cloudflared**, name it (e.g. `travelagent-ubuntu`), and copy the **Tunnel Token** (the long string starting with `eyJ...`).
3. Go to the **Public Hostname** tab → **Add a public hostname**:
   - **Subdomain / Domain:** e.g. `travel.yourdomain.com`
   - **Service Type:** `HTTP`
   - **URL:** `travelagent:3000`
     *(Important: use `travelagent:3000`, not `localhost:3000`, because `cloudflared` and `travelagent` communicate on the Docker Compose network — no router ports need to be opened.)*

---

## Step 5 — Configure `.env` and `./data` folder permissions

1. Create your production `.env` from the example template and restrict file permissions:

   ```bash
   cp .env.example .env
   nano .env
   ```

   Set your keys:

   ```env
   GOOGLE_GENERATIVE_AI_API_KEY=your_gemini_api_key
   CLOUDFLARE_TUNNEL_TOKEN=eyJ...your_tunnel_token
   # Optional (Google Flights, Hotels, Places & Photos):
   SERP_API_API_KEY=your_serpapi_key
   ```

   Lock down `.env` permissions:

   ```bash
   chmod 600 .env
   ```

2. Create the persistent data directory and set ownership to UID `1001:1001` *(critical on Ubuntu because the container runs as non-root user `nextjs` with UID/GID `1001`; skipping this causes `EACCES` / read-only SQLite errors)*:

   ```bash
   mkdir -p data/trips data/serp-cache
   sudo chown -R 1001:1001 data
   ```

3. *(Optional — copy existing trips from your Windows PC over Tailscale):*
   Run this from **Windows PowerShell**, replacing `<user>` and `<tailscale-host>`:

   ```powershell
   scp c:\Antigravity\TravelAgent\.data\trips\*.json <user>@<tailscale-host>:~/TravelAgent/data/trips/
   ```

   Then back on the **Ubuntu SSH session**, re-apply ownership:

   ```bash
   sudo chown -R 1001:1001 ~/TravelAgent/data
   ```

---

## Step 6 — Build and start TravelAgent + Cloudflare Tunnel

From `~/TravelAgent` on your Ubuntu server:

```bash
docker compose --profile tunnel up -d --build
```

Check container status, local healthcheck, and logs:

```bash
docker compose ps
curl http://127.0.0.1:3000/api/health
# Expected: {"ok":true}

docker compose logs --tail=50
```

You should see both `travelagent` (`healthy`) and `travelagent-tunnel` running.

---

## Step 7 — First-time setup (`/setup`), invites & token monitoring (`/admin`)

1. Open `https://travel.yourdomain.com` in your browser (desktop or phone).
2. You are automatically redirected to **`/setup`** — create your administrator account (`>= 10` char password). Any existing trips you copied into `./data/trips` are automatically claimed by your admin account.
3. Click **Convites** (`/admin`) in the header to:
   - Generate **single-use invite links** for family/friends (7-day expiry, optional email lock).
   - View **per-account Gemini token usage** (this month's calls/tokens + all-time input/output/reasoning/cache tokens and last activity).
4. Each user only sees and edits their own trips. To share a trip with someone who does not have an account, click **Compartilhar → Ativar link somente leitura** inside that trip.

---

## Step 8 — Updating, backups & troubleshooting

- **Pull updates from GitHub and rebuild zero-downtime:**
  ```bash
  cd ~/TravelAgent
  git pull
  docker compose --profile tunnel up -d --build
  ```

- **Backup everything (`./data` holds SQLite DB, trips, and SerpApi cache):**
  ```bash
  cd ~/TravelAgent
  tar -czf ~/travelagent-backup-$(date +%F).tar.gz data
  ```

- **Troubleshooting:**
  - **`SQLITE_READONLY` or `EACCES` on `/app/data`:** run `sudo chown -R 1001:1001 ~/TravelAgent/data && docker compose restart travelagent`.
  - **Cloudflare shows `502 Bad Gateway`:** in Cloudflare Zero Trust → Public Hostname, verify the service URL is `HTTP` → `travelagent:3000` (not `localhost:3000` or `127.0.0.1:3000`), and verify `docker compose ps` shows `travelagent` is healthy.
  - **Testing directly over Tailscale without Cloudflare HTTPS:** temporarily set `HOST_BIND=0.0.0.0` and `COOKIE_SECURE=false` in `.env`, run `docker compose up -d`, and visit `http://<tailscale-ip>:3000` (remove `COOKIE_SECURE=false` once using HTTPS through Cloudflare Tunnel).
