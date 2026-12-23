pub mod billing;
pub mod types;

use std::collections::HashMap;
use std::path::PathBuf;

use chrono::Utc;
use reqwest::Client;
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::State;
use uuid::Uuid;

use crate::auth::{
    self, check_permission, protect_secret, require_active_session, upsert_local_user, SessionDto,
    ADMIN_PERMISSIONS, CASHIER_PERMISSIONS,
};
use crate::backup::{
    create_verified_backup, list_backup_records, restore_into_active_db, BackupRecordDto,
    DEFAULT_BACKUP_RETENTION,
};
use crate::db::{
    get_config, get_config_or, set_config, write_audit_log, DbManager, DEFAULT_BRANCH_ID,
    DEFAULT_TAX_CATEGORY_ID,
};
use crate::domain::money::{canonical_json, sha256_hex};
use crate::error::{AppError, AppResult};
use crate::printer::{PaperWidth, PrinterMode};
use crate::sync::{
    SyncAddonDto, SyncBranchDto, SyncCategoryDto, SyncComboDto, SyncComboItemDto, SyncEngine,
    SyncMenuPayload, SyncProductDto, SyncStatusDto, SyncTaxCategoryDto, SyncVariantDto,
};

use billing::*;
use types::*;

#[derive(Clone)]
pub struct AppState {
    pub db: DbManager,
    pub sync: SyncEngine,
    pub backup_dir: PathBuf,
    pub printer_out_dir: PathBuf,
    pub updates_dir: PathBuf,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackendEnrollResponse {
    device_id: String,
    branch_id: String,
    device_code: String,
    device_name: String,
    device_token: String,
}

// ============================================================================
// Core Service Implementations (directly testable without Tauri WebviewWindow)
// ============================================================================

pub fn get_device_config_impl(db: &DbManager) -> AppResult<DeviceConfigDto> {
    db.with_conn(|conn| {
        let enrollment_status = get_config_or(conn, "enrollment_status", "UNENROLLED")?;
        let device_status = get_config_or(conn, "device_status", "PENDING")?;
        let has_token = get_config(conn, "device_token_encrypted")?.is_some();
        let is_enrolled =
            enrollment_status == "ENROLLED" && device_status != "REVOKED" && has_token;

        let device_id = get_config_or(conn, "device_id", "")?;
        let branch_id = get_config_or(conn, "branch_id", DEFAULT_BRANCH_ID)?;
        let device_code = get_config_or(conn, "device_code", "1")?;
        let device_name = get_config_or(conn, "device_name", "Counter POS 1")?;
        let api_base_url = get_config_or(conn, "api_base_url", "https://bangin-backend.onrender.com/api/v1")?;
        let printer_width_mm: i32 = get_config_or(conn, "printer_width_mm", "80")?
            .parse()
            .unwrap_or(80);
        let printer_mode = get_config_or(conn, "printer_mode", "PREVIEW")?;
        let printer_name = get_config_or(conn, "printer_name", "")?;
        let backup_frequency_hours: i64 = get_config_or(conn, "backup_frequency_hours", "24")?
            .parse()
            .unwrap_or(24);

        Ok(DeviceConfigDto {
            is_enrolled,
            device_id,
            branch_id,
            device_code,
            device_name,
            api_base_url,
            printer_width_mm,
            printer_mode,
            printer_name,
            backup_frequency_hours,
        })
    })
}

pub async fn enroll_device_impl(
    db: &DbManager,
    sync: &SyncEngine,
    input: EnrollDeviceInput,
) -> AppResult<DeviceConfigDto> {
    let base_url = input.api_base_url.trim().trim_end_matches('/').to_string();
    let code = input.enrollment_code.trim().to_uppercase();
    if base_url.is_empty() || code.len() < 4 {
        return Err(AppError::Validation(
            "Valid apiBaseUrl and enrollmentCode are required".into(),
        ));
    }

    let app_version = env!("CARGO_PKG_VERSION").to_string();
    let client = Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()?;

    let url = format!("{base_url}/devices/enroll");
    let resp = client
        .post(&url)
        .json(&json!({
            "enrollmentCode": code,
            "deviceName": input.device_name,
            "appVersion": app_version
        }))
        .send()
        .await?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(AppError::Unauthorized(format!(
            "Device enrollment rejected ({status}): {body}"
        )));
    }

    let enrolled: BackendEnrollResponse = resp.json().await?;
    let encrypted_token = protect_secret(enrolled.device_token.as_bytes())?;

    db.with_immediate_tx(|tx| {
        set_config(tx, "api_base_url", &base_url)?;
        set_config(tx, "device_id", &enrolled.device_id)?;
        set_config(tx, "branch_id", &enrolled.branch_id)?;
        set_config(tx, "device_code", &enrolled.device_code)?;
        set_config(tx, "device_name", &enrolled.device_name)?;
        set_config(tx, "device_token_encrypted", &encrypted_token)?;
        set_config(tx, "enrollment_status", "ENROLLED")?;
        set_config(tx, "device_status", "ACTIVE")?;

        write_audit_log(
            tx,
            &enrolled.branch_id,
            &enrolled.device_id,
            None,
            "SYSTEM",
            "DEVICE_ENROLLED",
            "local_config",
            &enrolled.device_id,
            None,
            Some(&json!({
                "deviceCode": enrolled.device_code,
                "deviceName": enrolled.device_name
            })),
            None,
            false,
        )?;
        Ok(())
    })?;

    // Pull initial menu & user roster immediately and wake background auto-sync
    sync.notify_new_events();
    let _ = sync.force_sync_now().await;
    get_device_config_impl(db)
}

