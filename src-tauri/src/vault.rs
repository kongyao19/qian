use argon2::{
    password_hash::{PasswordHash, PasswordVerifier},
    Argon2,
};
use rand::{rngs::OsRng, RngCore};
use rusqlite::{backup::Backup, Connection, OpenFlags, MAIN_DB};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    time::Duration,
};
use zeroize::{Zeroize, Zeroizing};

const MAGIC: &[u8; 8] = b"QIANDB01";
const HEADER_SIZE: usize = 25;
const MAX_SIZE: u64 = 128 * 1024 * 1024;

struct Protection {
    password: bool,
    salt: [u8; 16],
    key: Zeroizing<[u8; 32]>,
}

impl Protection {
    fn new(password: Option<&str>) -> Result<Self, String> {
        let mut salt = [0; 16];
        OsRng.fill_bytes(&mut salt);
        Self::derive(password, salt)
    }

    fn derive(password: Option<&str>, salt: [u8; 16]) -> Result<Self, String> {
        let mut key = Zeroizing::new([0; 32]);
        if let Some(password) = password {
            if password.is_empty() {
                return Err("Password cannot be empty.".into());
            }
            Argon2::default()
                .hash_password_into(password.as_bytes(), &salt, key.as_mut())
                .map_err(|_| "Could not derive database protection.".to_string())?;
        }
        Ok(Self {
            password: password.is_some(),
            salt,
            key,
        })
    }

    fn header(&self) -> Vec<u8> {
        [MAGIC.as_slice(), &[u8::from(self.password)], &self.salt].concat()
    }

    fn entropy(&self) -> Zeroizing<Vec<u8>> {
        Zeroizing::new([self.header().as_slice(), self.key.as_slice()].concat())
    }

    fn seal(&self, plaintext: &[u8]) -> Result<Vec<u8>, String> {
        let encrypted = protect(plaintext, &self.entropy(), false)?;
        Ok([self.header().as_slice(), encrypted.as_slice()].concat())
    }

    fn open(bytes: &[u8], password: Option<&str>) -> Result<(Self, Zeroizing<Vec<u8>>), String> {
        let (protected, salt) = header(bytes)?;
        if protected && password.is_none() {
            return Err("Enter your password to unlock Qian.".into());
        }
        let protection = Self::derive(if protected { password } else { None }, salt)?;
        let data =
            protect(&bytes[HEADER_SIZE..], &protection.entropy(), true).map_err(|error| {
                if protected {
                    "Incorrect password.".to_owned()
                } else {
                    error
                }
            })?;
        Ok((protection, data))
    }
}

fn header(bytes: &[u8]) -> Result<(bool, [u8; 16]), String> {
    if bytes.len() <= HEADER_SIZE
        || bytes.len() as u64 > MAX_SIZE
        || &bytes[..8] != MAGIC
        || bytes[8] > 1
    {
        return Err("The encrypted database is damaged or unsupported. Restore a backup; Qian will not replace it.".into());
    }
    Ok((bytes[8] == 1, bytes[9..HEADER_SIZE].try_into().unwrap()))
}

