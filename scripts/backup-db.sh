#!/usr/bin/env bash
# Create a compressed PostgreSQL backup of the Hariharan Traders database on
# a Linux shop PC / mini-PC / VPS. Safe to run while the app is running.
#
# Usage:
#   ./scripts/backup-db.sh                 # uses docker-compose.prod.yml
#   COMPOSE_FILE=docker-compose.yml ./scripts/backup-db.sh
#   KEEP=30 OFFSITE_DIR=/mnt/usb/ht-backups ./scripts/backup-db.sh
#
# Install daily at 21:00 with cron:
#   0 21 * * * cd /opt/hariharan-traders && ./scripts/backup-db.sh >> backups/cron.log 2>&1
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
KEEP="${KEEP:-14}"
OFFSITE_DIR="${OFFSITE_DIR:-}"

# Read POSTGRES_DB / POSTGRES_USER from .env (simple KEY=VALUE lines).
DB_NAME="${POSTGRES_DB:-}"
DB_USER="${POSTGRES_USER:-}"
if [[ -f .env ]]; then
  while IFS='=' read -r key value; do
    key="${key// /}"
    value="${value%\"}"; value="${value#\"}"
    value="${value%\'}"; value="${value#\'}"
    case "$key" in
      POSTGRES_DB)   [[ -z "$DB_NAME" ]] && DB_NAME="$value" ;;
      POSTGRES_USER) [[ -z "$DB_USER" ]] && DB_USER="$value" ;;
    esac
  done < <(grep -E '^\s*POSTGRES_(DB|USER)\s*=' .env || true)
fi
DB_NAME="${DB_NAME:-hariharan}"
DB_USER="${DB_USER:-hariharan}"

BACKUP_DIR="$REPO_ROOT/backups"
mkdir -p "$BACKUP_DIR"

STAMP="$(date +%Y%m%d-%H%M%S)"
FILE_NAME="hariharan-${DB_NAME}-${STAMP}.dump"

echo "[backup] Dumping database '$DB_NAME' (user '$DB_USER') via $COMPOSE_FILE ..."
docker compose -f "$COMPOSE_FILE" exec -T db \
  pg_dump -U "$DB_USER" -d "$DB_NAME" -Fc --no-owner -f "/backups/$FILE_NAME"

HOST_PATH="$BACKUP_DIR/$FILE_NAME"
if [[ ! -s "$HOST_PATH" ]]; then
  echo "[backup] ERROR: dump missing or empty: $HOST_PATH" >&2
  exit 1
fi
echo "[backup] OK: $HOST_PATH ($(du -h "$HOST_PATH" | cut -f1))"

# Retention: keep the newest KEEP dumps for this database.
mapfile -t OLD < <(ls -1t "$BACKUP_DIR"/hariharan-"$DB_NAME"-*.dump 2>/dev/null | tail -n +"$((KEEP + 1))" || true)
for old in "${OLD[@]:-}"; do
  [[ -n "$old" ]] && rm -f "$old" && echo "[backup] Removed old backup: $(basename "$old")"
done

# Optional offsite copy (USB mount, synced folder, rclone mount, ...).
if [[ -n "$OFFSITE_DIR" ]]; then
  mkdir -p "$OFFSITE_DIR"
  cp -f "$HOST_PATH" "$OFFSITE_DIR/"
  echo "[backup] Offsite copy: $OFFSITE_DIR/$FILE_NAME"
  # Apply the same retention to the offsite folder.
  mapfile -t OFF_OLD < <(ls -1t "$OFFSITE_DIR"/hariharan-"$DB_NAME"-*.dump 2>/dev/null | tail -n +"$((KEEP + 1))" || true)
  for old in "${OFF_OLD[@]:-}"; do
    [[ -n "$old" ]] && rm -f "$old" && echo "[backup] Removed old offsite backup: $(basename "$old")"
  done
fi

echo "[backup] Done. $(find "$BACKUP_DIR" -maxdepth 1 -name '*.dump' | wc -l) dump(s) in $BACKUP_DIR"
