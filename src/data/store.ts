import { invoke, isTauri } from "@tauri-apps/api/core";
import { newId } from "../lib/utils";
import { requireUnlocked } from "./auth";
import { assertNewCheckpointIsValid, reconcileTng } from "./tng";
import type {
  Account, AccountInput, Category, CategoryInput, DataStore, ExpenseCollection, FinanceTransaction, QianBackup,
  Settings, Snapshot, TngCard, TngCheckpoint, TngCheckpointInput, TngSetupInput, TransactionInput,
  Valuation, ValuationInput,
} from "./types";
import { DEFAULT_EXPENSE_CATEGORIES, FAMILY_USAGE_CATEGORY } from "./types";
import {
  validateAccount, validateBackup, validateCategory, validateExpenseCollections, validateTngCheckpoint, validateTransaction, validateValuation,
} from "./validation";

function clone<T>(value: T): T { return structuredClone(value); }
function initialSnapshot(): Snapshot {
  const createdAt = new Date().toISOString();
  return {
    accounts: [], transactions: [], expenseCollections: [], valuations: [], tngCards: [], tngCheckpoints: [],
    categories: DEFAULT_EXPENSE_CATEGORIES.map((name, index) => ({
      id: `cat_default_${index + 1}`, name, kind: "expense", hidden: false, createdAt,
    })),
    settings: { currency: "MYR", lastAccountId: null },
  };
}

function addMissingCategories(snapshot: Snapshot): boolean {
  let changed = false;
  const referenced = new Set(snapshot.transactions.filter((item) => item.kind !== "transfer" && item.category)
    .map((item) => `${item.kind}:${item.category!.trim().toLocaleLowerCase()}`));
  const beforePrune = snapshot.categories.length;
  snapshot.categories = snapshot.categories.filter((item) => !/^others?$/i.test(item.name.trim())
    || referenced.has(`${item.kind}:${item.name.trim().toLocaleLowerCase()}`));
  if (snapshot.categories.length !== beforePrune) changed = true;
  for (const item of snapshot.categories) {
    if (/^others?$/i.test(item.name.trim()) && !item.hidden) { item.hidden = true; changed = true; }
  }
  const seen = new Set(snapshot.categories.map((item) => `${item.kind}:${item.name.toLocaleLowerCase()}`));
  const add = (name: string, kind: "expense" | "income", hidden = false) => {
    const trimmed = name.trim();
    const key = `${kind}:${trimmed.toLocaleLowerCase()}`;
    if (!trimmed || seen.has(key)) return;
    snapshot.categories.push({ id: newId("cat"), name: trimmed, kind, hidden, createdAt: new Date().toISOString() });
    seen.add(key); changed = true;
  };
  if (!snapshot.categories.length && !snapshot.transactions.length) DEFAULT_EXPENSE_CATEGORIES.forEach((name) => add(name, "expense"));
  snapshot.transactions.forEach((item) => {
    if (item.kind === "expense" && item.category) add(item.category, "expense", /^others?$/i.test(item.category.trim()));
    if (item.kind === "income" && item.category) add(item.category, "income", /^others?$/i.test(item.category.trim()));
  });
  if (snapshot.tngCards.length) {
    const familyCategory = snapshot.categories.find((item) => item.kind === "expense" && item.name.toLocaleLowerCase() === FAMILY_USAGE_CATEGORY.toLocaleLowerCase());
    if (familyCategory) {
      if (familyCategory.hidden) { familyCategory.hidden = false; changed = true; }
    } else add(FAMILY_USAGE_CATEGORY, "expense", false);
  }
  return changed;
}

abstract class SnapshotStore implements DataStore {
  abstract initialize(): Promise<void>;
  protected abstract loadSnapshot(): Promise<Snapshot>;
  protected abstract saveSnapshot(snapshot: Snapshot): Promise<void>;

  async getSnapshot() { return clone(await this.loadSnapshot()); }

  protected async commit(snapshot: Snapshot) {
    addMissingCategories(snapshot);
    const reconciled = reconcileTng(snapshot);
    validateBackup({ format: "qian-backup", version: 6, exportedAt: new Date().toISOString(), data: reconciled });
    await this.saveSnapshot(reconciled);
  }

