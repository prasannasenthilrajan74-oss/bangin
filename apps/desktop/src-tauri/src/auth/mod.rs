use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::{Algorithm, Argon2, Params, Version};
use chrono::{DateTime, Duration, Utc};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

use crate::db::{get_config, get_config_or, set_config, write_audit_log, DbManager, DEFAULT_BRANCH_ID};
use crate::error::{AppError, AppResult};

pub const MAX_FAILED_LOGIN_ATTEMPTS: i64 = 5;
pub const LOCKOUT_DURATION_MINUTES: i64 = 5;
pub const SESSION_DURATION_HOURS: i64 = 24;

pub const ADMIN_PERMISSIONS: &[&str] = &[
    "billing:create",
    "order:manage",
    "invoice:issue",
    "invoice:view",
    "invoice:cancel",
    "payment:record",
    "receipt:print",
    "discount:apply",
    "discount:unlimited",
    "refund:approve",
    "cash_session:manage",
    "product:read",
    "product:write",
    "price:write",
    "tax:write",
    "gst:read",
    "audit:read",
    "employee:manage",
    "inventory:manage",
    "expense:manage",
    "device:manage",
    "settings:write",
    "backup:manage",
];

pub const CASHIER_PERMISSIONS: &[&str] = &[
    "billing:create",
    "order:manage",
    "invoice:issue",
    "invoice:view",
    "invoice:cancel",
    "payment:record",
    "receipt:print",
    "cash_session:manage",
    "product:read",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthenticatedUser {
    pub id: String,
    pub branch_id: String,
    pub username: String,
    pub full_name: String,
    pub role: String,
    pub permissions: Vec<String>,
    pub max_discount_bps: i64,
    pub is_active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionDto {
    pub session_id: String,
    pub user_id: String,
    pub branch_id: String,
    pub username: String,
    pub full_name: String,
    pub role: String,
    pub permissions: Vec<String>,
    pub max_discount_bps: i64,
    pub expires_at: String,
}

/// Generates an Argon2id PHC string compatible with `@node-rs/argon2`.
pub fn hash_password(plain: &str) -> AppResult<String> {
    if plain.is_empty() {
        return Err(AppError::Validation("Password cannot be empty".into()));
    }
    let entropy = Uuid::new_v4();
    let salt = SaltString::encode_b64(entropy.as_bytes())
        .map_err(|e| AppError::Crypto(format!("Failed encoding Argon2 salt: {e}")))?;
    let params = Params::new(65_536, 3, 1, None)
        .map_err(|e| AppError::Crypto(format!("Invalid Argon2 params: {e}")))?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let hash = argon2
        .hash_password(plain.as_bytes(), &salt)
        .map_err(|e| AppError::Crypto(format!("Argon2 hashing failed: {e}")))?;
    Ok(hash.to_string())
}

/// Verifies a plaintext password against a PHC Argon2id hash string (including `@node-rs/argon2` hashes).
pub fn verify_password(plain: &str, phc_hash: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(phc_hash) else {
        return false;
    };
    Argon2::default()
        .verify_password(plain.as_bytes(), &parsed)
        .is_ok()
}

/// Enforces RBAC permission boundary on an authenticated local user.
pub fn check_permission(user: &AuthenticatedUser, perm: &str) -> AppResult<()> {
    if !user.is_active {
        return Err(AppError::Unauthorized("Account has been deactivated".into()));
    }
    if user.permissions.iter().any(|p| p == perm || p == "*") {
        return Ok(());
    }
    Err(AppError::Forbidden(format!(
        "Role '{}' lacks required permission '{perm}'",
        user.role
    )))
}

#[derive(Debug)]
struct UserAuthRow {
    id: String,
    branch_id: String,
    username: String,
    full_name: String,
    role: String,
    permissions_json: String,
    offline_password_hash: String,
    max_discount_bps: i64,
    is_active: bool,
    failed_attempts: i64,
    locked_until: Option<String>,
}

fn fetch_user_by_username(db: &DbManager, username: &str) -> AppResult<Option<UserAuthRow>> {
    let trimmed = username.trim();
    db.with_conn(|conn| {
        let row = conn
            .query_row(
                "SELECT id, branch_id, username, full_name, role, permissions_json,
                        offline_password_hash, max_discount_bps, is_active,
                        failed_attempts, locked_until
                 FROM users
                 WHERE username = ?1
                 LIMIT 1",
                params![trimmed],
                |r| {
                    Ok(UserAuthRow {
                        id: r.get(0)?,
                        branch_id: r.get(1)?,
                        username: r.get(2)?,
                        full_name: r.get(3)?,
                        role: r.get(4)?,
                        permissions_json: r.get(5)?,
                        offline_password_hash: r.get(6)?,
                        max_discount_bps: r.get(7)?,
                        is_active: r.get::<_, i64>(8)? != 0,
                        failed_attempts: r.get(9)?,
                        locked_until: r.get(10)?,
                    })
                },
            )
            .optional()?;
        Ok(row)
    })
}

fn parse_permissions(json_str: &str, role: &str) -> Vec<String> {
    let parsed: Vec<String> = serde_json::from_str(json_str).unwrap_or_default();
    if parsed.is_empty() && role == "ADMIN" {
        return ADMIN_PERMISSIONS.iter().map(|s| (*s).to_string()).collect();
    }
    parsed
}

fn is_locked_at(locked_until: Option<&str>, now: DateTime<Utc>) -> bool {
    let Some(raw) = locked_until else {
        return false;
    };
    if let Ok(dt) = DateTime::parse_from_rfc3339(raw) {
        return dt.with_timezone(&Utc) > now;
    }
    false
}

/// Authenticates an employee offline against local SQLite users with Argon2id + 5-attempt lockout.
pub fn login(db: &DbManager, username: &str, password: &str) -> AppResult<SessionDto> {
    let trimmed = username.trim();
    if trimmed.is_empty() || password.is_empty() {
        return Err(AppError::Validation(
            "Username and password are required".into(),
        ));
    }

    let user_opt = fetch_user_by_username(db, trimmed)?;
    let now = Utc::now();

    let Some(user) = user_opt else {
        db.with_immediate_tx(|tx| {
            let branch_id = get_config_or(tx, "branch_id", DEFAULT_BRANCH_ID)?;
            let device_id = get_config_or(tx, "device_id", "local-device")?;
            write_audit_log(
                tx,
                &branch_id,
                &device_id,
                None,
                "UNKNOWN",
                "LOGIN_FAILED",
                "users",
                trimmed,
                None,
                Some(&json!({ "username": trimmed })),
                Some("Unknown username"),
                true,
            )?;
            Ok(())
        })?;
        return Err(AppError::Unauthorized(
            "Invalid username or password".into(),
        ));
    };

    if !user.is_active {
        db.with_immediate_tx(|tx| {
            let device_id = get_config_or(tx, "device_id", "local-device")?;
            write_audit_log(
                tx,
                &user.branch_id,
                &device_id,
                Some(&user.id),
                "INACTIVE",
                "LOGIN_FAILED",
                "users",
                &user.id,
                None,
                None,
                Some("Account deactivated"),
                true,
            )?;
            Ok(())
        })?;
        return Err(AppError::Unauthorized(
            "Account has been deactivated".into(),
        ));
    }

    if is_locked_at(user.locked_until.as_deref(), now) {
        let locked_until = user.locked_until.clone().unwrap_or_default();
        db.with_immediate_tx(|tx| {
            let device_id = get_config_or(tx, "device_id", "local-device")?;
            write_audit_log(
                tx,
                &user.branch_id,
                &device_id,
                Some(&user.id),
                &user.role,
                "LOGIN_FAILED",
                "users",
                &user.id,
                None,
                Some(&json!({ "lockedUntil": locked_until })),
                Some("Account temporarily locked due to repeated failed attempts"),
                true,
            )?;
            Ok(())
        })?;
        return Err(AppError::AccountLocked {
            locked_until,
            message: "Account is locked for 5 minutes after 5 consecutive failed attempts".into(),
        });
    }

    // Verify Argon2id password before taking write lock
    let valid = verify_password(password, &user.offline_password_hash);

    if !valid {
        let locked_result: Option<String> = db.with_immediate_tx(|tx| {
            let device_id = get_config_or(tx, "device_id", "local-device")?;
            let current_attempts: i64 = tx.query_row(
                "SELECT failed_attempts FROM users WHERE id = ?1",
                params![user.id],
                |r| r.get(0),
            )?;
            let next_attempts = current_attempts + 1;
            let locked_until = if next_attempts >= MAX_FAILED_LOGIN_ATTEMPTS {
                Some((now + Duration::minutes(LOCKOUT_DURATION_MINUTES)).to_rfc3339())
            } else {
                None
            };

            tx.execute(
                "UPDATE users SET failed_attempts = ?1, locked_until = ?2 WHERE id = ?3",
                params![next_attempts, locked_until, user.id],
            )?;

            write_audit_log(
                tx,
                &user.branch_id,
                &device_id,
                Some(&user.id),
                &user.role,
                "LOGIN_FAILED",
                "users",
                &user.id,
                None,
                Some(&json!({
                    "failedAttempts": next_attempts,
                    "lockedUntil": locked_until
                })),
                Some("Invalid password"),
                true,
            )?;
            Ok(locked_until)
        })?;

        if let Some(until) = locked_result {
            return Err(AppError::AccountLocked {
                locked_until: until,
                message: "Account locked for 5 minutes after 5 consecutive failed attempts".into(),
            });
        }
        return Err(AppError::Unauthorized(
            "Invalid username or password".into(),
        ));
    }

    let perms = parse_permissions(&user.permissions_json, &user.role);
    let perms_json = serde_json::to_string(&perms)?;
    let session_id = Uuid::now_v7().to_string();
    let created_at = now.to_rfc3339();
    let expires_at = (now + Duration::hours(SESSION_DURATION_HOURS)).to_rfc3339();

    db.with_immediate_tx(|tx| {
        let device_id = get_config_or(tx, "device_id", "local-device")?;
        tx.execute(
            "UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?1",
            params![user.id],
        )?;

        // Revoke any prior open local sessions on this terminal
        tx.execute(
            "UPDATE sessions SET revoked_at = ?1 WHERE revoked_at IS NULL",
            params![created_at],
        )?;

        tx.execute(
            "INSERT INTO sessions (
                id, user_id, username, full_name, role, permissions_json,
                max_discount_bps, created_at, expires_at, revoked_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, NULL)",
            params![
                session_id,
                user.id,
                user.username,
                user.full_name,
                user.role,
                perms_json,
                user.max_discount_bps,
                created_at,
                expires_at
            ],
        )?;

        set_config(tx, "active_session_id", &session_id)?;

        write_audit_log(
            tx,
            &user.branch_id,
            &device_id,
            Some(&user.id),
            &user.role,
            "LOGIN_SUCCESS",
            "users",
            &user.id,
            None,
            Some(&json!({ "sessionId": session_id })),
            None,
            true,
        )?;
        Ok(())
    })?;

    Ok(SessionDto {
        session_id,
        user_id: user.id,
        branch_id: user.branch_id,
        username: user.username,
        full_name: user.full_name,
        role: user.role,
        permissions: perms,
        max_discount_bps: user.max_discount_bps,
        expires_at,
    })
}

/// Revokes the active local session and records a `LOGOUT` audit event.
pub fn logout(db: &DbManager, session_id: Option<&str>) -> AppResult<()> {
    let now = Utc::now().to_rfc3339();
    db.with_immediate_tx(|tx| {
        let target_sid = match session_id {
            Some(s) => Some(s.to_string()),
            None => get_config(tx, "active_session_id")?,
        };

        if let Some(sid) = target_sid {
            let row: Option<(String, String, String)> = tx
                .query_row(
                    "SELECT s.user_id, s.role, u.branch_id
                     FROM sessions s
                     JOIN users u ON u.id = s.user_id
                     WHERE s.id = ?1 AND s.revoked_at IS NULL",
                    params![sid],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()?;

            tx.execute(
                "UPDATE sessions SET revoked_at = ?1 WHERE id = ?2 AND revoked_at IS NULL",
                params![now, sid],
            )?;

            if let Some((user_id, role, branch_id)) = row {
                let device_id = get_config_or(tx, "device_id", "local-device")?;
                write_audit_log(
                    tx,
                    &branch_id,
                    &device_id,
                    Some(&user_id),
                    &role,
                    "LOGOUT",
                    "sessions",
                    &sid,
                    None,
                    None,
                    None,
                    true,
                )?;
            }
        }

        tx.execute(
            "DELETE FROM local_config WHERE key = 'active_session_id'",
            [],
        )?;
        Ok(())
    })
}

/// Returns the active, unrevoked, non-expired session if its user is still active.
pub fn get_current_session(
    db: &DbManager,
    session_id: Option<&str>,
) -> AppResult<Option<SessionDto>> {
    db.with_conn(|conn| {
        let sid_opt = match session_id {
            Some(s) => Some(s.to_string()),
            None => get_config(conn, "active_session_id")?,
        };
        let Some(sid) = sid_opt else {
            return Ok(None);
        };

        let row = conn
            .query_row(
                "SELECT s.id, s.user_id, u.branch_id, s.username, s.full_name, s.role,
                        s.permissions_json, s.max_discount_bps, s.expires_at, s.revoked_at,
                        u.is_active
                 FROM sessions s
                 JOIN users u ON u.id = s.user_id
                 WHERE s.id = ?1
                 LIMIT 1",
                params![sid],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, String>(5)?,
                        r.get::<_, String>(6)?,
                        r.get::<_, i64>(7)?,
                        r.get::<_, String>(8)?,
                        r.get::<_, Option<String>>(9)?,
                        r.get::<_, i64>(10)? != 0,
                    ))
                },
            )
            .optional()?;

        let Some((
            id,
            user_id,
            branch_id,
            username,
            full_name,
            role,
            perms_json,
            max_discount_bps,
            expires_at,
            revoked_at,
            user_active,
        )) = row
        else {
            return Ok(None);
        };

        if revoked_at.is_some() || !user_active {
            return Ok(None);
        }

        if let Ok(exp) = DateTime::parse_from_rfc3339(&expires_at) {
            if exp.with_timezone(&Utc) <= Utc::now() {
                return Ok(None);
            }
        } else {
            return Ok(None);
        }

        let permissions = parse_permissions(&perms_json, &role);
        Ok(Some(SessionDto {
            session_id: id,
            user_id,
            branch_id,
            username,
            full_name,
            role,
            permissions,
            max_discount_bps,
            expires_at,
        }))
    })
}

