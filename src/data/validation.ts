import { familyUsageCategory } from "./tng";
import { accountInvestmentHoldings, EXISTING_HOLDING_ID, selectableInvestmentHoldings } from "./investment-holdings";
import {
  ACCOUNT_TYPES,
  ACCOUNT_COLORS,
  BACKUP_VERSION,
  DEFAULT_EXPENSE_CATEGORIES,
  TRANSACTION_KINDS,
  type Account, type AccountInput,
  type CurrencyDefinition,
  type Category,
  type CategoryInput,
  type FinanceTransaction,
  type ExpenseCollection,
  type ExpenseCollectionInput,
  type QianBackup,
  type Snapshot,
  type TngCheckpointInput,
  type TransactionInput,
  type ValuationInput,
} from "./types";
import { accountCurrency, defaultCurrencies, toMyr } from "./currency";

function validDate(value: string): boolean {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validEffectiveDate(value: string): boolean {
  return typeof value === "string" && validDate(value.slice(0, 10))
    && (value.length === 10 || /^T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value.slice(10)));
}

export function validateAccount(input: AccountInput): void {
  if (!input.name.trim()) throw new Error("Account name is required.");
  if (!ACCOUNT_TYPES.includes(input.type)) throw new Error("Choose a valid account type.");
  if (!ACCOUNT_COLORS.includes(input.color as (typeof ACCOUNT_COLORS)[number])) throw new Error("Choose a valid account color.");
  if (!Number.isSafeInteger(input.openingBalance) || input.openingBalance < 0) {
    throw new Error("Opening balance must be zero or more.");
  }
  const currencyCode = input.currencyCode ?? "MYR"; const currentRate = input.currentRate ?? 100;
  if (!/^[A-Z]{3}$/.test(currencyCode)) throw new Error("Choose a valid account currency.");
  if (currencyCode === "MYR" && currentRate !== 100) throw new Error("MYR accounts must use a 1.00 rate.");
  if (currencyCode !== "MYR" && (!Number.isSafeInteger(currentRate) || currentRate <= 0)) throw new Error("Enter a positive conversion rate.");
  const balances = input.currencyBalances || [{ currencyCode, openingBalance: input.openingBalance, currentRate, rateUpdatedAt: "" }];
  if (!balances.length || new Set(balances.map((item) => item.currencyCode)).size !== balances.length) throw new Error("Choose at least one unique account currency.");
  for (const item of balances) {
    if (!/^[A-Z]{3}$/.test(item.currencyCode)) throw new Error("Choose a valid account currency.");
    if (!Number.isSafeInteger(item.openingBalance) || item.openingBalance < 0) throw new Error("Opening balances must be zero or more.");
    if (!Number.isSafeInteger(item.currentRate) || item.currentRate <= 0 || (item.currencyCode === "MYR" && item.currentRate !== 100)) throw new Error("Enter a valid conversion rate for every currency.");
  }
  if (input.investmentHoldings !== undefined) {
    const holdings = input.investmentHoldings;
    if (input.type !== "investment" || !Array.isArray(holdings) || balances.length !== 1) {
      throw new Error("Holdings must belong to an investment account in its account currency.");
    }
    const ids = new Set<string>();
    const names = new Set<string>();
    for (const holding of holdings) {
      const name = typeof holding?.name === "string" ? holding.name.trim() : "";
      if (!name || name.length > 80 || typeof holding.id !== "string" || !holding.id.trim() || ids.has(holding.id)
          || (!holding.archivedAt && names.has(name.toLocaleLowerCase()))) {
        throw new Error("Enter a unique name for each holding (up to 80 characters).");
      }
      if (!Number.isSafeInteger(holding.openingBalance) || holding.openingBalance < 0) throw new Error("Initial amounts invested must be zero or more.");
      if (holding.archivedAt !== undefined && (typeof holding.archivedAt !== "string" || !Number.isFinite(Date.parse(holding.archivedAt)))) {
        throw new Error("This holding has an invalid removal date.");
      }
      ids.add(holding.id);
      if (!holding.archivedAt) names.add(name.toLocaleLowerCase());
    }
    if (holdings.reduce((sum, holding) => sum + (holding.archivedAt ? 0 : holding.openingBalance), 0) !== input.openingBalance
        || balances[0].openingBalance !== input.openingBalance) throw new Error("The holdings must add up to the account's initial amount invested.");
  }
}