  async createAccount(input: AccountInput) {
    validateAccount(input);
    const snapshot = await this.loadSnapshot();
    const now = new Date().toISOString();
    const account: Account = { ...input, name: input.name.trim(), id: newId("acc"), createdAt: now, updatedAt: now };
    snapshot.accounts.push(account); await this.commit(snapshot); return account;
  }

  async updateAccount(id: string, input: AccountInput) {
    validateAccount(input);
    const snapshot = await this.loadSnapshot();
    const index = snapshot.accounts.findIndex((item) => item.id === id);
    if (index < 0) throw new Error("Account not found.");
    if (snapshot.tngCards.some((card) => card.accountId === id)) {
      if (input.type !== "liquid") throw new Error("A TNG card must remain Liquid cash.");
      if (input.openingBalance !== snapshot.accounts[index].openingBalance) throw new Error("Correct a TNG balance through its reported-balance checkpoints.");
    }
    const account = { ...snapshot.accounts[index], ...input, name: input.name.trim(), updatedAt: new Date().toISOString() };
    snapshot.accounts[index] = account; await this.commit(snapshot); return account;
  }

  async createCategory(input: CategoryInput) {
    validateCategory(input);
    const snapshot = await this.loadSnapshot();
    const name = input.name.trim();
    if (/^others?$/i.test(name)) throw new Error("Choose a more specific category name.");
    const duplicate = snapshot.categories.find((item) => item.kind === input.kind && item.name.toLocaleLowerCase() === name.toLocaleLowerCase());
    if (duplicate) throw new Error(`The ${duplicate.name} category already exists.`);
    const category: Category = { id: newId("cat"), name, kind: input.kind, hidden: false, createdAt: new Date().toISOString() };
    snapshot.categories.push(category); await this.commit(snapshot); return category;
  }

  async updateCategory(id: string, input: CategoryInput) {
    validateCategory(input); const snapshot = await this.loadSnapshot();
    const index = snapshot.categories.findIndex((item) => item.id === id); if (index < 0) throw new Error("Category not found.");
    const current = snapshot.categories[index];
    if (current.kind === "expense" && current.name.toLocaleLowerCase() === FAMILY_USAGE_CATEGORY.toLocaleLowerCase()) throw new Error("Family usage is managed automatically by TNG Card.");
    if (input.kind !== current.kind) throw new Error("A category type cannot be changed.");
    const name = input.name.trim(); if (/^others?$/i.test(name)) throw new Error("Choose a more specific category name.");
    const duplicate = snapshot.categories.find((item) => item.id !== id && item.kind === current.kind && item.name.toLocaleLowerCase() === name.toLocaleLowerCase());
    if (duplicate) throw new Error(`The ${duplicate.name} category already exists.`);
    snapshot.categories[index] = { ...current, name };
    snapshot.transactions = snapshot.transactions.map((item) => item.kind === current.kind && item.category?.toLocaleLowerCase() === current.name.toLocaleLowerCase() ? { ...item, category: name, updatedAt: new Date().toISOString() } : item);
    await this.commit(snapshot); return snapshot.categories[index];
  }

  async setCategoryArchived(id: string, archived: boolean) {
    const snapshot = await this.loadSnapshot(); const index = snapshot.categories.findIndex((item) => item.id === id);
    if (index < 0) throw new Error("Category not found."); const current = snapshot.categories[index];
    if (current.kind === "expense" && current.name.toLocaleLowerCase() === FAMILY_USAGE_CATEGORY.toLocaleLowerCase()) throw new Error("Family usage availability is managed automatically by TNG Card.");
    snapshot.categories[index] = { ...current, hidden: archived }; await this.commit(snapshot); return snapshot.categories[index];
  }

  async deleteCategory(id: string) {
    const snapshot = await this.loadSnapshot(); const category = snapshot.categories.find((item) => item.id === id);
    if (!category) throw new Error("Category not found.");
    if (category.kind === "expense" && category.name.toLocaleLowerCase() === FAMILY_USAGE_CATEGORY.toLocaleLowerCase()) throw new Error("Family usage is required for automatic TNG calculations.");
    if (snapshot.transactions.some((item) => item.kind === category.kind && item.category?.toLocaleLowerCase() === category.name.toLocaleLowerCase())) throw new Error("This category is used by transactions. Archive it instead.");
    snapshot.categories = snapshot.categories.filter((item) => item.id !== id); await this.commit(snapshot);
  }

