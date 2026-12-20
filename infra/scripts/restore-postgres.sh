#!/usr/bin/env sh
set -eu

if [ "$#" -lt 1 ]; then
  echo "Usage: $0 <path-to-dump-file>"
  exit 1
fi

DUMP_FILE="$1"
CHECKSUM_FILE="${DUMP_FILE}.sha256"

if [ -f "${CHECKSUM_FILE}" ]; then
  sha256sum -c "${CHECKSUM_FILE}"
fi

pg_restore --clean --if-exists --no-owner --dbname="${DATABASE_URL}" "${DUMP_FILE}"
echo "Restore completed successfully from ${DUMP_FILE}"