/// Ensures a valid active session exists and returns `AuthenticatedUser`.
pub fn require_active_session(
    db: &DbManager,
    session_id: Option<&str>,
) -> AppResult<AuthenticatedUser> {
    let sess = get_current_session(db, session_id)?
        .ok_or_else(|| AppError::Unauthorized("No active POS session; please log in".into()))?;
    Ok(AuthenticatedUser {
        id: sess.user_id,
        branch_id: sess.branch_id,
        username: sess.username,
        full_name: sess.full_name,
        role: sess.role,
        permissions: sess.permissions,
        max_discount_bps: sess.max_discount_bps,
        is_active: true,
    })
}

/// Verifies Admin credentials (and optional specific permission) for cashier elevation overrides.
pub fn verify_admin_override(
    db: &DbManager,
    username: &str,
    password: &str,
    required_permission: Option<&str>,
    context_reason: Option<&str>,
) -> AppResult<AuthenticatedUser> {
    let trimmed = username.trim();
    if trimmed.is_empty() || password.is_empty() {
        return Err(AppError::Forbidden(
            "Admin username and password are required for authorization".into(),
        ));
    }

    let user = fetch_user_by_username(db, trimmed)?
        .ok_or_else(|| AppError::Unauthorized("Invalid admin credentials".into()))?;

    let now = Utc::now();
    if !user.is_active {
        return Err(AppError::Unauthorized(
            "Admin account has been deactivated".into(),
        ));
    }
    if is_locked_at(user.locked_until.as_deref(), now) {
        return Err(AppError::AccountLocked {
            locked_until: user.locked_until.unwrap_or_default(),
            message: "Admin account temporarily locked".into(),
        });
    }

    if !verify_password(password, &user.offline_password_hash) {
        let locked_until_opt: Option<String> = db.with_immediate_tx(|tx| {
            let device_id = get_config_or(tx, "device_id", "local-device")?;
            let next_attempts = user.failed_attempts + 1;
            let locked_until = if next_attempts >= MAX_FAILED_LOGIN_ATTEMPTS {
                Some((now + Duration::minutes(LOCKOUT_DURATION_MINUTES)).to_rfc3339())
            } else {
                None
            };
            tx.execute(
                "UPDATE users SET failed_attempts = ?1, locked_until = ?2 WHERE id = ?3",
                params![next_attempts, locked_until, user.id],
            )?;
            write_audit_log(
                tx,
                &user.branch_id,
                &device_id,
                Some(&user.id),
                &user.role,
                "LOGIN_FAILED",
                "users",
                &user.id,
                None,
                Some(&json!({ "overrideAttempt": true, "failedAttempts": next_attempts })),
                Some("Invalid admin override password"),
                true,
            )?;
            Ok(locked_until)
        })?;
        if let Some(until) = locked_until_opt {
            return Err(AppError::AccountLocked {
                locked_until: until,
                message: "Account locked after 5 failed password attempts".into(),
            });
        }
        return Err(AppError::Unauthorized("Invalid admin credentials".into()));
    }

    let perms = parse_permissions(&user.permissions_json, &user.role);
    let auth_user = AuthenticatedUser {
        id: user.id.clone(),
        branch_id: user.branch_id.clone(),
        username: user.username.clone(),
        full_name: user.full_name.clone(),
        role: user.role.clone(),
        permissions: perms,
        max_discount_bps: user.max_discount_bps,
        is_active: user.is_active,
    };

    if auth_user.role != "ADMIN" {
        db.with_immediate_tx(|tx| {
            let device_id = get_config_or(tx, "device_id", "local-device")?;
            write_audit_log(
                tx,
                &auth_user.branch_id,
                &device_id,
                Some(&auth_user.id),
                &auth_user.role,
                "ADMIN_OVERRIDE_DENIED",
                "users",
                &auth_user.id,
                None,
                None,
                Some("Non-admin user attempted admin override"),
                true,
            )?;
            Ok(())
        })?;
        return Err(AppError::Forbidden(
            "Administrator privileges are required for this action".into(),
        ));
    }

    if let Some(perm) = required_permission {
        check_permission(&auth_user, perm)?;
    }

    db.with_immediate_tx(|tx| {
        let device_id = get_config_or(tx, "device_id", "local-device")?;
        tx.execute(
            "UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?1",
            params![auth_user.id],
        )?;
        write_audit_log(
            tx,
            &auth_user.branch_id,
            &device_id,
            Some(&auth_user.id),
            &auth_user.role,
            "ADMIN_OVERRIDE_GRANTED",
            "users",
            &auth_user.id,
            None,
            Some(&json!({ "permission": required_permission })),
            context_reason,
            true,
        )?;
        Ok(())
    })?;

    Ok(auth_user)
}

