use std::fs;
use std::path::PathBuf;

use chrono::{TimeZone, Utc};
use rusqlite::params;
use serde_json::json;
use uuid::Uuid;

use crate::auth::{
    self, hash_password, protect_secret, unprotect_secret, verify_password, ADMIN_PERMISSIONS,
    CASHIER_PERMISSIONS,
};
use crate::backup::{create_verified_backup, restore_from_backup, restore_into_active_db};
use crate::commands::billing::{
    authorized_refund_invoice_impl, cancel_invoice_impl, cancel_order_impl,
    confirm_pending_upi_payment_impl, create_or_update_order_impl, get_closing_preview_impl,
    get_invoice_detail_impl, issue_invoice_and_record_payments_impl, list_invoices_impl,
    open_cash_session_impl, preview_cart_in_conn, reprint_receipt_impl, submit_daily_closing_impl,
    update_billing_status_impl,
};
use crate::commands::types::*;
use crate::commands::{
    bootstrap_offline_demo_setup_impl, create_backup_impl, enroll_device_impl,
    export_local_menu_json_impl, get_device_config_impl, get_menu_catalog_impl,
    import_local_menu_json_impl, list_audit_logs_impl, update_local_settings_impl, AppState,
};
use crate::db::{get_config, DbManager};
use crate::domain::money::{
    calculate_line_tax, canonical_json, format_credit_note_number, format_invoice_number,
    format_order_number, indian_financial_year, sha256_hex, SupplyType,
    TaxCalculationInput,
};
use crate::error::AppError;
use crate::printer::{dispatch_print_job, generate_receipt, PaperWidth, PrinterMode};
use crate::sync::{
    apply_pull_response, SyncBranchDto, SyncCategoryDto, SyncEngine, SyncMenuPayload,
    SyncProductDto, SyncPullResponse, SyncPullUserRecord, SyncRemoteCommandDto, SyncVariantDto,
};

struct TempDirGuard(PathBuf);

