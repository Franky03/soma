#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tracing_subscriber::EnvFilter;

fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .with_writer(std::io::stderr)
        .init();

    tauri::Builder::default()
        .setup(|_app| {
            tauri::async_runtime::spawn(async {
                let db_path = soma::default_db_path();
                if let Err(err) = soma::start_server("127.0.0.1", 7777, db_path).await {
                    tracing::warn!("embedded soma server stopped or port already in use: {}", err);
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Soma desktop app");
}