pub fn bootstrap_offline_demo_setup_impl(
    db: &DbManager,
    input: BootstrapOfflineDemoInput,
) -> AppResult<DeviceConfigDto> {
    if input.brand_name.trim().is_empty()
        || input.branch_name.trim().is_empty()
        || input.admin_username.trim().is_empty()
        || input.admin_password.len() < 6
    {
        return Err(AppError::Validation(
            "Brand name, branch name, admin username, and password (>= 6 chars) are required"
                .into(),
        ));
    }

    db.with_immediate_tx(|tx| {
        let user_count: i64 = tx.query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0))?;
        if user_count > 0 {
            return Err(AppError::Conflict(
                "Local users already exist; offline bootstrap cannot overwrite initialized accounts"
                    .into(),
            ));
        }

        let branch_id = get_config_or(tx, "branch_id", DEFAULT_BRANCH_ID)?;
        let device_id = get_config_or(tx, "device_id", "local-device")?;
        let gstin_opt = input
            .gstin
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);

        tx.execute(
            "INSERT INTO branches (
                id, brand_name, branch_code, name, address, phone,
                state_code, gstin, receipt_header, receipt_footer, is_active
            ) VALUES (?1, ?2, 'S', ?3, ?4, ?5, '33', ?6, ?7, ?8, 1)
            ON CONFLICT(id) DO UPDATE SET
                brand_name = excluded.brand_name,
                name = excluded.name,
                address = excluded.address,
                phone = excluded.phone,
                gstin = excluded.gstin,
                receipt_header = excluded.receipt_header",
            params![
                branch_id,
                input.brand_name.trim(),
                input.branch_name.trim(),
                input.address.trim(),
                input.phone.trim(),
                gstin_opt,
                input.brand_name.trim(),
                "Thank you for visiting!"
            ],
        )?;

        let admin_id = Uuid::now_v7().to_string();
        upsert_local_user(
            tx,
            &admin_id,
            &branch_id,
            &input.admin_username,
            &input.admin_full_name,
            "ADMIN",
            ADMIN_PERMISSIONS,
            &input.admin_password,
            10_000,
        )?;

        if let (Some(c_user), Some(c_pass)) = (
            input
                .cashier_username
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty()),
            input
                .cashier_password
                .as_deref()
                .filter(|s| !s.is_empty()),
        ) {
            if c_pass.len() < 6 {
                return Err(AppError::Validation(
                    "Cashier password must be at least 6 characters".into(),
                ));
            }
            let c_full = input
                .cashier_full_name
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("POS Cashier");
            let cashier_id = Uuid::now_v7().to_string();
            upsert_local_user(
                tx,
                &cashier_id,
                &branch_id,
                c_user,
                c_full,
                "CASHIER",
                CASHIER_PERMISSIONS,
                c_pass,
                0,
            )?;
        }

        write_audit_log(
            tx,
            &branch_id,
            &device_id,
            Some(&admin_id),
            "ADMIN",
            "OFFLINE_SETUP_COMPLETED",
            "branches",
            &branch_id,
            None,
            Some(&json!({
                "brandName": input.brand_name.trim(),
                "branchName": input.branch_name.trim(),
                "adminUsername": input.admin_username.trim()
            })),
            None,
            false,
        )?;

        Ok(())
    })?;

    get_device_config_impl(db)
}

pub fn update_local_settings_impl(
    db: &DbManager,
    sync: &SyncEngine,
    input: UpdateLocalSettingsInput,
) -> AppResult<DeviceConfigDto> {
    let user = require_active_session(db, None)?;
    check_permission(&user, "settings:write")?;

    if let Some(w) = input.printer_width_mm {
        PaperWidth::from_mm(w)?;
    }
    if let Some(m) = &input.printer_mode {
        PrinterMode::from_str_checked(m)?;
    }
    if let Some(hrs) = input.backup_frequency_hours {
        if hrs <= 0 {
            return Err(AppError::Validation(
                "backupFrequencyHours must be positive".into(),
            ));
        }
    }

    db.with_immediate_tx(|tx| {
        if let Some(url) = &input.api_base_url {
            let trimmed = url.trim().trim_end_matches('/');
            if trimmed.is_empty() {
                return Err(AppError::Validation("apiBaseUrl cannot be empty".into()));
            }
            set_config(tx, "api_base_url", trimmed)?;
        }
        if let Some(w) = input.printer_width_mm {
            set_config(tx, "printer_width_mm", &w.to_string())?;
        }
        if let Some(m) = &input.printer_mode {
            let mode = PrinterMode::from_str_checked(m)?;
            set_config(tx, "printer_mode", mode.as_str())?;
        }
        if let Some(p) = &input.printer_name {
            set_config(tx, "printer_name", p.trim())?;
        }
        if let Some(hrs) = input.backup_frequency_hours {
            set_config(tx, "backup_frequency_hours", &hrs.to_string())?;
        }

        let device_id = get_config_or(tx, "device_id", "local-device")?;
        write_audit_log(
            tx,
            &user.branch_id,
            &device_id,
            Some(&user.id),
            &user.role,
            "SETTINGS_UPDATED",
            "local_config",
            &device_id,
            None,
            Some(&json!({
                "apiBaseUrl": input.api_base_url,
                "printerWidthMm": input.printer_width_mm,
                "printerMode": input.printer_mode,
                "printerName": input.printer_name,
                "backupFrequencyHours": input.backup_frequency_hours
            })),
            None,
            true,
        )?;
        Ok(())
    })?;

    sync.notify_new_events();
    get_device_config_impl(db)
}