export function validateInvestmentHolding(account: Account | undefined, id: string | null | undefined, scope: "all" | "active" = "all", original?: FinanceTransaction): void {
  if (account?.type !== "investment" && id == null) return;
  const holdings = account?.type === "investment"
    ? scope === "active" ? selectableInvestmentHoldings(account, original) : accountInvestmentHoldings(account)
    : [];
  if (!holdings.some((holding) => holding.id === (id ?? EXISTING_HOLDING_ID))) throw new Error("Choose a holding in this investment account.");
}

export function validateTransactionHolding(input: TransactionInput, source: Account | undefined, destination: Account | undefined, scope: "all" | "active" = "all", original?: FinanceTransaction): void {
  if (input.investmentHoldingId != null && (input.kind !== "transfer" || (source?.type === "investment") === (destination?.type === "investment"))) {
    throw new Error("Holding movements must transfer between an investment account and liquid cash.");
  }
  if (source?.type === "investment") validateInvestmentHolding(source, input.investmentHoldingId, scope, original);
  if (destination?.type === "investment") validateInvestmentHolding(destination, input.investmentHoldingId, scope, original);
}

export function validateCurrency(input: Pick<CurrencyDefinition, "code" | "name" | "symbol">): void {
  if (!/^[A-Z]{3}$/.test(input.code)) throw new Error("Currency codes must be three uppercase letters.");
  if (!input.name.trim()) throw new Error("Currency name is required.");
  if (input.name.trim().length > 60) throw new Error("Currency names can contain at most 60 characters.");
  if (input.symbol && input.symbol.trim().length > 8) throw new Error("Currency symbols can contain at most 8 characters.");
}

export function validateCategory(input: CategoryInput): void {
  if (!input.name.trim()) throw new Error("Category name is required.");
  if (input.name.trim().length > 50) throw new Error("Category names can contain at most 50 characters.");
  if (input.kind !== "expense" && input.kind !== "income") throw new Error("Choose a valid category type.");
}

export function validateTransaction(input: TransactionInput, accountIds: Set<string>): void {
  if (!TRANSACTION_KINDS.includes(input.kind)) throw new Error("Choose a valid transaction type.");
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new Error("Amount must be greater than zero.");
  if (!accountIds.has(input.accountId)) throw new Error("Choose a valid account.");
  if (!validDate(input.date)) throw new Error("Choose a valid date.");
  if (input.effectiveAt !== null && !validEffectiveDate(input.effectiveAt)) throw new Error("Choose a valid effective date and time.");
  if (input.effectiveAt && !input.effectiveAt.startsWith(input.date)) throw new Error("The reporting date must match the effective time.");
  if (input.kind === "transfer") {
    if (!input.destinationAccountId || !accountIds.has(input.destinationAccountId)) {
      throw new Error("Choose a valid destination account.");
    }
    if (input.accountId === input.destinationAccountId) throw new Error("Transfer accounts must be different.");
    if (input.destinationAmount !== undefined && (!Number.isSafeInteger(input.destinationAmount) || (input.destinationAmount ?? 0) <= 0)) throw new Error("Enter the amount received.");
  } else if (!input.category?.trim()) {
    throw new Error("Category is required.");
  }
  if (input.rate !== undefined && (!Number.isSafeInteger(input.rate) || (input.rate ?? 0) <= 0)) throw new Error("Enter a positive conversion rate.");
  if (input.currencyCode !== undefined && !/^[A-Z]{3}$/.test(input.currencyCode)) throw new Error("Choose a valid transaction currency.");
  if (input.destinationCurrencyCode !== undefined && input.destinationCurrencyCode !== null && !/^[A-Z]{3}$/.test(input.destinationCurrencyCode)) throw new Error("Choose a valid destination currency.");
}

