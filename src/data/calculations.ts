import type { Account, AccountType, ExpenseCollection, FinanceTransaction, Snapshot, Valuation } from "./types";
import { transactionEffectiveAt } from "./tng";

type BalanceEvent =
  | { kind: "transaction"; date: string; createdAt: string; transaction: FinanceTransaction }
  | { kind: "collection"; date: string; createdAt: string; collection: ExpenseCollection }
  | { kind: "valuation"; date: string; createdAt: string; valuation: Valuation };

function transactionDelta(transaction: FinanceTransaction, accountId: string): number {
  if (transaction.kind === "income" && transaction.accountId === accountId) return transaction.amount;
  if (transaction.kind === "expense" && transaction.accountId === accountId) return -transaction.amount;
  if (transaction.kind === "transfer") {
    if (transaction.accountId === accountId) return -transaction.amount;
    if (transaction.destinationAccountId === accountId) return transaction.amount;
  }
  return 0;
}

export function accountBalance(
  account: Account,
  transactions: FinanceTransaction[],
  valuations: Valuation[],
  collections: ExpenseCollection[] = [],
): number {
  const events: BalanceEvent[] = [
    ...transactions
      .filter((item) => item.accountId === account.id || item.destinationAccountId === account.id)
      .map((transaction) => ({
        kind: "transaction" as const,
        date: transactionEffectiveAt(transaction),
        createdAt: transaction.createdAt,
        transaction,
      })),
    ...valuations
      .filter((item) => item.accountId === account.id)
      .map((valuation) => ({
        kind: "valuation" as const,
        date: `${valuation.date}T12:00:00`,
        createdAt: valuation.createdAt,
        valuation,
      })),
    ...collections
      .filter((item) => item.collected && item.receivingAccountId === account.id && item.collectedDate)
      .map((collection) => ({ kind: "collection" as const, date: `${collection.collectedDate}T12:00:00`, createdAt: collection.updatedAt, collection })),
  ].sort((a, b) => `${a.date}|${a.createdAt}|${a.kind}`.localeCompare(`${b.date}|${b.createdAt}|${b.kind}`));

  return events.reduce((balance, event) => {
    if (event.kind === "valuation") return event.valuation.value;
    if (event.kind === "collection") return balance + event.collection.amount;
    return balance + transactionDelta(event.transaction, account.id);
  }, account.openingBalance);
}

export function balancesByAccount(snapshot: Snapshot): Record<string, number> {
  return Object.fromEntries(
    snapshot.accounts.map((account) => [
      account.id,
      accountBalance(account, snapshot.transactions, snapshot.valuations, snapshot.expenseCollections),
    ]),
  );
}

export function totalForType(snapshot: Snapshot, type: AccountType): number {
  const balances = balancesByAccount(snapshot);
  return snapshot.accounts.filter((a) => a.type === type).reduce((sum, a) => sum + balances[a.id], 0);
}

export function investmentMoneyIn(snapshot: Snapshot, accountId?: string): number {
  const investmentIds = new Set(snapshot.accounts.filter((account) => account.type === "investment" && (!accountId || account.id === accountId)).map((account) => account.id));
  const opening = snapshot.accounts.filter((account) => investmentIds.has(account.id)).reduce((sum, account) => sum + account.openingBalance, 0);
  return snapshot.transactions.reduce((total, transaction) => {
    if (transaction.kind !== "transfer") return total;
    if (transaction.destinationAccountId && investmentIds.has(transaction.destinationAccountId) && !investmentIds.has(transaction.accountId)) return total + transaction.amount;
    if (investmentIds.has(transaction.accountId) && (!transaction.destinationAccountId || !investmentIds.has(transaction.destinationAccountId))) return total - transaction.amount;
    return total;
  }, opening);
}

export function monthTotals(snapshot: Snapshot, month: string) {
  const liquidIds = new Set(snapshot.accounts.filter((account) => account.type === "liquid").map((account) => account.id));
  const transactions = snapshot.transactions.filter((item) => item.date.startsWith(month) && liquidIds.has(item.accountId));
  const income = transactions
    .filter((item) => item.kind === "income")
    .reduce((sum, item) => sum + item.amount, 0);
  const expenses = transactions
    .filter((item) => item.kind === "expense")
    .reduce((sum, item) => sum + item.amount, 0);
  const reimbursements = snapshot.expenseCollections.filter((item) => item.collected && item.collectedDate?.startsWith(month) && liquidIds.has(item.receivingAccountId || ""));
  const reimbursementTotal = reimbursements.reduce((sum, item) => sum + item.amount, 0);
  const categoryTotals = transactions
      .filter((item) => item.kind === "expense")
      .reduce<Record<string, number>>((totals, item) => {
        const category = item.category || "Uncategorised";
        totals[category] = (totals[category] || 0) + item.amount;
        return totals;
      }, {});
  for (const collection of reimbursements) {
    const expense = snapshot.transactions.find((item) => item.id === collection.transactionId);
    const category = expense?.category || "Uncategorised";
    categoryTotals[category] = (categoryTotals[category] || 0) - collection.amount;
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
    ...transactions.map((item) => ({ type: "transaction" as const, date: transactionEffectiveAt(item), createdAt: item.createdAt, item })),
    ...valuations.map((item) => ({ type: "valuation" as const, date: `${item.date}T12:00:00`, createdAt: item.createdAt, item })),
    ...collections.map((item) => ({ type: "collection" as const, date: `${item.collectedDate}T12:00:00`, createdAt: item.updatedAt, item })),
  ].sort((a, b) => `${b.date}|${b.createdAt}`.localeCompare(`${a.date}|${a.createdAt}`));
}
