mod schema;
mod vault;

use std::{
    fs,
    io::Read,
    path::PathBuf,
    sync::{Mutex, MutexGuard},
};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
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
fn database_initialize(currencies: String, state: tauri::State<AppVault>) -> Result<bool, String> {
    vault(&state)?.initialize(&currencies)
}

#[tauri::command]
fn database_read(
    dataset: String,
    state: tauri::State<AppVault>,
) -> Result<Vec<serde_json::Value>, String> {
    vault(&state)?.read(&dataset)
}

#[tauri::command]
fn check_export(payload: String, state: tauri::State<AppVault>) -> Result<(), String> {
    vault(&state)?.check_export(&Zeroizing::new(payload))
}

#[tauri::command]
fn database_save(payload: String, state: tauri::State<AppVault>) -> Result<(), String> {
    vault(&state)?.save(&Zeroizing::new(payload))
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

// Includes base64 and authentication overhead for a 128 MiB plaintext backup.
const BACKUP_LIMIT: usize = 171 * 1024 * 1024;

fn backup_path(file: tauri_plugin_dialog::FilePath) -> Result<PathBuf, String> {
    let path = file.into_path().map_err(|_| "Invalid backup path.")?;
    if !path.is_absolute()
        || !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
        || path
            .file_name()
            .is_none_or(|name| name.to_string_lossy().contains(':'))
        || path.symlink_metadata().is_ok_and(|m| !m.is_file())
    {
        return Err("Backups must use the .json file extension.".into());
    }
    Ok(path)
}

// The native dialog owns the path. Never accept a filesystem location over IPC.
#[tauri::command]
async fn write_backup(
    window: tauri::WebviewWindow,
    name: String,
    content: String,
    current_password: String,
    state: tauri::State<'_, AppVault>,
) -> Result<bool, String> {
    let content = Zeroizing::new(content);
    let password = Zeroizing::new(current_password);
    vault(&state)?.require_unlocked()?;
    if content.len() > BACKUP_LIMIT {
        return Err("The selected backup is too large.".into());
    }
    if name.len() != 32
        || !name.is_ascii()
        || !name.starts_with("qian-backup-")
        || !name.ends_with(".json")
        || !name[12..27]
            .bytes()
            .all(|b| b.is_ascii_digit() || b == b'-')
    {
        return Err("Invalid backup name.".into());
    }
    let Some(file) = window
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter(".qian", &["json"])
        .set_file_name(name)
        .blocking_save_file()
    else {
        return Ok(false);
    };
    let target = backup_path(file)?;
    let data = vault(&state)?;
    data.require_unlocked()?;
    let protected = data.password_status()?;
    if protected {
        data.verify(&password)?;
    }
    #[derive(serde::Deserialize)]
    struct Envelope {
        format: String,
    }
    let envelope: Envelope = serde_json::from_str(&content).map_err(|_| "Invalid backup.")?;
    let format = if protected {
        "qian-encrypted-backup"
    } else {
        "qian-backup"
    };
    if envelope.format != format {
        return Err("Invalid backup.".into());
    }
    vault::atomic_write(&target, content.as_bytes())?;
    Ok(true)
}

#[tauri::command]
async fn read_backup(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppVault>,
) -> Result<Option<String>, String> {
    vault(&state)?.require_unlocked()?;
    let Some(file) = window
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter(".qian", &["json"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let target = backup_path(file)?;
    vault(&state)?.require_unlocked()?;
    let file = fs::File::open(target).map_err(|_| "Could not read the backup.")?;
    if file
        .metadata()
        .map_err(|_| "Could not read the backup.")?
        .len()
        > BACKUP_LIMIT as u64
    {
        return Err("The selected backup is too large.".into());
    }
    read_backup_content(file, BACKUP_LIMIT).map(Some)
}

fn read_backup_content(file: impl Read, limit: usize) -> Result<String, String> {
    let mut bytes = Vec::new();
    file.take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Could not read the backup.")?;
    if bytes.len() > limit {
        return Err("The selected backup is too large.".into());
    }
    String::from_utf8(bytes).map_err(|_| "Could not read the backup.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backup_read_is_bounded_even_if_the_stream_grows() {
        assert_eq!(read_backup_content("财".as_bytes(), 3).unwrap(), "财");
        assert!(read_backup_content("财".as_bytes(), 2).is_err());
        assert!(read_backup_content(&[0xff][..], 1).is_err());
        assert!(read_backup_content(std::io::repeat(0), 128).is_err());
    }

    #[test]
    fn backup_paths_require_absolute_json_files() {
        use tauri_plugin_dialog::FilePath;
        let path = |name: &str| FilePath::Path(std::env::temp_dir().join(name));
        assert!(backup_path(path("qian-synthetic.JSON")).is_ok());
        assert!(backup_path(path("qian-synthetic.vault")).is_err());
        assert!(backup_path(path("qian-synthetic:stream.json")).is_err());
        assert!(backup_path(FilePath::Path("relative.json".into())).is_err());
    }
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
            database_initialize,
            check_export,
            database_read,
            database_save,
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
