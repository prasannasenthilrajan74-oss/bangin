pub mod auth;
pub mod backup;
pub mod commands;
pub mod db;
pub mod domain;
pub mod error;
pub mod printer;
pub mod sync;
pub mod updater;

#[cfg(test)]
mod tests;

use tauri::Manager;

use crate::commands::AppState;
use crate::db::DbManager;
use crate::sync::SyncEngine;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let app_data_dir = app.path().app_data_dir().map_err(|e| {
                Box::new(std::io::Error::new(
                    std::io::ErrorKind::Other,
                    format!("Failed resolving app_data_dir: {e}"),
                )) as Box<dyn std::error::Error>
            })?;
            std::fs::create_dir_all(&app_data_dir)?;

            let db_path = app_data_dir.join("bangin_pos.sqlite");
            let backup_dir = app_data_dir.join("backups");
            let printer_out_dir = app_data_dir.join("prints");
            let updates_dir = app_data_dir.join("updates");
            std::fs::create_dir_all(&backup_dir)?;
            std::fs::create_dir_all(&printer_out_dir)?;
            std::fs::create_dir_all(&updates_dir)?;

            let db = DbManager::open(db_path)
                .map_err(|e| Box::new(e) as Box<dyn std::error::Error>)?;
            let sync = SyncEngine::new(db.clone());
            let sync_bg = sync.clone();

            tauri::async_runtime::spawn(async move {
                let _ = sync_bg.start_sync_worker().await;
            });

            app.manage(AppState {
                db,
                sync,
                backup_dir,
                printer_out_dir,
                updates_dir,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_device_config,
            commands::enroll_device,
            commands::bootstrap_offline_demo_setup,
            commands::update_local_settings,
            commands::login,
            commands::logout,
            commands::get_current_session,
            commands::verify_admin_override,
            commands::get_menu_catalog,
            commands::import_local_menu_json,
            commands::export_local_menu_json,
            commands::open_cash_session,
            commands::get_active_cash_session,
            commands::get_closing_preview,
            commands::submit_daily_closing,
            commands::calculate_cart_preview,
            commands::create_or_update_order,
            commands::cancel_order,
            commands::update_billing_status,
            commands::list_orders,
            commands::print_kot,
            commands::issue_invoice_and_record_payments,
            commands::list_invoices,
            commands::get_invoice_detail,
            commands::reprint_receipt,
            commands::authorized_refund_invoice,
            commands::cancel_invoice,
            commands::list_payments,
            commands::list_audit_logs,
            commands::get_sync_status,
            commands::trigger_sync_now,
            commands::create_backup,
            commands::list_backups,
            commands::restore_backup,
            commands::get_app_update_status,
            commands::check_for_app_update,
            commands::download_and_install_app_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Bangin' POS application");
}