  private requireCategory(snapshot: Snapshot, input: TransactionInput) {
    if (input.kind === "transfer") return;
    const wanted = input.category!.trim().toLocaleLowerCase();
    if (!snapshot.categories.some((item) => item.kind === input.kind && item.name.toLocaleLowerCase() === wanted)) {
      throw new Error("Choose or create a valid category.");
    }
  }

  private requireAccountTransactionRules(snapshot: Snapshot, input: TransactionInput, existing?: FinanceTransaction) {
    const account = snapshot.accounts.find((item) => item.id === input.accountId);
    if (account?.type !== "investment" || input.kind === "transfer") return;
    const preservingLegacyRecord = existing?.accountId === input.accountId && existing.kind === input.kind;
    if (!preservingLegacyRecord) throw new Error("Use Invest or Withdraw for an investment account.");
  }

  async createTransaction(input: TransactionInput) {
    const snapshot = await this.loadSnapshot();
    const accountIds = new Set(snapshot.accounts.map((item) => item.id));
    validateTransaction(input, accountIds); validateExpenseCollections(input, input.collections || [], new Set(snapshot.accounts.filter((item) => item.type === "liquid").map((item) => item.id))); this.requireCategory(snapshot, input); this.requireAccountTransactionRules(snapshot, input);
    const now = new Date().toISOString();
    const { collections = [], ...transactionInput } = input;
    const transaction: FinanceTransaction = {
      ...transactionInput, destinationAccountId: input.kind === "transfer" ? input.destinationAccountId : null,
      category: input.kind === "transfer" ? null : input.category?.trim() || null,
      description: input.description?.trim() || null, systemManaged: false, tngCheckpointId: null,
      intervalStart: null, intervalEnd: null, id: newId("txn"), createdAt: now, updatedAt: now,
    };
    snapshot.transactions.push(transaction);
    snapshot.expenseCollections.push(...collections.map((row) => ({ id: newId("col"), transactionId: transaction.id, personName: row.personName.trim(), amount: row.amount, collected: row.collected, receivingAccountId: row.collected ? row.receivingAccountId : null, collectedDate: row.collected ? row.collectedDate : null, createdAt: now, updatedAt: now })));
    snapshot.settings.lastAccountId = input.accountId;
    await this.commit(snapshot); return transaction;
  }

  async updateTransaction(id: string, input: TransactionInput) {
    const snapshot = await this.loadSnapshot();
    const index = snapshot.transactions.findIndex((item) => item.id === id);
    if (index < 0) throw new Error("Transaction not found.");
    if (snapshot.transactions[index].systemManaged) throw new Error("Family usage is managed from TNG balance checkpoints.");
    const accountIds = new Set(snapshot.accounts.map((item) => item.id)); const rows = input.collections || [];
    validateTransaction(input, accountIds); validateExpenseCollections(input, rows, new Set(snapshot.accounts.filter((item) => item.type === "liquid").map((item) => item.id))); this.requireCategory(snapshot, input);
    this.requireAccountTransactionRules(snapshot, input, snapshot.transactions[index]);
    const existingRows = snapshot.expenseCollections.filter((item) => item.transactionId === id);
    if (rows.some((row) => row.id && !existingRows.some((item) => item.id === row.id))) throw new Error("A collection row no longer exists.");
    const { collections: _collections, ...transactionInput } = input;
    const transaction: FinanceTransaction = {
      ...snapshot.transactions[index], ...transactionInput,
      destinationAccountId: input.kind === "transfer" ? input.destinationAccountId : null,
      category: input.kind === "transfer" ? null : input.category?.trim() || null,
      description: input.description?.trim() || null, systemManaged: false, tngCheckpointId: null,
      intervalStart: null, intervalEnd: null, updatedAt: new Date().toISOString(),
    };
    const now = new Date().toISOString();
    snapshot.transactions[index] = transaction;
    snapshot.expenseCollections = [...snapshot.expenseCollections.filter((item) => item.transactionId !== id), ...rows.map((row) => { const existing = existingRows.find((item) => item.id === row.id); return { id: existing?.id || newId("col"), transactionId: id, personName: row.personName.trim(), amount: row.amount, collected: row.collected, receivingAccountId: row.collected ? row.receivingAccountId : null, collectedDate: row.collected ? row.collectedDate : null, createdAt: existing?.createdAt || now, updatedAt: now }; })];
    snapshot.settings.lastAccountId = input.accountId;
    await this.commit(snapshot); return transaction;
  }

