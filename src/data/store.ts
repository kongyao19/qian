import { invoke, isTauri } from "@tauri-apps/api/core";
import { newId } from "../lib/utils";
import { adoptBackupPassword, authorizeSensitiveAction, hasAppPassword, initializeAppLock, removeAppPassword, requireUnlocked } from "./auth";
import { backupRequiresPassword, decryptBackup, parseBackup } from "./backup";
import { investmentCategory, reportingTransactions, validateInvestmentHistory } from "./calculations";
import { accountInvestmentHoldings, selectableInvestmentHoldings } from "./investment-holdings";
import { familyUsageCategory, reconcileTng, reportingKind } from "./tng";
import type {
  Account, AccountInput, Category, CategoryInput, CurrencyDefinition, DataStore, ExpenseCollection, FinanceTransaction, InvestmentHolding, QianBackup,
  Settings, Snapshot, TngCard, TngCheckpoint, TngCheckpointInput, TngSetupInput, TransactionInput,
  Valuation, ValuationInput,
} from "./types";
import { BACKUP_VERSION, DEFAULT_EXPENSE_CATEGORIES } from "./types";
import { accountCurrencies, accountCurrency, currencyInUse, defaultCurrencies, toMyr } from "./currency";
import {
  validateAccount, validateBackup, validateCategory, validateCurrency, validateExpenseCollections, validateInvestmentHolding, validateTngCheckpoint, validateTransaction, validateTransactionHolding, validateValuation,
} from "./validation";

function clone<T>(value: T): T { return structuredClone(value); }
// Keep entry order deterministic even when consecutive saves share a millisecond.
function nextRecordedAt(snapshot: Snapshot): string {
  const latest = [...snapshot.accounts, ...snapshot.transactions, ...snapshot.valuations, ...snapshot.tngCheckpoints, ...snapshot.expenseCollections]
    .reduce((max, item) => Math.max(max, Date.parse(item.createdAt) || 0, ("updatedAt" in item ? Date.parse(item.updatedAt) : 0) || 0), 0);
  return new Date(Math.max(Date.now(), latest + 1)).toISOString();
}
function initialSnapshot(): Snapshot {
  const createdAt = new Date().toISOString();
  return {
    currencies: defaultCurrencies(createdAt), accounts: [], transactions: [], expenseCollections: [], valuations: [], tngCards: [], tngCheckpoints: [],
    categories: DEFAULT_EXPENSE_CATEGORIES.map((name, index) => ({
      id: `cat_default_${index + 1}`, name, kind: "expense", hidden: false, createdAt,
    })),
    settings: { currency: "MYR", lastAccountId: null },
  };
}

