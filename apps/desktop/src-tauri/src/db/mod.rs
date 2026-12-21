use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::domain::money::{canonical_payload_sha256, sha256_hex};
use crate::error::{AppError, AppResult};

const MIGRATION_0001_VERSION: &str = "0001_local_pos";
const MIGRATION_0001_SQL: &str = include_str!("../../migrations/0001_local_pos.sql");
const MIGRATION_0002_VERSION: &str = "0002_billing_workflow";
const MIGRATION_0002_SQL: &str = include_str!("../../migrations/0002_billing_workflow.sql");

pub const DEFAULT_BRANCH_ID: &str = "00000000-0000-7000-8000-000000000001";
pub const DEFAULT_TAX_CATEGORY_ID: &str = "00000000-0000-7000-8000-000000000002";

#[derive(Clone)]
pub struct DbManager {
    conn: Arc<Mutex<Connection>>,
    db_path: Option<PathBuf>,
    integrity_ok: Arc<Mutex<bool>>,
}

impl DbManager {
    /// Opens or creates the local SQLite database at `db_path`, enforces durability pragmas,
    /// applies pending migrations, runs crash recovery, and bootstraps local offline defaults.
    pub fn open(db_path: PathBuf) -> AppResult<Self> {
        if let Some(parent) = db_path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)?;
            }
        }
        let conn = Connection::open(&db_path)?;
        let mgr = Self {
            conn: Arc::new(Mutex::new(conn)),
            db_path: Some(db_path),
            integrity_ok: Arc::new(Mutex::new(true)),
        };
        mgr.initialize()?;
        Ok(mgr)
    }

    /// Creates an isolated in-memory SQLite database for fast unit tests.
    pub fn open_in_memory() -> AppResult<Self> {
        let conn = Connection::open_in_memory()?;
        let mgr = Self {
            conn: Arc::new(Mutex::new(conn)),
            db_path: None,
            integrity_ok: Arc::new(Mutex::new(true)),
        };
        mgr.initialize()?;
        Ok(mgr)
    }

    pub fn db_path(&self) -> Option<&Path> {
        self.db_path.as_deref()
    }

    pub fn is_integrity_ok(&self) -> bool {
        *self.integrity_ok.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn lock_conn(&self) -> AppResult<MutexGuard<'_, Connection>> {
        self.conn
            .lock()
            .map_err(|e| AppError::Internal(format!("Database lock poisoned: {e}")))
    }

    pub fn with_conn<F, T>(&self, f: F) -> AppResult<T>
    where
        F: FnOnce(&Connection) -> AppResult<T>,
    {
        let conn = self.lock_conn()?;
        f(&conn)
    }

    pub fn with_immediate_tx<F, T>(&self, f: F) -> AppResult<T>
    where
        F: FnOnce(&Transaction<'_>) -> AppResult<T>,
    {
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let out = f(&tx)?;
        tx.commit()?;
        Ok(out)
    }

    fn initialize(&self) -> AppResult<()> {
        {
            let conn = self.lock_conn()?;
            apply_pragmas(&conn)?;
            run_migrations(&conn)?;
        }
        let (_recovered, ok) = self.recover_startup_state()?;
        if !ok {
            return Err(AppError::Database(
                "SQLite PRAGMA quick_check failed during startup".into(),
            ));
        }
        self.bootstrap_local_offline_defaults()?;
        Ok(())
    }

    /// Re-runs pragmas, migrations check, resets IN_FLIGHT -> PENDING, and runs PRAGMA quick_check.
    pub fn recover_startup_state(&self) -> AppResult<(usize, bool)> {
        let mut conn = self.lock_conn()?;
        apply_pragmas(&conn)?;
        run_migrations(&conn)?;

        let reset_count = {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let changed = tx.execute(
                "UPDATE sync_events SET status = 'PENDING' WHERE status = 'IN_FLIGHT'",
                [],
            )?;
            tx.commit()?;
            changed
        };

        let ok = check_quick_integrity(&conn)?;
        if let Ok(mut guard) = self.integrity_ok.lock() {
            *guard = ok;
        }
        Ok((reset_count, ok))
    }

    pub fn run_quick_check(&self) -> AppResult<bool> {
        let conn = self.lock_conn()?;
        let ok = check_quick_integrity(&conn)?;
        if let Ok(mut guard) = self.integrity_ok.lock() {
            *guard = ok;
        }
        Ok(ok)
    }

    /// Ensures fresh databases have non-menu offline defaults (local branch placeholder,
    /// initial configurable tax category, and initial device configuration keys).
    /// Never seeds hardcoded menu items, prices, or fake sales data.
    pub fn bootstrap_local_offline_defaults(&self) -> AppResult<()> {
        self.with_immediate_tx(|tx| {
            let now = Utc::now().to_rfc3339();

            let branch_count: i64 =
                tx.query_row("SELECT COUNT(*) FROM branches", [], |r| r.get(0))?;
            if branch_count == 0 {
                tx.execute(
                    "INSERT INTO branches (
                        id, brand_name, branch_code, name, address, phone,
                        state_code, gstin, receipt_header, receipt_footer, is_active
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, ?8, ?9, 1)",
                    params![
                        DEFAULT_BRANCH_ID,
                        "Bangin'",
                        "S",
                        "Main Shop",
                        "Configure shop address in Settings",
                        "",
                        "33",
                        "Bangin'",
                        "Thank you for visiting!"
                    ],
                )?;
            }

            let active_branch_id: String = tx.query_row(
                "SELECT id FROM branches WHERE is_active = 1 LIMIT 1",
                [],
                |r| r.get(0),
            )?;

            let tax_count: i64 =
                tx.query_row("SELECT COUNT(*) FROM tax_categories", [], |r| r.get(0))?;
            if tax_count == 0 {
                tx.execute(
                    "INSERT INTO tax_categories (
                        id, name, hsn_sac_code, is_tax_inclusive, is_active,
                        cgst_bps, sgst_bps, igst_bps, effective_from
                    ) VALUES (?1, ?2, ?3, 1, 1, 250, 250, 500, ?4)",
                    params![
                        DEFAULT_TAX_CATEGORY_ID,
                        "Restaurant Service 5% (2.5% CGST + 2.5% SGST)",
                        "996331",
                        "2024-01-01T00:00:00Z"
                    ],
                )?;
            }

            let generated_device_id = Uuid::now_v7().to_string();
            let defaults: [(&str, &str); 13] = [
                ("device_id", &generated_device_id),
                ("branch_id", &active_branch_id),
                ("device_code", "1"),
                ("device_name", "Counter POS 1"),
                ("enrollment_status", "UNENROLLED"),
                ("device_status", "PENDING"),
                ("api_base_url", "https://bangin-backend.onrender.com/api/v1"),
                ("printer_width_mm", "80"),
                ("printer_mode", "PREVIEW"),
                ("printer_name", ""),
                ("backup_frequency_hours", "24"),
                ("local_menu_version", "0"),
                ("latest_remote_menu_version", "0"),
            ];

            for (k, v) in defaults {
                tx.execute(
                    "INSERT OR IGNORE INTO local_config (key, value, updated_at) VALUES (?1, ?2, ?3)",
                    params![k, v, now],
                )?;
            }

            tx.execute(
                "INSERT INTO local_config (key, value, updated_at) VALUES ('app_version', ?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                params![env!("CARGO_PKG_VERSION"), now],
            )?;

            Ok(())
        })
    }
}

