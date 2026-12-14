CREATE TABLE IF NOT EXISTS currencies (
  code TEXT PRIMARY KEY COLLATE NOCASE, name TEXT NOT NULL, symbol TEXT, built_in INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN ('liquid','investment','other')),
  opening_balance INTEGER NOT NULL CHECK(opening_balance >= 0), created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#166534',
  currency_code TEXT NOT NULL DEFAULT 'MYR',
  current_rate INTEGER DEFAULT 100,
  rate_updated_at TEXT,
  deleted_at TEXT,
  currency_balances TEXT,
  investment_holdings TEXT);

CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('expense','income','transfer')), amount INTEGER NOT NULL CHECK(amount > 0),
  account_id TEXT NOT NULL REFERENCES accounts(id), destination_account_id TEXT REFERENCES accounts(id), category TEXT,
  date TEXT NOT NULL, description TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  effective_at TEXT,
  system_managed INTEGER NOT NULL DEFAULT 0,
  tng_checkpoint_id TEXT,
  interval_start TEXT,
  interval_end TEXT,
  rate INTEGER DEFAULT 100,
  myr_amount INTEGER,
  destination_amount INTEGER,
  destination_myr_amount INTEGER,
  currency_code TEXT,
  destination_currency_code TEXT,
  investment_holding_id TEXT,
  CHECK(kind != 'transfer' OR (destination_account_id IS NOT NULL AND destination_account_id != account_id)));

CREATE TABLE IF NOT EXISTS valuations (
  id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), value INTEGER NOT NULL CHECK(value >= 0),
  date TEXT NOT NULL, note TEXT, created_at TEXT NOT NULL,
  investment_holding_id TEXT);

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE, kind TEXT NOT NULL CHECK(kind IN ('expense','income')),
  hidden INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, UNIQUE(kind, name));

CREATE TABLE IF NOT EXISTS expense_collections (
  id TEXT PRIMARY KEY, transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  person_name TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount > 0), collected INTEGER NOT NULL DEFAULT 0,
  receiving_account_id TEXT REFERENCES accounts(id), collected_date TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  received_amount INTEGER,
  received_myr_amount INTEGER,
  received_currency_code TEXT);

CREATE TABLE IF NOT EXISTS tng_card (
  singleton INTEGER PRIMARY KEY CHECK(singleton = 1), account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS tng_checkpoints (
  id TEXT PRIMARY KEY, reported_balance INTEGER NOT NULL CHECK(reported_balance >= 0), effective_at TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS tng_cards (
  id TEXT PRIMARY KEY, account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id), created_at TEXT NOT NULL, updated_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS tng_card_checkpoints (
  id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES tng_cards(id), reported_balance INTEGER NOT NULL CHECK(reported_balance >= 0),
  effective_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