function addMissingCategories(snapshot: Snapshot): boolean {
  let changed = false;
  const previousGain = snapshot.categories.find((item) => item.kind === "income" && item.name === "Investment gain"
    && !snapshot.settings.investmentGainCategoryId);
  if (previousGain) {
    const investment = snapshot.categories.find((item) => item.kind === "income" && item.name.toLocaleLowerCase() === "investment");
    if (investment) snapshot.categories = snapshot.categories.filter((item) => item.id !== previousGain.id);
    else previousGain.name = "Investment";
    snapshot.settings.investmentGainCategoryId = investment?.id || previousGain.id;
    snapshot.transactions.forEach((item) => {
      if (item.kind === "income" && item.category === "Investment gain") item.category = investment?.name || "Investment";
    });
    changed = true;
  }
  const transactions = reportingTransactions(snapshot);
  const referenced = new Set(transactions.filter((item) => item.kind !== "transfer" && item.category)
    .map((item) => `${item.kind}:${item.category!.trim().toLocaleLowerCase()}`));
  const beforePrune = snapshot.categories.length;
  const retiredDefault = (item: Category) => /^cat_default_/.test(item.id) && /^(food|parking|supper)$/i.test(item.name.trim());
  snapshot.categories = snapshot.categories.filter((item) => !retiredDefault(item)
    || referenced.has(`${item.kind}:${item.name.trim().toLocaleLowerCase()}`));
  if (snapshot.categories.length !== beforePrune) changed = true;
  for (const item of snapshot.categories) {
    if (retiredDefault(item) && !item.hidden) { item.hidden = true; changed = true; }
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
  transactions.forEach((item) => {
    if (item.kind === "expense" && item.category) add(item.category, "expense");
    if (item.kind === "income" && item.category && !item.systemManaged) add(item.category, "income");
  });
  if (!snapshot.settings.investmentGainCategoryId) {
    const gain = snapshot.categories.find((item) => item.kind === "income" && item.name === "Investment");
    if (gain) { snapshot.settings.investmentGainCategoryId = gain.id; changed = true; }
  }
  if (snapshot.tngCards.length) add(familyUsageCategory(snapshot), "expense");
  return changed;
}

abstract class SnapshotStore implements DataStore {
  abstract initialize(): Promise<void>;
  protected abstract loadSnapshot(): Promise<Snapshot>;
  protected abstract saveSnapshot(snapshot: Snapshot): Promise<void>;

  async getSnapshot() {
    const snapshot = await this.loadSnapshot();
    const reconciled = reconcileTng(snapshot);
    const orderedTransactions = (value: Snapshot) => [...value.transactions].sort((a, b) => a.id.localeCompare(b.id));
    if (JSON.stringify(orderedTransactions(reconciled)) !== JSON.stringify(orderedTransactions(snapshot))) await this.saveSnapshot(reconciled);
    return clone(reconciled);
  }

  protected async commit(snapshot: Snapshot) {
    addMissingCategories(snapshot);
    const reconciled = reconcileTng(snapshot);
    // Existing receipts remain intact; create/update validate all submitted collections against current rules.
    validateBackup({ format: "qian-backup", version: BACKUP_VERSION, exportedAt: new Date().toISOString(), data: reconciled }, { allowLegacyCollections: true });
    await this.saveSnapshot(reconciled);
  }

  async createAccount(input: AccountInput) {
    validateAccount(input);
    if (input.investmentHoldings?.every((holding) => holding.archivedAt)) throw new Error("Add at least one holding to this investment account.");
    const snapshot = await this.loadSnapshot();
    const currencyCode = input.currencyCode ?? input.currencyBalances?.[0]?.currencyCode ?? "MYR"; const currentRate = currencyCode === "MYR" ? 100 : input.currentRate ?? input.currencyBalances?.[0]?.currentRate ?? null;
    const requested = input.currencyBalances || [{ currencyCode, openingBalance: input.openingBalance, currentRate: currentRate!, rateUpdatedAt: "" }];
    if (input.type === "investment" && requested.length !== 1) throw new Error("Investment accounts support only one currency.");
    if (requested.some((holding) => !snapshot.currencies.some((item) => item.code === holding.currencyCode && !item.archived))) throw new Error("Choose only available currencies.");
    const now = nextRecordedAt(snapshot);
    const currencyBalances = requested.map((item) => ({ ...item, currentRate: item.currencyCode === "MYR" ? 100 : item.currentRate, rateUpdatedAt: now }));
    const primary = currencyBalances[0];
    const investmentHoldings = input.investmentHoldings?.map((holding) => ({ ...holding, name: holding.name.trim() }));
    const account: Account = { ...input, investmentHoldings, openingBalance: primary.openingBalance, currencyCode: primary.currencyCode, currentRate: primary.currentRate, currencyBalances, rateUpdatedAt: now, deletedAt: null, name: input.name.trim(), id: newId("acc"), createdAt: now, updatedAt: now };
    if (!investmentHoldings) delete account.investmentHoldings;
    snapshot.accounts.push(account); await this.commit(snapshot); return account;
  }

  async updateAccount(id: string, input: AccountInput) {
    validateAccount(input);
    const snapshot = await this.loadSnapshot();
    const index = snapshot.accounts.findIndex((item) => item.id === id);
    if (index < 0 || snapshot.accounts[index].deletedAt) throw new Error("Account not found.");
    const current = snapshot.accounts[index]; const now = nextRecordedAt(snapshot);
    const requested = input.currencyBalances || accountCurrencies(current);
    const hasHistory = current.openingBalance !== 0
      || snapshot.transactions.some((item) => item.accountId === id || item.destinationAccountId === id)
      || snapshot.valuations.some((item) => item.accountId === id)
      || snapshot.expenseCollections.some((item) => item.receivingAccountId === id);
    if (input.type !== current.type && hasHistory) throw new Error("An account with a balance or activity cannot change type.");
    if (input.type === "investment" && requested.length !== 1) throw new Error("Investment accounts support only one currency.");
    if (requested.some((holding) => !snapshot.currencies.some((item) => item.code === holding.currencyCode))) throw new Error("Choose only valid currencies.");
    const usedCodes = new Set(snapshot.transactions.flatMap((item) => item.accountId === id ? [item.currencyCode] : item.destinationAccountId === id ? [item.destinationCurrencyCode || item.currencyCode] : []));
    accountCurrencies(current).filter((item) => item.openingBalance !== 0).forEach((item) => usedCodes.add(item.currencyCode));
    snapshot.expenseCollections.filter((item) => item.receivingAccountId === id && item.receivedCurrencyCode).forEach((item) => usedCodes.add(item.receivedCurrencyCode!));
    if (snapshot.valuations.some((item) => item.accountId === id)) usedCodes.add(current.currencyCode);
    if ([...usedCodes].some((code) => !requested.some((item) => item.currencyCode === code))) throw new Error("A currency with transaction history cannot be removed from this account.");
    if (snapshot.tngCards.some((card) => card.accountId === id)) {
      if (input.type !== "liquid") throw new Error("A TNG card must remain Liquid cash.");
      if (input.openingBalance !== snapshot.accounts[index].openingBalance) throw new Error("Correct a TNG balance through its reported-balance checkpoints.");
    }
    const oldByCode = new Map(accountCurrencies(current).map((item) => [item.currencyCode, item]));
    const currencyBalances = requested.map((item) => ({ ...item, currentRate: item.currencyCode === "MYR" ? 100 : item.currentRate, rateUpdatedAt: oldByCode.get(item.currencyCode)?.currentRate === item.currentRate ? oldByCode.get(item.currencyCode)!.rateUpdatedAt : now }));
    const primary = currencyBalances[0];
    let investmentHoldings = input.type === "investment" ? current.investmentHoldings : undefined;
    if (input.type === "investment" && input.investmentHoldings) {
      const active = input.investmentHoldings.filter((holding) => !holding.archivedAt).map((holding) => ({ ...holding, name: holding.name.trim() }));
      const activeIds = new Set(active.map((holding) => holding.id));
      const previous = current.type === "investment" ? accountInvestmentHoldings(current) : [];
      if (previous.some((holding) => holding.archivedAt && activeIds.has(holding.id))) throw new Error("A removed holding cannot be reactivated in Edit details.");
      const archived = previous.filter((holding) => !activeIds.has(holding.id))
        .map((holding) => holding.archivedAt ? holding : { ...holding, archivedAt: now });
      investmentHoldings = [...active, ...archived];
    }
    const account = { ...current, ...input, investmentHoldings, openingBalance: primary.openingBalance, currencyCode: primary.currencyCode, currentRate: primary.currentRate, currencyBalances, rateUpdatedAt: primary.rateUpdatedAt, name: input.name.trim(), updatedAt: now };
    if (!investmentHoldings) delete account.investmentHoldings;
    validateAccount(account);
    snapshot.accounts[index] = account; validateInvestmentHistory(snapshot, [id]); await this.commit(snapshot); return account;
  }

  async createInvestmentHolding(accountId: string, name: string): Promise<InvestmentHolding> {
    const snapshot = await this.loadSnapshot();
    const account = snapshot.accounts.find((item) => item.id === accountId && item.type === "investment" && !item.deletedAt);
    if (!account) throw new Error("Investment account not found.");
    const holding = { id: newId("holding"), name: name.trim(), openingBalance: 0 };
    account.investmentHoldings = [...accountInvestmentHoldings(account), holding];
    account.updatedAt = nextRecordedAt(snapshot);
    validateAccount(account);
    await this.commit(snapshot);
    return holding;
  }

  async deleteInvestmentHolding(accountId: string, holdingId: string) {
    const snapshot = await this.loadSnapshot();
    const account = snapshot.accounts.find((item) => item.id === accountId && item.type === "investment" && !item.deletedAt);
    if (!account) throw new Error("Investment account not found.");
    validateInvestmentHolding(account, holdingId, "active");
    const archivedAt = nextRecordedAt(snapshot);
    account.investmentHoldings = accountInvestmentHoldings(account)
      .map((holding) => holding.id === holdingId ? { ...holding, archivedAt } : holding);
    account.openingBalance = selectableInvestmentHoldings(account).reduce((sum, holding) => sum + holding.openingBalance, 0);
    account.currencyBalances = accountCurrencies(account).map((currency) => currency.currencyCode === account.currencyCode
      ? { ...currency, openingBalance: account.openingBalance }
      : currency);
    account.updatedAt = archivedAt;
    await this.commit(snapshot);
  }

  async deleteAccount(id: string) {
    const snapshot = await this.loadSnapshot();
    const account = snapshot.accounts.find((item) => item.id === id);
    if (!account || account.deletedAt) throw new Error("Account not found.");
    const cardIds = new Set(snapshot.tngCards.filter((item) => item.accountId === id).map((item) => item.id));
    const preserveHistory = account.type === "investment";
    const removedTransactionIds = new Set(snapshot.transactions.filter((item) => !preserveHistory && item.kind !== "transfer" && item.accountId === id).map((item) => item.id));
    snapshot.expenseCollections = snapshot.expenseCollections.filter((item) => !removedTransactionIds.has(item.transactionId) && (preserveHistory || item.receivingAccountId !== id));
    snapshot.transactions = snapshot.transactions.filter((item) => !removedTransactionIds.has(item.id));
    snapshot.valuations = snapshot.valuations.filter((item) => preserveHistory || item.accountId !== id);
    snapshot.tngCheckpoints = snapshot.tngCheckpoints.filter((item) => !cardIds.has(item.cardId));
    snapshot.tngCards = snapshot.tngCards.filter((item) => item.accountId !== id);
    account.deletedAt = new Date().toISOString(); account.updatedAt = account.deletedAt;
    if (snapshot.settings.lastAccountId === id) snapshot.settings.lastAccountId = null;
    await this.commit(snapshot);
  }

  async updateAccountRate(id: string, rate: number) {
    const snapshot = await this.loadSnapshot(); const index = snapshot.accounts.findIndex((item) => item.id === id);
    if (index < 0 || snapshot.accounts[index].deletedAt) throw new Error("Account not found.");
    const current = snapshot.accounts[index];
    if (current.currencyCode === "MYR") throw new Error("MYR always uses a 1.00 rate.");
    if (!Number.isSafeInteger(rate) || rate <= 0) throw new Error("Enter a positive conversion rate.");
    const now = nextRecordedAt(snapshot);
    snapshot.accounts[index] = { ...current, currentRate: rate, rateUpdatedAt: now, currencyBalances: accountCurrencies(current).map((item) => item.currencyCode === current.currencyCode ? { ...item, currentRate: rate, rateUpdatedAt: now } : item), updatedAt: now };
    await this.commit(snapshot); return snapshot.accounts[index];
  }

  async createCurrency(input: Pick<CurrencyDefinition, "code" | "name" | "symbol">) {
    const normalized = { code: input.code.trim().toUpperCase(), name: input.name.trim(), symbol: input.symbol?.trim() || null };
    validateCurrency(normalized); const snapshot = await this.loadSnapshot();
    if (snapshot.currencies.some((item) => item.code.toLocaleLowerCase() === normalized.code.toLocaleLowerCase())) throw new Error("That currency code already exists.");
    const currency: CurrencyDefinition = { ...normalized, builtIn: false, archived: false, createdAt: new Date().toISOString() };
    snapshot.currencies.push(currency); await this.commit(snapshot); return currency;
  }

  async updateCurrency(code: string, input: Pick<CurrencyDefinition, "code" | "name" | "symbol">) {
    const snapshot = await this.loadSnapshot();
    const index = snapshot.currencies.findIndex((item) => item.code === code);
    if (index < 0) throw new Error("Currency not found.");
    if (code === "MYR") throw new Error("MYR is the protected reporting currency.");
    const normalized = { code: input.code.trim().toUpperCase(), name: input.name.trim(), symbol: input.symbol?.trim() || null };
    validateCurrency(normalized);
    const current = snapshot.currencies[index];
    if (snapshot.currencies.some((item) => item.code !== code && item.code === normalized.code)) throw new Error("That currency code already exists.");
    snapshot.currencies[index] = { ...current, ...normalized };
    if (normalized.code !== code) {
      const rename = (value: string | null) => value === code ? normalized.code : value;
      snapshot.accounts = snapshot.accounts.map((account) => ({ ...account, currencyCode: rename(account.currencyCode)!,
        currencyBalances: accountCurrencies(account).map((holding) => ({ ...holding, currencyCode: rename(holding.currencyCode)! })) }));
      snapshot.transactions = snapshot.transactions.map((item) => ({ ...item, currencyCode: rename(item.currencyCode)!, destinationCurrencyCode: rename(item.destinationCurrencyCode) }));
      snapshot.expenseCollections = snapshot.expenseCollections.map((item) => ({ ...item, receivedCurrencyCode: rename(item.receivedCurrencyCode) }));
    }
    await this.commit(snapshot); return snapshot.currencies[index];
  }

  async setCurrencyArchived(code: string, archived: boolean) {
    const snapshot = await this.loadSnapshot(); const index = snapshot.currencies.findIndex((item) => item.code === code);
    if (index < 0) throw new Error("Currency not found.");
    if (code === "MYR") throw new Error("MYR is the protected reporting currency.");
    snapshot.currencies[index] = { ...snapshot.currencies[index], archived }; await this.commit(snapshot); return snapshot.currencies[index];
  }

  async deleteCurrency(code: string) {
    const snapshot = await this.loadSnapshot(); const currency = snapshot.currencies.find((item) => item.code === code);
    if (!currency) throw new Error("Currency not found.");
    if (code === "MYR") throw new Error("MYR is the protected reporting currency.");
    if (currencyInUse(snapshot, code)) throw new Error("This currency is used by an account or activity. Archive it instead.");
    snapshot.currencies = snapshot.currencies.filter((item) => item.code !== code); await this.commit(snapshot);
  }

  async createCategory(input: CategoryInput) {
    validateCategory(input);
    const snapshot = await this.loadSnapshot();
    const name = input.name.trim();
    const duplicate = snapshot.categories.find((item) => item.kind === input.kind && item.name.toLocaleLowerCase() === name.toLocaleLowerCase());
    if (duplicate) throw new Error(`The ${duplicate.name} category already exists.`);
    const category: Category = { id: newId("cat"), name, kind: input.kind, hidden: false, createdAt: new Date().toISOString() };
    snapshot.categories.push(category); await this.commit(snapshot); return category;
  }

  async updateCategory(id: string, input: CategoryInput) {
    validateCategory(input); const snapshot = await this.loadSnapshot();
    const index = snapshot.categories.findIndex((item) => item.id === id); if (index < 0) throw new Error("Category not found.");
    const current = snapshot.categories[index];
    if (current.kind === "expense" && current.name === familyUsageCategory(snapshot)) snapshot.settings.familyUsageCategoryId = current.id;
    if (current.name === investmentCategory(snapshot, current.kind)) {
      if (current.kind === "income") snapshot.settings.investmentGainCategoryId = current.id;
      else snapshot.settings.investmentLossCategoryId = current.id;
    }
    if (input.kind !== current.kind) throw new Error("A category type cannot be changed.");
    const name = input.name.trim();
    const duplicate = snapshot.categories.find((item) => item.id !== id && item.kind === current.kind && item.name.toLocaleLowerCase() === name.toLocaleLowerCase());
    if (duplicate) throw new Error(`The ${duplicate.name} category already exists.`);
    snapshot.categories[index] = { ...current, name };
    snapshot.transactions = snapshot.transactions.map((item) => reportingKind(item) === current.kind && item.category?.toLocaleLowerCase() === current.name.toLocaleLowerCase() ? { ...item, category: name, updatedAt: new Date().toISOString() } : item);
    await this.commit(snapshot); return snapshot.categories[index];
  }

  async setCategoryArchived(id: string, archived: boolean) {
    const snapshot = await this.loadSnapshot(); const index = snapshot.categories.findIndex((item) => item.id === id);
    if (index < 0) throw new Error("Category not found."); const current = snapshot.categories[index];
    snapshot.categories[index] = { ...current, hidden: archived }; await this.commit(snapshot); return snapshot.categories[index];
  }

  async deleteCategory(id: string) {
    const snapshot = await this.loadSnapshot(); const category = snapshot.categories.find((item) => item.id === id);
    if (!category) throw new Error("Category not found.");
    if (snapshot.tngCards.length > 0 && category.kind === "expense" && category.name === familyUsageCategory(snapshot)) throw new Error("Family usage is required for automatic TNG calculations.");
    if (reportingTransactions(snapshot).some((item) => reportingKind(item) === category.kind && item.category?.toLocaleLowerCase() === category.name.toLocaleLowerCase())) throw new Error("This category is used by transactions. Archive it instead.");
    if (snapshot.settings.familyUsageCategoryId === id) delete snapshot.settings.familyUsageCategoryId;
    if (snapshot.settings.investmentGainCategoryId === id) delete snapshot.settings.investmentGainCategoryId;
    if (snapshot.settings.investmentLossCategoryId === id) delete snapshot.settings.investmentLossCategoryId;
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

  private requireSameCurrencyTransfer(snapshot: Snapshot, input: TransactionInput) {
    if (input.kind !== "transfer") return;
    const source = snapshot.accounts.find((item) => item.id === input.accountId);
    const destination = snapshot.accounts.find((item) => item.id === input.destinationAccountId);
    const currencyCode = input.currencyCode || source?.currencyCode;
    if (source && destination && currencyCode !== (input.destinationCurrencyCode || currencyCode)) {
      throw new Error("Transfers require two accounts with the same currency.");
    }
  }

  async createTransaction(input: TransactionInput) {
    const snapshot = await this.loadSnapshot();
    const accountIds = new Set(snapshot.accounts.filter((item) => !item.deletedAt).map((item) => item.id));
    validateTransaction(input, accountIds); validateExpenseCollections(input, input.collections || [], snapshot); this.requireCategory(snapshot, input); this.requireAccountTransactionRules(snapshot, input); this.requireSameCurrencyTransfer(snapshot, input);
    const now = nextRecordedAt(snapshot);
    const source = snapshot.accounts.find((item) => item.id === input.accountId)!;
    const destination = snapshot.accounts.find((item) => item.id === input.destinationAccountId);
    validateTransactionHolding(input, source, destination, "active");
    const currencyCode = input.currencyCode || source.currencyCode; const sourceHolding = accountCurrency(source, currencyCode);
    if (!sourceHolding) throw new Error("Choose a currency available on the selected account.");
    const destinationCurrencyCode = input.kind === "transfer" ? input.destinationCurrencyCode || currencyCode : null;
    if (destination && !accountCurrency(destination, destinationCurrencyCode!)) throw new Error("Choose a currency available on the destination account.");
    const rate = currencyCode === "MYR" ? 100 : input.rate ?? sourceHolding.currentRate;
    const myrAmount = toMyr(input.amount, rate);
    const destinationAmount = input.kind === "transfer" ? input.destinationAmount ?? input.amount : null;
    const destinationMyrAmount = destinationAmount === null ? null : toMyr(destinationAmount, accountCurrency(destination!, destinationCurrencyCode!)?.currentRate ?? null);
    if (myrAmount === null || (input.kind === "transfer" && destinationMyrAmount === null)) throw new Error("A valid conversion rate is required.");
    const { collections = [], ...transactionInput } = input;
    const transaction: FinanceTransaction = {
      ...transactionInput, effectiveAt: null, currencyCode, destinationCurrencyCode, rate, myrAmount, destinationAmount, destinationMyrAmount, destinationAccountId: input.kind === "transfer" ? input.destinationAccountId : null,
      category: input.kind === "transfer" ? null : input.category?.trim() || null,
      description: input.description?.trim() || null, systemManaged: false, tngCheckpointId: null,
      intervalStart: null, intervalEnd: null, id: newId("txn"), createdAt: now, updatedAt: now,
    };
    if (transaction.investmentHoldingId == null) delete transaction.investmentHoldingId;
    snapshot.transactions.push(transaction);
    snapshot.expenseCollections.push(...collections.map((row) => { const receiving = snapshot.accounts.find((item) => item.id === row.receivingAccountId); const receivedCurrencyCode = row.collected ? row.receivedCurrencyCode || currencyCode : null; const receivedAmount = row.collected ? row.receivedAmount ?? row.amount : null; return { id: newId("col"), transactionId: transaction.id, personName: row.personName.trim(), amount: row.amount, receivedAmount, receivedCurrencyCode, receivedMyrAmount: receivedAmount === null ? null : toMyr(receivedAmount, accountCurrency(receiving!, receivedCurrencyCode!)?.currentRate ?? null), collected: row.collected, receivingAccountId: row.collected ? row.receivingAccountId : null, collectedDate: row.collected ? row.collectedDate : null, createdAt: now, updatedAt: now }; }));
    snapshot.settings.lastAccountId = input.accountId;
    validateInvestmentHistory(snapshot, [input.accountId, input.destinationAccountId]); await this.commit(snapshot); return transaction;
  }

  async updateTransaction(id: string, input: TransactionInput) {
    const snapshot = await this.loadSnapshot();
    const index = snapshot.transactions.findIndex((item) => item.id === id);
    if (index < 0) throw new Error("Transaction not found.");
    const original = snapshot.transactions[index];
    if (original.systemManaged) throw new Error("Family usage is managed from TNG balance checkpoints.");
    const accountIds = new Set(snapshot.accounts.map((item) => item.id)); const rows = input.collections || [];
    validateTransaction(input, accountIds); validateExpenseCollections(input, rows, snapshot); this.requireCategory(snapshot, input);
    this.requireAccountTransactionRules(snapshot, input, snapshot.transactions[index]); this.requireSameCurrencyTransfer(snapshot, input);
    const existingRows = snapshot.expenseCollections.filter((item) => item.transactionId === id);
    if (rows.some((row) => row.id && !existingRows.some((item) => item.id === row.id))) throw new Error("A collection row no longer exists.");
    const { collections: _collections, ...transactionInput } = input;
    const source = snapshot.accounts.find((item) => item.id === input.accountId)!;
    const destination = snapshot.accounts.find((item) => item.id === input.destinationAccountId);
    const currencyCode = input.currencyCode || source.currencyCode; const sourceHolding = accountCurrency(source, currencyCode);
    if (!sourceHolding) throw new Error("Choose a currency available on the selected account.");
    const destinationCurrencyCode = input.kind === "transfer" ? input.destinationCurrencyCode || currencyCode : null;
    if (destination && !accountCurrency(destination, destinationCurrencyCode!)) throw new Error("Choose a currency available on the destination account.");
    const rate = currencyCode === "MYR" ? 100 : input.rate ?? sourceHolding.currentRate;
    const myrAmount = toMyr(input.amount, rate);
    const destinationAmount = input.kind === "transfer" ? input.destinationAmount ?? input.amount : null;
    const destinationMyrAmount = destinationAmount === null ? null : toMyr(destinationAmount, accountCurrency(destination!, destinationCurrencyCode!)?.currentRate ?? null);
    if (myrAmount === null || (input.kind === "transfer" && destinationMyrAmount === null)) throw new Error("A valid conversion rate is required.");
    const transaction: FinanceTransaction = {
      ...snapshot.transactions[index], ...transactionInput, effectiveAt: null, currencyCode, destinationCurrencyCode, rate, myrAmount, destinationAmount, destinationMyrAmount,
      destinationAccountId: input.kind === "transfer" ? input.destinationAccountId : null,
      category: input.kind === "transfer" ? null : input.category?.trim() || null,
      description: input.description?.trim() || null, systemManaged: false, tngCheckpointId: null,
      intervalStart: null, intervalEnd: null, updatedAt: new Date().toISOString(),
    };
    const now = nextRecordedAt(snapshot);
    validateTransactionHolding(transaction, source, destination, "active", original);
    if (transaction.investmentHoldingId == null) delete transaction.investmentHoldingId;
    snapshot.transactions[index] = transaction;
    snapshot.expenseCollections = [...snapshot.expenseCollections.filter((item) => item.transactionId !== id), ...rows.map((row) => { const existing = existingRows.find((item) => item.id === row.id); const receiving = snapshot.accounts.find((item) => item.id === row.receivingAccountId); const receivedCurrencyCode = row.collected ? row.receivedCurrencyCode || currencyCode : null; const receivedAmount = row.collected ? row.receivedAmount ?? row.amount : null; return { id: existing?.id || newId("col"), transactionId: id, personName: row.personName.trim(), amount: row.amount, receivedAmount, receivedCurrencyCode, receivedMyrAmount: receivedAmount === null ? null : toMyr(receivedAmount, accountCurrency(receiving!, receivedCurrencyCode!)?.currentRate ?? null), collected: row.collected, receivingAccountId: row.collected ? row.receivingAccountId : null, collectedDate: row.collected ? row.collectedDate : null, createdAt: existing?.createdAt || now, updatedAt: existing?.collected && row.collected && existing.collectedDate === row.collectedDate && existing.receivingAccountId === row.receivingAccountId ? existing.updatedAt : now }; })];
    snapshot.settings.lastAccountId = input.accountId;
    validateInvestmentHistory(snapshot, [original.accountId, original.destinationAccountId, input.accountId, input.destinationAccountId]); await this.commit(snapshot); return transaction;
  }

  async deleteTransaction(id: string) {
    const snapshot = await this.loadSnapshot();
    const item = snapshot.transactions.find((transaction) => transaction.id === id);
    if (!item) throw new Error("Transaction not found.");
    if (item.systemManaged) throw new Error("Family usage is managed from TNG balance checkpoints.");
    snapshot.transactions = snapshot.transactions.filter((transaction) => transaction.id !== id);
    snapshot.expenseCollections = snapshot.expenseCollections.filter((row) => row.transactionId !== id);
    validateInvestmentHistory(snapshot, [item.accountId, item.destinationAccountId]); await this.commit(snapshot);
  }

  async createValuation(input: ValuationInput) {
    const snapshot = await this.loadSnapshot();
    validateValuation(input, new Set(snapshot.accounts.filter((item) => !item.deletedAt).map((item) => item.id)));
    const account = snapshot.accounts.find((item) => item.id === input.accountId);
    if (account?.type !== "investment") {
      throw new Error("Valuation updates are available only for investments.");
    }
    validateInvestmentHolding(account, input.investmentHoldingId, "active");
    const valuation: Valuation = { ...input, note: input.note?.trim() || null, id: newId("val"), createdAt: nextRecordedAt(snapshot) };
    if (valuation.investmentHoldingId == null) delete valuation.investmentHoldingId;
    snapshot.valuations.push(valuation); validateInvestmentHistory(snapshot, [input.accountId]); await this.commit(snapshot); return valuation;
  }

  async deleteValuation(id: string) {
    const snapshot = await this.loadSnapshot();
    const valuation = snapshot.valuations.find((item) => item.id === id);
    if (!valuation) throw new Error("Valuation not found.");
    snapshot.valuations = snapshot.valuations.filter((item) => item.id !== id);
    validateInvestmentHistory(snapshot, [valuation.accountId]); await this.commit(snapshot);
  }

  async configureTng(input: TngSetupInput) {
    validateTngCheckpoint(input.baseline);
    const snapshot = await this.loadSnapshot();
    const cardName = input.cardName.trim();
    if (!cardName) throw new Error("Card name is required.");
    const now = nextRecordedAt(snapshot);
    const account: Account = {
      id: newId("acc"), name: cardName, type: "liquid", openingBalance: input.baseline.reportedBalance,
      color: "#0f766e", currencyCode: "MYR", currentRate: 100, rateUpdatedAt: now, currencyBalances: [{ currencyCode: "MYR", openingBalance: input.baseline.reportedBalance, currentRate: 100, rateUpdatedAt: now }], deletedAt: null, createdAt: now, updatedAt: now,
    };
    snapshot.accounts.push(account);
    const cardId = newId("tng");
    snapshot.tngCards.push({ id: cardId, accountId: account.id, createdAt: now, updatedAt: now });
    snapshot.tngCheckpoints.push({ id: newId("tcp"), cardId, ...input.baseline, effectiveAt: input.baseline.effectiveAt.slice(0, 10), createdAt: now, updatedAt: now });
    await this.commit(snapshot);
  }

  async createTngCheckpoint(cardId: string, input: TngCheckpointInput) {
    validateTngCheckpoint(input);
    const snapshot = await this.loadSnapshot();
    if (!snapshot.tngCards.some((item) => item.id === cardId)) throw new Error("TNG card not found.");
    const now = nextRecordedAt(snapshot);
    const checkpoint: TngCheckpoint = { id: newId("tcp"), cardId, ...input, effectiveAt: input.effectiveAt.slice(0, 10), createdAt: now, updatedAt: now };
    snapshot.tngCheckpoints.push(checkpoint);
    await this.commit(snapshot); return checkpoint;
  }

  async updateTngCheckpoint(id: string, input: TngCheckpointInput) {
    validateTngCheckpoint(input);
    const snapshot = await this.loadSnapshot();
    const index = snapshot.tngCheckpoints.findIndex((item) => item.id === id);
    if (index < 0) throw new Error("Balance checkpoint not found.");
    const checkpoint = { ...snapshot.tngCheckpoints[index], ...input, effectiveAt: input.effectiveAt.slice(0, 10), updatedAt: new Date().toISOString() };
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
    snapshot.settings = { ...snapshot.settings, ...input, currency: "MYR" }; await this.commit(snapshot);
  }

  async restore(input: QianBackup) {
    const backup = validateBackup(input); await this.commit(clone(backup.data));
  }

  async reset(password: string) {
    await authorizeSensitiveAction(password);
    const configured = await hasAppPassword();
    const previous = await this.loadSnapshot();
    try {
      await this.commit(initialSnapshot());
      if (configured) await removeAppPassword(password);
      else await initializeAppLock();
    }
    catch (error) { await this.saveSnapshot(previous); throw error; }
  }

  async restoreBackupFile(content: string, password: string | null = null, currentPassword = "") {
    await authorizeSensitiveAction(currentPassword);
    const previous = await this.loadSnapshot();
    const protectedBackup = backupRequiresPassword(content);
    const backup = protectedBackup ? await decryptBackup(content, password || "") : parseBackup(content);
    try {
      await this.commit(clone(backup.data));
      await adoptBackupPassword(protectedBackup ? password : null);
    } catch (error) {
      await this.saveSnapshot(previous);
      throw error;
    }
  }
}

export class BrowserStore extends SnapshotStore {
  private snapshot: Snapshot = initialSnapshot();
  private readonly key = "qian-browser-preview-v1";
  private readonly legacyKey = "qianlai-browser-preview-v1";
  async initialize() {
    const saved = localStorage.getItem(this.key) ?? localStorage.getItem(this.legacyKey);
    if (saved) {
      this.snapshot = validateBackup(JSON.parse(saved), { allowLegacyCollections: true }).data;
    }
    addMissingCategories(this.snapshot); this.persist();
  }
  protected async loadSnapshot() { await requireUnlocked(); return clone(this.snapshot); }
  protected async saveSnapshot(snapshot: Snapshot) { await requireUnlocked(); this.persist(clone(snapshot)); }
  private persist(snapshot = this.snapshot) {
    const backup: QianBackup = { format: "qian-backup", version: BACKUP_VERSION, exportedAt: new Date().toISOString(), data: snapshot };
    localStorage.setItem(this.key, JSON.stringify(backup));
    this.snapshot = snapshot;
    localStorage.removeItem(this.legacyKey);
  }
}

class SqliteStore extends SnapshotStore {
  private readonly database = {
    execute: (query: string, values: unknown[] = []) => invoke<void>("database_execute", { query, values }),
    select: <T>(query: string, values: unknown[] = []) => invoke<T>("database_select", { query, values }),
  };

  async initialize() {
    await this.database.execute("PRAGMA foreign_keys = ON");
    await this.database.execute(`CREATE TABLE IF NOT EXISTS currencies (
      code TEXT PRIMARY KEY COLLATE NOCASE, name TEXT NOT NULL, symbol TEXT, built_in INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)`);
    const currencyCount = await this.database.select<Array<{ count: number }>>("SELECT COUNT(*) AS count FROM currencies");
    if (!currencyCount[0]?.count) {
      for (const currency of defaultCurrencies()) await this.database.execute(
        "INSERT INTO currencies(code,name,symbol,built_in,archived,created_at) VALUES (?,?,?,?,?,?)",
        [currency.code, currency.name, currency.symbol, 1, 0, currency.createdAt],
      );
    }
    await this.database.execute(`CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN ('liquid','investment','other')),
      opening_balance INTEGER NOT NULL CHECK(opening_balance >= 0), created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    const accountColumns = await this.database.select<Array<{ name: string }>>("PRAGMA table_info(accounts)");
    if (!accountColumns.some((item) => item.name === "color")) await this.database.execute("ALTER TABLE accounts ADD COLUMN color TEXT NOT NULL DEFAULT '#166534'");
    if (!accountColumns.some((item) => item.name === "currency_code")) await this.database.execute("ALTER TABLE accounts ADD COLUMN currency_code TEXT NOT NULL DEFAULT 'MYR'");
    if (!accountColumns.some((item) => item.name === "current_rate")) await this.database.execute("ALTER TABLE accounts ADD COLUMN current_rate INTEGER DEFAULT 100");
    if (!accountColumns.some((item) => item.name === "rate_updated_at")) await this.database.execute("ALTER TABLE accounts ADD COLUMN rate_updated_at TEXT");
    if (!accountColumns.some((item) => item.name === "deleted_at")) await this.database.execute("ALTER TABLE accounts ADD COLUMN deleted_at TEXT");
    if (!accountColumns.some((item) => item.name === "currency_balances")) await this.database.execute("ALTER TABLE accounts ADD COLUMN currency_balances TEXT");
    if (!accountColumns.some((item) => item.name === "investment_holdings")) await this.database.execute("ALTER TABLE accounts ADD COLUMN investment_holdings TEXT");
    await this.database.execute("UPDATE accounts SET currency_code='MYR',current_rate=100 WHERE currency_code IS NULL OR currency_code='MYR'");
    await this.database.execute("UPDATE accounts SET rate_updated_at=updated_at WHERE rate_updated_at IS NULL");
    await this.database.execute("UPDATE accounts SET currency_balances=json_array(json_object('currencyCode',currency_code,'openingBalance',opening_balance,'currentRate',current_rate,'rateUpdatedAt',rate_updated_at)) WHERE currency_balances IS NULL");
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
      ["rate", "ALTER TABLE transactions ADD COLUMN rate INTEGER DEFAULT 100"],
      ["myr_amount", "ALTER TABLE transactions ADD COLUMN myr_amount INTEGER"],
      ["destination_amount", "ALTER TABLE transactions ADD COLUMN destination_amount INTEGER"],
      ["destination_myr_amount", "ALTER TABLE transactions ADD COLUMN destination_myr_amount INTEGER"],
      ["currency_code", "ALTER TABLE transactions ADD COLUMN currency_code TEXT"],
      ["destination_currency_code", "ALTER TABLE transactions ADD COLUMN destination_currency_code TEXT"],
      ["investment_holding_id", "ALTER TABLE transactions ADD COLUMN investment_holding_id TEXT"],
    ] as const) if (!names.has(name)) await this.database.execute(sql);
    await this.database.execute("UPDATE transactions SET rate=100 WHERE rate IS NULL");
    await this.database.execute("UPDATE transactions SET myr_amount=amount WHERE myr_amount IS NULL");
    await this.database.execute("UPDATE transactions SET destination_amount=amount,destination_myr_amount=amount WHERE kind='transfer' AND destination_amount IS NULL");
    await this.database.execute("UPDATE transactions SET currency_code=(SELECT currency_code FROM accounts WHERE accounts.id=transactions.account_id) WHERE currency_code IS NULL");
    await this.database.execute("UPDATE transactions SET destination_currency_code=(SELECT currency_code FROM accounts WHERE accounts.id=transactions.destination_account_id) WHERE kind='transfer' AND destination_currency_code IS NULL");
    await this.database.execute(`CREATE TABLE IF NOT EXISTS valuations (
      id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), value INTEGER NOT NULL CHECK(value >= 0),
      date TEXT NOT NULL, note TEXT, created_at TEXT NOT NULL)`);
    const valuationColumns = await this.database.select<Array<{ name: string }>>("PRAGMA table_info(valuations)");
    if (!valuationColumns.some((item) => item.name === "investment_holding_id")) await this.database.execute("ALTER TABLE valuations ADD COLUMN investment_holding_id TEXT");
    await this.database.execute(`CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE, kind TEXT NOT NULL CHECK(kind IN ('expense','income')),
      hidden INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, UNIQUE(kind, name))`);
    await this.database.execute(`CREATE TABLE IF NOT EXISTS expense_collections (
      id TEXT PRIMARY KEY, transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      person_name TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount > 0), collected INTEGER NOT NULL DEFAULT 0,
      receiving_account_id TEXT REFERENCES accounts(id), collected_date TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    const collectionColumns = await this.database.select<Array<{ name: string }>>("PRAGMA table_info(expense_collections)");
    if (!collectionColumns.some((item) => item.name === "received_amount")) await this.database.execute("ALTER TABLE expense_collections ADD COLUMN received_amount INTEGER");
    if (!collectionColumns.some((item) => item.name === "received_myr_amount")) await this.database.execute("ALTER TABLE expense_collections ADD COLUMN received_myr_amount INTEGER");
    if (!collectionColumns.some((item) => item.name === "received_currency_code")) await this.database.execute("ALTER TABLE expense_collections ADD COLUMN received_currency_code TEXT");
    await this.database.execute("UPDATE expense_collections SET received_amount=amount,received_myr_amount=amount WHERE collected=1 AND received_amount IS NULL");
    await this.database.execute("UPDATE expense_collections SET received_currency_code=(SELECT currency_code FROM accounts WHERE accounts.id=expense_collections.receiving_account_id) WHERE collected=1 AND received_currency_code IS NULL");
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
      effective_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    // Remove the old exact-time uniqueness constraint, preserving every checkpoint.
    const checkpointSchema = await this.database.select<Array<{ sql: string }>>("SELECT sql FROM sqlite_master WHERE type='table' AND name='tng_card_checkpoints'");
    if (/UNIQUE\s*\(card_id\s*,\s*effective_at\)/i.test(checkpointSchema[0]?.sql || "")) {
      await this.database.execute(`BEGIN;
        CREATE TABLE tng_card_checkpoints_date_only (
        id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES tng_cards(id), reported_balance INTEGER NOT NULL CHECK(reported_balance >= 0),
        effective_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
        INSERT INTO tng_card_checkpoints_date_only SELECT * FROM tng_card_checkpoints;
        DROP TRIGGER IF EXISTS restore_from_json;
        DROP TABLE tng_card_checkpoints;
        ALTER TABLE tng_card_checkpoints_date_only RENAME TO tng_card_checkpoints;
        COMMIT;`);
    }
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
    validateBackup({ format: "qian-backup", version: BACKUP_VERSION, exportedAt: new Date().toISOString(), data: snapshot }, { allowLegacyCollections: true });
    await invoke("finish_data_migration");
  }

  private async installRestoreTrigger() {
    await this.database.execute("DROP TRIGGER IF EXISTS restore_from_json");
    await this.database.execute("DROP TABLE IF EXISTS restore_requests");
    await this.database.execute("CREATE TABLE restore_requests (payload TEXT NOT NULL)");
    await this.database.execute(`CREATE TRIGGER restore_from_json AFTER INSERT ON restore_requests BEGIN
      DELETE FROM expense_collections; DELETE FROM transactions; DELETE FROM valuations; DELETE FROM tng_card_checkpoints; DELETE FROM tng_cards;
      DELETE FROM tng_checkpoints; DELETE FROM tng_card;
      DELETE FROM categories; DELETE FROM accounts; DELETE FROM currencies; DELETE FROM settings;
      INSERT INTO currencies(code,name,symbol,built_in,archived,created_at)
        SELECT json_extract(value,'$.code'),json_extract(value,'$.name'),json_extract(value,'$.symbol'),CAST(json_extract(value,'$.builtIn') AS INTEGER),CAST(json_extract(value,'$.archived') AS INTEGER),json_extract(value,'$.createdAt') FROM json_each(NEW.payload,'$.data.currencies');
      INSERT INTO accounts(id,name,type,opening_balance,color,currency_code,current_rate,rate_updated_at,currency_balances,deleted_at,created_at,updated_at,investment_holdings)
        SELECT json_extract(value,'$.id'),json_extract(value,'$.name'),json_extract(value,'$.type'),CAST(json_extract(value,'$.openingBalance') AS INTEGER),json_extract(value,'$.color'),json_extract(value,'$.currencyCode'),CAST(json_extract(value,'$.currentRate') AS INTEGER),json_extract(value,'$.rateUpdatedAt'),json_extract(value,'$.currencyBalances'),json_extract(value,'$.deletedAt'),json_extract(value,'$.createdAt'),json_extract(value,'$.updatedAt'),json_extract(value,'$.investmentHoldings') FROM json_each(NEW.payload,'$.data.accounts');
      INSERT INTO categories(id,name,kind,hidden,created_at)
        SELECT json_extract(value,'$.id'),json_extract(value,'$.name'),json_extract(value,'$.kind'),CAST(json_extract(value,'$.hidden') AS INTEGER),json_extract(value,'$.createdAt') FROM json_each(NEW.payload,'$.data.categories');
      INSERT INTO tng_cards(id,account_id,created_at,updated_at)
        SELECT json_extract(value,'$.id'),json_extract(value,'$.accountId'),json_extract(value,'$.createdAt'),json_extract(value,'$.updatedAt') FROM json_each(NEW.payload,'$.data.tngCards');
      INSERT INTO tng_card_checkpoints(id,card_id,reported_balance,effective_at,created_at,updated_at)
        SELECT json_extract(value,'$.id'),json_extract(value,'$.cardId'),CAST(json_extract(value,'$.reportedBalance') AS INTEGER),json_extract(value,'$.effectiveAt'),json_extract(value,'$.createdAt'),json_extract(value,'$.updatedAt') FROM json_each(NEW.payload,'$.data.tngCheckpoints');
      INSERT INTO transactions(id,kind,amount,rate,myr_amount,destination_amount,destination_myr_amount,currency_code,destination_currency_code,account_id,destination_account_id,category,date,effective_at,description,system_managed,tng_checkpoint_id,interval_start,interval_end,created_at,updated_at,investment_holding_id)
        SELECT json_extract(value,'$.id'),json_extract(value,'$.kind'),CAST(json_extract(value,'$.amount') AS INTEGER),CAST(json_extract(value,'$.rate') AS INTEGER),CAST(json_extract(value,'$.myrAmount') AS INTEGER),CAST(json_extract(value,'$.destinationAmount') AS INTEGER),CAST(json_extract(value,'$.destinationMyrAmount') AS INTEGER),json_extract(value,'$.currencyCode'),json_extract(value,'$.destinationCurrencyCode'),json_extract(value,'$.accountId'),json_extract(value,'$.destinationAccountId'),json_extract(value,'$.category'),json_extract(value,'$.date'),json_extract(value,'$.effectiveAt'),json_extract(value,'$.description'),CAST(json_extract(value,'$.systemManaged') AS INTEGER),json_extract(value,'$.tngCheckpointId'),json_extract(value,'$.intervalStart'),json_extract(value,'$.intervalEnd'),json_extract(value,'$.createdAt'),json_extract(value,'$.updatedAt'),json_extract(value,'$.investmentHoldingId') FROM json_each(NEW.payload,'$.data.transactions');
      INSERT INTO expense_collections(id,transaction_id,person_name,amount,received_amount,received_myr_amount,received_currency_code,collected,receiving_account_id,collected_date,created_at,updated_at)
        SELECT json_extract(value,'$.id'),json_extract(value,'$.transactionId'),json_extract(value,'$.personName'),CAST(json_extract(value,'$.amount') AS INTEGER),CAST(json_extract(value,'$.receivedAmount') AS INTEGER),CAST(json_extract(value,'$.receivedMyrAmount') AS INTEGER),json_extract(value,'$.receivedCurrencyCode'),CAST(json_extract(value,'$.collected') AS INTEGER),json_extract(value,'$.receivingAccountId'),json_extract(value,'$.collectedDate'),json_extract(value,'$.createdAt'),json_extract(value,'$.updatedAt') FROM json_each(NEW.payload,'$.data.expenseCollections');
      INSERT INTO valuations(id,account_id,value,date,note,created_at,investment_holding_id)
        SELECT json_extract(value,'$.id'),json_extract(value,'$.accountId'),CAST(json_extract(value,'$.value') AS INTEGER),json_extract(value,'$.date'),json_extract(value,'$.note'),json_extract(value,'$.createdAt'),json_extract(value,'$.investmentHoldingId') FROM json_each(NEW.payload,'$.data.valuations');
      INSERT INTO settings(key,value) SELECT key,value FROM json_each(NEW.payload,'$.data.settings') WHERE key IN ('familyUsageCategoryId','investmentGainCategoryId','investmentLossCategoryId') AND type = 'text';
      INSERT INTO settings(key,value) VALUES ('currency',json_extract(NEW.payload,'$.data.settings.currency'));
      INSERT OR REPLACE INTO settings(key,value) SELECT 'lastAccountId',json_extract(NEW.payload,'$.data.settings.lastAccountId') WHERE json_type(NEW.payload,'$.data.settings.lastAccountId') != 'null';
      DELETE FROM restore_requests;
    END`);
  }

  protected async loadSnapshot(): Promise<Snapshot> {
    await requireUnlocked();
    const [rawCurrencies, accounts, rawTransactions, rawCollections, valuations, rawCategories, cards, tngCheckpoints, settingsRows] = await Promise.all([
      this.database.select<Array<Omit<CurrencyDefinition, "builtIn" | "archived"> & { builtIn: number; archived: number }>>("SELECT code,name,symbol,built_in AS builtIn,archived,created_at AS createdAt FROM currencies ORDER BY built_in DESC,code"),
      this.database.select<Array<Omit<Account, "currencyBalances" | "investmentHoldings"> & { currencyBalances: string; investmentHoldings: string | null }>>("SELECT id,name,type,opening_balance AS openingBalance,color,currency_code AS currencyCode,current_rate AS currentRate,rate_updated_at AS rateUpdatedAt,currency_balances AS currencyBalances,investment_holdings AS investmentHoldings,deleted_at AS deletedAt,created_at AS createdAt,updated_at AS updatedAt FROM accounts ORDER BY created_at"),
      this.database.select<Array<Omit<FinanceTransaction, "systemManaged"> & { systemManaged: number }>>(`SELECT id,kind,amount,rate,myr_amount AS myrAmount,destination_amount AS destinationAmount,destination_myr_amount AS destinationMyrAmount,currency_code AS currencyCode,destination_currency_code AS destinationCurrencyCode,account_id AS accountId,destination_account_id AS destinationAccountId,category,date,effective_at AS effectiveAt,description,system_managed AS systemManaged,tng_checkpoint_id AS tngCheckpointId,interval_start AS intervalStart,interval_end AS intervalEnd,investment_holding_id AS investmentHoldingId,created_at AS createdAt,updated_at AS updatedAt FROM transactions ORDER BY date DESC,created_at DESC`),
      this.database.select<Array<Omit<ExpenseCollection, "collected"> & { collected: number }>>(`SELECT id,transaction_id AS transactionId,person_name AS personName,amount,received_amount AS receivedAmount,received_myr_amount AS receivedMyrAmount,received_currency_code AS receivedCurrencyCode,collected,receiving_account_id AS receivingAccountId,collected_date AS collectedDate,created_at AS createdAt,updated_at AS updatedAt FROM expense_collections ORDER BY created_at,id`),
      this.database.select<Valuation[]>("SELECT id,account_id AS accountId,value,date,note,investment_holding_id AS investmentHoldingId,created_at AS createdAt FROM valuations ORDER BY date DESC,created_at DESC"),
      this.database.select<Array<Omit<Category, "hidden"> & { hidden: number }>>("SELECT id,name,kind,hidden,created_at AS createdAt FROM categories ORDER BY name COLLATE NOCASE"),
      this.database.select<TngCard[]>("SELECT id,account_id AS accountId,created_at AS createdAt,updated_at AS updatedAt FROM tng_cards ORDER BY created_at,id"),
      this.database.select<TngCheckpoint[]>("SELECT id,card_id AS cardId,reported_balance AS reportedBalance,effective_at AS effectiveAt,created_at AS createdAt,updated_at AS updatedAt FROM tng_card_checkpoints ORDER BY effective_at"),
      this.database.select<Array<{ key: string; value: string }>>("SELECT key,value FROM settings"),
    ]);
    const rows = Object.fromEntries(settingsRows.map((item) => [item.key, item.value]));
    return {
      currencies: rawCurrencies.map((item) => ({ ...item, builtIn: Boolean(item.builtIn), archived: Boolean(item.archived) })),
      accounts: accounts.map(({ investmentHoldings, ...item }) => ({
        ...item, currencyBalances: JSON.parse(item.currencyBalances),
        ...(investmentHoldings === null ? {} : { investmentHoldings: JSON.parse(investmentHoldings) }),
      })),
      transactions: rawTransactions.map(({ investmentHoldingId, ...item }) => ({
        ...item, systemManaged: Boolean(item.systemManaged), ...(investmentHoldingId == null ? {} : { investmentHoldingId }),
      })),
      expenseCollections: rawCollections.map((item) => ({ ...item, collected: Boolean(item.collected) })),
      valuations: valuations.map(({ investmentHoldingId, ...item }) => ({ ...item, ...(investmentHoldingId == null ? {} : { investmentHoldingId }) })),
      categories: rawCategories.map((item) => ({ ...item, hidden: Boolean(item.hidden) })),
      tngCards: cards, tngCheckpoints,
      settings: { currency: rows.currency || "MYR", lastAccountId: rows.lastAccountId || null, ...(rows.familyUsageCategoryId ? { familyUsageCategoryId: rows.familyUsageCategoryId } : {}),
        ...(rows.investmentGainCategoryId ? { investmentGainCategoryId: rows.investmentGainCategoryId } : {}),
        ...(rows.investmentLossCategoryId ? { investmentLossCategoryId: rows.investmentLossCategoryId } : {}) },
    };
  }

  protected async saveSnapshot(snapshot: Snapshot) {
    await requireUnlocked();
    const backup: QianBackup = { format: "qian-backup", version: BACKUP_VERSION, exportedAt: new Date().toISOString(), data: snapshot };
    await this.database.execute("INSERT INTO restore_requests(payload) VALUES (?)", [JSON.stringify(backup)]);
  }

  private async replaceSnapshot(snapshot: Snapshot, password: string | null, currentPassword: string) {
    addMissingCategories(snapshot);
    const backup = validateBackup({ format: "qian-backup", version: BACKUP_VERSION, exportedAt: new Date().toISOString(), data: reconcileTng(snapshot) }, { allowLegacyCollections: true });
    await invoke("database_replace", { payload: JSON.stringify(backup), password, currentPassword });
  }

  override async reset(password: string) {
    await authorizeSensitiveAction(password);
    await this.replaceSnapshot(initialSnapshot(), null, password);
    await initializeAppLock();
  }

  override async restoreBackupFile(content: string, password: string | null = null, currentPassword = "") {
    const protectedBackup = backupRequiresPassword(content);
    const backup = protectedBackup ? await decryptBackup(content, password || "") : parseBackup(content);
    await this.replaceSnapshot(clone(backup.data), protectedBackup ? password : null, currentPassword);
  }
}

let storePromise: Promise<DataStore> | null = null;
export function getStore(): Promise<DataStore> {
  if (!storePromise) storePromise = (async () => {
    const store: DataStore = isTauri() ? new SqliteStore() : new BrowserStore();
    await store.initialize();
    // Each read-modify-save operation finishes before the next one reads data.
    let pending = Promise.resolve();
    return new Proxy(store, { get(target, key) {
      const method = Reflect.get(target, key);
      if (typeof method !== "function") return method;
      return (...args: unknown[]) => {
        const result = pending.then(() => Reflect.apply(method, target, args));
        pending = result.then(() => undefined, () => undefined);
        return result;
      };
    } });
  })();
  return storePromise;
}

async function prepareBackupFileDialog() {
  // Leave text-entry mode before handing the cursor to a native Windows dialog.
  const active = document.activeElement;
  if (active instanceof HTMLElement) {
    const dialog = active.closest<HTMLElement>('[role="dialog"]');
    if (dialog) dialog.focus({ preventScroll: true });
    else active.blur();
  }
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().setCursorIcon("default");
  await invoke("restore_backup_cursor");
}

export async function writeBackupFile(name: string, content: string): Promise<boolean> {
  if (isTauri()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    await prepareBackupFileDialog();
    const path = await save({ defaultPath: name, filters: [{ name: ".qian", extensions: ["json"] }] })
      .finally(() => invoke("restore_backup_cursor"));
    if (!path) return false; await invoke("write_backup", { path, content }); return true;
  }
  const link = document.createElement("a"); link.href = URL.createObjectURL(new Blob([content], { type: "application/json" }));
  link.download = name; link.click(); URL.revokeObjectURL(link.href); return true;
}

export async function readBackupFile(): Promise<string | null> {
  if (isTauri()) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    await prepareBackupFileDialog();
    const path = await open({ multiple: false, filters: [{ name: ".qian", extensions: ["json"] }] })
      .finally(() => invoke("restore_backup_cursor"));
    return path ? invoke<string>("read_backup", { path }) : null;
  }
  return new Promise((resolve, reject) => {
    const input = document.createElement("input"); input.type = "file"; input.accept = ".json,application/json";
    input.onchange = async () => { try { resolve(input.files?.[0] ? await input.files[0].text() : null); } catch (error) { reject(error); } };
    input.click();
  });
}
