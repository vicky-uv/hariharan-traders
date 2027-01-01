# Hariharan Traders Management System — MVP starter

A multi-business-ready starter for a rice trading operations system.

## Stack
- Frontend: Next.js + TypeScript
- Backend: FastAPI + SQLAlchemy 2
- Database: PostgreSQL
- Local development: Docker Compose

## Included in this starter
- FastAPI health endpoint
- Product and SKU/package models
- Customer, supplier, sales, sale-item, payment and inventory-ledger models
- Billing API with stock deduction, partial returns, cancellation/refunds,
  FIFO payment allocation, customer statements and daily/period summaries
- PostgreSQL Docker setup
- Versioned Alembic migrations (baseline matches the current models)
- SQL schema/invariant notes in `backend/sql/`
- Next.js dashboard with billing, inventory, credit, summary and catalog tabs
- Pytest suite for the money, stock and payment-allocation paths

## Important implementation notes
1. This is a development scaffold, not a production-ready accounting or inventory system.
2. Staff authentication with owner/manager/cashier roles and an append-only audit log are
   implemented. Supplier purchase bills/payables, expenses/cash-up, and idempotent
   website-order ingestion are the main remaining functional gaps. (Payment allocation,
   stock reservation/locking, opening customer balances, stocktake adjustments, automated
   backups and the core billing flows are implemented and covered by tests.)
3. Website integration is deliberately not hardcoded. Inspect the existing website/admin system first.
4. Stock is dual-unit: sealed bags (`quantity_change_packs`) plus a loose-bin kg balance
   (`quantity_change_kg`). Opening a bag posts packs `-n` and kg `+n * pack_size_kg` (net kg
   conserved); bag lines and loose-kg lines are both billed and returned by weight.
5. Core money/stock/auth paths have tests and automated backups are included. Rotate the
   `AUTH_SECRET` in `.env`, keep Next.js patched, and finish the remaining hardening before
   exposing the system beyond the shop PC.

## Go-live data setup

Before real billing, enter the shop's starting position once:

- **Opening stock:** Inventory & Prices → "Stock-In & Adjustments" with type
  *Opening Stock (+)* for each SKU, or use **Stocktake / Physical Count** to type the
  counted number of packs and let the system post the gain/loss adjustment. Every count
  writes an auditable `stocktake` ledger row (`reference_type = stocktake`).
- **Opening customer credit (old udhaar):** when adding a customer, fill *Opening credit
  due*; or use **Set/Edit Opening** in the Customers table. The amount is stored as a
  special item-less opening-balance bill (`sales.is_opening = true`, bill `OPEN-<id>`).
  It appears as the first line of the khata statement, is included in the outstanding
  total, and is allocated first by FIFO payments. It is hidden from the bills list and
  sales reports, and cannot be edited after a payment is allocated against it.
- **Business profile & invoice:** open **Settings** to set the shop name, address, phone,
  GSTIN, UPI ID and invoice footer. These appear on bills and khata statements; an unpaid
  bill automatically shows a scannable **UPI QR** (generated client-side). The same profile
  makes a future white-label / second-vendor deployment a settings change, not a code change.
- **Reorder levels:** Inventory → Edit prices lets you set a per-SKU **Reorder At** pack
  threshold; the dashboard low-stock list and the amber stock badge use it instead of a
  fixed number.
- **Customer hygiene:** Customers → **Edit** corrects name/phone/type; the same dialog has
  **Merge duplicate**, which moves a duplicate customer's bills, payments and opening
  balance onto the correct record and hides the duplicate (the source is deactivated, not
  hard-deleted).
