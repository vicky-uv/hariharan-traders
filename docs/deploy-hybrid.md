# Hybrid shop deployment runbook

> **Choosing the target?** If you have not yet checked the shop's internet,
> power and existing hardware, start with
> [`shop-assessment.md`](shop-assessment.md) — it decides local mini-PC vs
> cloud and what hardware to buy. This runbook covers the local/hybrid target.

This is the recommended way to run Hariharan Traders for a real shop: the whole
stack runs on a PC/mini-PC **inside the shop**, so billing keeps working when
the shop internet goes down. Daily database dumps are copied off the machine
(cloud drive / USB), and secure remote access is added with Tailscale or a
Cloudflare Tunnel.

```
 Shop LAN / Tailscale / Tunnel
            │  http://<shop-pc>/   (port 80)
            ▼
        ┌───────┐   /api-proxy/*    ┌──────────┐    ┌──────────┐
        │ Caddy │ ───────────────▶ │ Next.js  │ ─▶ │ FastAPI  │ ─▶ Postgres
        │  :80  │                  │  :3000   │    │  :8000   │     :5432
        └───────┘                  └──────────┘    └──────────┘     (volume)
        Only Caddy publishes a host port; db/api/frontend are internal.
```

All data stays in one Docker volume on the shop PC. `./backups` is bind-mounted
into the database container for `pg_dump` files.

> The app has **no offline mode in the browser**. "Hybrid" means the server is
> local: devices on the shop Wi-Fi/LAN can bill even if the broadband is down.
> Remote access from outside the shop needs internet.

---

## 1. Choose the machine

- **Easiest:** the current Windows 10/11 PC if it stays at the shop. Install
  Docker Desktop (WSL2 backend) and set it to start at login.
- **Recommended for a permanent counter:** an N100 mini-PC (16 GB RAM / 512 GB
  SSD) with a UPS for the mini-PC + router. Linux (Ubuntu/Debian + Docker
  Engine) or Windows both work; the commands below cover Windows first and
  note Linux differences.
- Give the machine a **fixed LAN IP** (router DHCP reservation or static IP).
- Do **not** forward ports 5432, 8000 or 3000 on the router. Only port 80
  (and optionally 443) is relevant, and remote access should use Tailscale or
  a tunnel instead of port forwarding.

---

## 2. Get the code and configure secrets

```powershell
# Windows PowerShell
cd D:\Projects   # or C:\opt, etc.
git clone https://github.com/vicky-uv/hariharan-traders.git
cd hariharan-traders
copy .env.example .env
```

On the shop machine, edit `.env` with Notepad/VS Code:

1. Set a strong `POSTGRES_PASSWORD` and put the **same password** into
   `DATABASE_URL` (replace `change-this-local-password` in both places).
2. Set a long random `AUTH_SECRET`:

   ```powershell
   $b = New-Object byte[] 48
   [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
   [Convert]::ToBase64String($b)
   ```

   Paste the result as `AUTH_SECRET=...`.
3. Leave `CADDY_HTTP_PORT=80` unless port 80 is taken (then use e.g. `8080`).
4. Leave `CORS_ORIGINS` empty for normal same-origin use.

**Back up `.env`** (passwords + signing secret) in your password manager /
encrypted USB. It is git-ignored and must never be committed.

---

## 3. Build and start the production stack

```powershell
docker compose -f docker-compose.prod.yml up -d --build
```

The first build takes several minutes (Next.js production build). Check status:

```powershell
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs -f api
```

Verify:

- App login screen: <http://localhost/> (or <http://localhost:8080> if you
  changed `CADDY_HTTP_PORT`).
- API health through the proxy:
  <http://localhost/api-proxy/health> → `{"status":"ok",...}`.
- On a phone on the same Wi-Fi: `http://<shop-pc-LAN-IP>/`.

The production project is named **`hariharan-prod`** with its own database
volume, so it does not touch the old dev stack's data.

---

## 4. Move the existing shop data into production (cutover)

The current dev stack already contains the real products, staff and bills.
Do this once, after the prod stack is up:

```powershell
# 1) Fresh dump from the DEV stack (default docker-compose.yml)
./scripts/backup-db.ps1

# 2) Restore the newest dump into the PROD stack.
#    This stops only the prod api container during restore.
./scripts/restore-db.ps1 `
  -DumpFile .\backups\<newest-file>.dump `
  -ComposeFile docker-compose.prod.yml `
  -IntoProduction -Yes

# 3) Verify counts and log in at http://localhost/ with the existing owner login.
```

Then switch shop shortcuts/bookmarks from `http://localhost:3000` to
`http://localhost/` (or the LAN IP).

When confident (keep the old dev volume for 1–2 weeks as rollback):

```powershell
# Stop the old dev stack but KEEP its volume (no -v!).
docker compose down
```

Rollback if needed: `docker compose up -d` in the repo folder starts the old
dev stack again with its data intact.

### Migrating to a brand-new mini-PC

1. On the old machine run `./scripts/backup-db.ps1` and copy the newest
   `.dump` plus the `.env` file to a USB stick.
2. On the new machine do steps 2–3 above (clone, `.env`, prod up).
3. Copy the dump into the new repo's `backups/` folder, then run the same
   `restore-db.ps1 ... -ComposeFile docker-compose.prod.yml -IntoProduction`.