/// Inserts or updates a local user inside an active transaction (used in tests and offline setup).
#[allow(clippy::too_many_arguments)]
pub fn upsert_local_user(
    tx: &rusqlite::Transaction<'_>,
    id: &str,
    branch_id: &str,
    username: &str,
    full_name: &str,
    role: &str,
    permissions: &[&str],
    plain_password: &str,
    max_discount_bps: i64,
) -> AppResult<()> {
    let pwd_hash = hash_password(plain_password)?;
    let perms_json = serde_json::to_string(permissions)?;
    let now = Utc::now().to_rfc3339();
    tx.execute(
        "INSERT INTO users (
            id, branch_id, username, full_name, role, permissions_json,
            offline_password_hash, max_discount_bps, is_active,
            failed_attempts, locked_until, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, 0, NULL, ?9)
        ON CONFLICT(id) DO UPDATE SET
            branch_id = excluded.branch_id,
            username = excluded.username,
            full_name = excluded.full_name,
            role = excluded.role,
            permissions_json = excluded.permissions_json,
            offline_password_hash = excluded.offline_password_hash,
            max_discount_bps = excluded.max_discount_bps,
            is_active = 1,
            updated_at = excluded.updated_at",
        params![
            id,
            branch_id,
            username.trim(),
            full_name.trim(),
            role,
            perms_json,
            pwd_hash,
            max_discount_bps,
            now
        ],
    )?;
    Ok(())
}

