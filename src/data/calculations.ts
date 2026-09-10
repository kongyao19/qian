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

export function accountBalance(
  account: Account,
  transactions: FinanceTransaction[],
  valuations: Valuation[],
  collections: ExpenseCollection[] = [],
  currencyCode = account.currencyCode,
  baseline?: TngCheckpoint,
): number {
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
  ].sort((a, b) => `${a.date}|${a.createdAt}|${a.kind}`.localeCompare(`${b.date}|${b.createdAt}|${b.kind}`));

  return events.filter((event) => !baseline || entryOrder(event.date, event.createdAt) > checkpointOrder(baseline)).reduce((balance, event) => {
    if (event.kind === "valuation") return event.valuation.value;
    if (event.kind === "collection") return balance + (event.collection.receivedAmount ?? event.collection.amount);
    return balance + transactionDelta(event.transaction, account.id, currencyCode);
  }, baseline?.reportedBalance ?? accountCurrencies(account).find((item) => item.currencyCode === currencyCode)?.openingBalance ?? 0);
}

function tngBaseline(snapshot: Snapshot, accountId: string) {
  const card = snapshot.tngCards.find((item) => item.accountId === accountId);
  return card ? snapshot.tngCheckpoints.filter((item) => item.cardId === card.id).sort((a, b) => checkpointOrder(a).localeCompare(checkpointOrder(b)))[0] : undefined;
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

export function investmentMoneyIn(snapshot: Snapshot, accountId?: string): number {
  const investmentIds = new Set(snapshot.accounts.filter((account) => account.type === "investment" && !account.deletedAt && (!accountId || account.id === accountId)).map((account) => account.id));
  const opening = snapshot.accounts.filter((account) => investmentIds.has(account.id)).reduce((sum, account) => sum + accountCurrencies(account).reduce((subtotal, item) => subtotal + (toMyr(item.openingBalance, item.currentRate) ?? 0), 0), 0);
  return snapshot.transactions.reduce((total, transaction) => {
    if (transaction.kind !== "transfer") return total;
    if (transaction.destinationAccountId && investmentIds.has(transaction.destinationAccountId) && !investmentIds.has(transaction.accountId)) return total + (transaction.destinationMyrAmount ?? transaction.myrAmount ?? 0);
    if (investmentIds.has(transaction.accountId) && (!transaction.destinationAccountId || !investmentIds.has(transaction.destinationAccountId))) return total - (transaction.myrAmount ?? 0);
    return total;
  }, opening);
}

export function monthTotals(snapshot: Snapshot, month: string) {
  const liquidIds = new Set(snapshot.accounts.filter((account) => account.type === "liquid").map((account) => account.id));
  const transactions = snapshot.transactions.filter((item) => item.date.startsWith(month) && liquidIds.has(item.accountId));
  const income = transactions
    .filter((item) => reportingKind(item) === "income")
    .reduce((sum, item) => sum + (item.myrAmount ?? 0), 0);
  const expenses = transactions
    .filter((item) => reportingKind(item) === "expense")
    .reduce((sum, item) => sum + (isFamilyReload(item) ? -1 : 1) * (item.myrAmount ?? 0), 0);
  const reimbursements = snapshot.expenseCollections.filter((item) => item.collected && item.collectedDate?.startsWith(month) && liquidIds.has(item.receivingAccountId || ""));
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
  const transactions = snapshot.transactions.filter(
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
