export const ACCOUNT_TYPES = ["liquid", "investment"] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];
export const TRANSACTION_KINDS = ["expense", "income", "transfer"] as const;
export type TransactionKind = (typeof TRANSACTION_KINDS)[number];
export type CategoryKind = "expense" | "income";
export const ACCOUNT_COLORS = ["#166534", "#0f766e", "#1d4ed8", "#5b21b6", "#9d174d", "#9a3412", "#374151", "#F2C94C", "#D4AF37", "#F3E5AB", "#E5A34D", "#D5775F", "#9B111E", "#A4B6A0", "#86A8B8", "#B6A0C5"] as const;
export const REPORTING_CURRENCY = "MYR";

export interface CurrencyDefinition {
  code: string;
  name: string;
  symbol: string | null;
  builtIn: boolean;
  archived: boolean;
  createdAt: string;
}

export const DEFAULT_EXPENSE_CATEGORIES = [
  "Breakfast",
  "Lunch",
  "Dinner",
  "Badminton",
] as const;
export const FAMILY_USAGE_CATEGORY = "Family usage";

export interface Account {
  id: string;
  name: string;
  type: AccountType;
  openingBalance: number;
  color: string;
  currencyCode: string;
  currentRate: number | null;
  rateUpdatedAt: string | null;
  currencyBalances: AccountCurrency[];
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AccountCurrency {
  currencyCode: string;
  openingBalance: number;
  currentRate: number;
  rateUpdatedAt: string;
}

export interface Category {
  id: string;
  name: string;
  kind: CategoryKind;
  hidden: boolean;
  createdAt: string;
}

export interface FinanceTransaction {
  id: string;
  kind: TransactionKind;
  amount: number;
  rate: number | null;
  myrAmount: number | null;
  destinationAmount: number | null;
  destinationMyrAmount: number | null;
  currencyCode: string;
  destinationCurrencyCode: string | null;
  accountId: string;
  destinationAccountId: string | null;
  category: string | null;
  date: string;
  effectiveAt: string | null;
  description: string | null;
  systemManaged: boolean;
  tngCheckpointId: string | null;
  intervalStart: string | null;
  intervalEnd: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExpenseCollection {
  id: string;
  transactionId: string;
  personName: string;
  amount: number;
  receivedAmount: number | null;
  receivedMyrAmount: number | null;
  receivedCurrencyCode: string | null;
  collected: boolean;
  receivingAccountId: string | null;
  collectedDate: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ExpenseCollectionInput = Pick<ExpenseCollection, "personName" | "amount" | "collected" | "receivingAccountId" | "collectedDate"> & { id?: string; receivedAmount?: number | null; receivedCurrencyCode?: string | null };

export interface Valuation {
  id: string;
  accountId: string;
  value: number;
  date: string;
  note: string | null;
  createdAt: string;
}

export interface TngCard {
  id: string;
  accountId: string;
  createdAt: string;
  updatedAt: string;
}

export interface TngCheckpoint {
  id: string;
  cardId: string;
  reportedBalance: number;
  effectiveAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface Settings {
  currency: string;
  lastAccountId: string | null;
}

export interface Snapshot {
  currencies: CurrencyDefinition[];
  accounts: Account[];
  transactions: FinanceTransaction[];
  expenseCollections: ExpenseCollection[];
  valuations: Valuation[];
  categories: Category[];
  tngCards: TngCard[];
  tngCheckpoints: TngCheckpoint[];
  settings: Settings;
}

export type AccountInput = Pick<Account, "name" | "type" | "openingBalance" | "color"> & Partial<Pick<Account, "currencyCode" | "currentRate" | "currencyBalances">>;
export type CategoryInput = Pick<Category, "name" | "kind">;
export type TransactionInput = Pick<
  FinanceTransaction,
  "kind" | "amount" | "accountId" | "destinationAccountId" | "category" | "date" | "effectiveAt" | "description"
> & { rate?: number | null; destinationAmount?: number | null; currencyCode?: string; destinationCurrencyCode?: string | null; collections?: ExpenseCollectionInput[] };
export type ValuationInput = Pick<Valuation, "accountId" | "value" | "date" | "note">;
export type TngCheckpointInput = Pick<TngCheckpoint, "reportedBalance" | "effectiveAt">;
export type TngSetupInput = {
  cardName: string;
  baseline: TngCheckpointInput;
};

export interface QianBackup {
  format: "qian-backup";
  version: 9;
  exportedAt: string;
  data: Snapshot;
}

export interface DataStore {
  initialize(): Promise<void>;
  getSnapshot(): Promise<Snapshot>;
  createAccount(input: AccountInput): Promise<Account>;
  updateAccount(id: string, input: AccountInput): Promise<Account>;
  deleteAccount(id: string): Promise<void>;
  updateAccountRate(id: string, rate: number): Promise<Account>;
  createCurrency(input: Pick<CurrencyDefinition, "code" | "name" | "symbol">): Promise<CurrencyDefinition>;
  updateCurrency(code: string, input: Pick<CurrencyDefinition, "code" | "name" | "symbol">): Promise<CurrencyDefinition>;
  setCurrencyArchived(code: string, archived: boolean): Promise<CurrencyDefinition>;
  deleteCurrency(code: string): Promise<void>;
  createCategory(input: CategoryInput): Promise<Category>;
  updateCategory(id: string, input: CategoryInput): Promise<Category>;
  setCategoryArchived(id: string, archived: boolean): Promise<Category>;
  deleteCategory(id: string): Promise<void>;
  createTransaction(input: TransactionInput): Promise<FinanceTransaction>;
  updateTransaction(id: string, input: TransactionInput): Promise<FinanceTransaction>;
  deleteTransaction(id: string): Promise<void>;
  createValuation(input: ValuationInput): Promise<Valuation>;
  deleteValuation(id: string): Promise<void>;
  configureTng(input: TngSetupInput): Promise<void>;
  createTngCheckpoint(cardId: string, input: TngCheckpointInput): Promise<TngCheckpoint>;
  updateTngCheckpoint(id: string, input: TngCheckpointInput): Promise<TngCheckpoint>;
  deleteTngCheckpoint(id: string): Promise<void>;
  updateSettings(input: Partial<Settings>): Promise<void>;
  restore(backup: QianBackup): Promise<void>;
  restoreBackupFile(content: string, password?: string | null, currentPassword?: string): Promise<void>;
  reset(password: string): Promise<void>;
}
