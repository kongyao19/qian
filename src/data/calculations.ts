import type { Account, AccountType, ExpenseCollection, FinanceTransaction, Snapshot, TngCheckpoint, Valuation } from "./types";
import { checkpointOrder, entryOrder, isFamilyReload, reportingKind } from "./tng";
import { accountCurrencies, toMyr } from "./currency";

type BalanceEvent =
  | { kind: "transaction"; date: string; createdAt: string; transaction: FinanceTransaction }
  | { kind: "collection"; date: string; createdAt: string; collection: ExpenseCollection }
  | { kind: "valuation"; date: string; createdAt: string; valuation: Valuation };

function transactionDelta(transaction: FinanceTransaction, accountId: string, currencyCode: string): number {
  const sourceCode = transaction.currencyCode;
  const destinationCode = transaction.destinationCurrencyCode || sourceCode;
  if (transaction.accountId === accountId && sourceCode !== currencyCode) return 0;
  if (transaction.destinationAccountId === accountId && destinationCode !== currencyCode) return 0;
  if (transaction.kind === "income" && transaction.accountId === accountId) return transaction.amount;
  if (transaction.kind === "expense" && transaction.accountId === accountId) return -transaction.amount;
  if (transaction.kind === "transfer") {
    if (transaction.accountId === accountId) return -transaction.amount;
    if (transaction.destinationAccountId === accountId) return transaction.destinationAmount ?? transaction.amount;
  }
  return 0;
}

function balanceEvents(
  account: Account,
  transactions: FinanceTransaction[],
  valuations: Valuation[],
  collections: ExpenseCollection[] = [],
  currencyCode = account.currencyCode,
): BalanceEvent[] {
  const events: BalanceEvent[] = [
    ...transactions
      .filter((item) => (item.accountId === account.id && item.currencyCode === currencyCode) || (item.destinationAccountId === account.id && (item.destinationCurrencyCode || item.currencyCode) === currencyCode))
      .map((transaction) => ({
        kind: "transaction" as const,
        date: transaction.date,
        createdAt: transaction.createdAt,
        transaction,
      })),
    ...valuations
      .filter((item) => item.accountId === account.id && currencyCode === account.currencyCode)
      .map((valuation) => ({
        kind: "valuation" as const,
        date: valuation.date,
        createdAt: valuation.createdAt,
        valuation,
      })),
    ...collections
      .filter((item) => item.collected && item.receivingAccountId === account.id && item.receivedCurrencyCode === currencyCode && item.collectedDate)
      .map((collection) => ({ kind: "collection" as const, date: collection.collectedDate!, createdAt: collection.updatedAt, collection })),
  ];
  return events.sort((a, b) => balanceEventOrder(a).localeCompare(balanceEventOrder(b)));
}

function balanceEventOrder(event: BalanceEvent): string {
  const item = event.kind === "transaction" ? event.transaction : event.kind === "valuation" ? event.valuation : event.collection;
  return `${event.date}|${event.createdAt}|${event.kind}|${item.id}`;
}

function applyBalanceEvent(balance: number, event: BalanceEvent, account: Account, currencyCode: string): number {
  if (event.kind === "valuation") return event.valuation.value;
  if (event.kind === "collection") return balance + (event.collection.receivedAmount ?? event.collection.amount);
  return balance + transactionDelta(event.transaction, account.id, currencyCode);
}

export function accountBalance(account: Account, transactions: FinanceTransaction[], valuations: Valuation[], collections: ExpenseCollection[] = [], currencyCode = account.currencyCode, baseline?: TngCheckpoint): number {
  return balanceEvents(account, transactions, valuations, collections, currencyCode)
    .filter((event) => !baseline || entryOrder(event.date, event.createdAt) > checkpointOrder(baseline))
    .reduce((balance, event) => applyBalanceEvent(balance, event, account, currencyCode),
      baseline?.reportedBalance ?? accountCurrencies(account).find((item) => item.currencyCode === currencyCode)?.openingBalance ?? 0);
}