pub fn apply_pragmas(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = FULL;
         PRAGMA foreign_keys = ON;
         PRAGMA busy_timeout = 5000;",
    )?;
    Ok(())
}

pub fn run_migrations(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
            version TEXT PRIMARY KEY,
            checksum_sha256 TEXT NOT NULL,
            applied_at TEXT NOT NULL
        );",
    )?;

    let migrations: [(&str, &str, bool); 2] = [
        (MIGRATION_0001_VERSION, MIGRATION_0001_SQL, false),
        (MIGRATION_0002_VERSION, MIGRATION_0002_SQL, true),
    ];

    for (version, sql, disable_fk) in migrations {
        let existing: Option<String> = conn
            .query_row(
                "SELECT checksum_sha256 FROM schema_migrations WHERE version = ?1",
                params![version],
                |r| r.get(0),
            )
            .optional()?;

        let normalized_sql = sql.replace("\r\n", "\n");
        let checksum = sha256_hex(normalized_sql.as_bytes());
        let legacy_crlf_checksum = sha256_hex(normalized_sql.replace('\n', "\r\n").as_bytes());
        if let Some(prev_checksum) = existing {
            if prev_checksum == checksum {
                continue;
            }
            if prev_checksum == legacy_crlf_checksum {
                // Canonicalize CRLF checksums created on Windows autocrlf checkouts to LF
                conn.execute(
                    "UPDATE schema_migrations SET checksum_sha256 = ?1 WHERE version = ?2",
                    params![checksum, version],
                )?;
                continue;
            }
            return Err(AppError::Migration(format!(
                "Migration {version} checksum mismatch"
            )));
        }

        if disable_fk {
            conn.execute_batch("PRAGMA foreign_keys = OFF;")?;
        }
        let apply_res = conn.execute_batch(sql);
        if disable_fk {
            let _ = conn.execute_batch("PRAGMA foreign_keys = ON;");
        }
        apply_res.map_err(|e| AppError::Migration(format!("Failed applying {version}: {e}")))?;

        if disable_fk {
            let mut stmt = conn.prepare("PRAGMA foreign_key_check;")?;
            let fk_errors: Vec<String> = stmt
                .query_map([], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            if !fk_errors.is_empty() {
                return Err(AppError::Migration(format!(
                    "Foreign key check failed after {version}: {}",
                    fk_errors.join(", ")
                )));
            }
        }

        conn.execute(
            "INSERT INTO schema_migrations (version, checksum_sha256, applied_at) VALUES (?1, ?2, ?3)",
            params![version, checksum, Utc::now().to_rfc3339()],
        )?;
    }
    Ok(())
}