  async deleteTransaction(id: string) {
    const snapshot = await this.loadSnapshot();
    const item = snapshot.transactions.find((transaction) => transaction.id === id);
    if (!item) throw new Error("Transaction not found.");
    if (item.systemManaged) throw new Error("Family usage is managed from TNG balance checkpoints.");
    snapshot.transactions = snapshot.transactions.filter((transaction) => transaction.id !== id);
    snapshot.expenseCollections = snapshot.expenseCollections.filter((row) => row.transactionId !== id);
    await this.commit(snapshot);
  }

  async createValuation(input: ValuationInput) {
    const snapshot = await this.loadSnapshot();
    validateValuation(input, new Set(snapshot.accounts.map((item) => item.id)));
    if (snapshot.accounts.find((item) => item.id === input.accountId)?.type !== "investment") {
      throw new Error("Valuation updates are available only for investments.");
    }
    const valuation: Valuation = { ...input, note: input.note?.trim() || null, id: newId("val"), createdAt: new Date().toISOString() };
    snapshot.valuations.push(valuation); await this.commit(snapshot); return valuation;
  }

  async deleteValuation(id: string) {
    const snapshot = await this.loadSnapshot();
    const before = snapshot.valuations.length;
    snapshot.valuations = snapshot.valuations.filter((item) => item.id !== id);
    if (snapshot.valuations.length === before) throw new Error("Valuation not found.");
    await this.commit(snapshot);
  }

  async configureTng(input: TngSetupInput) {
    validateTngCheckpoint(input.baseline);
    const snapshot = await this.loadSnapshot();
    const cardName = input.cardName.trim();
    if (!cardName) throw new Error("Card name is required.");
    const now = new Date().toISOString();
    const account: Account = {
      id: newId("acc"), name: cardName, type: "liquid", openingBalance: input.baseline.reportedBalance,
      color: "#0f766e", createdAt: now, updatedAt: now,
    };
    snapshot.accounts.push(account);
    const cardId = newId("tng");
    snapshot.tngCards.push({ id: cardId, accountId: account.id, createdAt: now, updatedAt: now });
    snapshot.tngCheckpoints.push({ id: newId("tcp"), cardId, ...input.baseline, createdAt: now, updatedAt: now });
    await this.commit(snapshot);
  }

  async createTngCheckpoint(cardId: string, input: TngCheckpointInput) {
    validateTngCheckpoint(input);
    const snapshot = await this.loadSnapshot();
    if (!snapshot.tngCards.some((item) => item.id === cardId)) throw new Error("TNG card not found.");
    if (snapshot.tngCheckpoints.some((item) => item.cardId === cardId && item.effectiveAt === input.effectiveAt)) throw new Error("A balance update already exists at this exact time for this card.");
    const now = new Date().toISOString();
    const checkpoint: TngCheckpoint = { id: newId("tcp"), cardId, ...input, createdAt: now, updatedAt: now };
    snapshot.tngCheckpoints.push(checkpoint);
    assertNewCheckpointIsValid(snapshot, checkpoint.id);
    await this.commit(snapshot); return checkpoint;
  }

  async updateTngCheckpoint(id: string, input: TngCheckpointInput) {
    validateTngCheckpoint(input);
    const snapshot = await this.loadSnapshot();
    const index = snapshot.tngCheckpoints.findIndex((item) => item.id === id);
    if (index < 0) throw new Error("Balance checkpoint not found.");
    const cardId = snapshot.tngCheckpoints[index].cardId;
    if (snapshot.tngCheckpoints.some((item) => item.id !== id && item.cardId === cardId && item.effectiveAt === input.effectiveAt)) throw new Error("A balance update already exists at this exact time for this card.");
    const checkpoint = { ...snapshot.tngCheckpoints[index], ...input, updatedAt: new Date().toISOString() };
    snapshot.tngCheckpoints[index] = checkpoint; await this.commit(snapshot); return checkpoint;
  }