- **Backups:** run `./scripts/backup-db.ps1` (or install the daily task) and copy dumps
  offsite — see [Backups & restore](#backups--restore).

## Run locally
1. Install Docker Desktop.
2. Copy `.env.example` to `.env`.
3. Run `docker compose up --build`.
4. API: http://localhost:8000/docs
5. Frontend: http://localhost:3000

`docker-compose.yml` is the **development** stack (source bind mounts, uvicorn
reload, Next dev server, db/api ports published). Do not expose it directly to
the internet.

## Production / shop deployment (hybrid)

For a real shop, use the hardened production stack:

```powershell
docker compose -f docker-compose.prod.yml up -d --build
```

It runs production images (no reload/dev server), publishes **only** Caddy on
port 80, keeps Postgres and the API internal, adds health checks, log rotation
and `restart: always`, and includes an optional Cloudflare Tunnel service.
The full cutover, data-migration, backup, Tailscale/tunnel and update runbook
is in **[`docs/deploy-hybrid.md`](docs/deploy-hybrid.md)**. Not sure whether the
shop needs an in-shop PC or a cloud server? Take
**[`docs/shop-assessment.md`](docs/shop-assessment.md)** to the shop first.
Linux shops can use `scripts/backup-db.sh` with cron.

## Testing

The backend has a pytest suite covering billing totals, signed-ledger stock
deduction, oversell rejection, duplicate-line aggregation, partial returns and
refunds, cancellation restocking, FIFO payment allocation, customer
statements and daily summaries. Tests run against a **real Postgres** instance
because `SELECT ... FOR UPDATE` row locks are part of the behaviour under test.

```powershell
# From the repo root (starts the db container if needed and creates hariharan_test):
./run-backend-tests.ps1
```

Or manually:

```bash
docker compose up -d db
docker compose run --rm api sh -c \
  'export DATABASE_URL=${DATABASE_URL%/*}/hariharan_test && pip install -q -r requirements-dev.txt && pytest'
```

The test database (`hariharan_test`) is isolated from the development database.
`backend/conftest.py` rewrites `DATABASE_URL` to that database and refuses to run
if the resolved database is not the dedicated test database.

### Browser E2E checks (OpenCode in-app browser)

The UI can be driven through the OpenCode in-app browser (`tools.browser.*` in Code Mode).
Earlier flakiness (60 s timeouts, `No open tabs`, `browser.document_changed`) came from
reusing stale tab IDs and acting on a tab that had hibernated/woken — not from the app.
Reliable pattern:

1. Always resolve a live tab with `tabs.list()` (or `tabs.open`) inside the same run; never
   reuse a tab ID from an earlier session.
2. After `open`/`navigate`, re-inspect with `snapshot({ tabID, interactive: true })` before
   `click`/`fill`/`evaluate`. On `document_changed` / hibernation / disconnect, re-snapshot
   and retry the action once.
3. Wait for a real condition (`wait({ text | selector, timeout })`) instead of fixed sleeps;
   `wait` caps at 30 s, so the Next dev server's first route compile (~10–15 s) fits.
4. Use the `tabID` explicitly on every call; refs (`@e12`) expire after navigation/DOM change.

```js
const list = await tools.browser.tabs.list();
const tabID = list.tabs[0]?.id ?? (await tools.browser.tabs.open({ url: "http://localhost:3000/" })).id;
await tools.browser.snapshot({ tabID, interactive: true }); // wake + get fresh refs
await tools.browser.wait({ tabID, text: "Sign in", timeout: 30000 });
```

App-specific notes: the shop UI is at `http://localhost:3000` (API proxy `/api-proxy` →
`api:8000`). Every screen except first-run setup/login now requires a staff login. For an
automated pass, create a clearly-labelled temporary owner with the app's own
`app.security.hash_secret`, drive the UI, then delete that `staff_users` row and its
`audit_logs` rows — never delete the owner/manager/cashier accounts the shop created.
`favicon.ico` 404s and the Next dev-tools button are harmless.

## List pagination

The history endpoints (`sales`, `payments`, `inventory/transactions`) accept
`limit` (1–500, default 100) and `offset`. The frontend loads the **complete**
history through `fetchAllPages()` in `frontend/app/api.ts`, which pages in
chunks of 500, so the UI no longer silently truncates at the first 100 rows.
The Bills, Inventory Ledger, Customers and Payments tables then paginate the
already-loaded array client-side (25 rows per page) via the shared
`components/Pagination.tsx`. The payment bill-picker and customer balances
therefore still operate on the full loaded data. If the dataset grows very
large, the next step is server-side filtering/pagination with
`{items,total}` response envelopes.

## Database migrations (Alembic)

The schema is versioned with [Alembic](https://alembic.sqlalchemy.org/).
Migrations live in `backend/alembic/versions/`; the baseline migration creates
the full current schema (tables, indexes, unique/check constraints and
column defaults).

The **api container runs `alembic upgrade head` automatically** before starting
uvicorn, so `docker compose up --build` migrates the local database.

Run migration commands inside the api container (or a local Python environment
with `DATABASE_URL` set):

```bash
# Apply all pending migrations
alembic upgrade head

# Show the current revision and check for model/database drift
alembic current
alembic check

# After changing app/models.py, generate a new migration
alembic revision --autogenerate -m "describe the schema change"

# Roll back the last migration
alembic downgrade -1
```

### Existing pre-migration databases

A database created before Alembic was introduced already has the baseline
schema, so stamp it once instead of running the baseline `CREATE TABLE`:

```bash
alembic stamp head
```

If that legacy schema drifted from the models (for example indexes or database
defaults added later by hand), `alembic check` lists the differences; reconcile
them manually or generate a corrective migration. The development database in
this repository was stamped at the baseline and its four missing `ix_*` indexes
were added with `CREATE INDEX IF NOT EXISTS`.

`Base.metadata.create_all` still runs on API startup as a convenience for
**brand-new local databases**, but it never alters an existing schema — use
Alembic to upgrade databases that already contain data.

### Testing against the migrated schema

To run the suite against a database built entirely by migrations (instead of
the default model-created schema):

```powershell
docker compose exec -T db psql -U hariharan -d postgres -c "DROP DATABASE IF EXISTS hariharan_test WITH (FORCE);" -c "CREATE DATABASE hariharan_test;"
docker compose run --rm api sh -c 'export DATABASE_URL=${DATABASE_URL%/*}/hariharan_test && alembic upgrade head && TEST_USE_ALEMBIC=1 pytest'
```

## Backups & restore

The database is the one irreplaceable asset (bills, khata/credit balances and
the stock ledger), so automated backups are included. The `db` service
bind-mounts `./backups` to `/backups` inside the container; dump files never
enter git (`backups/` and `*.dump` are gitignored because they contain real
customer data).

```powershell
# Create a compressed custom-format dump in .\backups (safe while the app runs)
./scripts/backup-db.ps1

# Keep 30 dumps and also copy each one to a synced cloud-drive / USB folder
./scripts/backup-db.ps1 -Keep 30 -OffsiteDir "$env:USERPROFILE\OneDrive\HariharanBackups"

# Register a Windows Scheduled Task that runs the backup daily at 21:00
./scripts/install-backup-task.ps1
#   custom time + offsite copy:
#   ./scripts/install-backup-task.ps1 -Time "22:30" -OffsiteDir "$env:USERPROFILE\OneDrive\HariharanBackups"
#   remove: Unregister-ScheduledTask -TaskName "HariharanTraders-DB-Backup" -Confirm:$false
```

**Verify a backup with a restore drill** (restores into a throwaway
`hariharan_restore_check` database, prints row counts, then drops it — the real
database is untouched):

```powershell
./scripts/restore-db.ps1 -DumpFile .\backups\hariharan-hariharan-20261231-210000.dump
```

A real disaster-recovery restore stops the API, restores with
`--clean --if-exists`, and starts the API again (its container command runs
`alembic upgrade head` first):

```powershell
./scripts/restore-db.ps1 -DumpFile .\backups\hariharan-hariharan-20261231-210000.dump -IntoProduction
```

Operational notes:

- Backups on the same PC protect against accidental deletion and database
  corruption, **not** against theft, disk failure or ransomware. Configure
  `-OffsiteDir` to a OneDrive/Google Drive folder (or copy dumps to a USB disk)
  for an offsite copy.
- The scheduled task runs as the current Windows user and needs Docker Desktop
  running; `-StartWhenAvailable` catches up a missed run after a shutdown.
- A monthly manual restore drill is recommended — a backup you have never
  restored is not a backup.