pub fn check_quick_integrity(conn: &Connection) -> AppResult<bool> {
    let mut stmt = conn.prepare("PRAGMA quick_check;")?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows.len() == 1 && rows[0].eq_ignore_ascii_case("ok"))
}

pub fn get_config(conn: &Connection, key: &str) -> AppResult<Option<String>> {
    let val = conn
        .query_row(
            "SELECT value FROM local_config WHERE key = ?1",
            params![key],
            |r| r.get::<_, String>(0),
        )
        .optional()?;
    Ok(val)
}

pub fn get_config_or(conn: &Connection, key: &str, default: &str) -> AppResult<String> {
    Ok(get_config(conn, key)?.unwrap_or_else(|| default.to_string()))
}

pub fn set_config(conn: &Connection, key: &str, value: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO local_config (key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![key, value, Utc::now().to_rfc3339()],
    )?;
    Ok(())
}

/// Atomically allocates the next monotonic integer sequence inside an active `BEGIN IMMEDIATE` transaction.
pub fn allocate_sequence(tx: &Transaction<'_>, counter_key: &str) -> AppResult<i64> {
    tx.execute(
        "INSERT OR IGNORE INTO sequence_counters (counter_key, next_seq) VALUES (?1, 1)",
        params![counter_key],
    )?;
    let seq: i64 = tx.query_row(
        "SELECT next_seq FROM sequence_counters WHERE counter_key = ?1",
        params![counter_key],
        |r| r.get(0),
    )?;
    tx.execute(
        "UPDATE sequence_counters SET next_seq = next_seq + 1 WHERE counter_key = ?1",
        params![counter_key],
    )?;
    Ok(seq)
}

/// Enqueues a canonical JSON outbox sync event with monotonic `sequence_no` and SHA-256 digest.
pub fn enqueue_sync_event(
    tx: &Transaction<'_>,
    device_id: &str,
    idempotency_key: &str,
    aggregate_type: &str,
    aggregate_id: &str,
    event_type: &str,
    payload: &Value,
) -> AppResult<String> {
    let seq = allocate_sequence(tx, "SYNC_EVENT")?;
    let event_id = Uuid::now_v7().to_string();
    let (canonical, payload_sha256) = canonical_payload_sha256(payload);
    let now = Utc::now().to_rfc3339();

    tx.execute(
        "INSERT INTO sync_events (
            id, device_id, sequence_no, idempotency_key, aggregate_type, aggregate_id,
            event_type, payload_json, payload_sha256, status, retry_count, next_retry_at,
            last_error, created_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'PENDING', 0, NULL, NULL, ?10)",
        params![
            event_id,
            device_id,
            seq,
            idempotency_key,
            aggregate_type,
            aggregate_id,
            event_type,
            canonical,
            payload_sha256,
            now
        ],
    )?;

    Ok(event_id)
}

/// Inserts an append-only row into `audit_logs` and optionally emits an `AUDIT_EVENT` to `sync_events`.
#[allow(clippy::too_many_arguments)]
pub fn write_audit_log(
    tx: &Transaction<'_>,
    branch_id: &str,
    device_id: &str,
    user_id: Option<&str>,
    user_role: &str,
    action: &str,
    affected_table: &str,
    affected_id: &str,
    previous_value: Option<&Value>,
    new_value: Option<&Value>,
    reason: Option<&str>,
    also_enqueue_sync: bool,
) -> AppResult<String> {
    let audit_id = Uuid::now_v7().to_string();
    let now = Utc::now().to_rfc3339();
    let prev_str = previous_value.map(serde_json::to_string).transpose()?;
    let new_str = new_value.map(serde_json::to_string).transpose()?;

    tx.execute(
        "INSERT INTO audit_logs (
            id, branch_id, device_id, user_id, user_role, action,
            affected_table, affected_id, previous_value_json, new_value_json,
            reason, occurred_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        params![
            audit_id,
            branch_id,
            device_id,
            user_id,
            user_role,
            action,
            affected_table,
            affected_id,
            prev_str,
            new_str,
            reason,
            now
        ],
    )?;

    if also_enqueue_sync {
        let payload = json!({
            "id": audit_id,
            "userId": user_id,
            "userRole": user_role,
            "action": action,
            "affectedTable": affected_table,
            "affectedId": affected_id,
            "previousValue": previous_value,
            "newValue": new_value,
            "reason": reason,
            "occurredAt": now,
        });
        let idemp = format!("audit-{audit_id}");
        enqueue_sync_event(
            tx,
            device_id,
            &idemp,
            "AUDIT_LOG",
            &audit_id,
            "AUDIT_EVENT",
            &payload,
        )?;
    }

    Ok(audit_id)
}