// ============================================================================
// DPAPI Secret Protection (Windows) + Safe Dev Fallback
// ============================================================================

const DPAPI_PREFIX: &str = "dpapi:";
const DEV_FALLBACK_PREFIX: &str = "dev_obf:";
const APP_ENTROPY: &[u8] = b"bangin-pos-device-secret-v1";

#[cfg(windows)]
pub fn protect_secret(plaintext: &[u8]) -> AppResult<String> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::{GetLastError, LocalFree};
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    if plaintext.is_empty() {
        return Err(AppError::Crypto("Cannot protect empty secret".into()));
    }

    let in_len = u32::try_from(plaintext.len())
        .map_err(|_| AppError::Crypto("Secret length exceeds u32".into()))?;
    let ent_len = u32::try_from(APP_ENTROPY.len()).expect("entropy length fits u32");

    let mut in_buf = plaintext.to_vec();
    let mut ent_buf = APP_ENTROPY.to_vec();

    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: in_len,
        pbData: in_buf.as_mut_ptr(),
    };
    let entropy_blob = CRYPT_INTEGER_BLOB {
        cbData: ent_len,
        pbData: ent_buf.as_mut_ptr(),
    };
    let mut out_blob = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: null_mut(),
    };

    let ok = unsafe {
        CryptProtectData(
            &in_blob,
            null(),
            &entropy_blob,
            null_mut(),
            null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
    };

    if ok == 0 || out_blob.pbData.is_null() {
        let code = unsafe { GetLastError() };
        return Err(AppError::Crypto(format!(
            "Windows DPAPI CryptProtectData failed (error {code})"
        )));
    }

    let encrypted = unsafe {
        let slice = std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize);
        let vec = slice.to_vec();
        LocalFree(out_blob.pbData as _);
        vec
    };

    Ok(format!("{DPAPI_PREFIX}{}", hex::encode(encrypted)))
}