export function collectionReceivingAccounts(snapshot: Snapshot, currencyCode: string, historical = false) {
  const tngIds = new Set(snapshot.tngCards.map((card) => card.accountId));
  return snapshot.accounts.filter((account) => account.type === "liquid" && (historical || !account.deletedAt)
    && !tngIds.has(account.id) && !!accountCurrency(account, currencyCode));
}

export function validateExpenseCollections(input: TransactionInput, collections: ExpenseCollectionInput[], snapshot: Snapshot, options: { historical?: boolean; allowLegacy?: boolean } = {}): void {
  if (!collections.length) return;
  if (!options.allowLegacy && snapshot.tngCards.some((card) => card.accountId === input.accountId)) throw new Error("TNG expenses cannot have collections.");
  const currencyCode = input.currencyCode || snapshot.accounts.find((account) => account.id === input.accountId)?.currencyCode || "MYR";
  const accounts = options.allowLegacy ? snapshot.accounts.filter((account) => account.type === "liquid") : collectionReceivingAccounts(snapshot, currencyCode, options.historical);
  const accountIds = new Set(accounts.map((account) => account.id));
  if (collections.length && input.kind !== "expense") throw new Error("Remove collection rows before changing the transaction type.");
  const ids = new Set<string>(); let total = 0;
  for (const row of collections) {
    if (row.id && ids.has(row.id)) throw new Error("The collection list contains a duplicate row.");
    if (row.id) ids.add(row.id);
    if (!row.personName.trim()) throw new Error("Enter a name for every collection row.");
    if (row.personName.trim().length > 80) throw new Error("Collection names can contain at most 80 characters.");
    if (!Number.isSafeInteger(row.amount) || row.amount <= 0) throw new Error("Every collection amount must be greater than zero.");
    total += row.amount;
    if (!options.allowLegacy && row.collected && row.receivedCurrencyCode && row.receivedCurrencyCode !== currencyCode) throw new Error("Collections must use the same currency as the expense.");
    if (!options.allowLegacy && row.collected && row.receivedAmount != null && row.receivedAmount !== row.amount) throw new Error("The received amount must equal the collection amount.");
    if (row.collected && (!row.receivingAccountId || !accountIds.has(row.receivingAccountId) || !row.collectedDate || !validDate(row.collectedDate))) {
      throw new Error("Choose a non-TNG receiving account with the expense currency and a valid collection date.");
    }
    if (!row.collected && (row.receivingAccountId !== null || row.collectedDate !== null)) throw new Error("An uncollected row cannot contain receipt details.");
  }
  if (total > input.amount) throw new Error("Total collection amounts cannot exceed the original expense.");
}

export function validateValuation(input: ValuationInput, accountIds: Set<string>): void {
  if (!accountIds.has(input.accountId)) throw new Error("Choose a valid account.");
  if (!Number.isSafeInteger(input.value) || input.value < 0) throw new Error("Value must be zero or more.");
  if (!validDate(input.date)) throw new Error("Choose a valid date.");
}

export function validateTngCheckpoint(input: TngCheckpointInput): void {
  if (!Number.isSafeInteger(input.reportedBalance) || input.reportedBalance < 0) {
    throw new Error("Reported balance must be zero or more.");
  }
  if (!validEffectiveDate(input.effectiveAt)) throw new Error("Choose a valid date.");
}

function legacyCategory(id: string, name: string, kind: "expense" | "income", createdAt: string): Category {
  return { id, name, kind, hidden: false, createdAt };
}