impl TempDirGuard {
    fn new(prefix: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("{prefix}_{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("create temp dir");
        Self(dir)
    }

    fn path(&self) -> &PathBuf {
        &self.0
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn seed_menu_json() -> String {
    json!({
        "brand": {
            "brandName": "Bangin'",
            "phone": "95851 95800"
        },
        "taxCategories": [
            {
                "name": "Restaurant Service 5% (Incl.)",
                "hsnSacCode": "996331",
                "isTaxInclusive": true,
                "cgstBps": 250,
                "sgstBps": 250,
                "igstBps": 500
            }
        ],
        "categories": [
            { "name": "Fried Chicken", "displayOrder": 1 },
            { "name": "Mojitos", "displayOrder": 2 }
        ],
        "products": [
            {
                "categoryName": "Fried Chicken",
                "sku": "FC-POPCORN",
                "name": "Fried Chicken Popcorn",
                "description": "Crispy fried chicken popcorn",
                "foodType": "NON_VEG",
                "basePricePaise": 18000,
                "variants": [
                    { "name": "Medium", "pricePaise": 18000, "skuSuffix": "M", "isDefault": true },
                    { "name": "Large", "pricePaise": 25000, "skuSuffix": "L", "isDefault": false }
                ]
            },
            {
                "categoryName": "Mojitos",
                "sku": "MOJ-BLUE-LAGOON",
                "name": "Blue Lagoon Mojito",
                "foodType": "VEG",
                "basePricePaise": 8000,
                "variants": []
            }
        ]
    })
    .to_string()
}

fn setup_test_state(temp: &TempDirGuard) -> AppState {
    let db_path = temp.path().join("pos.sqlite");
    let backup_dir = temp.path().join("backups");
    let printer_out_dir = temp.path().join("prints");
    let updates_dir = temp.path().join("updates");
    let db = DbManager::open(db_path).expect("open db");
    let sync = SyncEngine::new(db.clone());
    let state = AppState {
        db,
        sync,
        backup_dir,
        printer_out_dir,
        updates_dir,
    };

    bootstrap_offline_demo_setup_impl(
        &state.db,
        BootstrapOfflineDemoInput {
            brand_name: "Bangin'".into(),
            branch_name: "Main Shop".into(),
            address: "123 Crispy Street, Chennai".into(),
            phone: "95851 95800".into(),
            gstin: Some("33AABCB1234F1Z5".into()),
            admin_username: "admin".into(),
            admin_full_name: "Store Admin".into(),
            admin_password: "AdminPass@123".into(),
            cashier_username: Some("cashier1".into()),
            cashier_full_name: Some("Ravi Kumar".into()),
            cashier_password: Some("CashierPass@123".into()),
        },
    )
    .expect("bootstrap offline setup");

    auth::login(&state.db, "admin", "AdminPass@123").expect("admin login");
    import_local_menu_json_impl(
        &state.db,
        &state.sync,
        ImportLocalMenuInput {
            json_text: seed_menu_json(),
        },
    )
    .expect("import test menu");

    state
}

#[test]
fn test_money_gst_and_canonical_json_match_shared_contracts() {
    // 1. Tax-inclusive 5% (2.5% CGST + 2.5% SGST) on ₹180.00 (18000 paise)
    let incl = calculate_line_tax(&TaxCalculationInput {
        unit_price_paise: 18_000,
        addons_total_paise: 0,
        quantity: 1,
        discount_paise: 0,
        is_tax_inclusive: true,
        cgst_rate_bps: 250,
        sgst_rate_bps: 250,
        igst_rate_bps: 500,
        supply_type: SupplyType::IntraState,
    })
    .expect("tax inclusive");
    assert_eq!(incl.line_total_paise, 18_000);
    assert_eq!(incl.taxable_value_paise, 17_143);
    assert_eq!(incl.total_tax_paise, 857);
    assert_eq!(incl.cgst_amount_paise + incl.sgst_amount_paise, 857);
    assert_eq!(incl.igst_amount_paise, 0);

    // 2. Tax-exclusive calculation matching packages/shared-contracts/src/money.test.ts
    let excl = calculate_line_tax(&TaxCalculationInput {
        unit_price_paise: 10_000,
        addons_total_paise: 2_500,
        quantity: 2,
        discount_paise: 5_000,
        is_tax_inclusive: false,
        cgst_rate_bps: 250,
        sgst_rate_bps: 250,
        igst_rate_bps: 500,
        supply_type: SupplyType::IntraState,
    })
    .expect("tax exclusive");
    assert_eq!(excl.taxable_value_paise, 20_000);
    assert_eq!(excl.cgst_amount_paise, 500);
    assert_eq!(excl.sgst_amount_paise, 500);
    assert_eq!(excl.line_total_paise, 21_000);

    // 3. Inter-state IGST
    let inter = calculate_line_tax(&TaxCalculationInput {
        unit_price_paise: 50_000,
        addons_total_paise: 0,
        quantity: 1,
        discount_paise: 0,
        is_tax_inclusive: false,
        cgst_rate_bps: 250,
        sgst_rate_bps: 250,
        igst_rate_bps: 500,
        supply_type: SupplyType::InterState,
    })
    .expect("inter state");
    assert_eq!(inter.cgst_amount_paise, 0);
    assert_eq!(inter.sgst_amount_paise, 0);
    assert_eq!(inter.igst_amount_paise, 2_500);
    assert_eq!(inter.line_total_paise, 52_500);

    // 4. GST Rule-46 numbering & FY
    let inv_num = format_invoice_number("S", "1", "2627", 1).expect("inv num");
    assert_eq!(inv_num, "S1/2627/000001");
    assert!(inv_num.len() <= 16);
    assert_eq!(
        format_order_number("S", "1", 1).expect("ord"),
        "ORD-S1-000001"
    );
    let cn_num = format_credit_note_number("S", "1", "2627", 1).expect("cn num");
    assert_eq!(cn_num, "CNS1/2627/000001");
    assert!(cn_num.len() <= 16);

    let dec_2026 = Utc.with_ymd_and_hms(2026, 12, 13, 10, 0, 0).unwrap();
    let feb_2027 = Utc.with_ymd_and_hms(2027, 2, 15, 10, 0, 0).unwrap();
    let apr_2027 = Utc.with_ymd_and_hms(2027, 4, 1, 0, 0, 0).unwrap();
    assert_eq!(indian_financial_year(dec_2026), "2627");
    assert_eq!(indian_financial_year(feb_2027), "2627");
    assert_eq!(indian_financial_year(apr_2027), "2728");

    // 5. Canonical JSON stability
    let a = json!({ "z": 1, "a": { "d": true, "b": [3, 1] } });
    let b = json!({ "a": { "b": [3, 1], "d": true }, "z": 1 });
    assert_eq!(canonical_json(&a), r#"{"a":{"b":[3,1],"d":true},"z":1}"#);
    assert_eq!(
        sha256_hex(canonical_json(&a).as_bytes()),
        sha256_hex(canonical_json(&b).as_bytes())
    );
}

#[test]
fn test_sqlite_pragmas_and_immutability_triggers() {
    let temp = TempDirGuard::new("bangin_pragmas");
    let state = setup_test_state(&temp);

    state
        .db
        .with_conn(|conn| {
            let jm: String = conn.query_row("PRAGMA journal_mode;", [], |r| r.get(0))?;
            let sync_mode: i64 = conn.query_row("PRAGMA synchronous;", [], |r| r.get(0))?;
            let fk: i64 = conn.query_row("PRAGMA foreign_keys;", [], |r| r.get(0))?;
            assert_eq!(jm.to_ascii_lowercase(), "wal");
            assert_eq!(sync_mode, 2); // FULL
            assert_eq!(fk, 1);

            // Immutability triggers on audit_logs
            let del_audit = conn.execute("DELETE FROM audit_logs", []);
            assert!(del_audit.is_err());
            let upd_audit = conn.execute("UPDATE audit_logs SET action = 'TAMPERED'", []);
            assert!(upd_audit.is_err());

            // Verify migration checksums accept CRLF->LF upgrade and reject tampering
            let m1_lf = include_str!("../migrations/0001_local_pos.sql").replace("\r\n", "\n");
            let m1_lf_hash = sha256_hex(m1_lf.as_bytes());
            let m1_crlf_hash = sha256_hex(m1_lf.replace('\n', "\r\n").as_bytes());
            conn.execute(
                "UPDATE schema_migrations SET checksum_sha256 = ?1 WHERE version = '0001_local_pos'",
                rusqlite::params![m1_crlf_hash],
            )?;
            crate::db::run_migrations(conn).expect("CRLF legacy checksum must upgrade cleanly");
            let stored_hash: String = conn.query_row(
                "SELECT checksum_sha256 FROM schema_migrations WHERE version = '0001_local_pos'",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(stored_hash, m1_lf_hash);

            conn.execute(
                "UPDATE schema_migrations SET checksum_sha256 = '0000' WHERE version = '0001_local_pos'",
                [],
            )?;
            assert!(crate::db::run_migrations(conn).is_err());
            conn.execute(
                "UPDATE schema_migrations SET checksum_sha256 = ?1 WHERE version = '0001_local_pos'",
                rusqlite::params![m1_lf_hash],
            )?;
            Ok(())
        })
        .expect("pragmas and audit triggers");

    // Issue an invoice + daily closing, then verify triggers on invoice_items, invoices, payments, daily_closings
    open_cash_session_impl(
        &state.db,
        &state.sync,
        OpenCashSessionInput {
            opening_cash_paise: 50_000,
        },
    )
    .expect("open cash");

    let catalog = get_menu_catalog_impl(&state.db).expect("catalog");
    let popcorn = catalog
        .products
        .iter()
        .find(|p| p.sku.as_deref() == Some("FC-POPCORN"))
        .expect("popcorn");
    let med = popcorn
        .variants
        .iter()
        .find(|v| v.name == "Medium")
        .expect("medium");

    let inv_res = issue_invoice_and_record_payments_impl(
        &state.db,
        &state.sync,
        &state.printer_out_dir,
        IssueInvoiceInput {
            order_id: None,
            order_type: "TAKEAWAY".into(),
            notes: None,
            supply_type: Some(SupplyType::IntraState),
            bill_discount_type: None,
            bill_discount_value: None,
            bill_discount_reason: None,
            admin_override: None,
            items: vec![CartItemInput {
                product_id: popcorn.id.clone(),
                variant_id: Some(med.id.clone()),
                quantity: 1,
                addon_ids: vec![],
                item_discount_paise: 0,
                notes: None,
            }],
            payments: vec![PaymentInput {
                payment_method: "CASH".into(),
                amount_paise: 18_000,
                tendered_paise: Some(20_000),
                reference_note: None,
                confirmed_external_upi_box: false,
            }],
            allow_pending_upi: false,
            initial_status: None,
        },
    )
    .expect("issue invoice");

    submit_daily_closing_impl(
        &state.db,
        &state.sync,
        SubmitDailyClosingInput {
            actual_cash_paise: 68_000,
            remarks: Some("Balanced".into()),
        },
    )
    .expect("submit daily closing");

    state
        .db
        .with_conn(|conn| {
            assert!(conn.execute("DELETE FROM invoice_items", []).is_err());
            assert!(conn
                .execute("UPDATE invoice_items SET unit_price_paise = 1", [])
                .is_err());
            assert!(conn.execute("DELETE FROM invoices", []).is_err());
            assert!(conn
                .execute(
                    "UPDATE invoices SET grand_total_paise = 1 WHERE id = ?1",
                    params![inv_res.invoice.invoice.id]
                )
                .is_err());
            assert!(conn.execute("DELETE FROM payments", []).is_err());
            assert!(conn.execute("DELETE FROM daily_closings", []).is_err());
            assert!(conn
                .execute("UPDATE daily_closings SET actual_cash_paise = 0", [])
                .is_err());
            Ok(())
        })
        .expect("immutability checks");
}

#[test]
fn test_auth_argon2_lockout_dpapi_and_rbac_boundaries() {
    let temp = TempDirGuard::new("bangin_auth");
    let state = setup_test_state(&temp);

    // 1. Argon2id compatibility & verification (including real @node-rs/argon2 PHC hash)
    let h = hash_password("Secret@987").expect("hash");
    assert!(h.starts_with("$argon2id$v=19$"));
    assert!(verify_password("Secret@987", &h));
    assert!(!verify_password("Wrong", &h));
    let node_phc = "$argon2id$v=19$m=65536,t=3,p=1$FTNsafdhDx6yq7JMSyQdkw$nRe0W7o6Q1Sdq+iEJhwoNsMA/bn16Fggv0j2aEOYiKY";
    assert!(verify_password("BanginNodeHash@2026", node_phc));
    assert!(!verify_password("WrongPass", node_phc));

    // 2. DPAPI / secure secret protection
    let secret = b"super-secret-device-token-256bit";
    let protected = protect_secret(secret).expect("protect");
    assert!(!protected.contains("super-secret-device-token"));
    let recovered = unprotect_secret(&protected).expect("unprotect");
    assert_eq!(recovered, secret);
    assert!(unprotect_secret("plaintext_token_not_allowed").is_err());

    // 3. Log in as Cashier
    auth::logout(&state.db, None).expect("logout admin");
    let cashier_sess =
        auth::login(&state.db, "cashier1", "CashierPass@123").expect("cashier login");
    assert_eq!(cashier_sess.role, "CASHIER");

    // Create a valid invoice first so we can test refund/cancel RBAC against it
    let catalog = get_menu_catalog_impl(&state.db).expect("catalog");
    let mojito = catalog
        .products
        .iter()
        .find(|p| p.sku.as_deref() == Some("MOJ-BLUE-LAGOON"))
        .expect("mojito");

    let inv = issue_invoice_and_record_payments_impl(
        &state.db,
        &state.sync,
        &state.printer_out_dir,
        IssueInvoiceInput {
            order_id: None,
            order_type: "DINE_IN".into(),
            notes: None,
            supply_type: Some(SupplyType::IntraState),
            bill_discount_type: None,
            bill_discount_value: None,
            bill_discount_reason: None,
            admin_override: None,
            items: vec![CartItemInput {
                product_id: mojito.id.clone(),
                variant_id: None,
                quantity: 1,
                addon_ids: vec![],
                item_discount_paise: 0,
                notes: None,
            }],
            payments: vec![PaymentInput {
                payment_method: "CASH".into(),
                amount_paise: 8_000,
                tendered_paise: Some(8_000),
                reference_note: None,
                confirmed_external_upi_box: false,
            }],
            allow_pending_upi: false,
            initial_status: None,
        },
    )
    .expect("cashier invoice");

    // 4. Cashier RBAC denials:
    // Cannot apply unauthorized discount
    let disc_err = issue_invoice_and_record_payments_impl(
        &state.db,
        &state.sync,
        &state.printer_out_dir,
        IssueInvoiceInput {
            order_id: None,
            order_type: "DINE_IN".into(),
            notes: None,
            supply_type: None,
            bill_discount_type: Some("FLAT".into()),
            bill_discount_value: Some(1_000),
            bill_discount_reason: Some("Unauthorized".into()),
            admin_override: None,
            items: vec![CartItemInput {
                product_id: mojito.id.clone(),
                variant_id: None,
                quantity: 1,
                addon_ids: vec![],
                item_discount_paise: 0,
                notes: None,
            }],
            payments: vec![PaymentInput {
                payment_method: "CASH".into(),
                amount_paise: 7_000,
                tendered_paise: Some(7_000),
                reference_note: None,
                confirmed_external_upi_box: false,
            }],
            allow_pending_upi: false,
            initial_status: None,
        },
    )
    .unwrap_err();
    assert!(matches!(disc_err, AppError::Forbidden(_)));

    // Cannot approve refund using cashier credentials
    let refund_err = authorized_refund_invoice_impl(
        &state.db,
        &state.sync,
        AuthorizedRefundInput {
            invoice_id: inv.invoice.invoice.id.clone(),
            amount_paise: 8_000,
            refund_method: "CASH".into(),
            reason: "Cashier self-refund attempt".into(),
            admin_username: "cashier1".into(),
            admin_password: "CashierPass@123".into(),
        },
    )
    .unwrap_err();
    assert!(matches!(refund_err, AppError::Forbidden(_)));

    // Cashier CAN cancel an order/invoice directly without Admin approval
    let waiting_order = create_or_update_order_impl(
        &state.db,
        CreateOrUpdateOrderInput {
            order_id: None,
            order_type: "TAKEAWAY".into(),
            notes: Some("Cancel test".into()),
            items: vec![CartItemInput {
                product_id: mojito.id.clone(),
                variant_id: None,
                quantity: 1,
                addon_ids: vec![],
                item_discount_paise: 0,
                notes: None,
            }],
        },
    )
    .expect("cashier waiting order");
    assert_eq!(waiting_order.status, "WAITING");
    let cancelled_ord = cancel_order_impl(
        &state.db,
        &state.sync,
        CancelOrderInput {
            order_id: waiting_order.id.clone(),
            reason: Some("Customer walked out".into()),
        },
    )
    .expect("cashier cancels order without admin approval");
    assert_eq!(cancelled_ord.status, "CANCELLED");

    let cashier_cancel_inv = issue_invoice_and_record_payments_impl(
        &state.db,
        &state.sync,
        &state.printer_out_dir,
        IssueInvoiceInput {
            order_id: None,
            order_type: "DINE_IN".into(),
            notes: None,
            supply_type: Some(SupplyType::IntraState),
            bill_discount_type: None,
            bill_discount_value: None,
            bill_discount_reason: None,
            admin_override: None,
            items: vec![CartItemInput {
                product_id: mojito.id.clone(),
                variant_id: None,
                quantity: 1,
                addon_ids: vec![],
                item_discount_paise: 0,
                notes: None,
            }],
            payments: vec![],
            allow_pending_upi: false,
            initial_status: Some("WAITING".into()),
        },
    )
    .expect("waiting invoice");
    assert_eq!(cashier_cancel_inv.invoice.invoice.status, "WAITING");
    cancel_invoice_impl(
        &state.db,
        &state.sync,
        CancelInvoiceInput {
            invoice_id: cashier_cancel_inv.invoice.invoice.id.clone(),
            reason: Some("Duplicate bill".into()),
        },
    )
    .expect("cashier cancels invoice directly without admin approval");

    // Cannot read audit logs, import menu, change settings, or create backups
    assert!(matches!(
        list_audit_logs_impl(&state.db, Some(20)).unwrap_err(),
        AppError::Forbidden(_)
    ));
    assert!(matches!(
        import_local_menu_json_impl(
            &state.db,
            &state.sync,
            ImportLocalMenuInput {
                json_text: seed_menu_json()
            }
        )
        .unwrap_err(),
        AppError::Forbidden(_)
    ));
    assert!(matches!(
        update_local_settings_impl(
            &state.db,
            &state.sync,
            UpdateLocalSettingsInput {
                api_base_url: None,
                printer_width_mm: Some(58),
                printer_mode: None,
                printer_name: None,
                backup_frequency_hours: None,
            }
        )
        .unwrap_err(),
        AppError::Forbidden(_)
    ));
    assert!(matches!(
        create_backup_impl(&state).unwrap_err(),
        AppError::Forbidden(_)
    ));

    // Admin override succeeds for refund + generates GST credit note
    let refund_ok = authorized_refund_invoice_impl(
        &state.db,
        &state.sync,
        AuthorizedRefundInput {
            invoice_id: inv.invoice.invoice.id.clone(),
            amount_paise: 8_000,
            refund_method: "CASH".into(),
            reason: "Customer changed order".into(),
            admin_username: "admin".into(),
            admin_password: "AdminPass@123".into(),
        },
    )
    .expect("admin approved refund");
    assert_eq!(refund_ok.status, "COMPLETED");
    assert!(refund_ok.credit_note_number.starts_with("CNS1/"));

    // 5. Brute-force 5-attempt lockout + audit + outbox verification
    auth::logout(&state.db, None).expect("logout cashier");
    for attempt in 1..=4 {
        let err = auth::login(&state.db, "cashier1", "WrongPass!").unwrap_err();
        assert!(
            matches!(err, AppError::Unauthorized(_)),
            "attempt {attempt} should be Unauthorized"
        );
    }
    let locked_err = auth::login(&state.db, "cashier1", "WrongPass!").unwrap_err();
    assert!(matches!(locked_err, AppError::AccountLocked { .. }));

    // Even the correct password is blocked while locked
    let blocked = auth::login(&state.db, "cashier1", "CashierPass@123").unwrap_err();
    assert!(matches!(blocked, AppError::AccountLocked { .. }));

    let failed_audit_count: i64 = state
        .db
        .with_conn(|conn| {
            Ok(conn.query_row(
                "SELECT COUNT(*) FROM audit_logs WHERE action = 'LOGIN_FAILED'",
                [],
                |r| r.get(0),
            )?)
        })
        .expect("count login failed");
    assert!(failed_audit_count >= 5);

    // 6. Verify ADMIN cannot sign in on the POS terminal via pos_login_impl
    auth::logout(&state.db, None).expect("logout before pos login check");
    let admin_block =
        crate::commands::pos_login_impl(&state.db, "admin", "AdminPass@123").unwrap_err();
    assert!(matches!(admin_block, AppError::Forbidden(_)));
    let blocked_audit: i64 = state
        .db
        .with_conn(|conn| {
            Ok(conn.query_row(
                "SELECT COUNT(*) FROM audit_logs WHERE action = 'POS_ADMIN_LOGIN_BLOCKED'",
                [],
                |r| r.get(0),
            )?)
        })
        .expect("blocked audit");
    assert_eq!(blocked_audit, 1);

    // Clear failed attempts so valid cashier login works on POS terminal
    state
        .db
        .with_immediate_tx(|tx| {
            tx.execute(
                "UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE username = 'cashier1'",
                [],
            )?;
            Ok(())
        })
        .unwrap();
    let ok_cashier = crate::commands::pos_login_impl(&state.db, "cashier1", "CashierPass@123")
        .expect("cashier pos login succeeds");
    assert_eq!(ok_cashier.role, "CASHIER");
}

#[test]
fn test_billing_split_payments_pending_upi_and_58_80mm_receipts() {
    let temp = TempDirGuard::new("bangin_billing");
    let state = setup_test_state(&temp);

    // Switch printer mode to FILE so we also verify disk receipt/ESC/POS artifacts
    update_local_settings_impl(
        &state.db,
        &state.sync,
        UpdateLocalSettingsInput {
            api_base_url: None,
            printer_width_mm: Some(80),
            printer_mode: Some("FILE".into()),
            printer_name: None,
            backup_frequency_hours: None,
        },
    )
    .expect("update settings");

    open_cash_session_impl(
        &state.db,
        &state.sync,
        OpenCashSessionInput {
            opening_cash_paise: 100_000,
        },
    )
    .expect("open shift");

    let catalog = get_menu_catalog_impl(&state.db).expect("catalog");
    let popcorn = catalog
        .products
        .iter()
        .find(|p| p.sku.as_deref() == Some("FC-POPCORN"))
        .expect("popcorn");
    let large = popcorn
        .variants
        .iter()
        .find(|v| v.name == "Large")
        .expect("large");

    // 1. Create mixed Dine-In + Parcel order in WAITING status & verify KOT printing
    let order = create_or_update_order_impl(
        &state.db,
        CreateOrUpdateOrderInput {
            order_id: None,
            order_type: "DINE_IN".into(),
            notes: Some("Extra crispy".into()),
            items: vec![
                CartItemInput {
                    product_id: popcorn.id.clone(),
                    variant_id: Some(large.id.clone()),
                    quantity: 1,
                    addon_ids: vec![],
                    item_discount_paise: 0,
                    notes: Some("No spice".into()),
                },
                CartItemInput {
                    product_id: popcorn.id.clone(),
                    variant_id: Some(large.id.clone()),
                    quantity: 1,
                    addon_ids: vec![],
                    item_discount_paise: 0,
                    notes: Some("[PARCEL] Extra box".into()),
                },
            ],
        },
    )
    .expect("create order");
    assert_eq!(order.order_number, "ORD-S1-000001");
    assert_eq!(order.status, "WAITING");

    let kot = crate::commands::billing::print_kot_impl(
        &state.db,
        &state.printer_out_dir,
        PrintKotInput {
            order_id: order.id.clone(),
            is_reprint: Some(false),
        },
    )
    .expect("print kot");
    assert!(kot.kot_number.starts_with("KOT-S1-"));
    assert!(kot.printed);
    assert!(kot.kot_text_80.contains("KITCHEN ORDER TICKET"));
    assert!(kot.kot_text_80.contains("MIXED (DINE-IN + PARCEL)"));
    assert!(kot.kot_text_80.contains("DINE-IN"));
    assert!(kot.kot_text_80.contains("PARCEL"));
    assert!(!kot.kot_text_80.contains("₹"));
    for line in kot.kot_text_58.lines() {
        assert!(
            line.chars().count() <= 32,
            "58mm KOT line exceeded 32 cols: '{line}'"
        );
    }

    // 2. Manual UPI without external box confirmation MUST fail by default
    let unconfirmed_upi_err = issue_invoice_and_record_payments_impl(
        &state.db,
        &state.sync,
        &state.printer_out_dir,
        IssueInvoiceInput {
            order_id: Some(order.id.clone()),
            order_type: "DINE_IN".into(),
            notes: None,
            supply_type: Some(SupplyType::IntraState),
            bill_discount_type: None,
            bill_discount_value: None,
            bill_discount_reason: None,
            admin_override: None,
            items: vec![CartItemInput {
                product_id: popcorn.id.clone(),
                variant_id: Some(large.id.clone()),
                quantity: 2,
                addon_ids: vec![],
                item_discount_paise: 0,
                notes: None,
            }],
            payments: vec![PaymentInput {
                payment_method: "UPI".into(),
                amount_paise: 50_000,
                tendered_paise: None,
                reference_note: None,
                confirmed_external_upi_box: false,
            }],
            allow_pending_upi: false,
            initial_status: None,
        },
    )
    .unwrap_err();
    assert!(matches!(unconfirmed_upi_err, AppError::Validation(_)));

    // 3. Split Payment: ₹200 Cash (20000) + ₹300 Manual UPI Confirmed (30000) = ₹500 (50000)
    let split_res = issue_invoice_and_record_payments_impl(
        &state.db,
        &state.sync,
        &state.printer_out_dir,
        IssueInvoiceInput {
            order_id: Some(order.id.clone()),
            order_type: "DINE_IN".into(),
            notes: None,
            supply_type: Some(SupplyType::IntraState),
            bill_discount_type: None,
            bill_discount_value: None,
            bill_discount_reason: None,
            admin_override: None,
            items: vec![CartItemInput {
                product_id: popcorn.id.clone(),
                variant_id: Some(large.id.clone()),
                quantity: 2,
                addon_ids: vec![],
                item_discount_paise: 0,
                notes: None,
            }],
            payments: vec![
                PaymentInput {
                    payment_method: "CASH".into(),
                    amount_paise: 20_000,
                    tendered_paise: Some(25_000),
                    reference_note: None,
                    confirmed_external_upi_box: false,
                },
                PaymentInput {
                    payment_method: "UPI".into(),
                    amount_paise: 30_000,
                    tendered_paise: None,
                    reference_note: Some("Box #1 chime verified".into()),
                    confirmed_external_upi_box: true,
                },
            ],
            allow_pending_upi: false,
            initial_status: None,
        },
    )
    .expect("split payment invoice");

    assert_eq!(split_res.invoice.invoice.status, "PAID");
    // Transition PAID -> COMPLETED cleanly
    update_billing_status_impl(
        &state.db,
        &state.sync,
        UpdateBillingStatusInput {
            order_id: None,
            invoice_id: Some(split_res.invoice.invoice.id.clone()),
            status: "COMPLETED".into(),
        },
    )
    .expect("mark completed");
    assert_eq!(
        get_invoice_detail_impl(&state.db, &split_res.invoice.invoice.id)
            .expect("detail")
            .invoice
            .status,
        "COMPLETED"
    );
    assert_eq!(split_res.invoice.invoice.grand_total_paise, 50_000);
    assert_eq!(split_res.invoice.payments.len(), 2);
    assert_eq!(split_res.invoice.payments[0].change_paise, 5_000);
    assert_eq!(
        split_res.invoice.payments[1].manual_confirmation_status,
        "CONFIRMED"
    );

    // Check 58mm & 80mm separate Customer Bill and GST Tax Invoice outputs
    assert!(split_res.bill_text_58.contains("CUSTOMER BILL"));
    assert!(!split_res.bill_text_58.contains("TAX INVOICE"));
    assert!(!split_res.bill_text_58.contains("HSN:"));
    assert!(split_res.bill_text_80.contains("TOTAL (Incl. GST)"));
    assert!(split_res.bill_text_80.contains("IST"));

    assert!(split_res.invoice_text_58.contains("TAX INVOICE"));
    assert!(split_res.invoice_text_58.contains("GST SUMMARY"));
    assert!(split_res.invoice_text_58.contains("HSN:"));
    assert!(split_res.invoice_text_80.contains("IST"));

    assert!(split_res.receipt_text_58.contains("S1/2627/000001"));
    assert!(split_res.receipt_text_58.contains("UPI (Box Confirmed)"));
    assert!(split_res.receipt_text_58.contains("33AABCB1234F1Z5"));
    assert!(split_res.receipt_text_80.contains("GRAND TOTAL:"));
    for line in split_res
        .receipt_text_58
        .lines()
        .chain(split_res.bill_text_58.lines())
    {
        assert!(
            line.chars().count() <= 32,
            "58mm receipt/bill line exceeded 32 cols: '{line}'"
        );
    }
    for line in split_res
        .receipt_text_80
        .lines()
        .chain(split_res.bill_text_80.lines())
    {
        assert!(
            line.chars().count() <= 48,
            "80mm receipt/bill line exceeded 48 cols: '{line}'"
        );
    }

    // Check ESC/POS dispatch file output
    let print_files: Vec<_> = fs::read_dir(&state.printer_out_dir)
        .expect("read print dir")
        .collect();
    assert!(!print_files.is_empty());

    // 4. Pending UPI MUST NOT be counted as PAID or in UPI collections
    let pending_inv = issue_invoice_and_record_payments_impl(
        &state.db,
        &state.sync,
        &state.printer_out_dir,
        IssueInvoiceInput {
            order_id: None,
            order_type: "TAKEAWAY".into(),
            notes: None,
            supply_type: Some(SupplyType::IntraState),
            bill_discount_type: None,
            bill_discount_value: None,
            bill_discount_reason: None,
            admin_override: None,
            items: vec![CartItemInput {
                product_id: popcorn.id.clone(),
                variant_id: Some(large.id.clone()),
                quantity: 1,
                addon_ids: vec![],
                item_discount_paise: 0,
                notes: None,
            }],
            payments: vec![PaymentInput {
                payment_method: "UPI".into(),
                amount_paise: 25_000,
                tendered_paise: None,
                reference_note: None,
                confirmed_external_upi_box: false,
            }],
            allow_pending_upi: true,
            initial_status: None,
        },
    )
    .expect("pending upi invoice");

    assert_eq!(pending_inv.invoice.invoice.status, "WAITING");
    assert_eq!(
        pending_inv.invoice.payments[0].manual_confirmation_status,
        "PENDING"
    );

    let preview_before = get_closing_preview_impl(&state.db).expect("closing preview");
    assert_eq!(preview_before.cash_collections_paise, 20_000);
    assert_eq!(preview_before.upi_collections_paise, 30_000); // pending 25000 NOT counted!
    assert_eq!(preview_before.split_payments_count, 1);

    // Confirm pending UPI -> now PAID and included in UPI collections
    let confirmed_inv = confirm_pending_upi_payment_impl(
        &state.db,
        &state.sync,
        &pending_inv.invoice.payments[0].id,
        true,
        Some("Soundbox confirmed".into()),
    )
    .expect("confirm upi");
    assert_eq!(confirmed_inv.invoice.status, "PAID");

    let preview_after = get_closing_preview_impl(&state.db).expect("closing preview 2");
    assert_eq!(preview_after.upi_collections_paise, 55_000);
    assert_eq!(preview_after.expected_cash_paise, 120_000);

    // 5. Reprint Customer Bill & Tax Invoice log RECEIPT_REPRINT to audit_logs & sync_events
    let reprint_bill = reprint_receipt_impl(
        &state.db,
        &state.sync,
        &state.printer_out_dir,
        ReprintReceiptInput {
            invoice_id: split_res.invoice.invoice.id.clone(),
            width_mm: Some(58),
            doc_type: Some("BILL".into()),
        },
    )
    .expect("reprint bill");
    assert!(reprint_bill.printed);
    assert!(reprint_bill.receipt_text.contains("CUSTOMER BILL"));
    assert!(reprint_bill.receipt_text.contains("DUPLICATE COPY"));

    let reprint = reprint_receipt_impl(
        &state.db,
        &state.sync,
        &state.printer_out_dir,
        ReprintReceiptInput {
            invoice_id: split_res.invoice.invoice.id.clone(),
            width_mm: Some(58),
            doc_type: Some("INVOICE".into()),
        },
    )
    .expect("reprint invoice");
    assert!(reprint.printed);
    assert!(reprint.receipt_text.contains("TAX INVOICE"));
    assert!(reprint.receipt_text.contains("REPRINT"));

    let reprint_audits: i64 = state
        .db
        .with_conn(|conn| {
            Ok(conn.query_row(
                "SELECT COUNT(*) FROM audit_logs WHERE action = 'RECEIPT_REPRINT'",
                [],
                |r| r.get(0),
            )?)
        })
        .expect("reprint audits");
    assert_eq!(reprint_audits, 2);

    // 6. ESC/POS bytes verification (starts with ESC @ [0x1B, 0x40])
    let rdata = state
        .db
        .with_conn(|conn| {
            crate::commands::billing::build_receipt_data_in_conn(conn, &split_res.invoice, false)
        })
        .expect("receipt data");
    let job58 = generate_receipt(&rdata, PaperWidth::Mm58);
    assert_eq!(&job58.escpos_bytes[..2], &[0x1B, 0x40]);
    let disp = dispatch_print_job(
        PrinterMode::Preview,
        "",
        &state.printer_out_dir,
        "preview_test",
        &job58,
    )
    .expect("dispatch preview");
    assert!(!disp.printed);
}

#[test]
fn test_offline_7_day_burst_crash_recovery_backup_and_restore() {
    let temp = TempDirGuard::new("bangin_offline_backup");
    let state = setup_test_state(&temp);
    let db_path = temp.path().join("pos.sqlite");

    let catalog = get_menu_catalog_impl(&state.db).expect("catalog");
    let mojito = catalog
        .products
        .iter()
        .find(|p| p.sku.as_deref() == Some("MOJ-BLUE-LAGOON"))
        .expect("mojito");

    // 1. Simulate 7-day offline billing burst (25 invoices offline without sync server)
    for idx in 0..25 {
        let res = issue_invoice_and_record_payments_impl(
            &state.db,
            &state.sync,
            &state.printer_out_dir,
            IssueInvoiceInput {
                order_id: None,
                order_type: if idx % 2 == 0 {
                    "DINE_IN".into()
                } else {
                    "PARCEL".into()
                },
                notes: None,
                supply_type: Some(SupplyType::IntraState),
                bill_discount_type: None,
                bill_discount_value: None,
                bill_discount_reason: None,
                admin_override: None,
                items: vec![CartItemInput {
                    product_id: mojito.id.clone(),
                    variant_id: None,
                    quantity: 1,
                    addon_ids: vec![],
                    item_discount_paise: 0,
                    notes: None,
                }],
                payments: vec![PaymentInput {
                    payment_method: if idx % 3 == 0 {
                        "UPI".into()
                    } else {
                        "CASH".into()
                    },
                    amount_paise: 8_000,
                    tendered_paise: Some(8_000),
                    reference_note: None,
                    confirmed_external_upi_box: true,
                }],
                allow_pending_upi: false,
                initial_status: None,
            },
        )
        .expect("offline burst invoice");
        assert_eq!(res.invoice.invoice.status, "PAID");
    }

    let status_before = state.sync.get_sync_status().expect("sync status");
    assert!(status_before.pending_count >= 25);

    // Verify monotonic sequence numbers & SHA-256 checksums
    state
        .db
        .with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT sequence_no, payload_json, payload_sha256 FROM sync_events ORDER BY sequence_no ASC",
            )?;
            let mut prev_seq = 0;
            for row in stmt.query_map([], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                ))
            })? {
                let (seq, payload_json, sha) = row?;
                assert!(seq > prev_seq);
                prev_seq = seq;
                let parsed: serde_json::Value = serde_json::from_str(&payload_json).unwrap();
                assert_eq!(sha256_hex(canonical_json(&parsed).as_bytes()), sha);
            }
            Ok(())
        })
        .expect("sequence & checksums");

    // 2. Create verified backup (VACUUM INTO + SHA-256 + PRAGMA integrity_check)
    let backup_rec =
        create_verified_backup(&state.db, &state.backup_dir, 5).expect("create verified backup");
    assert!(backup_rec.verified_ok);
    assert!(PathBuf::from(&backup_rec.file_path).exists());

    // 3. Simulate crash mid-sync: mark 5 events IN_FLIGHT, add another post-backup invoice
    state
        .db
        .with_immediate_tx(|tx| {
            tx.execute(
                "UPDATE sync_events SET status = 'IN_FLIGHT' WHERE sequence_no <= 5",
                [],
            )?;
            Ok(())
        })
        .expect("simulate in-flight");

    issue_invoice_and_record_payments_impl(
        &state.db,
        &state.sync,
        &state.printer_out_dir,
        IssueInvoiceInput {
            order_id: None,
            order_type: "TAKEAWAY".into(),
            notes: None,
            supply_type: None,
            bill_discount_type: None,
            bill_discount_value: None,
            bill_discount_reason: None,
            admin_override: None,
            items: vec![CartItemInput {
                product_id: mojito.id.clone(),
                variant_id: None,
                quantity: 1,
                addon_ids: vec![],
                item_discount_paise: 0,
                notes: None,
            }],
            payments: vec![PaymentInput {
                payment_method: "CASH".into(),
                amount_paise: 8_000,
                tendered_paise: Some(8_000),
                reference_note: None,
                confirmed_external_upi_box: false,
            }],
            allow_pending_upi: false,
            initial_status: None,
        },
    )
    .expect("post-backup invoice #26");

    assert_eq!(
        list_invoices_impl(&state.db, None, None)
            .expect("list 26")
            .len(),
        26
    );

    // Reopen DbManager -> startup recovery MUST reset IN_FLIGHT back to PENDING
    drop(state);
    let reopened = DbManager::open(db_path.clone()).expect("reopen db");
    let in_flight_after_recovery: i64 = reopened
        .with_conn(|conn| {
            Ok(conn.query_row(
                "SELECT COUNT(*) FROM sync_events WHERE status = 'IN_FLIGHT'",
                [],
                |r| r.get(0),
            )?)
        })
        .expect("count in_flight");
    assert_eq!(in_flight_after_recovery, 0);

    // 4. Verify SHA-256 mismatch aborts tampered restore
    let bad_restore = restore_from_backup(
        PathBuf::from(&backup_rec.file_path).as_path(),
        "0000000000000000000000000000000000000000000000000000000000000000",
        &db_path,
    );
    assert!(matches!(bad_restore.unwrap_err(), AppError::Backup(_)));

    // 5. Restore into active DB from verified backup -> restores exact 25 invoices!
    restore_into_active_db(
        &reopened,
        PathBuf::from(&backup_rec.file_path).as_path(),
        &backup_rec.sha256,
        None,
        "ADMIN",
    )
    .expect("restore active db");

    let count_restored: i64 = reopened
        .with_conn(|conn| Ok(conn.query_row("SELECT COUNT(*) FROM invoices", [], |r| r.get(0))?))
        .expect("count restored invoices");
    assert_eq!(count_restored, 25);
}

