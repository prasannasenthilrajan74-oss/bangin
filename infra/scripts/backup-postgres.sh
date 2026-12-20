#!/usr/bin/env sh
set -eu

BACKUP_DIR="${BACKUP_DIR:-/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/bangin_pg_${TIMESTAMP}.dump"

mkdir -p "${BACKUP_DIR}"
pg_dump --format=custom --compress=9 --no-owner --file="${OUT_FILE}" "${DATABASE_URL}"
sha256sum "${OUT_FILE}" > "${OUT_FILE}.sha256"

# Verify archive readability
pg_restore --list "${OUT_FILE}" > /dev/null

# Retention cleanup
find "${BACKUP_DIR}" -type f -name "bangin_pg_*.dump*" -mtime +"${RETENTION_DAYS}" -delete

echo "Backup completed and verified: ${OUT_FILE}"