// DPAPI authenticates the ciphertext and binds it to this Windows user. The
// header and password-derived key are additional entropy, never saved as a key.
#[cfg(windows)]
fn protect(input: &[u8], entropy: &[u8], decrypt: bool) -> Result<Zeroizing<Vec<u8>>, String> {
    if input.len() as u64 > MAX_SIZE {
        return Err("The database exceeds the supported size.".into());
    }
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{
            CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        },
    };
    let blob = |bytes: &[u8]| CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };
    let success = unsafe {
        if decrypt {
            CryptUnprotectData(
                &blob(input),
                std::ptr::null_mut(),
                &blob(entropy),
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptProtectData(
                &blob(input),
                std::ptr::null(),
                &blob(entropy),
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        }
    };
    if success == 0 {
        return Err(if decrypt {
            "Could not open local data with this Windows account."
        } else {
            "Windows could not encrypt the database. Your saved data is unchanged."
        }
        .into());
    }
    // Windows owns this allocation; wipe decrypted bytes before releasing it.
    let result = unsafe {
        let bytes = std::slice::from_raw_parts_mut(output.pbData, output.cbData as usize);
        let result = Zeroizing::new(bytes.to_vec());
        bytes.zeroize();
        LocalFree(output.pbData.cast());
        result
    };
    Ok(result)
}

#[cfg(not(windows))]
fn protect(_: &[u8], _: &[u8], _: bool) -> Result<Zeroizing<Vec<u8>>, String> {
    Err("Encrypted local storage currently requires Windows.".into())
}

fn database(bytes: Option<&[u8]>) -> Result<Connection, String> {
    let mut db = Connection::open_in_memory().map_err(sql_error)?;
    if let Some(bytes) = bytes {
        if bytes.len() < 100 || !bytes.starts_with(b"SQLite format 3\0") {
            return Err("The decrypted database has an invalid SQLite header.".into());
        }
        // SQLite cannot deserialize WAL images. Normalize only the private memory copy.
        let normalized = bytes[..18].chain(&[1_u8, 1][..]).chain(&bytes[20..]);
        db.deserialize_read_exact(MAIN_DB, normalized, bytes.len(), false)
            .map_err(sql_error)?;
    } else {
        db.execute_batch("PRAGMA user_version = 1;")
            .map_err(sql_error)?;
    }
    db.execute_batch(
        "PRAGMA foreign_keys = ON; PRAGMA temp_store = MEMORY; PRAGMA journal_mode = MEMORY; PRAGMA secure_delete = ON; PRAGMA trusted_schema = OFF;",
    )
    .map_err(sql_error)?;
    use rusqlite::hooks::{AuthAction, AuthContext, Authorization};
    db.authorizer(Some(|context: AuthContext<'_>| match context.action {
        AuthAction::Attach { .. } | AuthAction::Detach { .. } => Authorization::Deny,
        AuthAction::Pragma { pragma_name, .. }
            if !["foreign_keys", "table_info", "page_count", "user_version"]
                .contains(&pragma_name.to_ascii_lowercase().as_str()) =>
        {
            Authorization::Deny
        }
        _ => Authorization::Allow,
    }))
    .map_err(sql_error)?;
    Ok(db)
}

// Build from empty pages. No freelist, old trigger or recoverable row crosses protection boundaries.
fn snapshot_database(payload: &str) -> Result<Connection, String> {
    if payload.len() as u64 > MAX_SIZE {
        return Err("The database exceeds the supported size.".into());
    }
    let db = database(None)?;
    crate::schema::populate(&db, payload).map_err(sql_error)?;
    crate::schema::check_snapshot(&db, payload)?;
    Ok(db)
}

fn sql_error(error: rusqlite::Error) -> String {
    format!("Database operation failed: {error}")
}

fn read_file(path: &Path) -> Result<Vec<u8>, String> {
    let file = File::open(path).map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    file.take(MAX_SIZE + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_SIZE {
        return Err("The database exceeds the supported size.".into());
    }
    Ok(bytes)
}

const CHANGED: &str =
    "The vault changed outside Qian. Close Qian and check the vault before continuing.";

fn check_file(path: &Path, expected: &[u8; 32]) -> Result<(), String> {
    let mut file = File::open(path).map_err(|_| CHANGED)?.take(MAX_SIZE + 1);
    let mut hash = Sha256::new();
    std::io::copy(&mut file, &mut hash).map_err(|_| CHANGED)?;
    if file.limit() == 0 || <[u8; 32]>::from(hash.finalize()) != *expected {
        return Err(CHANGED.into());
    }
    Ok(())
}

pub(crate) fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    write_checked(path, bytes, || Ok(()))
}