#[test]
fn test_menu_sync_update_preserves_historical_invoice_snapshot_prices() {
    let temp = TempDirGuard::new("bangin_menu_sync");
    let state = setup_test_state(&temp);

    let catalog_v1 = get_menu_catalog_impl(&state.db).expect("catalog v1");
    let popcorn = catalog_v1
        .products
        .iter()
        .find(|p| p.sku.as_deref() == Some("FC-POPCORN"))
        .expect("popcorn");
    let large = popcorn
        .variants
        .iter()
        .find(|v| v.name == "Large")
        .expect("large");

    // 1. Issue invoice at old price ₹250 (25000 paise)
    let inv = issue_invoice_and_record_payments_impl(
        &state.db,
        &state.sync,
        &state.printer_out_dir,
        IssueInvoiceInput {
            order_id: None,
            order_type: "TAKEAWAY".into(),
            notes: None,
            supply_type: Some(SupplyType::IntraState),
            bill_discount_type: None,
            bill_discount_value: None,
            bill_discount_reason: None,
            admin_override: None,
            items: vec![CartItemInput {
                product_id: popcorn.id.clone(),
                variant_id: Some(large.id.clone()),
                quantity: 2,
                addon_ids: vec![],
                item_discount_paise: 0,
                notes: None,
            }],
            payments: vec![PaymentInput {
                payment_method: "CASH".into(),
                amount_paise: 50_000,
                tendered_paise: Some(50_000),
                reference_note: None,
                confirmed_external_upi_box: false,
            }],
            allow_pending_upi: false,
            initial_status: None,
        },
    )
    .expect("invoice at 25000");

    // 2. Apply pulled menu update (v5) raising Large price to ₹290 (29000) & deactivating cashier1
    let mut updated_menu = SyncMenuPayload {
        menu_version: 5,
        checksum_sha256: String::new(),
        branch: SyncBranchDto {
            id: catalog_v1.branch.id.clone(),
            brand_name: "Bangin'".into(),
            branch_code: "S".into(),
            name: "Main Shop".into(),
            address: "123 Crispy Street, Chennai".into(),
            phone: "95851 95800".into(),
            state_code: "33".into(),
            gstin: Some("33AABCB1234F1Z5".into()),
            receipt_header: Some("Fresh & Crispy".into()),
            receipt_footer: Some("Thank you!".into()),
        },
        tax_categories: catalog_v1.tax_categories.clone(),
        categories: catalog_v1.categories.clone(),
        products: vec![SyncProductDto {
            id: popcorn.id.clone(),
            category_id: popcorn.category_id.clone(),
            sku: popcorn.sku.clone(),
            name: popcorn.name.clone(),
            description: popcorn.description.clone(),
            image_url: None,
            base_price_paise: 18_000,
            tax_category_id: popcorn.tax_category_id.clone(),
            hsn_sac_code: popcorn.hsn_sac_code.clone(),
            food_type: popcorn.food_type.clone(),
            is_available: true,
            is_active: true,
            is_combo: false,
            variants: vec![SyncVariantDto {
                id: large.id.clone(),
                name: "Large".into(),
                price_paise: 29_000,
                sku_suffix: Some("L".into()),
                is_default: false,
                is_active: true,
            }],
            addon_ids: vec![],
        }],
        addons: vec![],
        combos: vec![],
    };

    let body_json = json!({
        "menuVersion": updated_menu.menu_version,
        "branch": updated_menu.branch,
        "taxCategories": updated_menu.tax_categories,
        "categories": updated_menu.categories,
        "products": updated_menu.products,
        "addons": updated_menu.addons,
        "combos": updated_menu.combos,
    });
    updated_menu.checksum_sha256 = sha256_hex(canonical_json(&body_json).as_bytes());

    let cashier_id: String = state
        .db
        .with_conn(|conn| {
            Ok(conn.query_row(
                "SELECT id FROM users WHERE username = 'cashier1'",
                [],
                |r| r.get(0),
            )?)
        })
        .expect("cashier id");

    let pull = SyncPullResponse {
        server_time: Utc::now().to_rfc3339(),
        latest_menu_version: 5,
        menu: Some(updated_menu),
        users: vec![SyncPullUserRecord {
            id: cashier_id.clone(),
            branch_id: catalog_v1.branch.id.clone(),
            username: "cashier1".into(),
            full_name: "Ravi Kumar".into(),
            role: "CASHIER".into(),
            permissions: CASHIER_PERMISSIONS.iter().map(|s| (*s).to_string()).collect(),
            offline_password_hash: hash_password("CashierPass@123").unwrap(),
            max_discount_bps: 0,
            is_active: false,
            updated_at: Utc::now().to_rfc3339(),
        }],
        pending_commands: vec![SyncRemoteCommandDto {
            id: Uuid::now_v7().to_string(),
            command_type: "PRICE_SYNC".into(),
            payload: json!({ "menuVersion": 5 }),
            issued_at: Utc::now().to_rfc3339(),
        }],
        latest_app_update: None,
        device_status: "ACTIVE".into(),
    };

    let (applied_ver, cmd_results) = apply_pull_response(&state.db, &pull).expect("apply pull");
    assert_eq!(applied_ver, 5);
    assert_eq!(cmd_results[0].status, "ACKNOWLEDGED");

    // 3. New cart preview reflects new ₹290 price
    let new_preview = state
        .db
        .with_conn(|conn| {
            preview_cart_in_conn(
                conn,
                &CalculateCartPreviewInput {
                    supply_type: Some(SupplyType::IntraState),
                    bill_discount_type: None,
                    bill_discount_value: None,
                    items: vec![CartItemInput {
                        product_id: popcorn.id.clone(),
                        variant_id: Some(large.id.clone()),
                        quantity: 2,
                        addon_ids: vec![],
                        item_discount_paise: 0,
                        notes: None,
                    }],
                },
            )
        })
        .expect("new preview");
    assert_eq!(new_preview.grand_total_paise, 58_000);

    // 4. Historical invoice snapshot MUST remain unchanged at ₹250 x 2 = ₹500!
    let historical = get_invoice_detail_impl(&state.db, &inv.invoice.invoice.id)
        .expect("historical invoice");
    assert_eq!(historical.invoice.grand_total_paise, 50_000);
    assert_eq!(historical.items[0].unit_price_paise, 25_000);

    // 5. Deactivated user is blocked from offline login
    let deactivated_err = auth::login(&state.db, "cashier1", "CashierPass@123").unwrap_err();
    assert!(matches!(deactivated_err, AppError::Unauthorized(_)));

    // 6. Export menu JSON check
    let exported = export_local_menu_json_impl(&state.db).expect("export menu");
    assert!(exported.contains("\"menuVersion\": 5"));
    assert_eq!(
        get_device_config_impl(&state.db)
            .expect("config")
            .printer_width_mm,
        80
    );
    let _ = ADMIN_PERMISSIONS;
    let _ = SyncCategoryDto {
        id: "".into(),
        parent_id: None,
        name: "".into(),
        display_order: 0,
        is_active: true,
    };
}