#[cfg(windows)]
pub fn unprotect_secret(stored: &str) -> AppResult<Vec<u8>> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::{GetLastError, LocalFree};
    use windows_sys::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    if let Some(hex_part) = stored.strip_prefix(DPAPI_PREFIX) {
        let mut cipher = hex::decode(hex_part)
            .map_err(|e| AppError::Crypto(format!("Corrupt DPAPI hex payload: {e}")))?;
        let cipher_len = u32::try_from(cipher.len())
            .map_err(|_| AppError::Crypto("Cipher length exceeds u32".into()))?;
        let ent_len = u32::try_from(APP_ENTROPY.len()).expect("entropy length fits u32");
        let mut ent_buf = APP_ENTROPY.to_vec();

        let in_blob = CRYPT_INTEGER_BLOB {
            cbData: cipher_len,
            pbData: cipher.as_mut_ptr(),
        };
        let entropy_blob = CRYPT_INTEGER_BLOB {
            cbData: ent_len,
            pbData: ent_buf.as_mut_ptr(),
        };
        let mut out_blob = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: null_mut(),
        };

        let ok = unsafe {
            CryptUnprotectData(
                &in_blob,
                null_mut(),
                &entropy_blob,
                null_mut(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_blob,
            )
        };

        if ok == 0 || out_blob.pbData.is_null() {
            let code = unsafe { GetLastError() };
            return Err(AppError::Crypto(format!(
                "Windows DPAPI CryptUnprotectData failed (error {code})"
            )));
        }

        let plain = unsafe {
            let slice = std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize);
            let vec = slice.to_vec();
            LocalFree(out_blob.pbData as _);
            vec
        };

        return Ok(plain);
    }

    if let Some(hex_part) = stored.strip_prefix(DEV_FALLBACK_PREFIX) {
        return deobfuscate_fallback(hex_part);
    }

    Err(AppError::Crypto(
        "Refusing unencrypted device token in local_config".into(),
    ))
}