function tngBaseline(snapshot: Snapshot, accountId: string) {
  const card = snapshot.tngCards.find((item) => item.accountId === accountId);
  return card ? snapshot.tngCheckpoints.filter((item) => item.cardId === card.id).sort((a, b) => checkpointOrder(a).localeCompare(checkpointOrder(b)))[0] : undefined;
}

export function valuationChange(snapshot: Snapshot, account: Account, valuation: Valuation) {
  const order = balanceEventOrder({ kind: "valuation", date: valuation.date, createdAt: valuation.createdAt, valuation });
  const previous = balanceEvents(account, snapshot.transactions, snapshot.valuations, snapshot.expenseCollections)
    .filter((event) => balanceEventOrder(event).localeCompare(order) < 0)
    .reduce((balance, event) => applyBalanceEvent(balance, event, account, account.currencyCode), account.openingBalance);
  return { previous, change: valuation.value - previous };
}

export function currencyBalancesByAccount(snapshot: Snapshot): Record<string, Record<string, number>> {
  return Object.fromEntries(snapshot.accounts.map((account) => [account.id, Object.fromEntries(
    accountCurrencies(account).map((item) => [item.currencyCode, accountBalance(account, snapshot.transactions, snapshot.valuations, snapshot.expenseCollections, item.currencyCode, tngBaseline(snapshot, account.id))]),
  )]));
}

export function accountTotalMyr(snapshot: Snapshot, account: Account): number | null {
  const balances = currencyBalancesByAccount(snapshot)[account.id]; let total = 0;
  for (const item of accountCurrencies(account)) {
    const converted = toMyr(balances[item.currencyCode] || 0, item.currentRate);
    if (converted === null) return null;
    total += converted;
  }
  return total;
}

export function balancesByAccount(snapshot: Snapshot): Record<string, number> {
  return Object.fromEntries(
    snapshot.accounts.map((account) => [
      account.id,
      accountBalance(account, snapshot.transactions, snapshot.valuations, snapshot.expenseCollections, account.currencyCode, tngBaseline(snapshot, account.id)),
    ]),
  );
}

export function totalForType(snapshot: Snapshot, type: AccountType): number {
  return snapshot.accounts.filter((a) => a.type === type && !a.deletedAt).reduce((sum, a) => sum + (accountTotalMyr(snapshot, a) ?? 0), 0);
}

export function totalForTypeResult(snapshot: Snapshot, type: AccountType): { amount: number; complete: boolean } {
  let complete = true;
  const amount = snapshot.accounts.filter((a) => a.type === type && !a.deletedAt).reduce((sum, account) => {
    const converted = accountTotalMyr(snapshot, account);
    if (converted === null) { complete = false; return sum; }
    return sum + converted;
  }, 0);
  return { amount, complete };
}

// Reporting entries are derived from the original movement; only the original is saved/edited.
type InvestmentSource = { kind: "transaction" | "valuation"; id: string; accountId: string };
type InvestmentEntry = FinanceTransaction & { investmentSource?: InvestmentSource };
export function investmentSource(transaction: FinanceTransaction): InvestmentSource | undefined {
  return (transaction as InvestmentEntry).investmentSource;
}

export function investmentCategory(snapshot: Snapshot, kind: "income" | "expense"): string {
  const id = kind === "income" ? snapshot.settings.investmentGainCategoryId : snapshot.settings.investmentLossCategoryId;
  return snapshot.categories.find((item) => item.id === id && item.kind === kind)?.name ?? (kind === "income" ? "Investment" : "Investment loss");
}

function portion(total: number | null, amount: number, whole: number): number | null {
  return total === null ? null : amount === whole ? total : Math.round(total * (amount / whole));
}