#[tokio::test]
async fn test_http_enrollment_and_sync_push_pull_ack_with_backoff() {
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex,
    };
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    let temp = TempDirGuard::new("bangin_http_sync");
    let state = setup_test_state(&temp);

    let catalog = get_menu_catalog_impl(&state.db).expect("catalog");
    let mojito = catalog
        .products
        .iter()
        .find(|p| p.sku.as_deref() == Some("MOJ-BLUE-LAGOON"))
        .expect("mojito");

    // Create 3 sync events locally before enrollment/sync
    for _ in 0..2 {
        issue_invoice_and_record_payments_impl(
            &state.db,
            &state.sync,
            &state.printer_out_dir,
            IssueInvoiceInput {
                order_id: None,
                order_type: "TAKEAWAY".into(),
                notes: None,
                supply_type: Some(SupplyType::IntraState),
                bill_discount_type: None,
                bill_discount_value: None,
                bill_discount_reason: None,
                admin_override: None,
                items: vec![CartItemInput {
                    product_id: mojito.id.clone(),
                    variant_id: None,
                    quantity: 1,
                    addon_ids: vec![],
                    item_discount_paise: 0,
                    notes: None,
                }],
                payments: vec![PaymentInput {
                    payment_method: "CASH".into(),
                    amount_paise: 8_000,
                    tendered_paise: Some(8_000),
                    reference_note: None,
                    confirmed_external_upi_box: false,
                }],
                allow_pending_upi: false,
                initial_status: None,
            },
        )
        .expect("local invoice");
    }

    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind mock");
    let addr = listener.local_addr().unwrap();
    let api_base = format!("http://{addr}/api/v1");

    let dev_id = Uuid::now_v7().to_string();
    let dev_token = "secret_device_token_abc123";
    let branch_id = catalog.branch.id.clone();
    let push_calls = Arc::new(AtomicUsize::new(0));
    let ack_received = Arc::new(Mutex::new(None::<serde_json::Value>));

    let dev_id_srv = dev_id.clone();
    let branch_id_srv = branch_id.clone();
    let push_calls_srv = push_calls.clone();
    let ack_received_srv = ack_received.clone();

    let server_handle = tokio::spawn(async move {
        for _ in 0..8 {
            let Ok((mut stream, _)) = listener.accept().await else {
                break;
            };
            let mut buf = vec![0u8; 65536];
            let n = stream.read(&mut buf).await.unwrap_or(0);
            if n == 0 {
                continue;
            }
            let req_str = String::from_utf8_lossy(&buf[..n]).to_string();
            let first_line = req_str.lines().next().unwrap_or("");
            let body_str = req_str.split("\r\n\r\n").nth(1).unwrap_or("");

            let (status, resp_json) = if first_line.starts_with("POST /api/v1/devices/enroll") {
                (
                    "201 Created",
                    json!({
                        "deviceId": dev_id_srv,
                        "branchId": branch_id_srv,
                        "deviceCode": "1",
                        "deviceName": "Counter POS 1",
                        "deviceToken": dev_token
                    }),
                )
            } else if first_line.starts_with("POST /api/v1/sync/push") {
                assert!(req_str.to_ascii_lowercase().contains(&format!("x-device-token: {dev_token}")));
                let call_idx = push_calls_srv.fetch_add(1, Ordering::SeqCst);
                if call_idx == 0 {
                    // First call simulates transient 503 outage to test backoff!
                    ("503 Service Unavailable", json!({ "message": "Temporary outage" }))
                } else {
                    let parsed: serde_json::Value = serde_json::from_str(body_str).unwrap();
                    let evts = parsed["events"].as_array().unwrap();
                    let mut results = Vec::new();
                    for (i, evt) in evts.iter().enumerate() {
                        let ack_status = if i == 0 {
                            "ACCEPTED"
                        } else if i == 1 {
                            "DUPLICATE_IGNORED"
                        } else if i == evts.len() - 1 {
                            "REJECTED_PERMANENT"
                        } else {
                            "ACCEPTED"
                        };
                        results.push(json!({
                            "eventId": evt["id"],
                            "idempotencyKey": evt["idempotencyKey"],
                            "ackStatus": ack_status,
                            "errorCode": if ack_status == "REJECTED_PERMANENT" { serde_json::Value::String("TEST_REJECT".into()) } else { serde_json::Value::Null },
                            "errorMessage": if ack_status == "REJECTED_PERMANENT" { serde_json::Value::String("Simulated poison event".into()) } else { serde_json::Value::Null }
                        }));
                    }
                    (
                        "200 OK",
                        json!({
                            "batchAckId": Uuid::now_v7().to_string(),
                            "serverReceivedAt": Utc::now().to_rfc3339(),
                            "results": results
                        }),
                    )
                }
            } else if first_line.starts_with("GET /api/v1/sync/pull") {
                (
                    "200 OK",
                    json!({
                        "serverTime": Utc::now().to_rfc3339(),
                        "latestMenuVersion": 1,
                        "menu": null,
                        "users": [],
                        "pendingCommands": [{
                            "id": "cmd-1",
                            "commandType": "MENU_SYNC",
                            "payload": {},
                            "issuedAt": Utc::now().to_rfc3339()
                        }],
                        "latestAppUpdate": null,
                        "deviceStatus": "ACTIVE"
                    }),
                )
            } else if first_line.starts_with("POST /api/v1/sync/ack") {
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(body_str) {
                    *ack_received_srv.lock().unwrap() = Some(val);
                }
                ("200 OK", json!({ "ok": true }))
            } else {
                ("404 Not Found", json!({ "error": "not found" }))
            };

            let body_bytes = resp_json.to_string();
            let http_resp = format!(
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body_bytes}",
                body_bytes.len()
            );
            let _ = stream.write_all(http_resp.as_bytes()).await;
        }
    });

    // 1. Enroll device (first sync inside enroll_device hits 503 on push -> tests backoff!)
    let cfg = enroll_device_impl(
        &state.db,
        &state.sync,
        EnrollDeviceInput {
            api_base_url: api_base.clone(),
            enrollment_code: "ABCD-1234".into(),
            device_name: Some("Counter POS 1".into()),
        },
    )
    .await
    .expect("enroll device");
    assert!(cfg.is_enrolled);
    assert_eq!(cfg.device_id, dev_id);

    // Ensure token is NOT stored in plaintext in local_config
    let stored_tok = state
        .db
        .with_conn(|conn| get_config(conn, "device_token_encrypted"))
        .expect("read config")
        .expect("token stored");
    assert!(!stored_tok.contains(dev_token));

    // Backoff should have set retry_count = 1 & next_retry_at after 503
    let retry_1_count: i64 = state
        .db
        .with_conn(|conn| {
            Ok(conn.query_row(
                "SELECT COUNT(*) FROM sync_events WHERE status = 'PENDING' AND retry_count = 1 AND next_retry_at IS NOT NULL",
                [],
                |r| r.get(0),
            )?)
        })
        .expect("backoff check");
    assert!(retry_1_count >= 1);

    // Clear next_retry_at to simulate backoff timer elapsing, then run sync_once -> succeeds!
    state
        .db
        .with_immediate_tx(|tx| {
            tx.execute("UPDATE sync_events SET next_retry_at = NULL", [])?;
            Ok(())
        })
        .expect("clear backoff");

    let sync_status = state.sync.sync_once().await.expect("second sync");
    assert!(sync_status.is_online);
    assert_eq!(sync_status.pending_count, 0);
    assert_eq!(sync_status.failed_count, 1);
    assert_eq!(sync_status.failures.len(), 1);
    assert_eq!(sync_status.failures[0].error_code, "TEST_REJECT");

    let ack_val = ack_received.lock().unwrap().clone().expect("ack sent");
    assert_eq!(ack_val["commandResults"][0]["commandId"], "cmd-1");
    assert_eq!(ack_val["commandResults"][0]["status"], "ACKNOWLEDGED");

    server_handle.abort();
}

