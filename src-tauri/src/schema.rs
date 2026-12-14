use rusqlite::Connection;

const TABLES: &str = include_str!("schema.sql");
const RESTORE: &str = include_str!("restore.sql");

const INDEXES: &str = "CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date);
CREATE INDEX IF NOT EXISTS idx_transactions_account ON transactions(account_id);
CREATE INDEX IF NOT EXISTS idx_transactions_effective ON transactions(effective_at);
CREATE INDEX IF NOT EXISTS idx_collections_transaction ON expense_collections(transaction_id);
CREATE INDEX IF NOT EXISTS idx_collections_account ON expense_collections(receiving_account_id);
CREATE INDEX IF NOT EXISTS idx_valuations_account ON valuations(account_id);";

pub fn populate(db: &Connection, payload: &str) -> rusqlite::Result<()> {
    use rusqlite::fallible_iterator::FallibleIterator;
    db.execute_batch(TABLES)?;
    let mut batch = rusqlite::Batch::new(db, RESTORE);
    while let Some(mut statement) = batch.next()? {
        statement.execute([payload])?;
    }
    db.execute_batch(INDEXES)?;
    db.execute_batch("PRAGMA user_version=2")
}

// Only the native layer owns schema changes. Older columns are added in their original order.
pub fn migrate(db: &Connection, currencies: &str) -> rusqlite::Result<()> {
    db.execute_batch(TABLES)?;
    db.execute(
        "INSERT INTO currencies(code,name,symbol,built_in,archived,created_at)
         SELECT value->>'code',value->>'name',value->>'symbol',1,0,value->>'createdAt'
         FROM json_each(?1) WHERE NOT EXISTS(SELECT 1 FROM currencies)",
        [currencies],
    )?;
    for (table, column, definition) in [
        ("accounts", "color", "TEXT NOT NULL DEFAULT '#166534'"),
        ("accounts", "currency_code", "TEXT NOT NULL DEFAULT 'MYR'"),
        ("accounts", "current_rate", "INTEGER DEFAULT 100"),
        ("accounts", "rate_updated_at", "TEXT"),
        ("accounts", "deleted_at", "TEXT"),
        ("accounts", "currency_balances", "TEXT"),
        ("accounts", "investment_holdings", "TEXT"),
        ("transactions", "effective_at", "TEXT"),
        (
            "transactions",
            "system_managed",
            "INTEGER NOT NULL DEFAULT 0",
        ),
        ("transactions", "tng_checkpoint_id", "TEXT"),
        ("transactions", "interval_start", "TEXT"),
        ("transactions", "interval_end", "TEXT"),
        ("transactions", "rate", "INTEGER DEFAULT 100"),
        ("transactions", "myr_amount", "INTEGER"),
        ("transactions", "destination_amount", "INTEGER"),
        ("transactions", "destination_myr_amount", "INTEGER"),
        ("transactions", "currency_code", "TEXT"),
        ("transactions", "destination_currency_code", "TEXT"),
        ("transactions", "investment_holding_id", "TEXT"),
        ("valuations", "investment_holding_id", "TEXT"),
        ("expense_collections", "received_amount", "INTEGER"),
        ("expense_collections", "received_myr_amount", "INTEGER"),
        ("expense_collections", "received_currency_code", "TEXT"),
    ] {
        if !db
            .prepare(&format!("PRAGMA table_info({table})"))?
            .query_map([], |r| r.get::<_, String>(1))?
            .any(|n| n.is_ok_and(|name| name == column))
        {
            db.execute_batch(&format!(
                "ALTER TABLE {table} ADD COLUMN {column} {definition}"
            ))?;
        }
    }
    let schema: String = db.query_row(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='tng_card_checkpoints'",
        [],
        |r| r.get(0),
    )?;
    if schema
        .split_whitespace()
        .collect::<String>()
        .to_lowercase()
        .contains("unique(card_id,effective_at)")
    {
        db.execute_batch("BEGIN;
        CREATE TABLE tng_card_checkpoints_date_only (
        id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES tng_cards(id), reported_balance INTEGER NOT NULL CHECK(reported_balance >= 0),
        effective_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
        INSERT INTO tng_card_checkpoints_date_only SELECT * FROM tng_card_checkpoints;
        DROP TRIGGER IF EXISTS restore_from_json;
        DROP TABLE tng_card_checkpoints;
        ALTER TABLE tng_card_checkpoints_date_only RENAME TO tng_card_checkpoints;
        COMMIT;")?;
    }
    db.execute_batch("UPDATE accounts SET currency_code='MYR',current_rate=100 WHERE currency_code IS NULL OR currency_code='MYR';
UPDATE accounts SET rate_updated_at=updated_at WHERE rate_updated_at IS NULL;
UPDATE accounts SET currency_balances=json_array(json_object('currencyCode',currency_code,'openingBalance',opening_balance,'currentRate',current_rate,'rateUpdatedAt',rate_updated_at)) WHERE currency_balances IS NULL;
UPDATE accounts SET type = 'investment' WHERE type = 'other';
UPDATE transactions SET rate=100 WHERE rate IS NULL;
UPDATE transactions SET myr_amount=amount WHERE myr_amount IS NULL;
UPDATE transactions SET destination_amount=amount,destination_myr_amount=amount WHERE kind='transfer' AND destination_amount IS NULL;
UPDATE transactions SET currency_code=(SELECT currency_code FROM accounts WHERE accounts.id=transactions.account_id) WHERE currency_code IS NULL;
UPDATE transactions SET destination_currency_code=(SELECT currency_code FROM accounts WHERE accounts.id=transactions.destination_account_id) WHERE kind='transfer' AND destination_currency_code IS NULL;
UPDATE expense_collections SET received_amount=amount,received_myr_amount=amount WHERE collected=1 AND received_amount IS NULL;
UPDATE expense_collections SET received_currency_code=(SELECT currency_code FROM accounts WHERE accounts.id=expense_collections.receiving_account_id) WHERE collected=1 AND received_currency_code IS NULL;

INSERT OR IGNORE INTO tng_cards(id,account_id,created_at,updated_at)
  SELECT 'tng_migrated_' || account_id,account_id,created_at,updated_at FROM tng_card;

INSERT OR IGNORE INTO tng_card_checkpoints(id,card_id,reported_balance,effective_at,created_at,updated_at)
  SELECT c.id,'tng_migrated_' || t.account_id,c.reported_balance,c.effective_at,c.created_at,c.updated_at
  FROM tng_checkpoints c CROSS JOIN tng_card t;

INSERT OR IGNORE INTO settings(key,value) VALUES ('currency','MYR');")?;
    db.execute_batch(INDEXES)
}

// Public IPC accepts only these logical data sets, never SQL text.
pub fn query(dataset: &str) -> Result<&'static str, String> {
    match dataset {
        "currencies" => Ok("SELECT code,name,symbol,built_in AS builtIn,archived,created_at AS createdAt FROM currencies ORDER BY built_in DESC,code"),
        "accounts" => Ok("SELECT id,name,type,opening_balance AS openingBalance,color,currency_code AS currencyCode,current_rate AS currentRate,rate_updated_at AS rateUpdatedAt,currency_balances AS currencyBalances,investment_holdings AS investmentHoldings,deleted_at AS deletedAt,created_at AS createdAt,updated_at AS updatedAt FROM accounts ORDER BY created_at"),
        "transactions" => Ok("SELECT id,kind,amount,rate,myr_amount AS myrAmount,destination_amount AS destinationAmount,destination_myr_amount AS destinationMyrAmount,currency_code AS currencyCode,destination_currency_code AS destinationCurrencyCode,account_id AS accountId,destination_account_id AS destinationAccountId,category,date,effective_at AS effectiveAt,description,system_managed AS systemManaged,tng_checkpoint_id AS tngCheckpointId,interval_start AS intervalStart,interval_end AS intervalEnd,investment_holding_id AS investmentHoldingId,created_at AS createdAt,updated_at AS updatedAt FROM transactions ORDER BY date DESC,created_at DESC"),
        "expenseCollections" => Ok("SELECT id,transaction_id AS transactionId,person_name AS personName,amount,received_amount AS receivedAmount,received_myr_amount AS receivedMyrAmount,received_currency_code AS receivedCurrencyCode,collected,receiving_account_id AS receivingAccountId,collected_date AS collectedDate,created_at AS createdAt,updated_at AS updatedAt FROM expense_collections ORDER BY created_at,id"),
        "valuations" => Ok("SELECT id,account_id AS accountId,value,date,note,investment_holding_id AS investmentHoldingId,created_at AS createdAt FROM valuations ORDER BY date DESC,created_at DESC"),
        "categories" => Ok("SELECT id,name,kind,hidden,created_at AS createdAt FROM categories ORDER BY name COLLATE NOCASE"),
        "tngCards" => Ok("SELECT id,account_id AS accountId,created_at AS createdAt,updated_at AS updatedAt FROM tng_cards ORDER BY created_at,id"),
        "tngCheckpoints" => Ok("SELECT id,card_id AS cardId,reported_balance AS reportedBalance,effective_at AS effectiveAt,created_at AS createdAt,updated_at AS updatedAt FROM tng_card_checkpoints ORDER BY effective_at"),
        "settings" => Ok("SELECT key,value FROM settings"),
        _ => Err("Unknown data set.".into()),
    }
}

// Check the actual staged rows, not just the incoming JSON. The frontend retains the
// financial rules. Rust enforces the storage contract even on calls made directly to IPC.
pub fn check_snapshot(db: &Connection, payload: &str) -> Result<(), String> {
    let invalid = "The backup has invalid record metadata.";
    let valid: bool = db.query_row(
        "SELECT json_extract(?1,'$.format')='qian-backup' AND json_extract(?1,'$.version')=11
         AND json_extract(?1,'$.data.settings.currency')='MYR'
         AND EXISTS(SELECT 1 FROM currencies WHERE code='MYR' AND built_in=1 AND archived=0)
         AND NOT EXISTS(SELECT 1 FROM accounts WHERE type NOT IN ('liquid','investment')
             OR trim(name)='' OR color NOT GLOB '#[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]'
             OR json_type(currency_balances) IS NOT 'array'
             OR json_array_length(currency_balances)=0 OR (investment_holdings IS NOT NULL AND json_type(investment_holdings) IS NOT 'array'))
         AND NOT EXISTS(SELECT 1 FROM accounts a, json_each(a.currency_balances) b
             WHERE json_type(b.value,'$.openingBalance') IS NOT 'integer' OR b.value->>'openingBalance'<0
             OR json_type(b.value,'$.currentRate') IS NOT 'integer' OR b.value->>'currentRate'<=0
             OR json_type(b.value,'$.rateUpdatedAt') IS NOT 'text'
             OR json_type(b.value,'$.currencyCode') IS NOT 'text'
             OR b.value->>'currencyCode' NOT IN (SELECT code FROM currencies))
         AND NOT EXISTS(SELECT 1 FROM transactions WHERE date(date,'+0 days') IS NOT date
             OR rate IS NULL OR rate<=0 OR myr_amount IS NULL OR currency_code IS NULL
             OR (kind='transfer' AND (destination_amount IS NULL OR destination_amount<=0
                 OR destination_myr_amount IS NULL OR destination_myr_amount<=0 OR destination_currency_code IS NULL)))
         AND NOT EXISTS(SELECT 1 FROM currencies WHERE code NOT GLOB '[A-Z][A-Z][A-Z]' OR trim(name)='')
         AND NOT EXISTS(SELECT 1 FROM tng_cards c WHERE NOT EXISTS(SELECT 1 FROM tng_card_checkpoints WHERE card_id=c.id))
         AND NOT EXISTS(SELECT 1 FROM valuations WHERE date(date,'+0 days') IS NOT date)
         AND NOT EXISTS(SELECT 1 FROM tng_card_checkpoints WHERE date(effective_at,'+0 days') IS NOT substr(effective_at,1,10))
         AND NOT EXISTS(SELECT 1 FROM expense_collections WHERE date(collected_date,'+0 days') IS NOT collected_date)
         AND NOT EXISTS(SELECT 1 FROM settings WHERE key='lastAccountId' AND value NOT IN (SELECT id FROM accounts))",
         [payload], |row| row.get(0),
    ).map_err(|_| invalid)?;
    if !valid {
        return Err(invalid.into());
    }
    for (key, table, flag) in [
        ("currencies", "currencies", "builtIn"),
        ("accounts", "accounts", ""),
        ("categories", "categories", "hidden"),
        ("transactions", "transactions", "systemManaged"),
        ("expenseCollections", "expense_collections", "collected"),
        ("valuations", "valuations", ""),
        ("tngCards", "tng_cards", ""),
        ("tngCheckpoints", "tng_card_checkpoints", ""),
    ] {
        let id = if key == "currencies" { "code" } else { "id" };
        let check = format!("SELECT json_type(?1,'$.data.{key}') IS 'array'
            AND json_array_length(?1,'$.data.{key}')=(SELECT count(*) FROM {table})
            AND NOT EXISTS(SELECT 1 FROM json_each(?1,'$.data.{key}') WHERE
              json_type(value,'$.{id}') IS NOT 'text' OR length(value->>'{id}')=0
              OR ('{flag}'!='' AND coalesce(json_type(value,'$.{flag}'),'') NOT IN ('true','false'))
              OR ('{key}'='currencies' AND coalesce(json_type(value,'$.archived'),'') NOT IN ('true','false')))");
        if !db
            .query_row(&check, [payload], |row| row.get::<_, bool>(0))
            .map_err(|_| invalid)?
        {
            return Err(invalid.into());
        }
    }
    Ok(())
}

// One UI action can delete one record, or archive one account with its dependent
// non-transfer cash entries. Bulk replacement goes through password-authorized restore.
pub fn check_edit(old: &Connection, new: &Connection) -> Result<(), String> {
    fn changes(old: &Connection, new: &Connection) -> rusqlite::Result<bool> {
        let mut archived = None;
        let mut accounts = old.prepare("SELECT id,deleted_at,type FROM accounts")?;
        let mut next = new.prepare("SELECT deleted_at FROM accounts WHERE id=?")?;
        let mut rows = accounts.query([])?;
        while let Some(row) = rows.next()? {
            let id: String = row.get(0)?;
            let was: Option<String> = row.get(1)?;
            let now: Option<String> = next.query_row([&id], |r| r.get(0))?;
            if was != now {
                if was.is_some() || archived.is_some() {
                    return Ok(false);
                }
                archived = Some((id, row.get::<_, String>(2)?));
            }
        }
        let mut cards = old.prepare("SELECT id,account_id FROM tng_cards")?;
        let mut retained = new.prepare("SELECT 1 FROM tng_cards WHERE id=? AND account_id=?")?;
        let mut cards = cards.query([])?;
        while let Some(row) = cards.next()? {
            let owner: String = row.get(1)?;
            if !retained.exists([&row.get::<_, String>(0)?, &owner])?
                && !archived.as_ref().is_some_and(|(id, _)| id == &owner)
            {
                return Ok(false);
            }
        }
        let mut deletions = 0;
        for (table, sql) in [
            (
                "transactions",
                "SELECT id,account_id,kind FROM transactions WHERE system_managed=0",
            ),
            (
                "valuations",
                "SELECT id,account_id,'valuation' FROM valuations",
            ),
        ] {
            let mut source = old.prepare(sql)?;
            let mut exists = new.prepare(&format!(
                "SELECT {} FROM {table} WHERE id=?",
                if table == "transactions" {
                    "system_managed"
                } else {
                    "0"
                }
            ))?;
            let mut rows = source.query([])?;
            while let Some(row) = rows.next()? {
                let mut matching = exists.query([row.get::<_, String>(0)?])?;
                if let Some(found) = matching.next()? {
                    if found.get::<_, bool>(0)? {
                        return Ok(false);
                    }
                    continue;
                }
                let owner: String = row.get(1)?;
                let kind: String = row.get(2)?;
                if let Some((account, account_type)) = &archived {
                    if account != &owner || account_type == "investment" || kind == "transfer" {
                        return Ok(false);
                    }
                } else {
                    deletions += 1;
                    if deletions > 1 {
                        return Ok(false);
                    }
                }
            }
        }
        Ok(true)
    }
    if changes(old, new).unwrap_or(false) {
        Ok(())
    } else {
        Err("Only a restore or reset can replace the ledger.".into())
    }
}