export function investmentSummary(snapshot: Snapshot, account: Account, strict = false) {
  let balance = account.openingBalance;
  let invested = account.openingBalance;
  const rate = account.currencyCode === "MYR" ? 100 : accountCurrencies(account)[0]?.currentRate ?? null;
  let actual = 0;
  let realizedLoss = 0;
  const withdrawals = new Map<string, InvestmentEntry[]>();
  const losses: InvestmentEntry[] = [];
  for (const event of balanceEvents(account, snapshot.transactions, snapshot.valuations, snapshot.expenseCollections)) {
    if (event.kind === "transaction" && event.transaction.kind === "transfer") {
      const item = { ...event.transaction, rate, myrAmount: toMyr(event.transaction.amount, rate),
        destinationMyrAmount: toMyr(event.transaction.destinationAmount ?? event.transaction.amount, rate) };
      if (item.accountId === account.id) {
        if (strict && item.amount > balance) throw new Error(`Withdrawal exceeds the available value. Update the withdrawal or earlier entries first.`);
        const gain = Math.min(item.amount, Math.max(0, balance - invested + realizedLoss));
        const principal = item.amount - gain;
        const gainMyr = portion(item.myrAmount, gain, item.amount);
        const receivedGain = portion(item.destinationAmount ?? item.amount, gain, item.amount)!;
        const receivedGainMyr = portion(item.destinationMyrAmount, gain, item.amount);
        const source: InvestmentSource = { kind: "transaction", id: item.id, accountId: account.id };
        const entries: InvestmentEntry[] = [];
        if (gain) entries.push({ ...item, id: `${item.id}:gain`, kind: "income", amount: gain, myrAmount: gainMyr,
          destinationAmount: receivedGain, destinationMyrAmount: receivedGainMyr,
          category: investmentCategory(snapshot, "income"), investmentSource: source });
        if (principal) entries.push({ ...item, id: `${item.id}:principal`, amount: principal,
          myrAmount: item.myrAmount === null ? null : item.myrAmount - (gainMyr ?? 0),
          destinationAmount: (item.destinationAmount ?? item.amount) - receivedGain,
          destinationMyrAmount: item.destinationMyrAmount === null ? null : item.destinationMyrAmount - (receivedGainMyr ?? 0), investmentSource: source });
        withdrawals.set(item.id, entries);
        invested = Math.max(realizedLoss, invested - principal);
        actual += gain;
      } else {
        invested += item.destinationAmount ?? item.amount;
      }
    }
    balance = applyBalanceEvent(balance, event, account, account.currencyCode);
    if (balance === 0 && invested > realizedLoss && event.kind !== "collection") {
      const item = event.kind === "transaction" ? event.transaction : event.valuation;
      const loss = invested - realizedLoss;
      losses.push({ id: `${item.id}:loss:${account.id}`, kind: "expense", amount: loss, myrAmount: toMyr(loss, rate),
        rate, currencyCode: account.currencyCode,
        accountId: account.id, destinationAccountId: null, destinationAmount: null, destinationMyrAmount: null, destinationCurrencyCode: null,
        category: investmentCategory(snapshot, "expense"), description: null, date: event.date, effectiveAt: null,
        createdAt: event.createdAt, updatedAt: event.createdAt, systemManaged: false, tngCheckpointId: null, intervalStart: null, intervalEnd: null,
        investmentSource: { kind: event.kind, id: item.id, accountId: account.id } });
      actual -= loss;
      realizedLoss += loss;
    }
  }
  // Recorded losses remain in money invested, but no longer count as unrealized.
  const unrealized = balance - invested + realizedLoss;
  return { balance, invested, investedMyr: toMyr(invested, rate) ?? 0, actual, actualMyr: toMyr(actual, rate) ?? 0,
    unrealized, unrealizedMyr: toMyr(unrealized, rate), withdrawals, losses };
}

export function reportingTransactions(snapshot: Snapshot): FinanceTransaction[] {
  const withdrawals = new Map<string, InvestmentEntry[]>(); const losses: InvestmentEntry[] = [];
  for (const account of snapshot.accounts.filter((item) => item.type === "investment")) {
    const summary = investmentSummary(snapshot, account);
    summary.withdrawals.forEach((entries, id) => withdrawals.set(id, entries));
    losses.push(...summary.losses);
  }
  return [...snapshot.transactions.flatMap((item) => withdrawals.get(item.id) ?? [item]), ...losses];
}