pub fn get_menu_catalog_impl(db: &DbManager) -> AppResult<MenuCatalogDto> {
    db.with_conn(|conn| {
        let menu_version: i64 = get_config_or(conn, "local_menu_version", "0")?
            .parse()
            .unwrap_or(0);
        let branch_id = get_config_or(conn, "branch_id", DEFAULT_BRANCH_ID)?;

        let branch = conn
            .query_row(
                "SELECT id, brand_name, branch_code, name, address, phone, state_code,
                        gstin, receipt_header, receipt_footer
                 FROM branches WHERE id = ?1 LIMIT 1",
                params![branch_id],
                |r| {
                    Ok(SyncBranchDto {
                        id: r.get(0)?,
                        brand_name: r.get(1)?,
                        branch_code: r.get(2)?,
                        name: r.get(3)?,
                        address: r.get(4)?,
                        phone: r.get(5)?,
                        state_code: r.get(6)?,
                        gstin: r.get(7)?,
                        receipt_header: r.get(8)?,
                        receipt_footer: r.get(9)?,
                    })
                },
            )
            .optional()?
            .unwrap_or(SyncBranchDto {
                id: DEFAULT_BRANCH_ID.to_string(),
                brand_name: "Bangin'".to_string(),
                branch_code: "S".to_string(),
                name: "Main Shop".to_string(),
                address: "Configure address in Settings".to_string(),
                phone: String::new(),
                state_code: "33".to_string(),
                gstin: None,
                receipt_header: None,
                receipt_footer: None,
            });

        let mut tc_stmt = conn.prepare(
            "SELECT id, name, hsn_sac_code, is_tax_inclusive, is_active,
                    cgst_bps, sgst_bps, igst_bps, effective_from
             FROM tax_categories ORDER BY name ASC",
        )?;
        let tax_categories = tc_stmt
            .query_map([], |r| {
                Ok(SyncTaxCategoryDto {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    hsn_sac_code: r.get(2)?,
                    is_tax_inclusive: r.get::<_, i64>(3)? != 0,
                    is_active: r.get::<_, i64>(4)? != 0,
                    cgst_bps: r.get(5)?,
                    sgst_bps: r.get(6)?,
                    igst_bps: r.get(7)?,
                    effective_from: r.get(8)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut cat_stmt = conn.prepare(
            "SELECT id, parent_id, name, display_order, is_active
             FROM categories WHERE is_active = 1
             ORDER BY display_order ASC, name ASC",
        )?;
        let categories = cat_stmt
            .query_map([], |r| {
                Ok(SyncCategoryDto {
                    id: r.get(0)?,
                    parent_id: r.get(1)?,
                    name: r.get(2)?,
                    display_order: r.get(3)?,
                    is_active: r.get::<_, i64>(4)? != 0,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut var_stmt = conn.prepare(
            "SELECT id, product_id, name, price_paise, sku_suffix, is_default, is_active
             FROM product_variants WHERE is_active = 1",
        )?;
        let mut variants_by_prod: HashMap<String, Vec<SyncVariantDto>> = HashMap::new();
        for row in var_stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(1)?,
                SyncVariantDto {
                    id: r.get(0)?,
                    name: r.get(2)?,
                    price_paise: r.get(3)?,
                    sku_suffix: r.get(4)?,
                    is_default: r.get::<_, i64>(5)? != 0,
                    is_active: r.get::<_, i64>(6)? != 0,
                },
            ))
        })? {
            let (pid, v) = row?;
            variants_by_prod.entry(pid).or_default().push(v);
        }

        let mut pa_stmt = conn.prepare("SELECT product_id, addon_id FROM product_addons")?;
        let mut addons_by_prod: HashMap<String, Vec<String>> = HashMap::new();
        for row in pa_stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
            let (pid, aid) = row?;
            addons_by_prod.entry(pid).or_default().push(aid);
        }

        let mut prod_stmt = conn.prepare(
            "SELECT id, category_id, sku, name, description, image_url, base_price_paise,
                    tax_category_id, hsn_sac_code, food_type, is_available, is_active, is_combo
             FROM products WHERE is_active = 1
             ORDER BY name ASC",
        )?;
        let products = prod_stmt
            .query_map([], |r| {
                let id: String = r.get(0)?;
                let variants = variants_by_prod.remove(&id).unwrap_or_default();
                let addon_ids = addons_by_prod.remove(&id).unwrap_or_default();
                Ok(SyncProductDto {
                    id,
                    category_id: r.get(1)?,
                    sku: r.get(2)?,
                    name: r.get(3)?,
                    description: r.get(4)?,
                    image_url: r.get(5)?,
                    base_price_paise: r.get(6)?,
                    tax_category_id: r.get(7)?,
                    hsn_sac_code: r.get(8)?,
                    food_type: r.get(9)?,
                    is_available: r.get::<_, i64>(10)? != 0,
                    is_active: r.get::<_, i64>(11)? != 0,
                    is_combo: r.get::<_, i64>(12)? != 0,
                    variants,
                    addon_ids,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut addon_stmt = conn.prepare(
            "SELECT id, name, addon_type, price_paise, tax_category_id, is_available, is_active
             FROM addons WHERE is_active = 1 ORDER BY name ASC",
        )?;
        let addons = addon_stmt
            .query_map([], |r| {
                Ok(SyncAddonDto {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    addon_type: r.get(2)?,
                    price_paise: r.get(3)?,
                    tax_category_id: r.get(4)?,
                    is_available: r.get::<_, i64>(5)? != 0,
                    is_active: r.get::<_, i64>(6)? != 0,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut ci_stmt = conn.prepare(
            "SELECT combo_id, component_product_id, component_variant_id, quantity FROM combo_items",
        )?;
        let mut items_by_combo: HashMap<String, Vec<SyncComboItemDto>> = HashMap::new();
        for row in ci_stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                SyncComboItemDto {
                    component_product_id: r.get(1)?,
                    component_variant_id: r.get(2)?,
                    quantity: r.get(3)?,
                },
            ))
        })? {
            let (cid, ci) = row?;
            items_by_combo.entry(cid).or_default().push(ci);
        }

        let mut combo_stmt = conn.prepare(
            "SELECT id, product_id, bundle_price_paise, is_active FROM combos WHERE is_active = 1",
        )?;
        let combos = combo_stmt
            .query_map([], |r| {
                let id: String = r.get(0)?;
                let items = items_by_combo.remove(&id).unwrap_or_default();
                Ok(SyncComboDto {
                    id,
                    product_id: r.get(1)?,
                    bundle_price_paise: r.get(2)?,
                    is_active: r.get::<_, i64>(3)? != 0,
                    items,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        Ok(MenuCatalogDto {
            menu_version,
            branch,
            tax_categories,
            categories,
            products,
            addons,
            combos,
        })
    })
}

/// Imports either a full `SyncMenuPayload` / `MenuCatalogDto` JSON or a seed JSON like
/// `infra/seeds/bangin-menu-verified.json` without affecting historical invoices.
pub fn import_local_menu_json_impl(
    db: &DbManager,
    sync: &SyncEngine,
    input: ImportLocalMenuInput,
) -> AppResult<ImportLocalMenuResult> {
    let user = require_active_session(db, None)?;
    check_permission(&user, "product:write")?;

    let root: Value = serde_json::from_str(&input.json_text)?;

    // Check if full SyncMenuPayload / MenuCatalogDto (all categories & products have IDs)
    if let Ok(full_menu) = serde_json::from_value::<SyncMenuPayload>(root.clone()) {
        let imported_categories = full_menu.categories.len();
        let imported_products = full_menu.products.len();
        let pull = crate::sync::SyncPullResponse {
            server_time: Utc::now().to_rfc3339(),
            latest_menu_version: full_menu.menu_version,
            menu: Some(full_menu),
            users: Vec::new(),
            pending_commands: Vec::new(),
            latest_app_update: None,
            device_status: "ACTIVE".to_string(),
        };
        crate::sync::apply_pull_response(db, &pull)?;
        return Ok(ImportLocalMenuResult {
            imported_categories,
            imported_products,
        });
    }

    let (imported_categories, imported_products) = db.with_immediate_tx(|tx| {
        let branch_id = get_config_or(tx, "branch_id", DEFAULT_BRANCH_ID)?;
        let device_id = get_config_or(tx, "device_id", "local-device")?;

        if let Some(brand) = root.get("brand").and_then(|v| v.as_object()) {
            if let Some(brand_name) = brand.get("brandName").and_then(|v| v.as_str()) {
                let phone = brand.get("phone").and_then(|v| v.as_str()).unwrap_or("");
                tx.execute(
                    "UPDATE branches SET brand_name = ?1, phone = CASE WHEN ?2 != '' THEN ?2 ELSE phone END WHERE id = ?3",
                    params![brand_name, phone, branch_id],
                )?;
            }
        }

        let mut default_tax_cat_id: String = tx
            .query_row(
                "SELECT id FROM tax_categories WHERE is_active = 1 LIMIT 1",
                [],
                |r| r.get(0),
            )
            .optional()?
            .unwrap_or_else(|| DEFAULT_TAX_CATEGORY_ID.to_string());

        if let Some(tax_cats) = root.get("taxCategories").and_then(|v| v.as_array()) {
            for (idx, tc) in tax_cats.iter().enumerate() {
                let name = tc
                    .get("name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Standard GST")
                    .trim();
                let hsn = tc
                    .get("hsnSacCode")
                    .and_then(|v| v.as_str())
                    .unwrap_or("996331")
                    .trim();
                let inclusive = tc
                    .get("isTaxInclusive")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(true);
                let cgst = tc.get("cgstBps").and_then(|v| v.as_i64()).unwrap_or(250);
                let sgst = tc.get("sgstBps").and_then(|v| v.as_i64()).unwrap_or(250);
                let igst = tc
                    .get("igstBps")
                    .and_then(|v| v.as_i64())
                    .unwrap_or(cgst + sgst);

                let existing_id: Option<String> = if let Some(eid) = tc.get("id").and_then(|v| v.as_str()) {
                    Some(eid.to_string())
                } else {
                    tx.query_row(
                        "SELECT id FROM tax_categories WHERE name = ?1 LIMIT 1",
                        params![name],
                        |r| r.get(0),
                    )
                    .optional()?
                };

                let tc_id = existing_id.unwrap_or_else(|| Uuid::now_v7().to_string());
                tx.execute(
                    "INSERT INTO tax_categories (
                        id, name, hsn_sac_code, is_tax_inclusive, is_active,
                        cgst_bps, sgst_bps, igst_bps, effective_from
                    ) VALUES (?1, ?2, ?3, ?4, 1, ?5, ?6, ?7, ?8)
                    ON CONFLICT(id) DO UPDATE SET
                        name = excluded.name,
                        hsn_sac_code = excluded.hsn_sac_code,
                        is_tax_inclusive = excluded.is_tax_inclusive,
                        cgst_bps = excluded.cgst_bps,
                        sgst_bps = excluded.sgst_bps,
                        igst_bps = excluded.igst_bps",
                    params![
                        tc_id,
                        name,
                        hsn,
                        i64::from(inclusive),
                        cgst,
                        sgst,
                        igst,
                        Utc::now().to_rfc3339()
                    ],
                )?;
                if idx == 0 {
                    default_tax_cat_id = tc_id;
                }
            }
        }

        let mut cat_map: HashMap<String, String> = HashMap::new();
        {
            let mut stmt = tx.prepare("SELECT id, name FROM categories")?;
            for row in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
                let (id, name) = row?;
                cat_map.insert(name.to_ascii_lowercase(), id);
            }
        }

        let mut imported_categories = 0usize;
        if let Some(cats) = root.get("categories").and_then(|v| v.as_array()) {
            for c in cats {
                let name = c
                    .get("name")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| AppError::Validation("Category missing 'name'".into()))?
                    .trim();
                let display_order = c.get("displayOrder").and_then(|v| v.as_i64()).unwrap_or(0);
                let parent_id = c.get("parentId").and_then(|v| v.as_str());
                let is_active = c.get("isActive").and_then(|v| v.as_bool()).unwrap_or(true);

                let id = c
                    .get("id")
                    .and_then(|v| v.as_str())
                    .map(ToString::to_string)
                    .or_else(|| cat_map.get(&name.to_ascii_lowercase()).cloned())
                    .unwrap_or_else(|| Uuid::now_v7().to_string());

                tx.execute(
                    "INSERT INTO categories (id, parent_id, name, display_order, is_active)
                     VALUES (?1, ?2, ?3, ?4, ?5)
                     ON CONFLICT(id) DO UPDATE SET
                        parent_id = excluded.parent_id,
                        name = excluded.name,
                        display_order = excluded.display_order,
                        is_active = excluded.is_active",
                    params![id, parent_id, name, display_order, i64::from(is_active)],
                )?;
                cat_map.insert(name.to_ascii_lowercase(), id);
                imported_categories += 1;
            }
        }

        let mut imported_products = 0usize;
        if let Some(prods) = root.get("products").and_then(|v| v.as_array()) {
            for p in prods {
                let name = p
                    .get("name")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| AppError::Validation("Product missing 'name'".into()))?
                    .trim();
                let sku = p.get("sku").and_then(|v| v.as_str()).map(str::trim);
                let base_price = p
                    .get("basePricePaise")
                    .and_then(|v| v.as_i64())
                    .ok_or_else(|| {
                        AppError::Validation(format!("Product '{name}' missing basePricePaise"))
                    })?;
                if base_price < 0 {
                    return Err(AppError::Validation(format!(
                        "Product '{name}' has negative price"
                    )));
                }

                let category_id = if let Some(cid) = p.get("categoryId").and_then(|v| v.as_str()) {
                    cid.to_string()
                } else if let Some(cname) = p.get("categoryName").and_then(|v| v.as_str()) {
                    if let Some(found) = cat_map.get(&cname.trim().to_ascii_lowercase()) {
                        found.clone()
                    } else {
                        let new_cid = Uuid::now_v7().to_string();
                        tx.execute(
                            "INSERT INTO categories (id, parent_id, name, display_order, is_active)
                             VALUES (?1, NULL, ?2, 0, 1)",
                            params![new_cid, cname.trim()],
                        )?;
                        cat_map.insert(cname.trim().to_ascii_lowercase(), new_cid.clone());
                        imported_categories += 1;
                        new_cid
                    }
                } else {
                    return Err(AppError::Validation(format!(
                        "Product '{name}' missing categoryId or categoryName"
                    )));
                };

                let tax_category_id = p
                    .get("taxCategoryId")
                    .and_then(|v| v.as_str())
                    .unwrap_or(&default_tax_cat_id)
                    .to_string();
                let hsn_sac_code = p
                    .get("hsnSacCode")
                    .and_then(|v| v.as_str())
                    .unwrap_or("996331")
                    .to_string();
                let description = p.get("description").and_then(|v| v.as_str());
                let image_url = p.get("imageUrl").and_then(|v| v.as_str());
                let food_type = p
                    .get("foodType")
                    .and_then(|v| v.as_str())
                    .unwrap_or("NON_VEG");
                let is_available = p.get("isAvailable").and_then(|v| v.as_bool()).unwrap_or(true);
                let is_active = p.get("isActive").and_then(|v| v.as_bool()).unwrap_or(true);
                let is_combo = p.get("isCombo").and_then(|v| v.as_bool()).unwrap_or(false);

                let existing_pid: Option<String> = if let Some(eid) = p.get("id").and_then(|v| v.as_str()) {
                    Some(eid.to_string())
                } else if let Some(s) = sku {
                    tx.query_row(
                        "SELECT id FROM products WHERE sku = ?1 LIMIT 1",
                        params![s],
                        |r| r.get(0),
                    )
                    .optional()?
                } else {
                    tx.query_row(
                        "SELECT id FROM products WHERE name = ?1 LIMIT 1",
                        params![name],
                        |r| r.get(0),
                    )
                    .optional()?
                };

                let pid = existing_pid.unwrap_or_else(|| Uuid::now_v7().to_string());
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
                        pid,
                        category_id,
                        sku,
                        name,
                        description,
                        image_url,
                        base_price,
                        tax_category_id,
                        hsn_sac_code,
                        food_type,
                        i64::from(is_available),
                        i64::from(is_active),
                        i64::from(is_combo)
                    ],
                )?;

                if let Some(vars) = p.get("variants").and_then(|v| v.as_array()) {
                    for v in vars {
                        let vname = v
                            .get("name")
                            .and_then(|x| x.as_str())
                            .unwrap_or("Standard")
                            .trim();
                        let vprice = v
                            .get("pricePaise")
                            .and_then(|x| x.as_i64())
                            .unwrap_or(base_price);
                        let sku_suffix = v.get("skuSuffix").and_then(|x| x.as_str());
                        let is_default = v.get("isDefault").and_then(|x| x.as_bool()).unwrap_or(false);
                        let v_active = v.get("isActive").and_then(|x| x.as_bool()).unwrap_or(true);

                        let existing_vid: Option<String> = if let Some(evid) = v.get("id").and_then(|x| x.as_str()) {
                            Some(evid.to_string())
                        } else {
                            tx.query_row(
                                "SELECT id FROM product_variants WHERE product_id = ?1 AND name = ?2 LIMIT 1",
                                params![pid, vname],
                                |r| r.get(0),
                            )
                            .optional()?
                        };
                        let vid = existing_vid.unwrap_or_else(|| Uuid::now_v7().to_string());
                        tx.execute(
                            "INSERT INTO product_variants (
                                id, product_id, name, price_paise, sku_suffix, is_default, is_active
                            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                            ON CONFLICT(id) DO UPDATE SET
                                name = excluded.name,
                                price_paise = excluded.price_paise,
                                sku_suffix = excluded.sku_suffix,
                                is_default = excluded.is_default,
                                is_active = excluded.is_active",
                            params![
                                vid,
                                pid,
                                vname,
                                vprice,
                                sku_suffix,
                                i64::from(is_default),
                                i64::from(v_active)
                            ],
                        )?;
                    }
                }

                if is_combo {
                    let existing_cid: Option<String> = tx
                        .query_row(
                            "SELECT id FROM combos WHERE product_id = ?1 LIMIT 1",
                            params![pid],
                            |r| r.get(0),
                        )
                        .optional()?;
                    let cid = existing_cid.unwrap_or_else(|| Uuid::now_v7().to_string());
                    tx.execute(
                        "INSERT INTO combos (id, product_id, bundle_price_paise, is_active)
                         VALUES (?1, ?2, ?3, 1)
                         ON CONFLICT(id) DO UPDATE SET bundle_price_paise = excluded.bundle_price_paise, is_active = 1",
                        params![cid, pid, base_price],
                    )?;
                }

                imported_products += 1;
            }
        }

        let current_ver: i64 = get_config_or(tx, "local_menu_version", "0")?
            .parse()
            .unwrap_or(0);
        let next_ver = current_ver + 1;
        set_config(tx, "local_menu_version", &next_ver.to_string())?;
        let chk = sha256_hex(canonical_json(&root).as_bytes());
        tx.execute(
            "INSERT INTO menu_versions (version, checksum_sha256, applied_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(version) DO UPDATE SET checksum_sha256 = excluded.checksum_sha256, applied_at = excluded.applied_at",
            params![next_ver, chk, Utc::now().to_rfc3339()],
        )?;

        write_audit_log(
            tx,
            &branch_id,
            &device_id,
            Some(&user.id),
            &user.role,
            "LOCAL_MENU_IMPORTED",
            "products",
            &next_ver.to_string(),
            None,
            Some(&json!({
                "importedCategories": imported_categories,
                "importedProducts": imported_products,
                "menuVersion": next_ver
            })),
            None,
            true,
        )?;

        Ok((imported_categories, imported_products))
    })?;

    sync.notify_new_events();
    Ok(ImportLocalMenuResult {
        imported_categories,
        imported_products,
    })
}

pub fn export_local_menu_json_impl(db: &DbManager) -> AppResult<String> {
    let user = require_active_session(db, None)?;
    check_permission(&user, "product:write")?;
    let catalog = get_menu_catalog_impl(db)?;
    let val = serde_json::to_value(&catalog)?;
    let checksum = sha256_hex(canonical_json(&val).as_bytes());
    let payload = SyncMenuPayload {
        menu_version: catalog.menu_version,
        checksum_sha256: checksum,
        branch: catalog.branch,
        tax_categories: catalog.tax_categories,
        categories: catalog.categories,
        products: catalog.products,
        addons: catalog.addons,
        combos: catalog.combos,
    };
    Ok(serde_json::to_string_pretty(&payload)?)
}

pub fn list_audit_logs_impl(db: &DbManager, limit: Option<u32>) -> AppResult<Vec<AuditLogDto>> {
    let user = require_active_session(db, None)?;
    check_permission(&user, "audit:read")?;
    let lim = i64::from(limit.unwrap_or(200).clamp(1, 1000));

    db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, branch_id, device_id, user_id, user_role, action,
                    affected_table, affected_id, previous_value_json,
                    new_value_json, reason, occurred_at
             FROM audit_logs
             ORDER BY occurred_at DESC
             LIMIT ?1",
        )?;
        let rows = stmt
            .query_map(params![lim], |r| {
                let prev_str: Option<String> = r.get(8)?;
                let new_str: Option<String> = r.get(9)?;
                Ok(AuditLogDto {
                    id: r.get(0)?,
                    branch_id: r.get(1)?,
                    device_id: r.get(2)?,
                    user_id: r.get(3)?,
                    user_role: r.get(4)?,
                    action: r.get(5)?,
                    affected_table: r.get(6)?,
                    affected_id: r.get(7)?,
                    previous_value_json: prev_str.and_then(|s| serde_json::from_str(&s).ok()),
                    new_value_json: new_str.and_then(|s| serde_json::from_str(&s).ok()),
                    reason: r.get(10)?,
                    occurred_at: r.get(11)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    })
}

pub fn create_backup_impl(state: &AppState) -> AppResult<BackupRecordDto> {
    let user = require_active_session(&state.db, None)?;
    check_permission(&user, "backup:manage")?;
    create_verified_backup(&state.db, &state.backup_dir, DEFAULT_BACKUP_RETENTION)
}

pub fn list_backups_impl(db: &DbManager) -> AppResult<Vec<BackupRecordDto>> {
    let user = require_active_session(db, None)?;
    check_permission(&user, "backup:manage")?;
    list_backup_records(db)
}

pub fn restore_backup_impl(
    state: &AppState,
    input: RestoreBackupInput,
) -> AppResult<RestoreBackupResponse> {
    let _requester = require_active_session(&state.db, None)?;
    let approver = auth::verify_admin_override(
        &state.db,
        &input.admin_username,
        &input.admin_password,
        Some("backup:manage"),
        Some(&format!("Database restore from backup {}", input.backup_id)),
    )?;

    let (file_path, sha256) = state.db.with_conn(|conn| {
        conn.query_row(
            "SELECT file_path, sha256 FROM backup_history WHERE id = ?1",
            params![input.backup_id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()?
        .ok_or_else(|| {
            AppError::NotFound(format!("Backup record '{}' not found", input.backup_id))
        })
    })?;

    restore_into_active_db(
        &state.db,
        std::path::Path::new(&file_path),
        &sha256,
        Some(&approver.id),
        &approver.role,
    )?;

    Ok(RestoreBackupResponse {
        ok: true,
        message: format!("Restored verified database from {file_path}"),
    })
}

// ============================================================================
// Tauri 2 IPC Command Handlers (33 Commands Matching Frontend Contract)
// ============================================================================

#[tauri::command]
pub fn get_device_config(state: State<'_, AppState>) -> AppResult<DeviceConfigDto> {
    get_device_config_impl(&state.db)
}

#[tauri::command]
pub async fn enroll_device(
    input: EnrollDeviceInput,
    state: State<'_, AppState>,
) -> AppResult<DeviceConfigDto> {
    enroll_device_impl(&state.db, &state.sync, input).await
}

#[tauri::command]
pub fn bootstrap_offline_demo_setup(
    input: BootstrapOfflineDemoInput,
    state: State<'_, AppState>,
) -> AppResult<DeviceConfigDto> {
    bootstrap_offline_demo_setup_impl(&state.db, input)
}

#[tauri::command]
pub fn update_local_settings(
    input: UpdateLocalSettingsInput,
    state: State<'_, AppState>,
) -> AppResult<DeviceConfigDto> {
    update_local_settings_impl(&state.db, &state.sync, input)
}

/// Counter POS login strictly blocks ADMIN accounts; admins manage the shop from the Web Admin Portal
/// and use Admin Override modals only when authorizing refunds, excess discounts, or backup restores.
pub fn pos_login_impl(db: &DbManager, username: &str, password: &str) -> AppResult<SessionDto> {
    let role_opt: Option<String> = db.with_conn(|conn| {
        conn.query_row(
            "SELECT role FROM users WHERE lower(username) = lower(?1) LIMIT 1",
            params![username.trim()],
            |r| r.get(0),
        )
        .optional()
        .map_err(Into::into)
    })?;

    if role_opt.as_deref() == Some("ADMIN") {
        let _ = db.with_immediate_tx(|tx| {
            let branch_id = get_config_or(tx, "branch_id", DEFAULT_BRANCH_ID)?;
            let device_id = get_config_or(tx, "device_id", "local-device")?;
            write_audit_log(
                tx,
                &branch_id,
                &device_id,
                None,
                "ADMIN",
                "POS_ADMIN_LOGIN_BLOCKED",
                "users",
                username.trim(),
                None,
                None,
                Some("Administrator accounts are restricted to the Web Admin Portal"),
                true,
            )?;
            Ok(())
        });
        return Err(AppError::Forbidden(
            "Administrator accounts cannot sign in on the POS terminal. Use the Web Admin Portal, and sign in here with a CASHIER account."
                .into(),
        ));
    }

    auth::login(db, username, password)
}

#[tauri::command]
pub fn login(input: LoginInput, state: State<'_, AppState>) -> AppResult<SessionDto> {
    pos_login_impl(&state.db, &input.username, &input.password)
}

#[tauri::command]
pub fn logout(state: State<'_, AppState>) -> AppResult<OkResponse> {
    auth::logout(&state.db, None)?;
    Ok(OkResponse { ok: true })
}

#[tauri::command]
pub fn get_current_session(state: State<'_, AppState>) -> AppResult<Option<SessionDto>> {
    let sess = auth::get_current_session(&state.db, None)?;
    if let Some(ref s) = sess {
        if s.role == "ADMIN" {
            let _ = auth::logout(&state.db, Some(&s.session_id));
            return Ok(None);
        }
    }
    Ok(sess)
}

#[tauri::command]
pub fn verify_admin_override(
    input: VerifyAdminOverrideInput,
    state: State<'_, AppState>,
) -> AppResult<VerifyAdminOverrideResponse> {
    let admin = auth::verify_admin_override(
        &state.db,
        &input.username,
        &input.password,
        None,
        Some("Manual admin override verification"),
    )?;
    Ok(VerifyAdminOverrideResponse {
        authorized: true,
        admin_user_id: admin.id,
        admin_full_name: admin.full_name,
    })
}

#[tauri::command]
pub fn get_menu_catalog(state: State<'_, AppState>) -> AppResult<MenuCatalogDto> {
    get_menu_catalog_impl(&state.db)
}

#[tauri::command]
pub fn import_local_menu_json(
    input: ImportLocalMenuInput,
    state: State<'_, AppState>,
) -> AppResult<ImportLocalMenuResult> {
    import_local_menu_json_impl(&state.db, &state.sync, input)
}

#[tauri::command]
pub fn export_local_menu_json(state: State<'_, AppState>) -> AppResult<String> {
    export_local_menu_json_impl(&state.db)
}

#[tauri::command]
pub fn open_cash_session(
    input: OpenCashSessionInput,
    state: State<'_, AppState>,
) -> AppResult<CashSessionDto> {
    open_cash_session_impl(&state.db, &state.sync, input)
}

#[tauri::command]
pub fn get_active_cash_session(state: State<'_, AppState>) -> AppResult<Option<CashSessionDto>> {
    get_active_cash_session_impl(&state.db)
}

#[tauri::command]
pub fn get_closing_preview(state: State<'_, AppState>) -> AppResult<ClosingPreviewDto> {
    get_closing_preview_impl(&state.db)
}

#[tauri::command]
pub fn submit_daily_closing(
    input: SubmitDailyClosingInput,
    state: State<'_, AppState>,
) -> AppResult<DailyClosingDto> {
    submit_daily_closing_impl(&state.db, &state.sync, input)
}

#[tauri::command]
pub fn calculate_cart_preview(
    input: CalculateCartPreviewInput,
    state: State<'_, AppState>,
) -> AppResult<CartPreviewResult> {
    state
        .db
        .with_conn(|conn| preview_cart_in_conn(conn, &input))
}

#[tauri::command]
pub fn create_or_update_order(
    input: CreateOrUpdateOrderInput,
    state: State<'_, AppState>,
) -> AppResult<OrderDto> {
    create_or_update_order_impl(&state.db, input)
}

#[tauri::command]
pub fn cancel_order(
    input: CancelOrderInput,
    state: State<'_, AppState>,
) -> AppResult<OrderDto> {
    cancel_order_impl(&state.db, &state.sync, input)
}

#[tauri::command]
pub fn update_billing_status(
    input: UpdateBillingStatusInput,
    state: State<'_, AppState>,
) -> AppResult<OkResponse> {
    update_billing_status_impl(&state.db, &state.sync, input)
}

#[tauri::command]
pub fn list_orders(state: State<'_, AppState>) -> AppResult<Vec<OrderDto>> {
    list_orders_impl(&state.db)
}

#[tauri::command]
pub fn print_kot(
    input: PrintKotInput,
    state: State<'_, AppState>,
) -> AppResult<PrintKotResponse> {
    print_kot_impl(&state.db, &state.printer_out_dir, input)
}

#[tauri::command]
pub fn issue_invoice_and_record_payments(
    input: IssueInvoiceInput,
    state: State<'_, AppState>,
) -> AppResult<IssueInvoiceResponse> {
    issue_invoice_and_record_payments_impl(&state.db, &state.sync, &state.printer_out_dir, input)
}

#[tauri::command]
pub fn list_invoices(
    query: Option<String>,
    status: Option<String>,
    state: State<'_, AppState>,
) -> AppResult<Vec<InvoiceSummaryDto>> {
    list_invoices_impl(&state.db, query, status)
}

#[tauri::command]
pub fn get_invoice_detail(
    invoice_id: String,
    state: State<'_, AppState>,
) -> AppResult<InvoiceDetailDto> {
    get_invoice_detail_impl(&state.db, &invoice_id)
}

#[tauri::command]
pub fn reprint_receipt(
    input: ReprintReceiptInput,
    state: State<'_, AppState>,
) -> AppResult<ReprintReceiptResponse> {
    reprint_receipt_impl(&state.db, &state.sync, &state.printer_out_dir, input)
}

#[tauri::command]
pub fn authorized_refund_invoice(
    input: AuthorizedRefundInput,
    state: State<'_, AppState>,
) -> AppResult<AuthorizedRefundResponse> {
    authorized_refund_invoice_impl(&state.db, &state.sync, input)
}

#[tauri::command]
pub fn cancel_invoice(
    input: CancelInvoiceInput,
    state: State<'_, AppState>,
) -> AppResult<OkResponse> {
    cancel_invoice_impl(&state.db, &state.sync, input)
}

#[tauri::command]
pub fn list_payments(state: State<'_, AppState>) -> AppResult<Vec<PaymentRecordDto>> {
    list_payments_impl(&state.db)
}

#[tauri::command]
pub fn list_audit_logs(
    limit: Option<u32>,
    state: State<'_, AppState>,
) -> AppResult<Vec<AuditLogDto>> {
    list_audit_logs_impl(&state.db, limit)
}

#[tauri::command]
pub fn get_sync_status(state: State<'_, AppState>) -> AppResult<SyncStatusDto> {
    state.sync.get_sync_status()
}

#[tauri::command]
pub async fn trigger_sync_now(state: State<'_, AppState>) -> AppResult<SyncStatusDto> {
    state.sync.force_sync_now().await
}

#[tauri::command]
pub fn create_backup(state: State<'_, AppState>) -> AppResult<BackupRecordDto> {
    create_backup_impl(&state)
}

#[tauri::command]
pub fn list_backups(state: State<'_, AppState>) -> AppResult<Vec<BackupRecordDto>> {
    list_backups_impl(&state.db)
}

#[tauri::command]
pub fn restore_backup(
    input: RestoreBackupInput,
    state: State<'_, AppState>,
) -> AppResult<RestoreBackupResponse> {
    restore_backup_impl(&state, input)
}

#[tauri::command]
pub fn get_app_update_status(
    state: State<'_, AppState>,
) -> AppResult<crate::updater::AppUpdateInfoDto> {
    crate::updater::get_app_update_status(&state.db)
}

#[tauri::command]
pub async fn check_for_app_update(
    state: State<'_, AppState>,
) -> AppResult<crate::updater::AppUpdateInfoDto> {
    crate::updater::check_for_app_update(&state.db).await
}

#[tauri::command]
pub async fn download_and_install_app_update(
    launch_installer: Option<bool>,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> AppResult<crate::updater::InstallUpdateResultDto> {
    let should_launch = launch_installer.unwrap_or(true);
    let res = crate::updater::download_and_install_update(
        &state.db,
        &state.updates_dir,
        should_launch,
    )
    .await?;
    if res.launched {
        let app_clone = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(900)).await;
            app_clone.exit(0);
        });
    }
    Ok(res)
}