---

## 5. Automated backups with offsite copy

The backup script already creates compressed `pg_dump` files, keeps 14 days,
and can copy each dump to a second folder. Register the daily task **against
the production compose file**:

```powershell
# Example: copy dumps into a OneDrive-synced folder (or a USB mount path).
./scripts/install-backup-task.ps1 `
  -ComposeFile docker-compose.prod.yml `
  -Time "21:00" `
  -OffsiteDir "$env:USERPROFILE\OneDrive\HariharanBackups"
```

The installer reuses the same task name
`HariharanTraders-DB-Backup`, so re-running it replaces the old dev task.
Test immediately:

```powershell
Start-ScheduledTask -TaskName "HariharanTraders-DB-Backup"
```

**Prove restores work** (safe: restores into a scratch database, real data
untouched):

```powershell
./scripts/restore-db.ps1 `
  -DumpFile .\backups\<newest-file>.dump `
  -ComposeFile docker-compose.prod.yml
```

Dumps contain customer and sales data — the offsite folder should be a private
cloud account (ideally with its own retention) or an encrypted USB disk.

### Linux mini-PC / VPS

```bash
# Daily 21:00, keep 14 dumps, copy to a mounted USB disk:
sudo crontab -e
# 0 21 * * * cd /opt/hariharan-traders && KEEP=14 \
#   OFFSITE_DIR=/mnt/usb/ht-backups ./scripts/backup-db.sh >> backups/cron.log 2>&1
```

`scripts/backup-db.sh` defaults to `docker-compose.prod.yml` and applies the
same retention locally and offsite.

---

## 6. Remote access (choose one)

### Option A — Tailscale (recommended for staff devices)

Private encrypted network; no router ports, no public URL.

1. Install Tailscale on the shop PC and log in (Google/Microsoft/GitHub).
2. Install Tailscale on the owner/manager phones/laptops and join the same
   tailnet.
3. Open `http://<shop-pc-tailscale-ip>/` or the MagicDNS name
   (`http://shop-pc.<tailnet>.ts.net/`).
4. Optionally disable key expiry for the shop PC in the Tailscale admin console.

### Option B — Cloudflare Tunnel (public HTTPS hostname)

Useful if managers need access from unmanaged devices or for the future website
bridge. Requires a domain using Cloudflare DNS.

1. In Cloudflare Zero Trust → Networks → Tunnels, create a tunnel and copy its
   token.
2. Put `CLOUDFLARE_TUNNEL_TOKEN=...` in `.env`.
3. Start the tunnel service:

   ```powershell
   docker compose -f docker-compose.prod.yml --profile tunnel up -d
   ```

4. In the tunnel's **Public Hostname**, add e.g. `pos.yourdomain.com` →
   service `http://caddy:80`.
5. Recommended: enable **Cloudflare Access** (email OTP) for that hostname as a
   second layer in front of the app login.

### Option C — LAN only

No remote access. Devices on the shop Wi-Fi use `http://<fixed-LAN-IP>/`.

---

## 7. Updates

Take a backup first, then:

```powershell
./scripts/backup-db.ps1 -ComposeFile docker-compose.prod.yml
git pull
docker compose -f docker-compose.prod.yml up -d --build
```

The API container runs `alembic upgrade head` automatically before starting, so
database migrations apply on deploy. To roll back code, `git checkout <old-sha>`
and rebuild; restore the pre-update dump if a migration must be undone.

---

## 8. Operations cheat-sheet

```powershell
# Status / logs
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs -f --tail=200 api
docker compose -f docker-compose.prod.yml restart api

# Stop / start the whole shop stack
docker compose -f docker-compose.prod.yml stop
docker compose -f docker-compose.prod.yml up -d

# Port 80 already in use: set CADDY_HTTP_PORT=8080 in .env, then
docker compose -f docker-compose.prod.yml up -d
```

- **Docker Desktop must start at login**; containers have `restart: always`,
  so after a reboot the stack returns once Docker is running.
- Keep Windows/container updates applied; the Next.js version must stay on a
  patched release (currently 15.5.x).
- Monitor disk space: Docker logs are capped at 10 MB × 3 files per service,
  and DB dumps are pruned to 14, but Docker images/build cache can grow —
  occasionally run `docker system prune -f`.
- If the shop PC changes LAN IP, update the DHCP reservation; Tailscale IP is
  stable regardless.

## 9. Security notes

- Only Caddy's HTTP port is published. Postgres (5432) and the API (8000) are
  bound inside the Compose network — verify with
  `docker compose -f docker-compose.prod.yml ps` (no `0.0.0.0:5432`/`8000`).
- `.env` holds the database password and `AUTH_SECRET`; back it up securely and
  rotate `AUTH_SECRET` only if needed (rotation logs all staff out).
- Staff accounts use owner/manager/cashier roles enforced on the API; offboard
  staff by disabling their account in Settings → Staff & Roles.
- Offsite backups contain personal/customer data — encrypt the cloud account
  and USB media.
- Do not expose the API directly to the internet; use Tailscale/Cloudflare
  Tunnel, or Caddy with a public domain + HTTPS if you deliberately choose
  direct exposure (edit `deploy/Caddyfile`).