export function validateInvestmentHistory(snapshot: Snapshot, accountIds?: Array<string | null>) {
  snapshot.accounts.filter((account) => account.type === "investment" && !account.deletedAt && (!accountIds || accountIds.includes(account.id)))
    .forEach((account) => investmentSummary(snapshot, account, true));
}

export function investmentMoneyIn(snapshot: Snapshot, accountId?: string, currencyCode?: string): number {
  return snapshot.accounts.filter((account) => account.type === "investment" && !account.deletedAt && (!accountId || account.id === accountId) && (!currencyCode || account.currencyCode === currencyCode))
    .reduce((total, account) => {
      const summary = investmentSummary(snapshot, account);
      return total + (currencyCode ? summary.invested : summary.investedMyr);
    }, 0);
}

export function monthTotals(snapshot: Snapshot, month: string) {
  const liquidIds = new Set(snapshot.accounts.filter((account) => account.type === "liquid").map((account) => account.id));
  const transactions = reportingTransactions(snapshot).filter((item) => item.date.startsWith(month) && (liquidIds.has(item.accountId) || investmentSource(item)));
  const income = transactions
    .filter((item) => reportingKind(item) === "income")
    .reduce((sum, item) => sum + (item.myrAmount ?? 0), 0);
  const expenses = transactions
    .filter((item) => reportingKind(item) === "expense")
    .reduce((sum, item) => sum + (isFamilyReload(item) ? -1 : 1) * (item.myrAmount ?? 0), 0);
  const expenseIds = new Set(transactions.filter((item) => item.kind === "expense").map((item) => item.id));
  const reimbursements = snapshot.expenseCollections.filter((item) => item.collected && expenseIds.has(item.transactionId));
  const reimbursementTotal = reimbursements.reduce((sum, item) => sum + (item.receivedMyrAmount ?? 0), 0);
  const categoryTotals = transactions
      .filter((item) => reportingKind(item) === "expense")
      .reduce<Record<string, number>>((totals, item) => {
        const category = item.category || "Uncategorised";
        totals[category] = (totals[category] || 0) + (isFamilyReload(item) ? -1 : 1) * (item.myrAmount ?? 0);
        return totals;
      }, {});
  for (const collection of reimbursements) {
    const expense = snapshot.transactions.find((item) => item.id === collection.transactionId);
    const category = expense?.category || "Uncategorised";
    categoryTotals[category] = (categoryTotals[category] || 0) - (collection.receivedMyrAmount ?? 0);
  }
  const netExpenses = expenses - reimbursementTotal;
  const spendingByCategory = Object.entries(categoryTotals)
    .filter(([, amount]) => amount !== 0)
    .map(([category, amount]) => ({ category, amount }))
    .sort((a, b) => b.amount - a.amount);
  return { income, expenses: netExpenses, reimbursements: reimbursementTotal, net: income - netExpenses, spendingByCategory };
}

export function accountActivity(snapshot: Snapshot, accountId: string) {
  const transactions = reportingTransactions(snapshot).filter(
    (item) => item.accountId === accountId || item.destinationAccountId === accountId,
  );
  const valuations = snapshot.valuations.filter((item) => item.accountId === accountId);
  const collections = snapshot.expenseCollections.filter((item) => item.collected && item.receivingAccountId === accountId && item.collectedDate);
  return [
    ...transactions.map((item) => ({ type: "transaction" as const, date: item.date, createdAt: item.createdAt, item })),
    ...valuations.map((item) => ({ type: "valuation" as const, date: item.date, createdAt: item.createdAt, item })),
    ...collections.map((item) => ({ type: "collection" as const, date: item.collectedDate!, createdAt: item.updatedAt, item })),
  ].sort((a, b) => `${b.date}|${b.createdAt}`.localeCompare(`${a.date}|${a.createdAt}`));
}