export function upgradeBackup(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  if ("format" in value && value.format === "qian-backup" && "version" in value && value.version === BACKUP_VERSION) return value;
  const candidate = structuredClone(value) as Record<string, any>;
  if (candidate.format === "qianlai-backup") candidate.format = "qian-backup";
  if (candidate.format !== "qian-backup" || !candidate.data) return candidate;
  const data = candidate.data;
  const createdAt = candidate.exportedAt || new Date().toISOString();
  if (candidate.version === 1) {
    data.transactions = (data.transactions || []).map((item: FinanceTransaction) => ({
      ...item, effectiveAt: null, systemManaged: false, tngCheckpointId: null, intervalStart: null, intervalEnd: null,
    }));
    const categories: Category[] = [];
    const seen = new Set<string>();
    function add(name: string, kind: "expense" | "income") {
      const trimmed = name.trim(); const key = `${kind}:${trimmed.toLocaleLowerCase()}`;
      if (!trimmed || seen.has(key)) return;
      seen.add(key); categories.push(legacyCategory(`cat_migrated_${categories.length + 1}`, trimmed, kind, createdAt));
    }
    DEFAULT_EXPENSE_CATEGORIES.forEach((name) => add(name, "expense"));
    for (const item of data.transactions as FinanceTransaction[]) {
      if (item.kind === "expense" && item.category) add(item.category, "expense");
      if (item.kind === "income" && item.category) add(item.category, "income");
    }
    data.categories = categories; data.tngCard = null; data.tngCheckpoints = []; candidate.version = 2;
  }
  if (candidate.version === 2) {
    const oldCard = data.tngCard;
    const cardId = oldCard ? `tng_migrated_${oldCard.accountId}` : null;
    data.tngCards = oldCard ? [{ id: cardId, accountId: oldCard.accountId, createdAt: oldCard.createdAt, updatedAt: oldCard.updatedAt }] : [];
    data.tngCheckpoints = (data.tngCheckpoints || []).map((item: Record<string, unknown>) => ({ ...item, cardId }));
    delete data.tngCard; candidate.version = 3;
  }
  if (candidate.version === 3) {
    data.accounts = (data.accounts || []).map((account: Record<string, unknown>) => ({
      ...account,
      type: account.type === "other" ? "investment" : account.type,
    }));
    candidate.version = 4;
  }
  if (candidate.version === 4) {
    data.accounts = (data.accounts || []).map((account: Record<string, unknown>) => ({ ...account, color: "#166534" }));
    candidate.version = 5;
  }
  if (candidate.version === 5) {
    data.expenseCollections = [];
    candidate.version = 6;
  }
  if (candidate.version === 6) {
    data.currencies = defaultCurrencies(createdAt);
    data.accounts = (data.accounts || []).map((account: Record<string, unknown>) => ({
      ...account, currencyCode: "MYR", currentRate: 100, rateUpdatedAt: account.updatedAt || createdAt,
    }));
    data.transactions = (data.transactions || []).map((transaction: Record<string, any>) => ({
      ...transaction, rate: 100, myrAmount: transaction.amount,
      destinationAmount: transaction.kind === "transfer" ? transaction.amount : null,
      destinationMyrAmount: transaction.kind === "transfer" ? transaction.amount : null,
    }));
    data.expenseCollections = (data.expenseCollections || []).map((collection: Record<string, any>) => ({
      ...collection, receivedAmount: collection.collected ? collection.amount : null,
      receivedMyrAmount: collection.collected ? collection.amount : null,
    }));
    data.settings.currency = "MYR";
    candidate.version = 7;
  }
  if (candidate.version === 7) {
    data.accounts = (data.accounts || []).map((account: Record<string, any>) => ({
      ...account, currencyBalances: [{ currencyCode: account.currencyCode, openingBalance: account.openingBalance,
        currentRate: account.currencyCode === "MYR" ? 100 : account.currentRate, rateUpdatedAt: account.rateUpdatedAt || account.updatedAt || createdAt }],
    }));
    const accounts = new Map<string, Record<string, any>>((data.accounts || []).map((account: Record<string, any>) => [account.id, account]));
    data.transactions = (data.transactions || []).map((transaction: Record<string, any>) => ({
      ...transaction, currencyCode: accounts.get(transaction.accountId)?.currencyCode || "MYR",
      destinationCurrencyCode: transaction.destinationAccountId ? accounts.get(transaction.destinationAccountId)?.currencyCode || "MYR" : null,
    }));
    data.expenseCollections = (data.expenseCollections || []).map((collection: Record<string, any>) => ({
      ...collection, receivedCurrencyCode: collection.receivingAccountId ? accounts.get(collection.receivingAccountId)?.currencyCode || "MYR" : null,
    }));
    candidate.version = 8;
  }
  if (candidate.version === 8 || candidate.version === 9 || candidate.version === 10) candidate.version = BACKUP_VERSION;
  return candidate;
}

