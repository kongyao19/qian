import type { Account, FinanceTransaction, InvestmentHolding } from "./types";

// Untagged history stays with the original balance, even after adding other holdings.
export const EXISTING_HOLDING_ID = "existing";

export function accountInvestmentHoldings(account: Account): InvestmentHolding[] {
  return account.investmentHoldings ?? [{
    id: EXISTING_HOLDING_ID,
    name: "Existing balance",
    openingBalance: account.openingBalance,
  }];
}

export function selectableInvestmentHoldings(account: Account, original?: FinanceTransaction | null): InvestmentHolding[] {
  const originalId = original && (original.accountId === account.id || original.destinationAccountId === account.id)
    ? original.investmentHoldingId ?? EXISTING_HOLDING_ID
    : undefined;
  return accountInvestmentHoldings(account).filter((holding) => !holding.archivedAt || holding.id === originalId);
}