#[cfg(not(windows))]
pub fn protect_secret(plaintext: &[u8]) -> AppResult<String> {
    if plaintext.is_empty() {
        return Err(AppError::Crypto("Cannot protect empty secret".into()));
    }
    let obf: Vec<u8> = plaintext
        .iter()
        .enumerate()
        .map(|(i, b)| b ^ APP_ENTROPY[i % APP_ENTROPY.len()])
        .collect();
    Ok(format!("{DEV_FALLBACK_PREFIX}{}", hex::encode(obf)))
}

#[cfg(not(windows))]
pub fn unprotect_secret(stored: &str) -> AppResult<Vec<u8>> {
    if let Some(hex_part) = stored.strip_prefix(DEV_FALLBACK_PREFIX) {
        return deobfuscate_fallback(hex_part);
    }
    Err(AppError::Crypto(
        "Refusing unencrypted or incompatible secret in local_config".into(),
    ))
}

fn deobfuscate_fallback(hex_part: &str) -> AppResult<Vec<u8>> {
    let bytes = hex::decode(hex_part)
        .map_err(|e| AppError::Crypto(format!("Corrupt obfuscated payload: {e}")))?;
    Ok(bytes
        .iter()
        .enumerate()
        .map(|(i, b)| b ^ APP_ENTROPY[i % APP_ENTROPY.len()])
        .collect())
}
