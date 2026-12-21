use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::db::{get_config, get_config_or, set_config, write_audit_log, DbManager, DEFAULT_BRANCH_ID};
use crate::domain::money::sha256_hex;
use crate::error::{AppError, AppResult};
use crate::sync::SyncAppUpdateDto;

pub const CURRENT_APP_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfoDto {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub update_available: bool,
    pub download_url: Option<String>,
    pub sha256: Option<String>,
    pub signature: Option<String>,
    pub release_notes: Option<String>,
    pub is_mandatory: bool,
    pub downloaded_installer_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallUpdateResultDto {
    pub ok: bool,
    pub version: String,
    pub installer_path: String,
    pub launched: bool,
    pub message: String,
}

fn parse_semver(raw: &str) -> Option<(u64, u64, u64)> {
    let cleaned = raw.trim().trim_start_matches('v').trim_start_matches('V');
    let core = cleaned.split('-').next()?.split('+').next()?;
    let mut parts = core.split('.');
    let major: u64 = parts.next()?.parse().ok()?;
    let minor: u64 = parts.next().unwrap_or("0").parse().ok()?;
    let patch: u64 = parts.next().unwrap_or("0").parse().ok()?;
    Some((major, minor, patch))
}

/// Returns true strictly when `candidate` is a higher numeric `major.minor.patch` version than `current`.
pub fn is_newer_version(current: &str, candidate: &str) -> bool {
    match (parse_semver(current), parse_semver(candidate)) {
        (Some(c), Some(n)) => n > c,
        _ => false,
    }
}

pub fn validate_update_url(url: &str) -> AppResult<()> {
    let trimmed = url.trim();
    let lower = trimmed.to_ascii_lowercase();
    let is_https = lower.starts_with("https://");
    let is_local_dev =
        lower.starts_with("http://127.0.0.1:") || lower.starts_with("http://localhost:");
    if !is_https && !is_local_dev {
        return Err(AppError::Validation(
            "App update downloadUrl must use HTTPS (localhost HTTP allowed only for local testing)"
                .into(),
        ));
    }
    Ok(())
}

fn normalize_sha256(raw: &str) -> AppResult<String> {
    let cleaned = raw.trim().to_ascii_lowercase();
    if cleaned.len() != 64 || !cleaned.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(AppError::Validation(
            "App update SHA-256 checksum must be a 64-character hexadecimal string".into(),
        ));
    }
    Ok(cleaned)
}

fn to_info_dto(
    current_version: &str,
    cached: Option<SyncAppUpdateDto>,
    downloaded_path: Option<String>,
) -> AppUpdateInfoDto {
    let Some(upd) = cached else {
        return AppUpdateInfoDto {
            current_version: current_version.to_string(),
            latest_version: None,
            update_available: false,
            download_url: None,
            sha256: None,
            signature: None,
            release_notes: None,
            is_mandatory: false,
            downloaded_installer_path: downloaded_path,
        };
    };

    let available = is_newer_version(current_version, &upd.version);
    AppUpdateInfoDto {
        current_version: current_version.to_string(),
        latest_version: Some(upd.version),
        update_available: available,
        download_url: Some(upd.download_url),
        sha256: Some(upd.sha256),
        signature: Some(upd.signature),
        release_notes: Some(upd.release_notes),
        is_mandatory: upd.is_mandatory && available,
        downloaded_installer_path: downloaded_path,
    }
}

pub fn get_app_update_status(db: &DbManager) -> AppResult<AppUpdateInfoDto> {
    db.with_conn(|conn| {
        let current_version = get_config_or(conn, "app_version", CURRENT_APP_VERSION)?;
        let raw_json = get_config(conn, "latest_app_update_json")?;
        let downloaded_path = get_config(conn, "downloaded_update_path")?
            .filter(|p| Path::new(p).exists());
        let cached: Option<SyncAppUpdateDto> = raw_json
            .as_deref()
            .and_then(|s| serde_json::from_str(s).ok());
        Ok(to_info_dto(&current_version, cached, downloaded_path))
    })
}

/// Checks `GET {api_base_url}/updates/latest` directly and refreshes cached metadata in SQLite.
/// Falls back cleanly to cached `/sync/pull` metadata when offline.
pub async fn check_for_app_update(db: &DbManager) -> AppResult<AppUpdateInfoDto> {
    let api_base_url = db.with_conn(|conn| {
        get_config_or(conn, "api_base_url", "https://bangin-backend.onrender.com/api/v1")
    })?;
    let url = format!("{}/updates/latest", api_base_url.trim_end_matches('/'));

    let client = Client::builder()
        .timeout(Duration::from_secs(10))
        .build()?;

    let resp = match client.get(&url).send().await {
        Ok(r) if r.status().is_success() => r,
        _ => return get_app_update_status(db),
    };

    let body_text = resp.text().await.unwrap_or_default();
    let trimmed = body_text.trim();
    if trimmed.is_empty() || trimmed == "null" {
        return get_app_update_status(db);
    }

    let parsed: SyncAppUpdateDto = serde_json::from_str(trimmed)?;
    db.with_immediate_tx(|tx| {
        set_config(tx, "latest_app_update_json", &serde_json::to_string(&parsed)?)?;
        Ok(())
    })?;

    get_app_update_status(db)
}

