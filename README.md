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
- Initial SQL schema reference
- Next.js dashboard with billing, inventory, credit, summary and catalog tabs
- Pytest suite for the money, stock and payment-allocation paths

## Important implementation notes
1. This is a development scaffold, not a production-ready accounting or inventory system.
2. Authentication, role-based authorization, payment allocation, purchase workflows, audit logging,
   idempotent website-order ingestion, and tested stock reservation are next implementation steps.
3. Website integration is deliberately not hardcoded. Inspect the existing website/admin system first.
4. All stock quantities are represented as integer sellable packs per SKU; pack size in kg is stored
   on the SKU. The inventory ledger records signed pack quantities. Total kg is derived from pack size.
5. Do not use this system for live transactions until authentication, validation, concurrency controls,
   backups and tests have been implemented and reviewed.

## Run locally
1. Install Docker Desktop.
2. Copy `.env.example` to `.env`.
3. Run `docker compose up --build`.
4. API: http://localhost:8000/docs
5. Frontend: http://localhost:3000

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

## First setup / database schema

On startup the API runs `Base.metadata.create_all` for local convenience and
applies additive dev-only `ALTER` statements for older databases. Versioned
Alembic migrations are the intended path for schema changes and production
upgrades — see the "Database migrations" section below. **Do not rely on
`create_all` for upgrades of a database that already contains data.**