#[tokio::test]
async fn test_app_updater_semver_url_and_sha256_verification() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    assert!(crate::updater::is_newer_version("1.0.0", "1.0.1"));
    assert!(crate::updater::is_newer_version("1.2.0", "1.10.0"));
    assert!(crate::updater::is_newer_version("1.0.0", "v2.0.0"));
    assert!(!crate::updater::is_newer_version("1.0.0", "1.0.0"));
    assert!(!crate::updater::is_newer_version("1.2.0", "1.1.9"));

    assert!(crate::updater::validate_update_url("https://example.com/setup.exe").is_ok());
    assert!(crate::updater::validate_update_url("http://127.0.0.1:8080/setup.exe").is_ok());
    assert!(crate::updater::validate_update_url("http://insecure.example.com/setup.exe").is_err());

    let temp = TempDirGuard::new("bangin_updater");
    let state = setup_test_state(&temp);

    let fake_bytes = b"MZ-bangin-fake-installer-payload-v1.0.1".to_vec();
    let valid_sha = sha256_hex(&fake_bytes);
    let bad_sha = "0".repeat(64);

    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind update mock");
    let addr = listener.local_addr().unwrap();
    let api_base = format!("http://{addr}/api/v1");
    let dl_url = format!("http://{addr}/downloads/BanginPOS_1.0.1.exe");

    state
        .db
        .with_immediate_tx(|tx| {
            crate::db::set_config(tx, "api_base_url", &api_base)?;
            Ok(())
        })
        .unwrap();

    let payload_for_srv = fake_bytes.clone();
    let dl_url_srv = dl_url.clone();
    let valid_sha_srv = valid_sha.clone();
    let srv = tokio::spawn(async move {
        for _ in 0..4 {
            let Ok((mut stream, _)) = listener.accept().await else {
                break;
            };
            let mut buf = vec![0u8; 4096];
            let n = stream.read(&mut buf).await.unwrap_or(0);
            if n == 0 {
                continue;
            }
            let req = String::from_utf8_lossy(&buf[..n]);
            let first_line = req.lines().next().unwrap_or("");
            if first_line.starts_with("GET /api/v1/updates/latest") {
                let body = json!({
                    "version": "1.0.1",
                    "downloadUrl": dl_url_srv,
                    "sha256": valid_sha_srv,
                    "signature": "sig-demo",
                    "releaseNotes": "Demo auto-update",
                    "isMandatory": false
                })
                .to_string();
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes()).await;
            } else {
                let header = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    payload_for_srv.len()
                );
                let _ = stream.write_all(header.as_bytes()).await;
                let _ = stream.write_all(&payload_for_srv).await;
            }
        }
    });

    let info = crate::updater::check_for_app_update(&state.db)
        .await
        .expect("check update");
    assert!(info.update_available);
    assert_eq!(info.latest_version.as_deref(), Some("1.0.1"));

    // Verify SHA-256 mismatch rejects and deletes installer
    state
        .db
        .with_immediate_tx(|tx| {
            crate::db::set_config(
                tx,
                "latest_app_update_json",
                &json!({
                    "version": "1.0.1",
                    "downloadUrl": dl_url,
                    "sha256": bad_sha,
                    "signature": "sig-demo",
                    "releaseNotes": "Tampered",
                    "isMandatory": false
                })
                .to_string(),
            )?;
            Ok(())
        })
        .unwrap();
    let bad_err =
        crate::updater::download_and_install_update(&state.db, &state.updates_dir, false)
            .await
            .unwrap_err();
    assert!(matches!(bad_err, AppError::Validation(_)));
    assert!(!state.updates_dir.join("BanginPOS_1.0.1.exe").exists());

    // Restore valid SHA-256 -> succeeds without launching
    state
        .db
        .with_immediate_tx(|tx| {
            crate::db::set_config(
                tx,
                "latest_app_update_json",
                &json!({
                    "version": "1.0.1",
                    "downloadUrl": dl_url,
                    "sha256": valid_sha,
                    "signature": "sig-demo",
                    "releaseNotes": "Clean release",
                    "isMandatory": false
                })
                .to_string(),
            )?;
            Ok(())
        })
        .unwrap();
    let ok = crate::updater::download_and_install_update(&state.db, &state.updates_dir, false)
        .await
        .expect("valid update download");
    assert!(ok.ok);
    assert!(!ok.launched);
    assert!(PathBuf::from(&ok.installer_path).exists());

    srv.abort();
}