fn write_checked(
    path: &Path,
    bytes: &[u8],
    check: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    let temporary = path.with_extension(format!("{:016x}.tmp", OsRng.next_u64()));
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temporary)
        .map_err(|e| format!("Could not create temporary file: {e}"))?;
    let result = (|| {
        let written = file.write_all(bytes).and_then(|_| file.sync_all());
        drop(file);
        written.map_err(|e| format!("Could not save the file: {e}"))?;
        check()?;
        fs::rename(&temporary, path).map_err(|e| format!("Could not save the file: {e}"))
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

struct Session {
    fingerprint: [u8; 32],
    db: Connection,
    protection: Protection,
}

pub struct Vault {
    path: PathBuf,
    legacy: Option<PathBuf>,
    session: Option<Session>,
    migration_guard: Option<File>,
    _lock: File,
}

impl Vault {
    pub fn new(directory: PathBuf, legacy: Option<PathBuf>) -> Result<Self, String> {
        fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
        let mut options = OpenOptions::new();
        options.read(true).write(true).create(true).truncate(false);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            options.share_mode(0);
        }
        let lock = options.open(directory.join("qian.lock"))
            .map_err(|_| "Qian's data is already in use or inaccessible. Close the other Qian window and try again.".to_string())?;
        Ok(Self {
            path: directory.join("qian.vault"),
            legacy,
            session: None,
            migration_guard: None,
            _lock: lock,
        })
    }

    fn legacy_database(&self) -> Option<PathBuf> {
        self.legacy.as_ref().and_then(|dir| {
            ["qian.db", "qianlai.db"]
                .into_iter()
                .map(|name| dir.join(name))
                .find(|path| path.exists())
        })
    }

    fn legacy_hash(&self) -> Result<Option<String>, String> {
        let Some(path) = self
            .legacy
            .as_ref()
            .map(|dir| dir.join("auth.json"))
            .filter(|p| p.exists())
        else {
            return Ok(None);
        };
        let value: Value = serde_json::from_slice(&read_file(&path)?)
            .map_err(|_| "Invalid legacy password configuration.")?;
        value
            .get("hash")
            .and_then(Value::as_str)
            .map(|hash| Some(hash.to_owned()))
            .ok_or("Invalid legacy password configuration.".into())
    }

    pub fn password_status(&self) -> Result<bool, String> {
        if let Some(active) = &self.session {
            check_file(&self.path, &active.fingerprint)?;
            return Ok(active.protection.password);
        }
        if self.path.exists() {
            return Ok(header(&read_file(&self.path)?)?.0);
        }
        Ok(self.legacy_hash()?.is_some())
    }

    pub fn require_unlocked(&self) -> Result<(), String> {
        let session = self.session.as_ref().ok_or("Qian is locked.")?;
        check_file(&self.path, &session.fingerprint)
    }

    pub fn lock(&mut self) {
        self.session = None;
    }

    pub fn verify(&self, password: &str) -> Result<(), String> {
        if !self.password_status()? {
            return Err("No password is configured.".into());
        }
        if let Some(active) = &self.session {
            let bytes = read_file(&self.path)?;
            if <[u8; 32]>::from(Sha256::digest(&bytes)) != active.fingerprint {
                return Err(CHANGED.into());
            }
            Protection::open(&bytes, Some(password))?;
        } else if self.path.exists() {
            Protection::open(&read_file(&self.path)?, Some(password))?;
        } else if let Some(hash) = self.legacy_hash()? {
            let hash =
                PasswordHash::new(&hash).map_err(|_| "Invalid legacy password configuration.")?;
            Argon2::default()
                .verify_password(password.as_bytes(), &hash)
                .map_err(|_| "Incorrect password.")?;
        }
        Ok(())
    }

    pub fn unlock(&mut self, password: Option<&str>) -> Result<(), String> {
        if self.session.is_some() {
            if self.password_status()? {
                self.verify(password.ok_or("Enter your password to unlock Qian.")?)?;
            }
            return Ok(());
        }
        if self.path.exists() {
            let bytes = read_file(&self.path)?;
            let (protection, data) = Protection::open(&bytes, password)?;
            self.session = Some(Session {
                fingerprint: Sha256::digest(&bytes).into(),
                db: database(Some(&data))?,
                protection,
            });
            return Ok(());
        }
        if self.password_status()? {
            self.verify(password.ok_or("Enter your password to unlock Qian.")?)?;
        }
        let mut db = database(None)?;
        if let Some(path) = self.legacy_database() {
            let guard = legacy_guard(&path)?;
            let fingerprint = Sha256::digest(read_file(&path)?);
            let source = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY)
                .map_err(sql_error)?;
            Backup::new(&source, &mut db)
                .map_err(sql_error)?
                .run_to_completion(128, Duration::from_millis(10), None)
                .map_err(sql_error)?;
            // A backup can retain the source's WAL header even in a memory database.
            let serialized = db.serialize(MAIN_DB).map_err(sql_error)?;
            let normalized = database(Some(&serialized))?;
            drop(serialized);
            db = normalized;
            // A marker allows cleanup to resume after interruption, without reimporting stale data.
            atomic_write(&self.path.with_extension("migration"), &fingerprint)?;
            self.migration_guard = Some(guard);
        }
        let protection = Protection::new(password)?;
        let fingerprint = Self::persist(&self.path, &mut db, &protection, None)?;
        self.session = Some(Session {
            db,
            protection,
            fingerprint,
        });
        Ok(())
    }

    fn persist(
        path: &Path,
        db: &mut Connection,
        protection: &Protection,
        expected: Option<&[u8; 32]>,
    ) -> Result<[u8; 32], String> {
        let data = db.serialize(MAIN_DB).map_err(sql_error)?;
        let encrypted = protection.seal(&data)?;
        if encrypted.len() as u64 > MAX_SIZE {
            return Err("The database exceeds the supported size.".into());
        }
        write_checked(path, &encrypted, || match expected {
            Some(previous) => check_file(path, previous),
            None if path.try_exists().unwrap_or(true) => Err(CHANGED.into()),
            None => Ok(()),
        })?;
        Ok(Sha256::digest(&encrypted).into())
    }

    pub fn change_protection(&mut self, password: Option<&str>) -> Result<(), String> {
        self.require_unlocked()?;
        let next = Protection::new(password)?;
        let session = self.session.as_mut().unwrap();
        session.fingerprint = Self::persist(
            &self.path,
            &mut session.db,
            &next,
            Some(&session.fingerprint),
        )?;
        session.protection = next;
        Ok(())
    }

    // Restore/reset replace data and password protection in the same atomic file write.
    pub fn replace_authorized(
        &mut self,
        payload: &str,
        password: Option<&str>,
        current_password: &str,
    ) -> Result<(), String> {
        self.require_unlocked()?;
        if self.password_status()? {
            self.verify(current_password)?;
        }
        self.replace(payload, password)
    }

    fn replace(&mut self, payload: &str, password: Option<&str>) -> Result<(), String> {
        self.require_unlocked()?;
        let next = Protection::new(password)?;
        let mut db = snapshot_database(payload)?;
        let fingerprint = Self::persist(
            &self.path,
            &mut db,
            &next,
            Some(&self.session.as_ref().unwrap().fingerprint),
        )?;
        self.session = Some(Session {
            db,
            protection: next,
            fingerprint,
        });
        Ok(())
    }

    pub fn check_export(&self, payload: &str) -> Result<(), String> {
        self.require_unlocked()?;
        let mut db = snapshot_database(payload)?;
        let bytes = db.serialize(MAIN_DB).map_err(sql_error)?;
        // Include actual Windows encryption overhead in the same size check used on restore.
        if self
            .session
            .as_ref()
            .unwrap()
            .protection
            .seal(&bytes)?
            .len() as u64
            > MAX_SIZE
        {
            return Err("The database exceeds the supported size.".into());
        }
        Ok(())
    }

    pub fn initialize(&mut self, currencies: &str) -> Result<bool, String> {
        self.require_unlocked()?;
        let session = self.session.as_mut().unwrap();
        let version: i64 = session
            .db
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(sql_error)?;
        if version > 2 {
            return Err("The encrypted database is damaged or unsupported. Restore a backup; Qian will not replace it.".into());
        }
        if version == 2 {
            return Ok(false);
        }
        let db = database(Some(&session.db.serialize(MAIN_DB).map_err(sql_error)?))?;
        crate::schema::migrate(&db, currencies).map_err(sql_error)?;
        // Do not replace the file until the frontend has validated the migrated snapshot.
        session.db = db;
        Ok(true)
    }

    pub fn save(&mut self, payload: &str) -> Result<(), String> {
        self.require_unlocked()?;
        let mut db = snapshot_database(payload)?;
        let session = self.session.as_mut().unwrap();
        crate::schema::check_edit(&session.db, &db)?;
        session.fingerprint = Self::persist(
            &self.path,
            &mut db,
            &session.protection,
            Some(&session.fingerprint),
        )?;
        session.db = db;
        Ok(())
    }

    pub fn read(&self, dataset: &str) -> Result<Vec<Value>, String> {
        self.select(crate::schema::query(dataset)?)
    }

    #[cfg(test)]
    pub fn execute(&mut self, query: &str) -> Result<(), String> {
        self.require_unlocked()?;
        let session = self.session.as_mut().unwrap();
        // Work on a memory copy: SQL errors and disk failures cannot partially commit.
        let bytes = session.db.serialize(MAIN_DB).map_err(sql_error)?;
        let mut db = database(Some(&bytes))?;
        db.execute_batch(query).map_err(sql_error)?;
        if !db.is_autocommit() {
            return Err("Database operation left an unfinished transaction.".into());
        }
        session.fingerprint = Self::persist(
            &self.path,
            &mut db,
            &session.protection,
            Some(&session.fingerprint),
        )?;
        drop(bytes);
        self.session.as_mut().unwrap().db = db;
        Ok(())
    }

    fn select(&self, query: &str) -> Result<Vec<Value>, String> {
        self.require_unlocked()?;
        let mut statement = self
            .session
            .as_ref()
            .unwrap()
            .db
            .prepare(query)
            .map_err(sql_error)?;
        if !statement.readonly() {
            return Err("Read queries cannot change the database.".into());
        }
        let names: Vec<String> = statement
            .column_names()
            .into_iter()
            .map(str::to_owned)
            .collect();
        let rows = statement
            .query_map([], |row| {
                let mut object = serde_json::Map::new();
                for (index, name) in names.iter().enumerate() {
                    use rusqlite::types::ValueRef;
                    let value = match row.get_ref(index)? {
                        ValueRef::Null => Value::Null,
                        ValueRef::Integer(value) => Value::from(value),
                        ValueRef::Real(value) => Value::from(value),
                        ValueRef::Text(value) => {
                            Value::String(String::from_utf8_lossy(value).into_owned())
                        }
                        ValueRef::Blob(_) => {
                            return Err(rusqlite::Error::InvalidColumnType(
                                index,
                                name.clone(),
                                rusqlite::types::Type::Blob,
                            ))
                        }
                    };
                    object.insert(name.clone(), value);
                }
                Ok(Value::Object(object))
            })
            .map_err(sql_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(sql_error)
    }

    pub fn finish_migration(&mut self) -> Result<(), String> {
        self.require_unlocked()?;
        let marker = self.path.with_extension("migration");
        if !marker.exists() {
            return Ok(());
        }
        // Confirm the saved encrypted copy decrypts to the active database before retiring plaintext.
        let session = self.session.as_mut().unwrap();
        let bytes = read_file(&self.path)?;
        header(&bytes)?;
        check_file(&self.path, &session.fingerprint)?;
        let decrypted = protect(&bytes[HEADER_SIZE..], &session.protection.entropy(), true)?;
        let current = session.db.serialize(MAIN_DB).map_err(sql_error)?;
        if &*current != decrypted.as_slice() {
            return Err("Migration verification failed; the original data was kept.".into());
        }
        drop(current);
        if let Some(path) = self.legacy_database() {
            let _guard = legacy_guard(&path)?;
            if Sha256::digest(read_file(&path)?).as_slice() != read_file(&marker)?.as_slice() {
                return Err("The old database changed during migration. Both copies were kept; resolve them before continuing.".into());
            }
            fs::remove_file(&path).map_err(|e| format!("Encrypted data is saved, but the old plaintext database could not be removed: {e}"))?;
        }
        if let Some(path) = self
            .legacy
            .as_ref()
            .map(|dir| dir.join("auth.json"))
            .filter(|p| p.exists())
        {
            fs::remove_file(path).map_err(|e| e.to_string())?;
        }
        self.migration_guard = None;
        fs::remove_file(marker).map_err(|e| e.to_string())
    }
}

fn legacy_guard(path: &Path) -> Result<File, String> {
    for suffix in ["-wal", "-journal"] {
        if fs::metadata(format!("{}{suffix}", path.display())).is_ok_and(|m| m.len() > 0) {
            return Err("Close the older Qian app cleanly before migrating its database. The original data is unchanged.".into());
        }
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(1 | 4); // Allow read/delete, prevent writes while migrating.
    }
    options
        .open(path)
        .map_err(|_| "Close the older Qian app before migrating its database.".into())
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let path =
                std::env::temp_dir().join(format!("qian-vault-test-{:016x}", OsRng.next_u64()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
        fn vault(&self) -> Vault {
            Vault::new(self.0.join("app"), None).unwrap()
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.0).unwrap();
        }
    }
    fn populate(vault: &mut Vault) {
        vault.unlock(None).unwrap();
        vault.execute("CREATE TABLE accounts (name TEXT NOT NULL); INSERT INTO accounts VALUES ('Private savings');").unwrap();
    }
    fn name(vault: &Vault) -> Value {
        vault.select("SELECT name FROM accounts").unwrap()[0]["name"].clone()
    }

    #[test]
    fn encryption_lock_reopen_password_change_and_removal() {
        let fixture = Fixture::new();
        let mut vault = fixture.vault();
        assert!(vault.select("SELECT 1").is_err());
        assert!(vault.execute("CREATE TABLE x (id)").is_err());
        populate(&mut vault);
        let saved = fs::read(&vault.path).unwrap();
        assert!(!saved
            .windows(b"Private savings".len())
            .any(|w| w == b"Private savings"));
        assert!(!saved.starts_with(b"SQLite format 3"));
        vault.change_protection(Some("first password")).unwrap();
        vault.lock();
        assert!(vault.unlock(None).is_err());
        assert!(vault.unlock(Some("wrong")).is_err());
        vault.unlock(Some("first password")).unwrap();
        assert_eq!(name(&vault), "Private savings");
        vault.change_protection(Some("second password")).unwrap();
        vault.lock();
        assert!(vault.unlock(Some("first password")).is_err());
        vault.unlock(Some("second password")).unwrap();
        vault.change_protection(None).unwrap();
        drop(vault);
        let mut reopened = fixture.vault();
        reopened.unlock(None).unwrap();
        assert_eq!(name(&reopened), "Private savings");
        assert!(!reopened.password_status().unwrap());
    }

    #[test]
    fn tampering_and_damaged_header_fail_closed() {
        let fixture = Fixture::new();
        let mut vault = fixture.vault();
        populate(&mut vault);
        vault.lock();
        let original = fs::read(&vault.path).unwrap();
        for index in [0, 8, 9, original.len() - 1] {
            let mut damaged = original.clone();
            damaged[index] ^= 0x40;
            fs::write(&vault.path, &damaged).unwrap();
            assert!(vault.unlock(None).is_err());
            assert_eq!(fs::read(&vault.path).unwrap(), damaged);
        }
    }

    #[test]
    fn failed_sql_and_failed_disk_save_leave_memory_and_disk_unchanged() {
        use std::os::windows::fs::OpenOptionsExt;
        let fixture = Fixture::new();
        let mut vault = fixture.vault();
        populate(&mut vault);
        let original = fs::read(&vault.path).unwrap();
        assert!(vault
            .execute("UPDATE accounts SET name='Changed'; INSERT INTO missing VALUES(1);")
            .is_err());
        assert_eq!(name(&vault), "Private savings");
        let guard = OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(&vault.path)
            .unwrap();
        assert!(vault.execute("UPDATE accounts SET name='Changed'").is_err());
        assert!(vault.change_protection(Some("new password")).is_err());
        assert_eq!(name(&vault), "Private savings");
        assert_eq!(fs::read(&vault.path).unwrap(), original);
        assert!(!vault.password_status().unwrap());
        drop(guard);
        assert!(!fs::read_dir(vault.path.parent().unwrap())
            .unwrap()
            .any(|entry| entry
                .unwrap()
                .path()
                .extension()
                .is_some_and(|ext| ext == "tmp")));
    }

    #[test]
    fn interrupted_backup_does_not_replace_previous_file() {
        let fixture = Fixture::new();
        let path = fixture.0.join("backup.json");
        atomic_write(&path, b"original").unwrap();
        assert!(write_checked(&path, b"replacement", || Err("interrupted".into())).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"original");
        assert_eq!(fs::read_dir(&fixture.0).unwrap().count(), 1);
        atomic_write(&path, b"replacement").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"replacement");
    }

    fn sample_snapshot(label: &str) -> String {
        let date = "2026-09-01";
        serde_json::json!({
            "format":"qian-backup","version":11,"exportedAt":date,"data":{
            "accounts":[{"id":"one","type":"liquid","name":label,"createdAt":date,"updatedAt":date,
                "currencyCode":"MYR","openingBalance":0,"currentRate":100,"rateUpdatedAt":date,"color":"#166534",
                "currencyBalances":[{"currencyCode":"MYR","openingBalance":0,"currentRate":100,"rateUpdatedAt":date}]}],
            "currencies":[{"code":"MYR","name":"Ringgit","symbol":"RM","builtIn":true,"archived":false,"createdAt":date}],
            "categories":[],"tngCards":[],"tngCheckpoints":[],"transactions":[],"expenseCollections":[],"valuations":[],
            "settings":{"currency":"MYR","lastAccountId":null}
        }}).to_string()
    }

    #[test]
    fn external_replacement_does_not_disable_protection_or_allow_overwrite() {
        let fixture = Fixture::new();
        let mut vault = fixture.vault();
        vault.unlock(Some("x")).unwrap();
        let old = fs::read(&vault.path).unwrap();
        fs::remove_file(&vault.path).unwrap();
        assert!(vault.password_status().is_err());
        assert!(vault.require_unlocked().is_err());
        assert!(vault.check_export(&sample_snapshot("new")).is_err());
        assert!(vault.unlock(None).is_err());
        assert!(vault.change_protection(None).is_err());
        assert!(!vault.path.exists());
        let mut modified = old.clone();
        modified[8] = 0;
        fs::write(&vault.path, &modified).unwrap();
        assert!(vault.verify("x").is_err());
        assert!(vault
            .replace_authorized(&sample_snapshot("new"), None, "")
            .is_err());
        assert!(vault.execute("CREATE TABLE unexpected(id)").is_err());
        assert_eq!(fs::read(&vault.path).unwrap(), modified);
        fs::write(&vault.path, &old).unwrap();
        vault.verify("x").unwrap();
    }

    #[test]
    fn replacement_does_not_copy_deleted_pages_or_schema() {
        let fixture = Fixture::new();
        let mut vault = fixture.vault();
        vault.unlock(Some("x")).unwrap();
        let marker = "synthetic-old-financial-marker".repeat(500);
        vault.replace(&sample_snapshot(&marker), Some("x")).unwrap();
        vault.execute("CREATE TABLE old_table(data TEXT)").unwrap();
        let mut reset: Value = serde_json::from_str(&sample_snapshot("unused")).unwrap();
        reset["data"]["accounts"] = serde_json::json!([]);
        assert!(vault.read("SELECT * FROM accounts").is_err());
        assert!(vault.save(&reset.to_string()).is_err());
        assert!(vault
            .replace_authorized(&reset.to_string(), None, "wrong")
            .is_err());
        vault
            .replace_authorized(&reset.to_string(), None, "x")
            .unwrap();
        let (_, bytes) = Protection::open(&fs::read(&vault.path).unwrap(), None).unwrap();
        for item in ["synthetic-old-financial-marker", "old_table"] {
            assert!(!bytes.windows(item.len()).any(|w| w == item.as_bytes()));
        }
        vault.lock();
        vault.unlock(None).unwrap();
        assert!(vault.read("accounts").unwrap().is_empty());
    }

    #[test]
    fn restore_and_password_are_one_commit() {
        use std::os::windows::fs::OpenOptionsExt;
        let fixture = Fixture::new();
        let mut vault = fixture.vault();
        populate(&mut vault);
        let payload = sample_snapshot("Restored");
        assert!(vault.replace("{}", Some("new password")).is_err());
        assert_eq!(name(&vault), "Private savings");
        assert!(!vault.password_status().unwrap());
        let saved = fs::read(&vault.path).unwrap();
        let guard = OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(&vault.path)
            .unwrap();
        assert!(vault.replace(&payload, Some("new password")).is_err());
        assert_eq!(name(&vault), "Private savings");
        assert_eq!(fs::read(&vault.path).unwrap(), saved);
        assert!(!vault.password_status().unwrap());
        drop(guard);
        vault.replace(&payload, Some("new password")).unwrap();
        vault.lock();
        assert!(vault.unlock(None).is_err());
        vault.unlock(Some("new password")).unwrap();
        assert_eq!(name(&vault), "Restored");
    }

    #[test]
    fn sql_cannot_write_plaintext_files_or_bypass_read_only_api() {
        let fixture = Fixture::new();
        let mut vault = fixture.vault();
        populate(&mut vault);
        assert!(vault
            .execute("ATTACH DATABASE ':memory:' AS external")
            .is_err());
        assert!(vault.execute("PRAGMA temp_store = FILE").is_err());
        assert!(vault.execute("PRAGMA journal_mode = DELETE").is_err());
        assert!(vault.select("DELETE FROM accounts RETURNING name").is_err());
        assert_eq!(name(&vault), "Private savings");
        assert!(Vault::new(fixture.0.join("app"), None).is_err());
    }

    #[test]
    fn legacy_migration_verifies_before_removing_plaintext() {
        let fixture = Fixture::new();
        let legacy = fixture.0.join("legacy");
        fs::create_dir(&legacy).unwrap();
        let path = legacy.join("qian.db");
        let db = Connection::open(&path).unwrap();
        db.execute_batch(
            "PRAGMA journal_mode=WAL; CREATE TABLE accounts(name); INSERT INTO accounts VALUES('Legacy savings');",
        )
        .unwrap();
        drop(db);
        let mut vault = Vault::new(fixture.0.join("app"), Some(legacy.clone())).unwrap();
        vault.unlock(None).unwrap();
        assert_eq!(name(&vault), "Legacy savings");
        assert!(path.exists());
        vault.finish_migration().unwrap();
        assert!(!path.exists());
        drop(vault);
        let mut reopened = Vault::new(fixture.0.join("app"), Some(legacy)).unwrap();
        reopened.unlock(None).unwrap();
        assert_eq!(name(&reopened), "Legacy savings");
    }

    #[test]
    fn resumes_a_wal_vault_created_by_the_previous_migrator() {
        let fixture = Fixture::new();
        let legacy = fixture.0.join("legacy");
        fs::create_dir(&legacy).unwrap();
        let path = legacy.join("qian.db");
        let db = Connection::open(&path).unwrap();
        db.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE accounts(name); INSERT INTO accounts VALUES('Preserved WAL savings');").unwrap();
        drop(db);
        let bytes = fs::read(&path).unwrap();
        assert_eq!(&bytes[18..20], &[2, 2]);
        let mut vault = Vault::new(fixture.0.join("app"), Some(legacy)).unwrap();
        let protection = Protection::new(Some("existing password")).unwrap();
        fs::write(&vault.path, protection.seal(&bytes).unwrap()).unwrap();
        fs::write(
            vault.path.with_extension("migration"),
            Sha256::digest(&bytes),
        )
        .unwrap();

        vault.unlock(Some("existing password")).unwrap();
        assert_eq!(name(&vault), "Preserved WAL savings");
        assert_eq!(
            fs::read(&path).unwrap(),
            bytes,
            "opening must not change the source"
        );
        vault
            .execute("CREATE TABLE IF NOT EXISTS settings(key TEXT, value TEXT)")
            .unwrap();
        vault.finish_migration().unwrap();
        assert!(!path.exists());
        vault.lock();
        vault.unlock(Some("existing password")).unwrap();
        assert_eq!(name(&vault), "Preserved WAL savings");
    }

    #[test]
    fn protected_legacy_migration_resumes_after_interruption() {
        use argon2::password_hash::{PasswordHasher, SaltString};
        let fixture = Fixture::new();
        let legacy = fixture.0.join("legacy");
        fs::create_dir(&legacy).unwrap();
        let path = legacy.join("qian.db");
        let db = Connection::open(&path).unwrap();
        db.execute_batch(
            "CREATE TABLE accounts(name); INSERT INTO accounts VALUES('Protected savings');",
        )
        .unwrap();
        drop(db);
        let salt = SaltString::encode_b64(&[7; 16]).unwrap();
        let hash = Argon2::default()
            .hash_password(b"legacy password", &salt)
            .unwrap()
            .to_string();
        fs::write(
            legacy.join("auth.json"),
            serde_json::json!({ "version": 1, "hash": hash }).to_string(),
        )
        .unwrap();
        let mut vault = Vault::new(fixture.0.join("app"), Some(legacy.clone())).unwrap();
        assert!(vault.password_status().unwrap());
        assert!(vault.unlock(None).is_err());
        assert!(vault.unlock(Some("wrong")).is_err());
        assert!(!vault.path.exists());
        vault.unlock(Some("legacy password")).unwrap();
        assert!(path.exists());
        drop(vault); // Interrupted after encrypted save, before retiring plaintext.
        let mut vault = Vault::new(fixture.0.join("app"), Some(legacy.clone())).unwrap();
        vault.unlock(Some("legacy password")).unwrap();
        vault.finish_migration().unwrap();
        assert_eq!(name(&vault), "Protected savings");
        assert!(!path.exists());
        assert!(!legacy.join("auth.json").exists());
    }

    #[test]
    fn changed_legacy_copy_is_never_deleted() {
        let fixture = Fixture::new();
        let legacy = fixture.0.join("legacy");
        fs::create_dir(&legacy).unwrap();
        let path = legacy.join("qian.db");
        let db = Connection::open(&path).unwrap();
        db.execute_batch("CREATE TABLE accounts(name); INSERT INTO accounts VALUES('Original');")
            .unwrap();
        drop(db);
        let mut vault = Vault::new(fixture.0.join("app"), Some(legacy.clone())).unwrap();
        vault.unlock(None).unwrap();
        drop(vault);
        let db = Connection::open(&path).unwrap();
        db.execute_batch("UPDATE accounts SET name='Later edit'")
            .unwrap();
        drop(db);
        let mut vault = Vault::new(fixture.0.join("app"), Some(legacy)).unwrap();
        vault.unlock(None).unwrap();
        assert!(vault
            .finish_migration()
            .unwrap_err()
            .contains("changed during migration"));
        assert!(path.exists());
        assert_eq!(name(&vault), "Original");
    }
}