  async deleteTngCheckpoint(id: string) {
    const snapshot = await this.loadSnapshot();
    if (!snapshot.tngCheckpoints.some((item) => item.id === id)) throw new Error("Balance checkpoint not found.");
    const checkpoint = snapshot.tngCheckpoints.find((item) => item.id === id)!;
    if (snapshot.tngCheckpoints.filter((item) => item.cardId === checkpoint.cardId).length === 1) throw new Error("The baseline cannot be deleted while the TNG card is configured.");
    snapshot.tngCheckpoints = snapshot.tngCheckpoints.filter((item) => item.id !== id);
    await this.commit(snapshot);
  }

  async updateSettings(input: Partial<Settings>) {
    const snapshot = await this.loadSnapshot();
    snapshot.settings = { ...snapshot.settings, ...input }; await this.commit(snapshot);
  }

  async restore(input: QianBackup) {
    const backup = validateBackup(input); await this.commit(clone(backup.data));
  }
}

export class BrowserStore extends SnapshotStore {
  private snapshot: Snapshot = initialSnapshot();
  private readonly key = "qian-browser-preview-v1";
  private readonly legacyKey = "qianlai-browser-preview-v1";
  async initialize() {
    const saved = localStorage.getItem(this.key) ?? localStorage.getItem(this.legacyKey);
    if (saved) {
      try { this.snapshot = validateBackup(JSON.parse(saved)).data; }
      catch { localStorage.removeItem(this.key); this.snapshot = initialSnapshot(); }
    }
    addMissingCategories(this.snapshot); this.persist();
  }
  protected async loadSnapshot() { await requireUnlocked(); return clone(this.snapshot); }
  protected async saveSnapshot(snapshot: Snapshot) { await requireUnlocked(); this.snapshot = clone(snapshot); this.persist(); }
  private persist() {
    const backup: QianBackup = { format: "qian-backup", version: 6, exportedAt: new Date().toISOString(), data: this.snapshot };
    localStorage.setItem(this.key, JSON.stringify(backup));
    localStorage.removeItem(this.legacyKey);
  }
}

type SqlDatabase = {
  execute(query: string, bindValues?: unknown[]): Promise<unknown>;
  select<T>(query: string, bindValues?: unknown[]): Promise<T>;
};

class SqliteStore extends SnapshotStore {
  private db: SqlDatabase | null = null;
  private get database() { if (!this.db) throw new Error("Database is not ready."); return this.db; }

