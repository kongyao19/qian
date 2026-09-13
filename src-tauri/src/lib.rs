mod vault;

use std::{
    fs,
    path::PathBuf,
    sync::{Mutex, MutexGuard},
};
use tauri::Manager;
use vault::Vault;
use zeroize::Zeroizing;

struct AppVault(Mutex<Vault>);

fn vault<'a>(state: &'a tauri::State<'_, AppVault>) -> Result<MutexGuard<'a, Vault>, String> {
    state
        .0
        .lock()
        .map_err(|_| "The database is unavailable. Restart Qian.".into())
}

#[tauri::command]
fn password_status(state: tauri::State<AppVault>) -> Result<bool, String> {
    vault(&state)?.password_status()
}

#[tauri::command]
fn setup_password(password: String, state: tauri::State<AppVault>) -> Result<(), String> {
    let password = Zeroizing::new(password);
    let mut data = vault(&state)?;
    if data.password_status()? {
        return Err("A password is already configured.".into());
    }
    data.unlock(None)?;
    data.change_protection(Some(&password))
}

#[tauri::command]
fn unlock_app(password: String, state: tauri::State<AppVault>) -> Result<(), String> {
    let password = Zeroizing::new(password);
    vault(&state)?.unlock(Some(&password))
}

#[tauri::command]
fn continue_without_password(state: tauri::State<AppVault>) -> Result<(), String> {
    vault(&state)?.unlock(None)
}

#[tauri::command]
fn lock_app(state: tauri::State<AppVault>) -> Result<(), String> {
    vault(&state)?.lock();
    Ok(())
}

#[tauri::command]
fn require_unlocked(state: tauri::State<AppVault>) -> Result<(), String> {
    vault(&state)?.require_unlocked()
}

#[tauri::command]
fn change_password(
    current_password: String,
    new_password: String,
    state: tauri::State<AppVault>,
) -> Result<(), String> {
    let current = Zeroizing::new(current_password);
    let next = Zeroizing::new(new_password);
    let mut data = vault(&state)?;
    data.require_unlocked()?;
    data.verify(&current)?;
    data.change_protection(Some(&next))
}

#[tauri::command]
fn remove_app_password(password: String, state: tauri::State<AppVault>) -> Result<(), String> {
    let password = Zeroizing::new(password);
    let mut data = vault(&state)?;
    data.require_unlocked()?;
    data.verify(&password)?;
    data.change_protection(None)?;
    data.lock();
    Ok(())
}

#[tauri::command]
fn database_execute(
    query: String,
    values: Vec<serde_json::Value>,
    state: tauri::State<AppVault>,
) -> Result<(), String> {
    vault(&state)?.execute(&query, values)
}

#[tauri::command]
fn database_select(
    query: String,
    values: Vec<serde_json::Value>,
    state: tauri::State<AppVault>,
) -> Result<Vec<serde_json::Value>, String> {
    vault(&state)?.select(&query, values)
}

#[tauri::command]
fn database_replace(
    payload: String,
    password: Option<String>,
    current_password: String,
    state: tauri::State<AppVault>,
) -> Result<(), String> {
    let password = password.map(Zeroizing::new);
    let payload = Zeroizing::new(payload);
    let current_password = Zeroizing::new(current_password);
    vault(&state)?.replace_authorized(
        &payload,
        password.as_deref().map(String::as_str),
        &current_password,
    )
}

#[tauri::command]
fn finish_data_migration(state: tauri::State<AppVault>) -> Result<(), String> {
    vault(&state)?.finish_migration()
}

#[tauri::command]
fn write_backup(
    path: String,
    content: String,
    state: tauri::State<AppVault>,
) -> Result<(), String> {
    vault(&state)?.require_unlocked()?;
    let target = PathBuf::from(path);
    if target.extension().and_then(|value| value.to_str()) != Some("json") {
        return Err("Backups must use the .json file extension.".into());
    }
    fs::write(target, content).map_err(|error| format!("Could not save the backup: {error}"))
}

#[tauri::command]
fn read_backup(path: String, state: tauri::State<AppVault>) -> Result<String, String> {
    vault(&state)?.require_unlocked()?;
    let target = PathBuf::from(path);
    if target.extension().and_then(|value| value.to_str()) != Some("json") {
        return Err("Backups must use the .json file extension.".into());
    }
    let metadata =
        fs::metadata(&target).map_err(|error| format!("Could not read the backup: {error}"))?;
    if metadata.len() > 25 * 1024 * 1024 {
        return Err("The selected backup is too large.".into());
    }
    fs::read_to_string(target).map_err(|error| format!("Could not read the backup: {error}"))
}

#[tauri::command]
async fn restore_backup_cursor(window: tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let (sender, mut receiver) = tauri::async_runtime::channel(1);
        window
            .run_on_main_thread(move || {
                #[link(name = "user32")]
                extern "system" {
                    fn ShowCursor(show: i32) -> i32;
                }
                // WebView2 can leave the UI thread's visibility count negative after typing.
                // Repair hidden counts only; repeated dialogs must not inflate a visible count.
                for attempt in 0..32 {
                    let count = unsafe { ShowCursor(1) };
                    if attempt == 0 && count > 0 {
                        unsafe { ShowCursor(0) };
                    }
                    if count >= 0 {
                        break;
                    }
                }
                let _ = sender.blocking_send(());
            })
            .map_err(|error| error.to_string())?;
        receiver
            .recv()
            .await
            .ok_or("Could not restore the backup dialog cursor.")?;
    }
    #[cfg(not(target_os = "windows"))]
    let _ = window;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let directory = app.path().app_local_data_dir()?;
            // Development never opens or overwrites the installed app's financial data.
            #[cfg(debug_assertions)]
            let (directory, legacy) = (
                directory.join("development"),
                Some(
                    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                        .parent()
                        .unwrap()
                        .join("data"),
                ),
            );
            #[cfg(not(debug_assertions))]
            let legacy = None;
            let data = Vault::new(directory, legacy).map_err(std::io::Error::other)?;
            app.manage(AppVault(Mutex::new(data)));
            let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/icon.ico"))?;
            if let Some(window) = app.get_webview_window("main") {
                window.set_icon(icon)?;
                // Maximize after Tauri attaches its borderless resize handler.
                window.maximize()?;
                window.show()?;
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                if let Some(data) = window.try_state::<AppVault>() {
                    if let Ok(mut data) = data.0.lock() {
                        data.lock();
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            database_execute,
            database_select,
            database_replace,
            finish_data_migration,
            write_backup,
            read_backup,
            restore_backup_cursor,
            password_status,
            setup_password,
            unlock_app,
            continue_without_password,
            lock_app,
            require_unlocked,
            change_password,
            remove_app_password
        ])
        .run(tauri::generate_context!())
        .expect("error while running Qian");
}
