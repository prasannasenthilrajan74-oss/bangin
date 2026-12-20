use std::path::PathBuf;

use bangin_pos_lib::commands::enroll_device_impl;
use bangin_pos_lib::commands::types::EnrollDeviceInput;
use bangin_pos_lib::db::DbManager;
use bangin_pos_lib::sync::SyncEngine;

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        eprintln!("Usage: enroll_local <api_base_url> <enrollment_code> [device_name]");
        std::process::exit(1);
    }
    let api_base_url = args[1].clone();
    let enrollment_code = args[2].clone();
    let device_name = args.get(3).cloned().or_else(|| Some("Counter POS 1".to_string()));

    let app_data = std::env::var("APPDATA").unwrap_or_else(|_| ".".to_string());
    let data_dir = PathBuf::from(app_data).join("com.bangin.pos");
    std::fs::create_dir_all(&data_dir).expect("create app data dir");
    let db_path = data_dir.join("bangin_pos.sqlite");

    let db = DbManager::open(db_path.clone()).expect("open local POS sqlite");
    let sync = SyncEngine::new(db.clone());
    let cfg = enroll_device_impl(
        &db,
        &sync,
        EnrollDeviceInput {
            api_base_url,
            enrollment_code,
            device_name,
        },
    )
    .await
    .expect("enroll local POS device");

    println!(
        "Enrolled local POS successfully at {:?}: deviceId={}, branchId={}, isEnrolled={}",
        db_path, cfg.device_id, cfg.branch_id, cfg.is_enrolled
    );
}