  async initialize() {
    const [{ default: Database }, url] = await Promise.all([import("@tauri-apps/plugin-sql"), invoke<string>("database_url")]);
    this.db = await Database.load(url);
    await this.database.execute("PRAGMA foreign_keys = ON");
    await this.database.execute(`CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN ('liquid','investment','other')),
      opening_balance INTEGER NOT NULL CHECK(opening_balance >= 0), created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    const accountColumns = await this.database.select<Array<{ name: string }>>("PRAGMA table_info(accounts)");
    if (!accountColumns.some((item) => item.name === "color")) await this.database.execute("ALTER TABLE accounts ADD COLUMN color TEXT NOT NULL DEFAULT '#166534'");
    await this.database.execute("UPDATE accounts SET type = 'investment' WHERE type = 'other'");
    await this.database.execute(`CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('expense','income','transfer')), amount INTEGER NOT NULL CHECK(amount > 0),
      account_id TEXT NOT NULL REFERENCES accounts(id), destination_account_id TEXT REFERENCES accounts(id), category TEXT,
      date TEXT NOT NULL, description TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      effective_at TEXT, system_managed INTEGER NOT NULL DEFAULT 0, tng_checkpoint_id TEXT, interval_start TEXT, interval_end TEXT,
      CHECK(kind != 'transfer' OR (destination_account_id IS NOT NULL AND destination_account_id != account_id)))`);
    const columns = await this.database.select<Array<{ name: string }>>("PRAGMA table_info(transactions)");
    const names = new Set(columns.map((item) => item.name));
    for (const [name, sql] of [
      ["effective_at", "ALTER TABLE transactions ADD COLUMN effective_at TEXT"],
      ["system_managed", "ALTER TABLE transactions ADD COLUMN system_managed INTEGER NOT NULL DEFAULT 0"],
      ["tng_checkpoint_id", "ALTER TABLE transactions ADD COLUMN tng_checkpoint_id TEXT"],
      ["interval_start", "ALTER TABLE transactions ADD COLUMN interval_start TEXT"],
      ["interval_end", "ALTER TABLE transactions ADD COLUMN interval_end TEXT"],
    ] as const) if (!names.has(name)) await this.database.execute(sql);
    await this.database.execute(`CREATE TABLE IF NOT EXISTS valuations (
      id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), value INTEGER NOT NULL CHECK(value >= 0),
      date TEXT NOT NULL, note TEXT, created_at TEXT NOT NULL)`);
    await this.database.execute(`CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE, kind TEXT NOT NULL CHECK(kind IN ('expense','income')),
      hidden INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, UNIQUE(kind, name))`);
    await this.database.execute(`CREATE TABLE IF NOT EXISTS expense_collections (
      id TEXT PRIMARY KEY, transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      person_name TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount > 0), collected INTEGER NOT NULL DEFAULT 0,
      receiving_account_id TEXT REFERENCES accounts(id), collected_date TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    await this.database.execute(`CREATE TABLE IF NOT EXISTS tng_card (
      singleton INTEGER PRIMARY KEY CHECK(singleton = 1), account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    await this.database.execute(`CREATE TABLE IF NOT EXISTS tng_checkpoints (
      id TEXT PRIMARY KEY, reported_balance INTEGER NOT NULL CHECK(reported_balance >= 0), effective_at TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    await this.database.execute(`CREATE TABLE IF NOT EXISTS tng_cards (
      id TEXT PRIMARY KEY, account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id), created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    await this.database.execute(`CREATE TABLE IF NOT EXISTS tng_card_checkpoints (
      id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES tng_cards(id), reported_balance INTEGER NOT NULL CHECK(reported_balance >= 0),
      effective_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(card_id,effective_at))`);
    await this.database.execute(`INSERT OR IGNORE INTO tng_cards(id,account_id,created_at,updated_at)
      SELECT 'tng_migrated_' || account_id,account_id,created_at,updated_at FROM tng_card`);
    await this.database.execute(`INSERT OR IGNORE INTO tng_card_checkpoints(id,card_id,reported_balance,effective_at,created_at,updated_at)
      SELECT c.id,'tng_migrated_' || t.account_id,c.reported_balance,c.effective_at,c.created_at,c.updated_at
      FROM tng_checkpoints c CROSS JOIN tng_card t`);
    await this.database.execute("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    await this.database.execute("INSERT OR IGNORE INTO settings(key,value) VALUES ('currency','MYR')");
    await this.database.execute("CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date)");
    await this.database.execute("CREATE INDEX IF NOT EXISTS idx_transactions_account ON transactions(account_id)");
    await this.database.execute("CREATE INDEX IF NOT EXISTS idx_transactions_effective ON transactions(effective_at)");
    await this.database.execute("CREATE INDEX IF NOT EXISTS idx_collections_transaction ON expense_collections(transaction_id)");
    await this.database.execute("CREATE INDEX IF NOT EXISTS idx_collections_account ON expense_collections(receiving_account_id)");
    await this.database.execute("CREATE INDEX IF NOT EXISTS idx_valuations_account ON valuations(account_id)");
    await this.database.execute(`CREATE TRIGGER IF NOT EXISTS remember_account_after_insert AFTER INSERT ON transactions BEGIN
      INSERT OR REPLACE INTO settings(key,value) VALUES ('lastAccountId',NEW.account_id); END`);
    await this.database.execute(`CREATE TRIGGER IF NOT EXISTS remember_account_after_update AFTER UPDATE ON transactions BEGIN
      INSERT OR REPLACE INTO settings(key,value) VALUES ('lastAccountId',NEW.account_id); END`);
    await this.installRestoreTrigger();
    const snapshot = await this.loadSnapshot();
    if (addMissingCategories(snapshot)) await this.saveSnapshot(snapshot);
  }

  private async installRestoreTrigger() {
    await this.database.execute("DROP TRIGGER IF EXISTS restore_from_json");
    await this.database.execute("DROP TABLE IF EXISTS restore_requests");
    await this.database.execute("CREATE TABLE restore_requests (payload TEXT NOT NULL)");
    await this.database.execute(`CREATE TRIGGER restore_from_json AFTER INSERT ON restore_requests BEGIN
      DELETE FROM expense_collections; DELETE FROM transactions; DELETE FROM valuations; DELETE FROM tng_card_checkpoints; DELETE FROM tng_cards;
      DELETE FROM tng_checkpoints; DELETE FROM tng_card;
      DELETE FROM categories; DELETE FROM accounts; DELETE FROM settings;
      INSERT INTO accounts(id,name,type,opening_balance,color,created_at,updated_at)
        SELECT json_extract(value,'$.id'),json_extract(value,'$.name'),json_extract(value,'$.type'),CAST(json_extract(value,'$.openingBalance') AS INTEGER),json_extract(value,'$.color'),json_extract(value,'$.createdAt'),json_extract(value,'$.updatedAt') FROM json_each(NEW.payload,'$.data.accounts');
      INSERT INTO categories(id,name,kind,hidden,created_at)
        SELECT json_extract(value,'$.id'),json_extract(value,'$.name'),json_extract(value,'$.kind'),CAST(json_extract(value,'$.hidden') AS INTEGER),json_extract(value,'$.createdAt') FROM json_each(NEW.payload,'$.data.categories');
      INSERT INTO tng_cards(id,account_id,created_at,updated_at)
        SELECT json_extract(value,'$.id'),json_extract(value,'$.accountId'),json_extract(value,'$.createdAt'),json_extract(value,'$.updatedAt') FROM json_each(NEW.payload,'$.data.tngCards');
      INSERT INTO tng_card_checkpoints(id,card_id,reported_balance,effective_at,created_at,updated_at)
        SELECT json_extract(value,'$.id'),json_extract(value,'$.cardId'),CAST(json_extract(value,'$.reportedBalance') AS INTEGER),json_extract(value,'$.effectiveAt'),json_extract(value,'$.createdAt'),json_extract(value,'$.updatedAt') FROM json_each(NEW.payload,'$.data.tngCheckpoints');
      INSERT INTO transactions(id,kind,amount,account_id,destination_account_id,category,date,effective_at,description,system_managed,tng_checkpoint_id,interval_start,interval_end,created_at,updated_at)
        SELECT json_extract(value,'$.id'),json_extract(value,'$.kind'),CAST(json_extract(value,'$.amount') AS INTEGER),json_extract(value,'$.accountId'),json_extract(value,'$.destinationAccountId'),json_extract(value,'$.category'),json_extract(value,'$.date'),json_extract(value,'$.effectiveAt'),json_extract(value,'$.description'),CAST(json_extract(value,'$.systemManaged') AS INTEGER),json_extract(value,'$.tngCheckpointId'),json_extract(value,'$.intervalStart'),json_extract(value,'$.intervalEnd'),json_extract(value,'$.createdAt'),json_extract(value,'$.updatedAt') FROM json_each(NEW.payload,'$.data.transactions');
      INSERT INTO expense_collections(id,transaction_id,person_name,amount,collected,receiving_account_id,collected_date,created_at,updated_at)
        SELECT json_extract(value,'$.id'),json_extract(value,'$.transactionId'),json_extract(value,'$.personName'),CAST(json_extract(value,'$.amount') AS INTEGER),CAST(json_extract(value,'$.collected') AS INTEGER),json_extract(value,'$.receivingAccountId'),json_extract(value,'$.collectedDate'),json_extract(value,'$.createdAt'),json_extract(value,'$.updatedAt') FROM json_each(NEW.payload,'$.data.expenseCollections');
      INSERT INTO valuations(id,account_id,value,date,note,created_at)
        SELECT json_extract(value,'$.id'),json_extract(value,'$.accountId'),CAST(json_extract(value,'$.value') AS INTEGER),json_extract(value,'$.date'),json_extract(value,'$.note'),json_extract(value,'$.createdAt') FROM json_each(NEW.payload,'$.data.valuations');
      INSERT INTO settings(key,value) VALUES ('currency',json_extract(NEW.payload,'$.data.settings.currency'));
      INSERT OR REPLACE INTO settings(key,value) SELECT 'lastAccountId',json_extract(NEW.payload,'$.data.settings.lastAccountId') WHERE json_type(NEW.payload,'$.data.settings.lastAccountId') != 'null';
      DELETE FROM restore_requests;
    END`);
  }

  protected async loadSnapshot(): Promise<Snapshot> {
    await requireUnlocked();
    const [accounts, rawTransactions, rawCollections, valuations, rawCategories, cards, tngCheckpoints, settingsRows] = await Promise.all([
      this.database.select<Account[]>("SELECT id,name,type,opening_balance AS openingBalance,color,created_at AS createdAt,updated_at AS updatedAt FROM accounts ORDER BY created_at"),
      this.database.select<Array<Omit<FinanceTransaction, "systemManaged"> & { systemManaged: number }>>(`SELECT id,kind,amount,account_id AS accountId,destination_account_id AS destinationAccountId,category,date,effective_at AS effectiveAt,description,system_managed AS systemManaged,tng_checkpoint_id AS tngCheckpointId,interval_start AS intervalStart,interval_end AS intervalEnd,created_at AS createdAt,updated_at AS updatedAt FROM transactions ORDER BY date DESC,created_at DESC`),
      this.database.select<Array<Omit<ExpenseCollection, "collected"> & { collected: number }>>(`SELECT id,transaction_id AS transactionId,person_name AS personName,amount,collected,receiving_account_id AS receivingAccountId,collected_date AS collectedDate,created_at AS createdAt,updated_at AS updatedAt FROM expense_collections ORDER BY created_at,id`),
      this.database.select<Valuation[]>("SELECT id,account_id AS accountId,value,date,note,created_at AS createdAt FROM valuations ORDER BY date DESC,created_at DESC"),
      this.database.select<Array<Omit<Category, "hidden"> & { hidden: number }>>("SELECT id,name,kind,hidden,created_at AS createdAt FROM categories ORDER BY name COLLATE NOCASE"),
      this.database.select<TngCard[]>("SELECT id,account_id AS accountId,created_at AS createdAt,updated_at AS updatedAt FROM tng_cards ORDER BY created_at,id"),
      this.database.select<TngCheckpoint[]>("SELECT id,card_id AS cardId,reported_balance AS reportedBalance,effective_at AS effectiveAt,created_at AS createdAt,updated_at AS updatedAt FROM tng_card_checkpoints ORDER BY effective_at"),
      this.database.select<Array<{ key: string; value: string }>>("SELECT key,value FROM settings"),
    ]);
    const rows = Object.fromEntries(settingsRows.map((item) => [item.key, item.value]));
    return {
      accounts,
      transactions: rawTransactions.map((item) => ({ ...item, systemManaged: Boolean(item.systemManaged) })),
      expenseCollections: rawCollections.map((item) => ({ ...item, collected: Boolean(item.collected) })),
      valuations,
      categories: rawCategories.map((item) => ({ ...item, hidden: Boolean(item.hidden) })),
      tngCards: cards, tngCheckpoints,
      settings: { currency: rows.currency || "MYR", lastAccountId: rows.lastAccountId || null },
    };
  }

  protected async saveSnapshot(snapshot: Snapshot) {
    await requireUnlocked();
    const backup: QianBackup = { format: "qian-backup", version: 6, exportedAt: new Date().toISOString(), data: snapshot };
    await this.database.execute("INSERT INTO restore_requests(payload) VALUES (?)", [JSON.stringify(backup)]);
  }
}

let storePromise: Promise<DataStore> | null = null;
export function getStore(): Promise<DataStore> {
  if (!storePromise) storePromise = (async () => {
    const store: DataStore = isTauri() ? new SqliteStore() : new BrowserStore(); await store.initialize(); return store;
  })();
  return storePromise;
}

export async function writeBackupFile(name: string, content: string): Promise<boolean> {
  if (isTauri()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const path = await save({ defaultPath: name, filters: [{ name: "Qian backup", extensions: ["json"] }] });
    if (!path) return false; await invoke("write_backup", { path, content }); return true;
  }
  const link = document.createElement("a"); link.href = URL.createObjectURL(new Blob([content], { type: "application/json" }));
  link.download = name; link.click(); URL.revokeObjectURL(link.href); return true;
}

export async function readBackupFile(): Promise<string | null> {
  if (isTauri()) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const path = await open({ multiple: false, filters: [{ name: "Qian backup", extensions: ["json"] }] });
    return path ? invoke<string>("read_backup", { path }) : null;
  }
  return new Promise((resolve, reject) => {
    const input = document.createElement("input"); input.type = "file"; input.accept = ".json,application/json";
    input.onchange = async () => { try { resolve(input.files?.[0] ? await input.files[0].text() : null); } catch (error) { reject(error); } };
    input.click();
  });
}
