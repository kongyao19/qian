import type { Account, CurrencyDefinition, FinanceTransaction, Snapshot } from "./types";

export function currencyInUse(snapshot: Snapshot, code: string): boolean {
  return snapshot.accounts.some((account) => accountCurrencies(account).some((holding) => holding.currencyCode === code))
    || snapshot.transactions.some((item) => item.currencyCode === code || item.destinationCurrencyCode === code)
    || snapshot.expenseCollections.some((item) => item.receivedCurrencyCode === code);
}

export const BUILT_IN_CURRENCIES: ReadonlyArray<Omit<CurrencyDefinition, "createdAt">> = [
  { code: "MYR", name: "Malaysian Ringgit", symbol: "RM", builtIn: true, archived: false },
  { code: "SGD", name: "Singapore Dollar", symbol: "S$", builtIn: true, archived: false },
  { code: "USD", name: "United States Dollar", symbol: "$", builtIn: true, archived: false },
  { code: "CNY", name: "Chinese Yuan", symbol: "CN¥", builtIn: true, archived: false },
  { code: "EUR", name: "Euro", symbol: "€", builtIn: true, archived: false },
  { code: "GBP", name: "British Pound", symbol: "£", builtIn: true, archived: false },
];

export function defaultCurrencies(createdAt = new Date().toISOString()): CurrencyDefinition[] {
  return BUILT_IN_CURRENCIES.map((item) => ({ ...item, createdAt }));
}

export function toMyr(minor: number, rate: number | null): number | null {
  if (!Number.isSafeInteger(minor) || !rate || rate <= 0) return null;
  return Math.round((minor * rate) / 100);
}

export function accountToMyr(account: Account, minor: number): number | null {
  return toMyr(minor, account.currencyCode === "MYR" ? 100 : account.currentRate);
}

export function accountCurrencies(account: Account | null | undefined) {
  if (!account) return [];
  return account.currencyBalances?.length ? account.currencyBalances : [{
    currencyCode: account.currencyCode, openingBalance: account.openingBalance,
    currentRate: account.currencyCode === "MYR" ? 100 : account.currentRate ?? 0,
    rateUpdatedAt: account.rateUpdatedAt || account.updatedAt,
  }];
}

export function accountCurrency(account: Account | null | undefined, code: string) {
  return accountCurrencies(account).find((item) => item.currencyCode === code);
}

export function transactionAmountForAccount(transaction: FinanceTransaction, accountId: string): number {
  return transaction.kind === "transfer" && transaction.destinationAccountId === accountId
    ? transaction.destinationAmount ?? transaction.amount
    : transaction.amount;
}

export function currencyLabel(code: string, currencies: CurrencyDefinition[]): string {
  const currency = currencies.find((item) => item.code === code);
  return currency ? `${currency.code} — ${currency.name}` : code;
}