fn sanitize_version_for_filename(version: &str) -> String {
    let cleaned: String = version
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-' || *c == '_')
        .collect();
    if cleaned.is_empty() {
        "latest".to_string()
    } else {
        cleaned
    }
}

/// Downloads the installer from the published metadata URL, verifies exact SHA-256 digest
/// (deleting the file immediately on mismatch), records an audit event, and optionally
/// launches the installer on Windows.
pub async fn download_and_install_update(
    db: &DbManager,
    updates_dir: &Path,
    launch_installer: bool,
) -> AppResult<InstallUpdateResultDto> {
    let status = get_app_update_status(db)?;
    let (latest_version, download_url, expected_sha_raw) = (
        status
            .latest_version
            .ok_or_else(|| AppError::NotFound("No update metadata available".into()))?,
        status
            .download_url
            .ok_or_else(|| AppError::NotFound("Update downloadUrl is missing".into()))?,
        status
            .sha256
            .ok_or_else(|| AppError::Validation("Update SHA-256 checksum is missing".into()))?,
    );

    if !is_newer_version(&status.current_version, &latest_version) {
        return Err(AppError::Validation(format!(
            "Current version v{} is already up to date (latest: v{latest_version})",
            status.current_version
        )));
    }

    validate_update_url(&download_url)?;
    let expected_sha = normalize_sha256(&expected_sha_raw)?;

    fs::create_dir_all(updates_dir)?;
    let ext = if download_url.to_ascii_lowercase().split('?').next().unwrap_or("").ends_with(".msi") {
        "msi"
    } else {
        "exe"
    };
    let safe_ver = sanitize_version_for_filename(&latest_version);
    let target_path: PathBuf = updates_dir.join(format!("BanginPOS_{safe_ver}.{ext}"));

    let client = Client::builder()
        .timeout(Duration::from_secs(300))
        .build()?;
    let resp = client.get(&download_url).send().await?;
    if !resp.status().is_success() {
        return Err(AppError::Sync(format!(
            "Update download failed with HTTP {}",
            resp.status()
        )));
    }

    let bytes = resp.bytes().await?;
    let actual_sha = sha256_hex(&bytes);
    if actual_sha != expected_sha {
        let _ = fs::remove_file(&target_path);
        return Err(AppError::Validation(format!(
            "Update SHA-256 verification failed! Expected {expected_sha}, got {actual_sha}. Download discarded."
        )));
    }

    fs::write(&target_path, &bytes)?;
    let installer_path_str = target_path.to_string_lossy().to_string();

    db.with_immediate_tx(|tx| {
        set_config(tx, "downloaded_update_path", &installer_path_str)?;
        let branch_id = get_config_or(tx, "branch_id", DEFAULT_BRANCH_ID)?;
        let device_id = get_config_or(tx, "device_id", "local-device")?;
        write_audit_log(
            tx,
            &branch_id,
            &device_id,
            None,
            "SYSTEM",
            "APP_UPDATE_DOWNLOADED",
            "local_config",
            &latest_version,
            Some(&json!({ "currentVersion": status.current_version })),
            Some(&json!({
                "latestVersion": latest_version,
                "sha256": actual_sha,
                "installerPath": installer_path_str
            })),
            None,
            false,
        )?;
        Ok(())
    })?;

    let mut launched = false;
    let message = if launch_installer {
        #[cfg(target_os = "windows")]
        {
            if ext == "msi" {
                std::process::Command::new("msiexec")
                    .args(["/i", &installer_path_str])
                    .spawn()
                    .map_err(|e| AppError::Io(format!("Failed launching MSI installer: {e}")))?;
            } else {
                std::process::Command::new(&target_path)
                    .spawn()
                    .map_err(|e| AppError::Io(format!("Failed launching update installer: {e}")))?;
            }
            launched = true;
            format!(
                "Verified v{latest_version} installer launched. Follow the prompt to finish updating."
            )
        }
        #[cfg(not(target_os = "windows"))]
        {
            format!(
                "Verified v{latest_version} downloaded to {installer_path_str}. Run it to update."
            )
        }
    } else {
        format!("Verified v{latest_version} downloaded and ready to install.")
    };

    Ok(InstallUpdateResultDto {
        ok: true,
        version: latest_version,
        installer_path: installer_path_str,
        launched,
        message,
    })
}
