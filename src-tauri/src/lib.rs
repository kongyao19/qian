use std::{fs, path::PathBuf};

fn data_directory() -> Result<PathBuf, String> {
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let project = manifest
        .parent()
        .ok_or_else(|| "Could not resolve the QianLai project folder.".to_string())?;
    let data = project.join("data");
    fs::create_dir_all(&data).map_err(|error| format!("Could not create the data folder: {error}"))?;
    Ok(data)
}

#[tauri::command]
fn database_url() -> Result<String, String> {
    let path = data_directory()?.join("qianlai.db");
    Ok(format!("sqlite:{}", path.to_string_lossy().replace('\\', "/")))
}

#[tauri::command]
fn write_backup(path: String, content: String) -> Result<(), String> {
    let target = PathBuf::from(path);
    if target.extension().and_then(|value| value.to_str()) != Some("json") {
        return Err("Backups must use the .json file extension.".into());
    }
    fs::write(target, content).map_err(|error| format!("Could not save the backup: {error}"))
}

#[tauri::command]
fn read_backup(path: String) -> Result<String, String> {
    let target = PathBuf::from(path);
    if target.extension().and_then(|value| value.to_str()) != Some("json") {
        return Err("Backups must use the .json file extension.".into());
    }
    let metadata = fs::metadata(&target).map_err(|error| format!("Could not read the backup: {error}"))?;
    if metadata.len() > 25 * 1024 * 1024 {
        return Err("The selected backup is too large.".into());
    }
    fs::read_to_string(target).map_err(|error| format!("Could not read the backup: {error}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_sql::Builder::default().build())
        .invoke_handler(tauri::generate_handler![database_url, write_backup, read_backup])
        .run(tauri::generate_context!())
        .expect("error while running QianLai");
}
