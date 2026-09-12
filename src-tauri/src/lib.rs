use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf, sync::Mutex};
use tauri::Manager;
use zeroize::Zeroize;

struct AppLock(Mutex<bool>);

#[derive(Serialize, Deserialize)]
struct PasswordConfig {
    version: u8,
    hash: String,
}

fn data_directory() -> Result<PathBuf, String> {
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let project = manifest
        .parent()
        .ok_or_else(|| "Could not resolve the Qian project folder.".to_string())?;
    let data = project.join("data");
    fs::create_dir_all(&data)
        .map_err(|error| format!("Could not create the data folder: {error}"))?;
    Ok(data)
}

#[tauri::command]
fn database_url(state: tauri::State<AppLock>) -> Result<String, String> {
    require_unlocked(state)?;
    let data = data_directory()?;
    let path = data.join("qian.db");
    let legacy_path = data.join("qianlai.db");
    if !path.exists() && legacy_path.exists() {
        fs::rename(&legacy_path, &path)
            .map_err(|error| format!("Could not rename the existing database: {error}"))?;
        for suffix in ["-wal", "-shm"] {
            let legacy_sidecar = data.join(format!("qianlai.db{suffix}"));
            if legacy_sidecar.exists() {
                fs::rename(&legacy_sidecar, data.join(format!("qian.db{suffix}"))).map_err(
                    |error| format!("Could not rename the existing database sidecar: {error}"),
                )?;
            }
        }
    }
    Ok(format!(
        "sqlite:{}",
        path.to_string_lossy().replace('\\', "/")
    ))
}

fn password_path() -> Result<PathBuf, String> {
    Ok(data_directory()?.join("auth.json"))
}

fn read_password_config() -> Result<Option<PasswordConfig>, String> {
    let path = password_path()?;
    if !path.exists() {
        return Ok(None);
    }
    let contents = fs::read_to_string(path)
        .map_err(|error| format!("Could not read password configuration: {error}"))?;
    serde_json::from_str(&contents)
        .map(Some)
        .map_err(|_| "Password configuration is invalid. Qian will not erase or bypass it.".into())
}

fn verify_password(password: &str, config: &PasswordConfig) -> Result<bool, String> {
    let parsed = PasswordHash::new(&config.hash).map_err(|_| {
        "Password configuration is invalid. Qian will not erase or bypass it.".to_string()
    })?;
    Ok(Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok())
}

fn write_password(mut password: String) -> Result<(), String> {
    if password.is_empty() {
        password.zeroize();
        return Err("Password cannot be empty.".into());
    }
    let mut salt_bytes = [0u8; 16];
    OsRng.fill_bytes(&mut salt_bytes);
    let salt = SaltString::encode_b64(&salt_bytes)
        .map_err(|_| "Could not create a password salt.".to_string())?;
    salt_bytes.zeroize();
    let hash = Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map_err(|_| "Could not hash the password.".to_string())?
        .to_string();
    password.zeroize();
    let path = password_path()?;
    let payload = serde_json::to_vec_pretty(&PasswordConfig { version: 1, hash })
        .map_err(|error| format!("Could not prepare password configuration: {error}"))?;
    let temporary = path.with_extension("json.tmp");
    fs::write(&temporary, payload)
        .map_err(|error| format!("Could not prepare password configuration: {error}"))?;
    fs::rename(&temporary, &path)
        .map_err(|error| format!("Could not save password configuration: {error}"))
}

#[tauri::command]
fn password_status() -> Result<bool, String> {
    Ok(read_password_config()?.is_some())
}

#[tauri::command]
fn setup_password(password: String, state: tauri::State<AppLock>) -> Result<(), String> {
    if read_password_config()?.is_some() {
        return Err("A password is already configured.".into());
    }
    write_password(password)?;
    *state.0.lock().map_err(|_| "App lock is unavailable.")? = true;
    Ok(())
}

#[tauri::command]
fn unlock_app(mut password: String, state: tauri::State<AppLock>) -> Result<(), String> {
    let config = read_password_config()?.ok_or_else(|| "Create a password first.".to_string())?;
    let valid = verify_password(&password, &config)?;
    password.zeroize();
    if !valid {
        return Err("Incorrect password.".into());
    }
    *state.0.lock().map_err(|_| "App lock is unavailable.")? = true;
    Ok(())
}

#[tauri::command]
fn continue_without_password(state: tauri::State<AppLock>) -> Result<(), String> {
    if read_password_config()?.is_some() {
        return Err("Enter your password to unlock Qian.".into());
    }
    *state.0.lock().map_err(|_| "App lock is unavailable.")? = true;
    Ok(())
}

#[tauri::command]
fn lock_app(state: tauri::State<AppLock>) -> Result<(), String> {
    *state.0.lock().map_err(|_| "App lock is unavailable.")? = false;
    Ok(())
}

#[tauri::command]
fn require_unlocked(state: tauri::State<AppLock>) -> Result<(), String> {
    if *state.0.lock().map_err(|_| "App lock is unavailable.")? {
        Ok(())
    } else {
        Err("Qian is locked.".into())
    }
}

#[tauri::command]
fn change_password(
    mut current_password: String,
    new_password: String,
    state: tauri::State<AppLock>,
) -> Result<(), String> {
    require_unlocked(state.clone())?;
    let config = read_password_config()?.ok_or_else(|| "No password is configured.".to_string())?;
    let valid = verify_password(&current_password, &config)?;
    current_password.zeroize();
    if !valid {
        return Err("Current password is incorrect.".into());
    }
    write_password(new_password)
}

#[tauri::command]
fn write_backup(path: String, content: String, state: tauri::State<AppLock>) -> Result<(), String> {
    require_unlocked(state)?;
    let target = PathBuf::from(path);
    if target.extension().and_then(|value| value.to_str()) != Some("json") {
        return Err("Backups must use the .json file extension.".into());
    }
    fs::write(target, content).map_err(|error| format!("Could not save the backup: {error}"))
}

#[tauri::command]
fn remove_app_password(mut password: String, state: tauri::State<AppLock>) -> Result<(), String> {
    require_unlocked(state.clone())?;
    let config = read_password_config()?.ok_or_else(|| "No password is configured.".to_string())?;
    let valid = verify_password(&password, &config)?;
    password.zeroize();
    if !valid {
        return Err("Incorrect password.".into());
    }
    fs::remove_file(password_path()?)
        .map_err(|error| format!("Could not reset the app password: {error}"))?;
    *state.0.lock().map_err(|_| "App lock is unavailable.")? = false;
    Ok(())
}

#[tauri::command]
fn adopt_backup_password(
    password: Option<String>,
    state: tauri::State<AppLock>,
) -> Result<(), String> {
    require_unlocked(state)?;
    if let Some(password) = password {
        write_password(password)
    } else {
        let path = password_path()?;
        if path.exists() {
            fs::remove_file(path)
                .map_err(|error| format!("Could not remove app protection: {error}"))?;
        }
        Ok(())
    }
}

#[tauri::command]
fn read_backup(path: String, state: tauri::State<AppLock>) -> Result<String, String> {
    require_unlocked(state)?;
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
        .manage(AppLock(Mutex::new(false)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_sql::Builder::default().build())
        .setup(|app| {
            let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/icon.ico"))?;
            if let Some(window) = app.get_webview_window("main") {
                window.set_icon(icon)?;
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                if let Ok(mut unlocked) = window.state::<AppLock>().0.lock() {
                    *unlocked = false;
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            database_url,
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
            remove_app_password,
            adopt_backup_password
        ])
        .run(tauri::generate_context!())
        .expect("error while running Qian");
}
