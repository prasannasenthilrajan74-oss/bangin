# Backup & Disaster Recovery Procedure

## 1. Local POS SQLite Backups (Shop Computer)
Implemented in `apps/desktop/src-tauri/src/backup/mod.rs`:
1. **Creation (`create_verified_backup`):**
   - Executes SQLite `VACUUM INTO '<timestamped_file>.db'` to produce an atomic, transactionally consistent snapshot without blocking cashier billing.
   - Computes SHA-256 digest (`<file>.db.sha256`).
   - Opens the generated backup file in a fresh read-only `rusqlite::Connection` and runs `PRAGMA integrity_check;` (must return `ok`).
   - Records backup metadata (`file_path`, `sha256`, `size_bytes`, `verified_ok`) into `backup_history`.
   - Enforces retention pruning (keeps most recent backups per configured retention).
2. **Configurable Frequency:** Configurable in POS **Settings -> Backup Frequency (hours)** (plus on-demand backup creation and recommended shift-end backup).
3. **Restore Procedure (`restore_backup`):**
   - Strictly Admin-authenticated (`verify_admin_override` required).
   - Verifies SHA-256 checksum against the recorded digest AND runs `PRAGMA integrity_check;` on the backup file BEFORE restoring.
   - Uses SQLite Online Backup API (`rusqlite::backup::Backup`) to restore into the active database safely, resets any stale `IN_FLIGHT` outbox events to `PENDING`, and logs `BACKUP_RESTORED` in `audit_logs`.

## 2. Cloud PostgreSQL Backups
Implemented in [backup-postgres.sh](file:///c:/Users/prasa/bangin/infra/scripts/backup-postgres.sh) and [restore-postgres.sh](file:///c:/Users/prasa/bangin/infra/scripts/restore-postgres.sh):
1. **Automated Daily Dump:** Schedule via cron or cloud container job:
   ```sh
   DATABASE_URL="postgresql://..." BACKUP_DIR=/backups BACKUP_RETENTION_DAYS=30 ./infra/scripts/backup-postgres.sh
   ```
   - Produces compressed custom-format dump (`bangin_pg_YYYYMMDDTHHMMSSZ.dump`), writes `.sha256` checksum, verifies readability with `pg_restore --list`, and removes dumps older than `BACKUP_RETENTION_DAYS` (default 30 days).
2. **Cloud Restore Drill:**
   ```sh
   DATABASE_URL="postgresql://..." ./infra/scripts/restore-postgres.sh /backups/bangin_pg_<timestamp>.dump
   ```
   Verifies `.sha256` checksum first, then restores cleanly via `pg_restore --clean --if-exists`.

## 3. Power Failure / Crash Recovery
- SQLite runs in `WAL` mode with `synchronous = FULL`, protecting committed transactions across abrupt Windows power loss.
- On next app launch, `DbManager::initialize` runs `PRAGMA quick_check` and reverts any `IN_FLIGHT` outbox events back to `PENDING`; server-side idempotency prevents duplicate invoices upon re-upload.
