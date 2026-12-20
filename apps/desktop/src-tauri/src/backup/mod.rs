use std::fs::{self, File};
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::time::Duration;

use chrono::Utc;
use rusqlite::{params, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::db::{get_config_or, write_audit_log, DbManager, DEFAULT_BRANCH_ID};
use crate::error::{AppError, AppResult};

pub const DEFAULT_BACKUP_RETENTION: usize = 30;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupRecordDto {
    pub id: String,
    pub file_path: String,
    pub sha256: String,
    pub size_bytes: i64,
    pub verified_ok: bool,
    pub created_at: String,
}

pub fn compute_file_sha256(path: &Path) -> AppResult<String> {
    let file = File::open(path).map_err(|e| {
        AppError::Backup(format!(
            "Failed to open backup file '{}': {e}",
            path.display()
        ))
    })?;
    let mut reader = BufReader::new(file);
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}

pub fn verify_sqlite_backup_file(backup_path: &Path, expected_sha256: Option<&str>) -> AppResult<String> {
    if !backup_path.exists() {
        return Err(AppError::NotFound(format!(
            "Backup file not found: {}",
            backup_path.display()
        )));
    }

    let actual_sha = compute_file_sha256(backup_path)?;
    if let Some(expected) = expected_sha256 {
        let exp_norm = expected.trim().to_ascii_lowercase();
        if actual_sha != exp_norm {
            return Err(AppError::Backup(format!(
                "Backup SHA-256 mismatch: expected {exp_norm}, got {actual_sha}"
            )));
        }
    }

    let check_conn = Connection::open_with_flags(
        backup_path,
        OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .map_err(|e| AppError::Backup(format!("Failed opening backup SQLite file: {e}")))?;

    let mut stmt = check_conn.prepare("PRAGMA integrity_check;")?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    if rows.len() != 1 || !rows[0].eq_ignore_ascii_case("ok") {
        return Err(AppError::Backup(format!(
            "Backup PRAGMA integrity_check failed: {:?}",
            rows
        )));
    }

    let has_migrations: i64 = check_conn.query_row(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='schema_migrations'",
        [],
        |r| r.get(0),
    )?;
    if has_migrations == 0 {
        return Err(AppError::Backup(
            "Backup file is missing schema_migrations table".into(),
        ));
    }

    Ok(actual_sha)
}

/// Creates an online consistent SQLite backup using `VACUUM INTO`, verifies SHA-256 and
/// `PRAGMA integrity_check` in a fresh connection, records into `backup_history`, and enforces retention.
pub fn create_verified_backup(
    db: &DbManager,
    backup_dir: &Path,
    retention_count: usize,
) -> AppResult<BackupRecordDto> {
    fs::create_dir_all(backup_dir)?;

    let now = Utc::now();
    let id = Uuid::now_v7().to_string();
    let short_id: String = id.chars().rev().take(6).collect();
    let file_name = format!(
        "bangin_pos_backup_{}_{}.sqlite",
        now.format("%Y%m%d_%H%M%S"),
        short_id
    );
    let dest_path = backup_dir.join(file_name);
    let dest_str = dest_path.to_string_lossy().to_string();

    if dest_path.exists() {
        fs::remove_file(&dest_path)?;
    }

    {
        let conn = db.lock_conn()?;
        conn.execute("VACUUM INTO ?1", params![dest_str])
            .map_err(|e| AppError::Backup(format!("VACUUM INTO failed: {e}")))?;
    }

    let sha256 = verify_sqlite_backup_file(&dest_path, None)?;
    let size_bytes = i64::try_from(fs::metadata(&dest_path)?.len())
        .map_err(|_| AppError::Backup("Backup file size overflow".into()))?;
    let created_at = now.to_rfc3339();

    db.with_immediate_tx(|tx| {
        tx.execute(
            "INSERT INTO backup_history (id, file_path, sha256, size_bytes, verified_ok, created_at)
             VALUES (?1, ?2, ?3, ?4, 1, ?5)",
            params![id, dest_str, sha256, size_bytes, created_at],
        )?;

        let branch_id = get_config_or(tx, "branch_id", DEFAULT_BRANCH_ID)?;
        let device_id = get_config_or(tx, "device_id", "local-device")?;
        write_audit_log(
            tx,
            &branch_id,
            &device_id,
            None,
            "SYSTEM",
            "BACKUP_CREATED",
            "backup_history",
            &id,
            None,
            Some(&serde_json::json!({
                "filePath": dest_str,
                "sha256": sha256,
                "sizeBytes": size_bytes
            })),
            None,
            true,
        )?;

        if retention_count > 0 {
            let mut stmt = tx.prepare(
                "SELECT id, file_path FROM backup_history ORDER BY created_at DESC",
            )?;
            let all_rows = stmt
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
                .collect::<Result<Vec<_>, _>>()?;
            drop(stmt);

            for (old_id, old_path) in all_rows.into_iter().skip(retention_count) {
                let p = PathBuf::from(&old_path);
                if p.exists() && p != dest_path {
                    let _ = fs::remove_file(&p);
                }
                tx.execute("DELETE FROM backup_history WHERE id = ?1", params![old_id])?;
            }
        }

        Ok(())
    })?;

    Ok(BackupRecordDto {
        id,
        file_path: dest_str,
        sha256,
        size_bytes,
        verified_ok: true,
        created_at,
    })
}

pub fn list_backup_records(db: &DbManager) -> AppResult<Vec<BackupRecordDto>> {
    db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, file_path, sha256, size_bytes, verified_ok, created_at
             FROM backup_history
             ORDER BY created_at DESC
             LIMIT 100",
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok(BackupRecordDto {
                    id: r.get(0)?,
                    file_path: r.get(1)?,
                    sha256: r.get(2)?,
                    size_bytes: r.get(3)?,
                    verified_ok: r.get::<_, i64>(4)? != 0,
                    created_at: r.get(5)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    })
}

/// Restores a verified backup file onto `target_db_path` using SQLite's online Backup API
/// after validating both SHA-256 and `PRAGMA integrity_check`.
pub fn restore_from_backup(
    backup_path: &Path,
    sha256_expected: &str,
    target_db_path: &Path,
) -> AppResult<()> {
    verify_sqlite_backup_file(backup_path, Some(sha256_expected))?;

    if let Some(parent) = target_db_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }

    if target_db_path.exists() {
        let safety_copy = target_db_path.with_extension("pre_restore.bak");
        let _ = fs::copy(target_db_path, safety_copy);
    }

    let src_conn = Connection::open_with_flags(backup_path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let mut dst_conn = Connection::open(target_db_path)?;
    {
        let backup = rusqlite::backup::Backup::new(&src_conn, &mut dst_conn)?;
        backup.run_to_completion(128, Duration::from_millis(5), None)?;
    }
    let _ = dst_conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");

    let mut stmt = dst_conn.prepare("PRAGMA integrity_check;")?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    if rows.len() != 1 || !rows[0].eq_ignore_ascii_case("ok") {
        return Err(AppError::Backup(
            "Restored database failed integrity_check".into(),
        ));
    }

    Ok(())
}

/// Restores a verified backup directly into a live `DbManager` instance safely under lock,
/// then runs startup recovery (`IN_FLIGHT` reset + `PRAGMA quick_check`).
pub fn restore_into_active_db(
    db: &DbManager,
    backup_path: &Path,
    sha256_expected: &str,
    actor_user_id: Option<&str>,
    actor_role: &str,
) -> AppResult<()> {
    let verified_sha = verify_sqlite_backup_file(backup_path, Some(sha256_expected))?;
    let src_conn = Connection::open_with_flags(backup_path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;

    {
        let mut active_conn = db.lock_conn()?;
        if let Some(db_path) = db.db_path() {
            if let Some(parent) = db_path.parent() {
                let safety_path = parent.join(format!(
                    "pre_restore_{}.sqlite",
                    Utc::now().format("%Y%m%d_%H%M%S")
                ));
                let _ = active_conn.execute(
                    "VACUUM INTO ?1",
                    params![safety_path.to_string_lossy().to_string()],
                );
            }
        }

        let backup = rusqlite::backup::Backup::new(&src_conn, &mut active_conn)?;
        backup.run_to_completion(128, Duration::from_millis(5), None)?;
    }

    let (_reset, ok) = db.recover_startup_state()?;
    if !ok {
        return Err(AppError::Backup(
            "Database integrity check failed immediately after restore".into(),
        ));
    }

    db.with_immediate_tx(|tx| {
        let branch_id = get_config_or(tx, "branch_id", DEFAULT_BRANCH_ID)?;
        let device_id = get_config_or(tx, "device_id", "local-device")?;
        write_audit_log(
            tx,
            &branch_id,
            &device_id,
            actor_user_id,
            actor_role,
            "BACKUP_RESTORED",
            "backup_history",
            &verified_sha,
            None,
            Some(&serde_json::json!({
                "backupPath": backup_path.to_string_lossy().to_string(),
                "sha256": verified_sha
            })),
            None,
            true,
        )?;
        Ok(())
    })?;

    Ok(())
}
