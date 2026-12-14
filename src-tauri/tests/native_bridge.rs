// Test-only IPC bridge; always uses a fresh temporary directory, never app data.
#[path = "../src/schema.rs"]
mod schema;
#[allow(dead_code)]
#[path = "../src/vault.rs"]
mod vault;
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};

fn main() {
    if std::env::var("QIAN_NATIVE_VERIFY").as_deref() != Ok("1") {
        return;
    }
    let path = std::env::temp_dir().join(format!("qian-native-check-{}", rand::random::<u64>()));
    let mut data = Some(vault::Vault::new(path.clone(), None).unwrap());
    for line in io::stdin().lock().lines() {
        let request: Value = serde_json::from_str(&line.unwrap()).unwrap();
        let args = &request["args"];
        let password = args["password"].as_str();
        let result: Result<Value, String> = (|| {
            if request["cmd"] == "test_reopen" {
                data = None;
                data = Some(vault::Vault::new(path.clone(), None)?);
                return Ok(Value::Null);
            }
            let vault = data.as_mut().unwrap();
            match request["cmd"].as_str().unwrap() {
                "password_status" => return vault.password_status().map(Value::Bool),
                "lock_app" => vault.lock(),
                "require_unlocked" => vault.require_unlocked()?,
                "continue_without_password" => vault.unlock(None)?,
                "unlock_app" => vault.unlock(password)?,
                "setup_password" => {
                    if vault.password_status()? {
                        return Err("A password is already configured.".into());
                    }
                    vault.unlock(None)?;
                    vault.change_protection(password)?;
                }
                "change_password" => {
                    vault.require_unlocked()?;
                    vault.verify(args["currentPassword"].as_str().unwrap())?;
                    vault.change_protection(args["newPassword"].as_str())?;
                }
                "remove_app_password" => {
                    vault.require_unlocked()?;
                    vault.verify(password.unwrap())?;
                    vault.change_protection(None)?;
                    vault.lock();
                }
                "database_initialize" => {
                    return vault
                        .initialize(args["currencies"].as_str().unwrap())
                        .map(Value::Bool)
                }
                "check_export" => vault.check_export(args["payload"].as_str().unwrap())?,
                "database_read" => {
                    return vault
                        .read(args["dataset"].as_str().unwrap())
                        .map(Value::Array)
                }
                "database_save" => vault.save(args["payload"].as_str().unwrap())?,
                "database_replace" => vault.replace_authorized(
                    args["payload"].as_str().unwrap(),
                    password,
                    args["currentPassword"].as_str().unwrap_or(""),
                )?,
                "finish_data_migration" => vault.finish_migration()?,
                _ => return Err("Unknown test command.".into()),
            }
            Ok(Value::Null)
        })();
        let response = match result {
            Ok(value) => json!({ "id": request["id"], "value": value }),
            Err(error) => json!({ "id": request["id"], "error": error }),
        };
        println!("{response}");
        io::stdout().flush().unwrap();
    }
    drop(data);
    std::fs::remove_dir_all(path).unwrap();
}
