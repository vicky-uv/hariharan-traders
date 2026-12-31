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
- Basic product and customer API endpoints
- PostgreSQL Docker setup
- Initial SQL schema reference
- Minimal Next.js dashboard shell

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

## First setup
The backend creates tables on startup for local development. Use Alembic migrations before
deploying to any shared or production environment.