export function validateBackup(value: unknown, options: { allowLegacyCollections?: boolean } = {}): QianBackup {
  const upgraded = upgradeBackup(value);
  if (!upgraded || typeof upgraded !== "object") throw new Error("This file is not a Qian backup.");
  const backup = upgraded as QianBackup;
  if (backup.format !== "qian-backup" || backup.version !== BACKUP_VERSION || !backup.data) {
    throw new Error("This backup format is not supported.");
  }
  const data = backup.data as Snapshot;
  if (!Array.isArray(data.currencies) || !Array.isArray(data.accounts) || !Array.isArray(data.transactions) || !Array.isArray(data.valuations)
      || !Array.isArray(data.expenseCollections) || !Array.isArray(data.categories) || !Array.isArray(data.tngCards) || !Array.isArray(data.tngCheckpoints)) {
    throw new Error("The backup is incomplete.");
  }
  // Reject values SQLite would coerce to a different type on restore.
  for (const rows of [data.accounts, data.categories, data.transactions, data.expenseCollections, data.valuations, data.tngCards, data.tngCheckpoints]) {
    for (const row of rows) {
      if (typeof row?.id !== "string" || !row.id || typeof row.createdAt !== "string"
          || ("updatedAt" in row && typeof row.updatedAt !== "string")) throw new Error("The backup has invalid record metadata.");
    }
  }
  const accountIds = new Set<string>();
  const currencyCodes = new Set<string>();
  for (const currency of data.currencies) {
    if (typeof currency.code !== "string" || typeof currency.builtIn !== "boolean" || typeof currency.archived !== "boolean"
        || typeof currency.createdAt !== "string" || (currency.symbol != null && typeof currency.symbol !== "string")) {
      throw new Error("The backup has invalid currency settings.");
    }
    validateCurrency(currency);
    if (currencyCodes.has(currency.code.toLocaleLowerCase())) throw new Error("The backup contains duplicate currency codes.");
    currencyCodes.add(currency.code.toLocaleLowerCase());
  }
  if (!data.currencies.some((item) => item.code === "MYR" && item.builtIn && !item.archived)) throw new Error("The backup is missing the reporting currency.");
  for (const account of data.accounts) {
    if (!account.id || accountIds.has(account.id)) throw new Error("The backup contains duplicate account IDs.");
    if (typeof account.createdAt !== "string" || typeof account.updatedAt !== "string") throw new Error("The backup has invalid account timestamps.");
    if (account.deletedAt !== undefined && account.deletedAt !== null && typeof account.deletedAt !== "string") throw new Error("The backup has an invalid account deletion timestamp.");
    if (!Array.isArray(account.currencyBalances) || !account.currencyBalances.length || typeof account.currencyCode !== "string"
        || (account.rateUpdatedAt != null && typeof account.rateUpdatedAt !== "string")
        || account.currencyBalances.some((item) => typeof item.currencyCode !== "string" || typeof item.rateUpdatedAt !== "string")) {
      throw new Error("The backup has invalid currency settings.");
    }
    validateAccount(account);
    if (!account.currencyBalances.every((item) => currencyCodes.has(item.currencyCode.toLocaleLowerCase()))) throw new Error("The backup account refers to a missing currency.");
    accountIds.add(account.id);
  }
  const categoryIds = new Set<string>();
  const categoryNames = new Set<string>();
  for (const category of data.categories) {
    validateCategory(category);
    const key = `${category.kind}:${category.name.trim().toLocaleLowerCase()}`;
    if (!category.id || categoryIds.has(category.id) || categoryNames.has(key)) throw new Error("The backup contains duplicate categories.");
    if (typeof category.hidden !== "boolean" || typeof category.createdAt !== "string") throw new Error("The backup has invalid category data.");
    categoryIds.add(category.id); categoryNames.add(key);
  }
  const byAccount = new Map(data.accounts.map((account) => [account.id, account]));
  const cardAccounts = new Set<string>();
  const cardIds = new Set<string>();
  for (const card of data.tngCards) {
    const account = byAccount.get(card.accountId);
    if (!card.id || cardIds.has(card.id) || !account || account.type !== "liquid") throw new Error("The backup has an invalid TNG card.");
    if (cardAccounts.has(card.accountId)) throw new Error("A liquid account cannot belong to multiple TNG cards.");
    if (typeof card.createdAt !== "string" || typeof card.updatedAt !== "string") throw new Error("The backup has invalid TNG card timestamps.");
    cardAccounts.add(card.accountId);
    cardIds.add(card.id);
  }
  const checkpointIds = new Set<string>();
  for (const checkpoint of data.tngCheckpoints) {
    validateTngCheckpoint(checkpoint);
    if (!checkpoint.id || checkpointIds.has(checkpoint.id) || !cardIds.has(checkpoint.cardId)) {
      throw new Error("The backup contains duplicate TNG checkpoints.");
    }
    if (typeof checkpoint.createdAt !== "string" || typeof checkpoint.updatedAt !== "string") throw new Error("The backup has invalid checkpoint timestamps.");
    checkpointIds.add(checkpoint.id);
  }
  for (const card of data.tngCards) if (!data.tngCheckpoints.some((item) => item.cardId === card.id)) throw new Error("Each TNG card needs a baseline checkpoint.");

  const transactionIds = new Set<string>();
  const generatedCheckpoints = new Set<string>();
  for (const transaction of data.transactions) {
    if (!transaction.id || transactionIds.has(transaction.id)) throw new Error("The backup contains duplicate transaction IDs.");
    if ([transaction.description, transaction.category, transaction.destinationAccountId, transaction.destinationCurrencyCode,
      transaction.investmentHoldingId, transaction.tngCheckpointId, transaction.intervalStart, transaction.intervalEnd]
      .some((field) => field != null && typeof field !== "string")) throw new Error("The backup has invalid transaction metadata.");
    validateTransaction(transaction, accountIds);
    const source = byAccount.get(transaction.accountId);
    const destination = byAccount.get(transaction.destinationAccountId ?? "");
    validateTransactionHolding(transaction, source, destination);
    if (!source?.currencyBalances.some((item) => item.currencyCode === transaction.currencyCode)
        || (destination && !destination.currencyBalances.some((item) => item.currencyCode === transaction.destinationCurrencyCode))) throw new Error("The backup transaction uses a currency unavailable on its account.");
    if (!Number.isSafeInteger(transaction.rate) || !Number.isSafeInteger(transaction.myrAmount)
        || transaction.myrAmount !== toMyr(transaction.amount, transaction.rate)) throw new Error("The backup has an invalid MYR transaction amount.");
    if (transaction.kind === "transfer" && (!Number.isSafeInteger(transaction.destinationAmount)
        || !Number.isSafeInteger(transaction.destinationMyrAmount) || (transaction.destinationMyrAmount ?? 0) <= 0)) throw new Error("The backup has an invalid destination amount.");
    if (typeof transaction.systemManaged !== "boolean" || typeof transaction.createdAt !== "string" || typeof transaction.updatedAt !== "string") {
      throw new Error("The backup has invalid transaction metadata.");
    }
    if (transaction.kind !== "transfer" && !transaction.systemManaged) {
      const key = `${transaction.kind}:${transaction.category!.trim().toLocaleLowerCase()}`;
      if (!categoryNames.has(key)) throw new Error("The backup transaction refers to a missing category.");
    }
    if (transaction.systemManaged) {
      const checkpoint = data.tngCheckpoints.find((item) => item.id === transaction.tngCheckpointId);
      const card = checkpoint ? data.tngCards.find((item) => item.id === checkpoint.cardId) : null;
      if (!card || transaction.accountId !== card.accountId || (transaction.kind !== "expense" && transaction.kind !== "income")
          || transaction.category !== familyUsageCategory(data) || !transaction.tngCheckpointId
          || !checkpointIds.has(transaction.tngCheckpointId) || generatedCheckpoints.has(transaction.tngCheckpointId)
          || !transaction.intervalStart || !transaction.intervalEnd) {
        throw new Error("The backup has an invalid generated TNG expense.");
      }
      generatedCheckpoints.add(transaction.tngCheckpointId);
    }
    transactionIds.add(transaction.id);
  }
  const byTransaction = new Map(data.transactions.map((item) => [item.id, item]));
  const receipts = new Map<string, ExpenseCollection[]>();
  const collectionIds = new Set<string>();
  for (const collection of data.expenseCollections as ExpenseCollection[]) {
    const transaction = byTransaction.get(collection.transactionId);
    const rows = receipts.get(collection.transactionId) ?? [];
    rows.push(collection);
    receipts.set(collection.transactionId, rows);
    if (!collection.id || collectionIds.has(collection.id) || !transaction || transaction.kind !== "expense" || transaction.systemManaged) throw new Error("The backup has an invalid expense collection.");
    if (typeof collection.createdAt !== "string" || typeof collection.updatedAt !== "string" || typeof collection.collected !== "boolean") throw new Error("The backup has invalid collection metadata.");
    collectionIds.add(collection.id);
    if (collection.collected) {
      const receiving = byAccount.get(collection.receivingAccountId ?? "");
      if (!receiving || !Number.isSafeInteger(collection.receivedAmount) || (collection.receivedAmount ?? 0) <= 0
          || !collection.receivedCurrencyCode || !receiving.currencyBalances.some((item) => item.currencyCode === collection.receivedCurrencyCode)
          || collection.receivedMyrAmount !== toMyr(collection.receivedAmount!, receiving.currencyBalances.find((item) => item.currencyCode === collection.receivedCurrencyCode)?.currentRate ?? null)) {
        throw new Error("The backup has an invalid reimbursement conversion.");
      }
      validateInvestmentHolding(receiving, undefined);
    }
  }
  for (const transaction of data.transactions.filter((item) => item.kind === "expense")) {
    validateExpenseCollections(transaction, receipts.get(transaction.id) ?? [], data, { historical: true, allowLegacy: options.allowLegacyCollections });
  }
  const valuationIds = new Set<string>();
  for (const valuation of data.valuations) {
    if (!valuation.id || valuationIds.has(valuation.id)) throw new Error("The backup contains duplicate valuation IDs.");
    if (valuation.note != null && typeof valuation.note !== "string") throw new Error("The backup has invalid valuation data.");
    validateValuation(valuation, accountIds);
    validateInvestmentHolding(byAccount.get(valuation.accountId), valuation.investmentHoldingId);
    if (typeof valuation.createdAt !== "string") throw new Error("The backup has invalid valuation timestamps.");
    valuationIds.add(valuation.id);
  }
  if (!data.settings || data.settings.currency !== "MYR") {
    throw new Error("The backup has invalid currency settings.");
  }
  if (data.settings.familyUsageCategoryId !== undefined && !data.categories.some((item) => item.id === data.settings.familyUsageCategoryId && item.kind === "expense")) {
    throw new Error("The backup has an invalid family usage category.");
  }
  for (const [key, kind] of [["investmentGainCategoryId", "income"], ["investmentLossCategoryId", "expense"]] as const) {
    if (data.settings[key] !== undefined && !data.categories.some((item) => item.id === data.settings[key] && item.kind === kind)) {
      throw new Error("The backup has an invalid investment category.");
    }
  }
  if (data.settings.lastAccountId !== null && !accountIds.has(data.settings.lastAccountId)) {
    throw new Error("The backup refers to a missing last-used account.");
  }
  return backup;
}
