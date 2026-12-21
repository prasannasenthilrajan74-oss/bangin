use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;

use chrono::Utc;
use reqwest::Client;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::{Mutex as AsyncMutex, Notify};
use uuid::Uuid;

use crate::auth::unprotect_secret;
use crate::db::{
    get_config, get_config_or, set_config, write_audit_log, DbManager, DEFAULT_BRANCH_ID,
};
use crate::domain::money::{canonical_json, sha256_hex};
use crate::error::{AppError, AppResult};

pub const SYNC_BATCH_SIZE: usize = 50;
pub const BACKOFF_SECONDS: [i64; 6] = [5, 15, 45, 120, 300, 900];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncFailureDto {
    pub id: String,
    pub sync_event_id: String,
    pub error_code: String,
    pub error_message: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatusDto {
    pub is_online: bool,
    pub last_sync_at: Option<String>,
    pub pending_count: i64,
    pub failed_count: i64,
    pub local_menu_version: i64,
    pub latest_remote_menu_version: i64,
    pub last_error: Option<String>,
    pub failures: Vec<SyncFailureDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncEventEnvelope {
    pub id: String,
    pub device_id: String,
    pub sequence_no: i64,
    pub idempotency_key: String,
    pub aggregate_type: String,
    pub aggregate_id: String,
    pub event_type: String,
    pub payload: Value,
    pub payload_sha256: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncPushRequest {
    pub device_id: String,
    pub events: Vec<SyncEventEnvelope>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncPushItemResult {
    pub event_id: String,
    pub idempotency_key: String,
    pub ack_status: String,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncPushResponse {
    pub batch_ack_id: String,
    pub server_received_at: String,
    pub results: Vec<SyncPushItemResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncBranchDto {
    pub id: String,
    pub brand_name: String,
    pub branch_code: String,
    pub name: String,
    pub address: String,
    pub phone: String,
    pub state_code: String,
    pub gstin: Option<String>,
    pub receipt_header: Option<String>,
    pub receipt_footer: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncTaxCategoryDto {
    pub id: String,
    pub name: String,
    pub hsn_sac_code: String,
    pub is_tax_inclusive: bool,
    pub is_active: bool,
    pub cgst_bps: i64,
    pub sgst_bps: i64,
    pub igst_bps: i64,
    pub effective_from: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncCategoryDto {
    pub id: String,
    pub parent_id: Option<String>,
    pub name: String,
    pub display_order: i64,
    pub is_active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncVariantDto {
    pub id: String,
    pub name: String,
    pub price_paise: i64,
    pub sku_suffix: Option<String>,
    pub is_default: bool,
    pub is_active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncProductDto {
    pub id: String,
    pub category_id: String,
    pub sku: Option<String>,
    pub name: String,
    pub description: Option<String>,
    pub image_url: Option<String>,
    pub base_price_paise: i64,
    pub tax_category_id: String,
    pub hsn_sac_code: String,
    pub food_type: String,
    pub is_available: bool,
    pub is_active: bool,
    pub is_combo: bool,
    #[serde(default)]
    pub variants: Vec<SyncVariantDto>,
    #[serde(default)]
    pub addon_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncAddonDto {
    pub id: String,
    pub name: String,
    pub addon_type: String,
    pub price_paise: i64,
    pub tax_category_id: String,
    pub is_available: bool,
    pub is_active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncComboItemDto {
    pub component_product_id: String,
    pub component_variant_id: Option<String>,
    pub quantity: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncComboDto {
    pub id: String,
    pub product_id: String,
    pub bundle_price_paise: i64,
    pub is_active: bool,
    #[serde(default)]
    pub items: Vec<SyncComboItemDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncMenuPayload {
    pub menu_version: i64,
    pub checksum_sha256: String,
    pub branch: SyncBranchDto,
    pub tax_categories: Vec<SyncTaxCategoryDto>,
    pub categories: Vec<SyncCategoryDto>,
    pub products: Vec<SyncProductDto>,
    pub addons: Vec<SyncAddonDto>,
    pub combos: Vec<SyncComboDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncPullUserRecord {
    pub id: String,
    pub branch_id: String,
    pub username: String,
    pub full_name: String,
    pub role: String,
    pub permissions: Vec<String>,
    pub offline_password_hash: String,
    pub max_discount_bps: i64,
    pub is_active: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRemoteCommandDto {
    pub id: String,
    pub command_type: String,
    pub payload: Value,
    pub issued_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncAppUpdateDto {
    pub version: String,
    pub download_url: String,
    pub sha256: String,
    pub signature: String,
    pub release_notes: String,
    pub is_mandatory: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncPullResponse {
    pub server_time: String,
    pub latest_menu_version: i64,
    pub menu: Option<SyncMenuPayload>,
    #[serde(default)]
    pub users: Vec<SyncPullUserRecord>,
    #[serde(default)]
    pub pending_commands: Vec<SyncRemoteCommandDto>,
    pub latest_app_update: Option<SyncAppUpdateDto>,
    pub device_status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncCommandResultDto {
    pub command_id: String,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncTelemetryDto {
    pub app_version: String,
    pub pending_upload_count: i64,
    pub failed_upload_count: i64,
    pub last_backup_at: Option<String>,
    pub db_integrity_ok: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncAckRequest {
    pub device_id: String,
    pub applied_menu_version: i64,
    pub command_results: Vec<SyncCommandResultDto>,
    pub telemetry: SyncTelemetryDto,
}

#[derive(Debug, Default)]
struct SyncRuntimeState {
    is_online: bool,
    last_error: Option<String>,
}

#[derive(Clone)]
pub struct SyncEngine {
    db: DbManager,
    client: Client,
    sync_lock: Arc<AsyncMutex<()>>,
    wake: Arc<Notify>,
    runtime: Arc<std::sync::Mutex<SyncRuntimeState>>,
}

impl SyncEngine {
    pub fn new(db: DbManager) -> Self {
        let client = Client::builder()
            .timeout(Duration::from_secs(15))
            .build()
            .unwrap_or_else(|_| Client::new());
        Self {
            db,
            client,
            sync_lock: Arc::new(AsyncMutex::new(())),
            wake: Arc::new(Notify::new()),
            runtime: Arc::new(std::sync::Mutex::new(SyncRuntimeState::default())),
        }
    }

    pub fn notify_new_events(&self) {
        self.wake.notify_one();
    }

    pub fn start_sync_worker(&self) -> tokio::task::JoinHandle<()> {
        let engine = self.clone();
        tokio::spawn(async move {
            let mut was_online = false;
            loop {
                if !was_online {
                    if let Ok(Some((api_base_url, _, _))) = engine.load_sync_credentials() {
                        if engine.probe_backend_health(&api_base_url).await {
                            let _ = engine.clear_transient_backoff();
                        } else {
                            engine.set_runtime_state(
                                false,
                                Some("Backend unreachable; auto-reconnecting when internet returns".into()),
                            );
                            tokio::select! {
                                _ = tokio::time::sleep(Duration::from_secs(3)) => {}
                                _ = engine.wake.notified() => {}
                            }
                            continue;
                        }
                    }
                }

                let status = engine.sync_once().await;
                let now_online = status.as_ref().map(|s| s.is_online).unwrap_or(false);
                if now_online && !was_online {
                    let _ = engine.clear_transient_backoff();
                }
                was_online = now_online;

                let sleep_secs = if now_online { 10 } else { 3 };
                tokio::select! {
                    _ = tokio::time::sleep(Duration::from_secs(sleep_secs)) => {}
                    _ = engine.wake.notified() => {
                        if !was_online {
                            let _ = engine.clear_transient_backoff();
                        }
                    }
                }
            }
        })
    }

    pub async fn probe_backend_health(&self, api_base_url: &str) -> bool {
        let url = format!("{}/health", api_base_url.trim_end_matches('/'));
        match self
            .client
            .get(&url)
            .timeout(Duration::from_secs(8))
            .send()
            .await
        {
            Ok(resp) => resp.status().is_success(),
            Err(_) => false,
        }
    }

    pub fn clear_transient_backoff(&self) -> AppResult<()> {
        self.db.with_immediate_tx(|tx| {
            tx.execute(
                "UPDATE sync_events SET next_retry_at = NULL
                 WHERE status = 'PENDING' AND next_retry_at IS NOT NULL",
                [],
            )?;
            Ok(())
        })
    }

    /// Clears transient network retry backoff and immediately runs one sync cycle.
    pub async fn force_sync_now(&self) -> AppResult<SyncStatusDto> {
        let _ = self.clear_transient_backoff();
        self.sync_once().await
    }

    pub fn get_sync_status(&self) -> AppResult<SyncStatusDto> {
        let (is_online, runtime_err) = {
            let guard = self.runtime.lock().unwrap_or_else(|p| p.into_inner());
            (guard.is_online, guard.last_error.clone())
        };

        self.db.with_conn(|conn| {
            let last_sync_at = get_config(conn, "last_sync_at")?;
            let config_err = get_config(conn, "last_sync_error")?;
            let local_menu_version: i64 = get_config_or(conn, "local_menu_version", "0")?
                .parse()
                .unwrap_or(0);
            let latest_remote_menu_version: i64 =
                get_config_or(conn, "latest_remote_menu_version", "0")?
                    .parse()
                    .unwrap_or(0);

            let pending_count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM sync_events WHERE status IN ('PENDING', 'IN_FLIGHT')",
                [],
                |r| r.get(0),
            )?;
            let failed_count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM sync_events WHERE status = 'FAILED'",
                [],
                |r| r.get(0),
            )?;

            let mut stmt = conn.prepare(
                "SELECT id, sync_event_id, error_code, error_message, created_at
                 FROM sync_failures
                 ORDER BY created_at DESC
                 LIMIT 50",
            )?;
            let failures = stmt
                .query_map([], |r| {
                    Ok(SyncFailureDto {
                        id: r.get(0)?,
                        sync_event_id: r.get(1)?,
                        error_code: r.get(2)?,
                        error_message: r.get(3)?,
                        created_at: r.get(4)?,
                    })
                })?
                .collect::<Result<Vec<_>, _>>()?;

            Ok(SyncStatusDto {
                is_online,
                last_sync_at,
                pending_count,
                failed_count,
                local_menu_version,
                latest_remote_menu_version,
                last_error: runtime_err.or(config_err),
                failures,
            })
        })
    }

    /// Executes one full Push -> Pull -> Ack synchronization cycle.
    pub async fn sync_once(&self) -> AppResult<SyncStatusDto> {
        let _guard = self.sync_lock.lock().await;

        let creds = self.load_sync_credentials()?;
        let Some((api_base_url, device_id, device_token)) = creds else {
            self.set_runtime_state(false, None);
            return self.get_sync_status();
        };

        // 1. Push pending outbox batches
        if let Err(err) = self.push_pending_batches(&api_base_url, &device_id, &device_token).await {
            let msg = err.to_string();
            self.set_runtime_state(false, Some(msg.clone()));
            let _ = self.record_sync_error(&msg);
            return self.get_sync_status();
        }

        // 2. Pull menu, users, remote commands
        let (applied_menu_version, command_results) =
            match self.pull_and_apply(&api_base_url, &device_id, &device_token).await {
                Ok(res) => res,
                Err(err) => {
                    let msg = err.to_string();
                    self.set_runtime_state(false, Some(msg.clone()));
                    let _ = self.record_sync_error(&msg);
                    return self.get_sync_status();
                }
            };

        // 3. Send explicit Ack with telemetry
        if let Err(err) = self
            .send_ack(
                &api_base_url,
                &device_id,
                &device_token,
                applied_menu_version,
                command_results,
            )
            .await
        {
            let msg = err.to_string();
            self.set_runtime_state(false, Some(msg.clone()));
            let _ = self.record_sync_error(&msg);
            return self.get_sync_status();
        }

        self.set_runtime_state(true, None);
        let _ = self.db.with_immediate_tx(|tx| {
            tx.execute("DELETE FROM local_config WHERE key = 'last_sync_error'", [])?;
            set_config(tx, "last_sync_at", &Utc::now().to_rfc3339())?;
            Ok(())
        });

        self.get_sync_status()
    }

    fn set_runtime_state(&self, is_online: bool, last_error: Option<String>) {
        if let Ok(mut guard) = self.runtime.lock() {
            guard.is_online = is_online;
            guard.last_error = last_error;
        }
    }

    fn record_sync_error(&self, msg: &str) -> AppResult<()> {
        self.db.with_immediate_tx(|tx| set_config(tx, "last_sync_error", msg))
    }

    fn load_sync_credentials(&self) -> AppResult<Option<(String, String, String)>> {
        self.db.with_conn(|conn| {
            let status = get_config_or(conn, "enrollment_status", "UNENROLLED")?;
            let dev_status = get_config_or(conn, "device_status", "PENDING")?;
            if status != "ENROLLED" || dev_status == "REVOKED" {
                return Ok(None);
            }
            let Some(encrypted) = get_config(conn, "device_token_encrypted")? else {
                return Ok(None);
            };
            let plain_bytes = unprotect_secret(&encrypted)?;
            let token = String::from_utf8(plain_bytes)
                .map_err(|_| AppError::Crypto("Decrypted device token is not UTF-8".into()))?;
            let api_base_url = get_config_or(conn, "api_base_url", "https://bangin-backend.onrender.com/api/v1")?;
            let device_id = get_config_or(conn, "device_id", "")?;
            if device_id.is_empty() || token.is_empty() {
                return Ok(None);
            }
            Ok(Some((
                api_base_url.trim_end_matches('/').to_string(),
                device_id,
                token,
            )))
        })
    }

    async fn push_pending_batches(
        &self,
        api_base_url: &str,
        device_id: &str,
        device_token: &str,
    ) -> AppResult<()> {
        loop {
            let batch = self.claim_next_pending_batch()?;
            if batch.is_empty() {
                break;
            }
            let event_ids: Vec<String> = batch.iter().map(|e| e.id.clone()).collect();
            let req_body = SyncPushRequest {
                device_id: device_id.to_string(),
                events: batch,
            };

            let url = format!("{api_base_url}/sync/push");
            let resp = match self
                .client
                .post(&url)
                .header("x-device-id", device_id)
                .header("x-device-token", device_token)
                .json(&req_body)
                .send()
                .await
            {
                Ok(r) => r,
                Err(e) => {
                    let msg = format!("Sync push network error: {e}");
                    self.requeue_with_backoff(&event_ids, &msg)?;
                    return Err(AppError::Sync(msg));
                }
            };

            let status = resp.status();
            if status.as_u16() == 401 {
                let text = resp.text().await.unwrap_or_default();
                let msg = format!("Device authentication rejected (401): {text}");
                self.requeue_with_backoff(&event_ids, &msg)?;
                return Err(AppError::Unauthorized(msg));
            }
            if !status.is_success() {
                let text = resp.text().await.unwrap_or_default();
                let msg = format!("Sync push HTTP {status}: {text}");
                self.requeue_with_backoff(&event_ids, &msg)?;
                return Err(AppError::Sync(msg));
            }

            let push_res: SyncPushResponse = match resp.json().await {
                Ok(parsed) => parsed,
                Err(e) => {
                    let msg = format!("Invalid sync/push JSON response: {e}");
                    self.requeue_with_backoff(&event_ids, &msg)?;
                    return Err(AppError::Sync(msg));
                }
            };

            self.apply_push_results(&event_ids, &push_res)?;

            if event_ids.len() < SYNC_BATCH_SIZE {
                break;
            }
        }
        Ok(())
    }

    fn claim_next_pending_batch(&self) -> AppResult<Vec<SyncEventEnvelope>> {
        let now_iso = Utc::now().to_rfc3339();
        self.db.with_immediate_tx(|tx| {
            let mut stmt = tx.prepare(
                "SELECT id, device_id, sequence_no, idempotency_key, aggregate_type,
                        aggregate_id, event_type, payload_json, payload_sha256, created_at
                 FROM sync_events
                 WHERE status = 'PENDING'
                   AND (next_retry_at IS NULL OR next_retry_at <= ?1)
                 ORDER BY sequence_no ASC
                 LIMIT ?2",
            )?;

            let mut out = Vec::new();
            let rows = stmt.query_map(params![now_iso, SYNC_BATCH_SIZE as i64], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, String>(7)?,
                    r.get::<_, String>(8)?,
                    r.get::<_, String>(9)?,
                ))
            })?;

            for row in rows {
                let (
                    id,
                    device_id,
                    sequence_no,
                    idempotency_key,
                    aggregate_type,
                    aggregate_id,
                    event_type,
                    payload_json,
                    payload_sha256,
                    created_at,
                ) = row?;
                let payload: Value = serde_json::from_str(&payload_json)?;
                out.push(SyncEventEnvelope {
                    id,
                    device_id,
                    sequence_no,
                    idempotency_key,
                    aggregate_type,
                    aggregate_id,
                    event_type,
                    payload,
                    payload_sha256,
                    created_at,
                });
            }
            drop(stmt);

            for evt in &out {
                tx.execute(
                    "UPDATE sync_events SET status = 'IN_FLIGHT' WHERE id = ?1",
                    params![evt.id],
                )?;
            }
            Ok(out)
        })
    }

    fn requeue_with_backoff(&self, event_ids: &[String], err_msg: &str) -> AppResult<()> {
        let now = Utc::now();
        self.db.with_immediate_tx(|tx| {
            for id in event_ids {
                let retry_count: i64 = tx
                    .query_row(
                        "SELECT retry_count FROM sync_events WHERE id = ?1",
                        params![id],
                        |r| r.get(0),
                    )
                    .optional()?
                    .unwrap_or(0);
                let next_retry = retry_count + 1;
                let idx = usize::try_from(next_retry - 1)
                    .unwrap_or(0)
                    .min(BACKOFF_SECONDS.len() - 1);
                let delay_secs = BACKOFF_SECONDS[idx];
                let next_retry_at = (now + chrono::Duration::seconds(delay_secs)).to_rfc3339();

                tx.execute(
                    "UPDATE sync_events
                     SET status = 'PENDING',
                         retry_count = ?1,
                         next_retry_at = ?2,
                         last_error = ?3
                     WHERE id = ?4 AND status = 'IN_FLIGHT'",
                    params![next_retry, next_retry_at, err_msg, id],
                )?;
            }
            Ok(())
        })
    }

    fn apply_push_results(&self, sent_ids: &[String], push_res: &SyncPushResponse) -> AppResult<()> {
        let now_iso = Utc::now().to_rfc3339();
        self.db.with_immediate_tx(|tx| {
            let mut handled = HashSet::new();

            for item in &push_res.results {
                handled.insert(item.event_id.clone());
                match item.ack_status.as_str() {
                    "ACCEPTED" | "DUPLICATE_IGNORED" => {
                        tx.execute(
                            "UPDATE sync_events
                             SET status = 'ACKNOWLEDGED', last_error = NULL
                             WHERE id = ?1",
                            params![item.event_id],
                        )?;
                        tx.execute(
                            "INSERT INTO sync_acknowledgements (id, sync_event_id, ack_status, server_received_at, notes)
                             VALUES (?1, ?2, ?3, ?4, ?5)",
                            params![
                                Uuid::now_v7().to_string(),
                                item.event_id,
                                item.ack_status,
                                push_res.server_received_at,
                                item.error_message
                            ],
                        )?;
                    }
                    "REJECTED_PERMANENT" => {
                        let err_code = item
                            .error_code
                            .clone()
                            .unwrap_or_else(|| "REJECTED_PERMANENT".to_string());
                        let err_msg = item
                            .error_message
                            .clone()
                            .unwrap_or_else(|| "Rejected permanently by server".to_string());

                        let payload_json: String = tx
                            .query_row(
                                "SELECT payload_json FROM sync_events WHERE id = ?1",
                                params![item.event_id],
                                |r| r.get(0),
                            )
                            .optional()?
                            .unwrap_or_else(|| "{}".to_string());

                        tx.execute(
                            "UPDATE sync_events SET status = 'FAILED', last_error = ?1 WHERE id = ?2",
                            params![err_msg, item.event_id],
                        )?;

                        tx.execute(
                            "INSERT INTO sync_failures (id, sync_event_id, error_code, error_message, payload_json, created_at)
                             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                            params![
                                Uuid::now_v7().to_string(),
                                item.event_id,
                                err_code,
                                err_msg,
                                payload_json,
                                now_iso
                            ],
                        )?;
                    }
                    other => {
                        tx.execute(
                            "UPDATE sync_events SET status = 'PENDING', last_error = ?1 WHERE id = ?2",
                            params![format!("Unknown ackStatus: {other}"), item.event_id],
                        )?;
                    }
                }
            }

            // Any event not returned in server results reverts safely to PENDING
            for id in sent_ids {
                if !handled.contains(id) {
                    tx.execute(
                        "UPDATE sync_events SET status = 'PENDING' WHERE id = ?1 AND status = 'IN_FLIGHT'",
                        params![id],
                    )?;
                }
            }

            Ok(())
        })
    }

    async fn pull_and_apply(
        &self,
        api_base_url: &str,
        device_id: &str,
        device_token: &str,
    ) -> AppResult<(i64, Vec<SyncCommandResultDto>)> {
        let local_menu_version: i64 = self.db.with_conn(|conn| {
            Ok(get_config_or(conn, "local_menu_version", "0")?
                .parse()
                .unwrap_or(0))
        })?;

        let url = format!("{api_base_url}/sync/pull?sinceMenuVersion={local_menu_version}");
        let resp = self
            .client
            .get(&url)
            .header("x-device-id", device_id)
            .header("x-device-token", device_token)
            .send()
            .await?;

        let status = resp.status();
        if !status.is_success() {
            let text = resp.text().await.unwrap_or_default();
            return Err(AppError::Sync(format!("Sync pull HTTP {status}: {text}")));
        }

        let pull: SyncPullResponse = resp.json().await?;
        apply_pull_response(&self.db, &pull)
    }

    async fn send_ack(
        &self,
        api_base_url: &str,
        device_id: &str,
        device_token: &str,
        applied_menu_version: i64,
        command_results: Vec<SyncCommandResultDto>,
    ) -> AppResult<()> {
        let telemetry = self.collect_telemetry()?;
        let ack = SyncAckRequest {
            device_id: device_id.to_string(),
            applied_menu_version,
            command_results,
            telemetry,
        };

        let url = format!("{api_base_url}/sync/ack");
        let resp = self
            .client
            .post(&url)
            .header("x-device-id", device_id)
            .header("x-device-token", device_token)
            .json(&ack)
            .send()
            .await?;

        if !resp.status().is_success() {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            return Err(AppError::Sync(format!("Sync ack HTTP {status}: {text}")));
        }

        Ok(())
    }

    fn collect_telemetry(&self) -> AppResult<SyncTelemetryDto> {
        let db_integrity_ok = self.db.is_integrity_ok();
        self.db.with_conn(|conn| {
            let app_version = get_config_or(conn, "app_version", env!("CARGO_PKG_VERSION"))?;
            let pending_upload_count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM sync_events WHERE status IN ('PENDING', 'IN_FLIGHT')",
                [],
                |r| r.get(0),
            )?;
            let failed_upload_count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM sync_events WHERE status = 'FAILED'",
                [],
                |r| r.get(0),
            )?;
            let last_backup_at: Option<String> = conn
                .query_row(
                    "SELECT created_at FROM backup_history WHERE verified_ok = 1 ORDER BY created_at DESC LIMIT 1",
                    [],
                    |r| r.get(0),
                )
                .optional()?;

            Ok(SyncTelemetryDto {
                app_version,
                pending_upload_count,
                failed_upload_count,
                last_backup_at,
                db_integrity_ok,
            })
        })
    }
}

/// Applies a pulled `SyncPullResponse` atomically inside SQLite WITHOUT touching existing
/// `invoices`, `invoice_items`, `payments`, `credit_notes`, or `daily_closings`.
pub fn apply_pull_response(
    db: &DbManager,
    pull: &SyncPullResponse,
) -> AppResult<(i64, Vec<SyncCommandResultDto>)> {
    if let Some(menu) = &pull.menu {
        verify_menu_checksum(menu)?;
    }

    let now_iso = Utc::now().to_rfc3339();
    db.with_immediate_tx(|tx| {
        let mut applied_menu_version: i64 = get_config_or(tx, "local_menu_version", "0")?
            .parse()
            .unwrap_or(0);
        set_config(
            tx,
            "latest_remote_menu_version",
            &pull.latest_menu_version.to_string(),
        )?;
        set_config(tx, "device_status", &pull.device_status)?;

        if let Some(menu) = &pull.menu {
            let b = &menu.branch;
            tx.execute(
                "INSERT INTO branches (
                    id, brand_name, branch_code, name, address, phone, state_code,
                    gstin, receipt_header, receipt_footer, is_active
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 1)
                ON CONFLICT(id) DO UPDATE SET
                    brand_name = excluded.brand_name,
                    branch_code = excluded.branch_code,
                    name = excluded.name,
                    address = excluded.address,
                    phone = excluded.phone,
                    state_code = excluded.state_code,
                    gstin = excluded.gstin,
                    receipt_header = excluded.receipt_header,
                    receipt_footer = excluded.receipt_footer,
                    is_active = 1",
                params![
                    b.id,
                    b.brand_name,
                    b.branch_code,
                    b.name,
                    b.address,
                    b.phone,
                    b.state_code,
                    b.gstin,
                    b.receipt_header,
                    b.receipt_footer
                ],
            )?;
            set_config(tx, "branch_id", &b.id)?;

            for tc in &menu.tax_categories {
                tx.execute(
                    "INSERT INTO tax_categories (
                        id, name, hsn_sac_code, is_tax_inclusive, is_active,
                        cgst_bps, sgst_bps, igst_bps, effective_from
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                    ON CONFLICT(id) DO UPDATE SET
                        name = excluded.name,
                        hsn_sac_code = excluded.hsn_sac_code,
                        is_tax_inclusive = excluded.is_tax_inclusive,
                        is_active = excluded.is_active,
                        cgst_bps = excluded.cgst_bps,
                        sgst_bps = excluded.sgst_bps,
                        igst_bps = excluded.igst_bps,
                        effective_from = excluded.effective_from",
                    params![
                        tc.id,
                        tc.name,
                        tc.hsn_sac_code,
                        i64::from(tc.is_tax_inclusive),
                        i64::from(tc.is_active),
                        tc.cgst_bps,
                        tc.sgst_bps,
                        tc.igst_bps,
                        tc.effective_from
                    ],
                )?;
            }

            // Deactivate stale categories/products/variants/addons not in new snapshot
            tx.execute("UPDATE categories SET is_active = 0", [])?;
            for c in &menu.categories {
                tx.execute(
                    "INSERT INTO categories (id, parent_id, name, display_order, is_active)
                     VALUES (?1, ?2, ?3, ?4, ?5)
                     ON CONFLICT(id) DO UPDATE SET
                        parent_id = excluded.parent_id,
                        name = excluded.name,
                        display_order = excluded.display_order,
                        is_active = excluded.is_active",
                    params![
                        c.id,
                        c.parent_id,
                        c.name,
                        c.display_order,
                        i64::from(c.is_active)
                    ],
                )?;
            }

            tx.execute("UPDATE addons SET is_active = 0", [])?;
            for a in &menu.addons {
                tx.execute(
                    "INSERT INTO addons (
                        id, name, addon_type, price_paise, tax_category_id, is_available, is_active
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                    ON CONFLICT(id) DO UPDATE SET
                        name = excluded.name,
                        addon_type = excluded.addon_type,
                        price_paise = excluded.price_paise,
                        tax_category_id = excluded.tax_category_id,
                        is_available = excluded.is_available,
                        is_active = excluded.is_active",
                    params![
                        a.id,
                        a.name,
                        a.addon_type,
                        a.price_paise,
                        a.tax_category_id,
                        i64::from(a.is_available),
                        i64::from(a.is_active)
                    ],
                )?;
            }

            tx.execute("UPDATE products SET is_active = 0", [])?;
            tx.execute("UPDATE product_variants SET is_active = 0", [])?;
            tx.execute("DELETE FROM product_addons", [])?;

            for p in &menu.products {
                tx.execute(
                    "INSERT INTO products (
                        id, category_id, sku, name, description, image_url, base_price_paise,
                        tax_category_id, hsn_sac_code, food_type, is_available, is_active, is_combo
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
                    ON CONFLICT(id) DO UPDATE SET
                        category_id = excluded.category_id,
                        sku = excluded.sku,
                        name = excluded.name,
                        description = excluded.description,
                        image_url = excluded.image_url,
                        base_price_paise = excluded.base_price_paise,
                        tax_category_id = excluded.tax_category_id,
                        hsn_sac_code = excluded.hsn_sac_code,
                        food_type = excluded.food_type,
                        is_available = excluded.is_available,
                        is_active = excluded.is_active,
                        is_combo = excluded.is_combo",
                    params![
                        p.id,
                        p.category_id,
                        p.sku,
                        p.name,
                        p.description,
                        p.image_url,
                        p.base_price_paise,
                        p.tax_category_id,
                        p.hsn_sac_code,
                        p.food_type,
                        i64::from(p.is_available),
                        i64::from(p.is_active),
                        i64::from(p.is_combo)
                    ],
                )?;

                for v in &p.variants {
                    tx.execute(
                        "INSERT INTO product_variants (
                            id, product_id, name, price_paise, sku_suffix, is_default, is_active
                        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                        ON CONFLICT(id) DO UPDATE SET
                            product_id = excluded.product_id,
                            name = excluded.name,
                            price_paise = excluded.price_paise,
                            sku_suffix = excluded.sku_suffix,
                            is_default = excluded.is_default,
                            is_active = excluded.is_active",
                        params![
                            v.id,
                            p.id,
                            v.name,
                            v.price_paise,
                            v.sku_suffix,
                            i64::from(v.is_default),
                            i64::from(v.is_active)
                        ],
                    )?;
                }

                for addon_id in &p.addon_ids {
                    tx.execute(
                        "INSERT OR IGNORE INTO product_addons (product_id, addon_id) VALUES (?1, ?2)",
                        params![p.id, addon_id],
                    )?;
                }
            }

            tx.execute("UPDATE combos SET is_active = 0", [])?;
            tx.execute("DELETE FROM combo_items", [])?;
            for combo in &menu.combos {
                tx.execute(
                    "INSERT INTO combos (id, product_id, bundle_price_paise, is_active)
                     VALUES (?1, ?2, ?3, ?4)
                     ON CONFLICT(id) DO UPDATE SET
                        product_id = excluded.product_id,
                        bundle_price_paise = excluded.bundle_price_paise,
                        is_active = excluded.is_active",
                    params![
                        combo.id,
                        combo.product_id,
                        combo.bundle_price_paise,
                        i64::from(combo.is_active)
                    ],
                )?;
                for ci in &combo.items {
                    tx.execute(
                        "INSERT INTO combo_items (id, combo_id, component_product_id, component_variant_id, quantity)
                         VALUES (?1, ?2, ?3, ?4, ?5)",
                        params![
                            Uuid::now_v7().to_string(),
                            combo.id,
                            ci.component_product_id,
                            ci.component_variant_id,
                            ci.quantity
                        ],
                    )?;
                }
            }

            tx.execute(
                "INSERT INTO menu_versions (version, checksum_sha256, applied_at)
                 VALUES (?1, ?2, ?3)
                 ON CONFLICT(version) DO UPDATE SET
                    checksum_sha256 = excluded.checksum_sha256,
                    applied_at = excluded.applied_at",
                params![menu.menu_version, menu.checksum_sha256, now_iso],
            )?;
            applied_menu_version = menu.menu_version;
            set_config(tx, "local_menu_version", &applied_menu_version.to_string())?;
        }

        for u in &pull.users {
            let perms_json = serde_json::to_string(&u.permissions)?;
            let existing_other_id: Option<String> = tx
                .query_row(
                    "SELECT id FROM users WHERE username = ?1 AND id != ?2 LIMIT 1",
                    params![u.username, u.id],
                    |r| r.get(0),
                )
                .optional()?;
            if let Some(old_id) = existing_other_id {
                tx.execute(
                    "DELETE FROM sessions WHERE user_id = ?1",
                    params![old_id],
                )?;
                tx.execute("DELETE FROM users WHERE id = ?1", params![old_id])?;
            }

            tx.execute(
                "INSERT INTO users (
                    id, branch_id, username, full_name, role, permissions_json,
                    offline_password_hash, max_discount_bps, is_active,
                    failed_attempts, locked_until, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0, NULL, ?10)
                ON CONFLICT(id) DO UPDATE SET
                    branch_id = excluded.branch_id,
                    username = excluded.username,
                    full_name = excluded.full_name,
                    role = excluded.role,
                    permissions_json = excluded.permissions_json,
                    offline_password_hash = excluded.offline_password_hash,
                    max_discount_bps = excluded.max_discount_bps,
                    is_active = excluded.is_active,
                    failed_attempts = 0,
                    locked_until = NULL,
                    updated_at = excluded.updated_at",
                params![
                    u.id,
                    u.branch_id,
                    u.username,
                    u.full_name,
                    u.role,
                    perms_json,
                    u.offline_password_hash,
                    u.max_discount_bps,
                    i64::from(u.is_active),
                    u.updated_at
                ],
            )?;

            if !u.is_active {
                tx.execute(
                    "UPDATE sessions SET revoked_at = ?1 WHERE user_id = ?2 AND revoked_at IS NULL",
                    params![now_iso, u.id],
                )?;
            }
        }

        if let Some(upd) = &pull.latest_app_update {
            set_config(tx, "latest_app_update_json", &serde_json::to_string(upd)?)?;
        }

        let branch_id = get_config_or(tx, "branch_id", DEFAULT_BRANCH_ID)?;
        let device_id = get_config_or(tx, "device_id", "local-device")?;

        if pull.device_status == "REVOKED" {
            tx.execute(
                "DELETE FROM local_config WHERE key IN ('device_token_encrypted', 'active_session_id')",
                [],
            )?;
            tx.execute(
                "UPDATE sessions SET revoked_at = ?1 WHERE revoked_at IS NULL",
                params![now_iso],
            )?;
        }

        let mut command_results = Vec::with_capacity(pull.pending_commands.len());
        for cmd in &pull.pending_commands {
            let res = match cmd.command_type.as_str() {
                "MENU_SYNC" | "PRICE_SYNC" => SyncCommandResultDto {
                    command_id: cmd.id.clone(),
                    status: "ACKNOWLEDGED".to_string(),
                    message: Some(format!("Applied menu version {applied_menu_version}")),
                },
                "DEACTIVATE_USER" => {
                    if let Some(uid) = cmd.payload.get("userId").and_then(|v| v.as_str()) {
                        tx.execute(
                            "UPDATE users SET is_active = 0, updated_at = ?1 WHERE id = ?2",
                            params![now_iso, uid],
                        )?;
                        tx.execute(
                            "UPDATE sessions SET revoked_at = ?1 WHERE user_id = ?2 AND revoked_at IS NULL",
                            params![now_iso, uid],
                        )?;
                        write_audit_log(
                            tx,
                            &branch_id,
                            &device_id,
                            None,
                            "SYSTEM",
                            "REMOTE_USER_DEACTIVATED",
                            "users",
                            uid,
                            None,
                            Some(&cmd.payload),
                            Some("Executed DEACTIVATE_USER remote command"),
                            false,
                        )?;
                    }
                    SyncCommandResultDto {
                        command_id: cmd.id.clone(),
                        status: "ACKNOWLEDGED".to_string(),
                        message: None,
                    }
                }
                "REVOKE_DEVICE" => {
                    set_config(tx, "device_status", "REVOKED")?;
                    set_config(tx, "enrollment_status", "REVOKED")?;
                    tx.execute(
                        "DELETE FROM local_config WHERE key IN ('device_token_encrypted', 'active_session_id')",
                        [],
                    )?;
                    tx.execute(
                        "UPDATE sessions SET revoked_at = ?1 WHERE revoked_at IS NULL",
                        params![now_iso],
                    )?;
                    write_audit_log(
                        tx,
                        &branch_id,
                        &device_id,
                        None,
                        "SYSTEM",
                        "DEVICE_REVOKED",
                        "local_config",
                        &device_id,
                        None,
                        Some(&cmd.payload),
                        Some("Executed REVOKE_DEVICE remote command"),
                        false,
                    )?;
                    SyncCommandResultDto {
                        command_id: cmd.id.clone(),
                        status: "ACKNOWLEDGED".to_string(),
                        message: Some("Device revoked locally".to_string()),
                    }
                }
                "CONFIG_UPDATE" => {
                    if let Some(obj) = cmd.payload.as_object() {
                        for key in ["apiBaseUrl", "printerWidthMm", "printerMode"] {
                            if let Some(val) = obj.get(key) {
                                let db_key = match key {
                                    "apiBaseUrl" => "api_base_url",
                                    "printerWidthMm" => "printer_width_mm",
                                    "printerMode" => "printer_mode",
                                    _ => continue,
                                };
                                let s = match val {
                                    Value::String(s) => s.clone(),
                                    other => other.to_string(),
                                };
                                set_config(tx, db_key, &s)?;
                            }
                        }
                    }
                    SyncCommandResultDto {
                        command_id: cmd.id.clone(),
                        status: "ACKNOWLEDGED".to_string(),
                        message: None,
                    }
                }
                "APP_UPDATE_NOTIFY" => {
                    set_config(
                        tx,
                        "latest_app_update_notify",
                        &serde_json::to_string(&cmd.payload)?,
                    )?;
                    SyncCommandResultDto {
                        command_id: cmd.id.clone(),
                        status: "ACKNOWLEDGED".to_string(),
                        message: None,
                    }
                }
                other => SyncCommandResultDto {
                    command_id: cmd.id.clone(),
                    status: "FAILED".to_string(),
                    message: Some(format!("Unsupported remote command '{other}'")),
                },
            };
            command_results.push(res);
        }

        Ok((applied_menu_version, command_results))
    })
}

fn verify_menu_checksum(menu: &SyncMenuPayload) -> AppResult<()> {
    if menu.checksum_sha256.trim().is_empty() {
        return Ok(());
    }
    let body = json!({
        "menuVersion": menu.menu_version,
        "branch": menu.branch,
        "taxCategories": menu.tax_categories,
        "categories": menu.categories,
        "products": menu.products,
        "addons": menu.addons,
        "combos": menu.combos,
    });
    let actual = sha256_hex(canonical_json(&body).as_bytes());
    if actual != menu.checksum_sha256 {
        return Err(AppError::Sync(format!(
            "Menu v{} checksum mismatch: expected {}, got {actual}",
            menu.menu_version, menu.checksum_sha256
        )));
    }
    Ok(())
}
