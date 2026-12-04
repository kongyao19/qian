export const ACCOUNT_TYPES = ["liquid", "investment"] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];
export const TRANSACTION_KINDS = ["expense", "income", "transfer"] as const;
export type TransactionKind = (typeof TRANSACTION_KINDS)[number];
export type CategoryKind = "expense" | "income";
// The first row contains quick choices; each column below keeps its hue and saturation.
export const ACCOUNT_COLOR_OPTIONS = [
  { name: "Cherry", value: "#E11D48" },
  { name: "Mango", value: "#FBBF24" },
  { name: "Jade", value: "#34D399" },
  { name: "Sky", value: "#38BDF8" },
  { name: "Amethyst", value: "#7C3AED" },
  { name: "Charcoal", value: "#374151" },
  { name: "Turquoise", value: "#2DD4BF" },
  { name: "Pink", value: "#F472B6" },
  { name: "Cherry shade 1", value: "#FCE4E9" },
  { name: "Mango shade 1", value: "#FEF6E1" },
  { name: "Jade shade 1", value: "#E6FAF2" },
  { name: "Sky shade 1", value: "#E1F5FE" },
  { name: "Amethyst shade 1", value: "#ECE3FC" },
  { name: "Charcoal shade 1", value: "#EDEFF3" },
  { name: "Turquoise shade 1", value: "#E6FAF7" },
  { name: "Pink shade 1", value: "#FDE3F0" },
  { name: "Cherry shade 2", value: "#F7C0CC" },
  { name: "Mango shade 2", value: "#FEEBB9" },
  { name: "Jade shade 2", value: "#C4F2E2" },
  { name: "Sky shade 2", value: "#BAE8FD" },
  { name: "Amethyst shade 2", value: "#D3BEF9" },
  { name: "Charcoal shade 2", value: "#D4DAE2" },
  { name: "Turquoise shade 2", value: "#C4F3ED" },
  { name: "Pink shade 2", value: "#FABDDD" },
  { name: "Cherry shade 3", value: "#F297AB" },
  { name: "Mango shade 3", value: "#FDDD8C" },
  { name: "Jade shade 3", value: "#9FEACF" },
  { name: "Sky shade 3", value: "#8ED9FB" },
  { name: "Amethyst shade 3", value: "#B894F5" },
  { name: "Charcoal shade 3", value: "#B9C2D0" },
  { name: "Turquoise shade 3", value: "#9EEBE1" },
  { name: "Pink shade 3", value: "#F792C7" },
  { name: "Cherry shade 4", value: "#EC6A86" },
  { name: "Mango shade 4", value: "#FCCF5A" },
  { name: "Jade shade 4", value: "#75E1B9" },
  { name: "Sky shade 4", value: "#5CC9F9" },
  { name: "Amethyst shade 4", value: "#9865F1" },
  { name: "Charcoal shade 4", value: "#9BA7BB" },
  { name: "Turquoise shade 4", value: "#73E2D4" },
  { name: "Pink shade 4", value: "#F363AE" },
  { name: "Cherry shade 5", value: "#E5345B" },
  { name: "Mango shade 5", value: "#FBBD1E" },
  { name: "Jade shade 5", value: "#42D6A0" },
  { name: "Sky shade 5", value: "#21B5F7" },
  { name: "Amethyst shade 5", value: "#732DEC" },
  { name: "Charcoal shade 5", value: "#7687A2" },
  { name: "Turquoise shade 5", value: "#41D8C5" },
  { name: "Pink shade 5", value: "#EE2A91" },
  { name: "Cherry shade 6", value: "#C2193E" },
  { name: "Mango shade 6", value: "#D79C04" },
  { name: "Jade shade 6", value: "#27B481" },
  { name: "Sky shade 6", value: "#0795D4" },
  { name: "Amethyst shade 6", value: "#5612C9" },
  { name: "Charcoal shade 6", value: "#596983" },
  { name: "Turquoise shade 6", value: "#25B6A4" },
  { name: "Pink shade 6", value: "#CB1072" },
  { name: "Cherry shade 7", value: "#8C122D" },
  { name: "Mango shade 7", value: "#9B7103" },
  { name: "Jade shade 7", value: "#1C825D" },
  { name: "Sky shade 7", value: "#056B99" },
  { name: "Amethyst shade 7", value: "#3E0D91" },
  { name: "Charcoal shade 7", value: "#404C5E" },
  { name: "Turquoise shade 7", value: "#1B8376" },
  { name: "Pink shade 7", value: "#930B52" },
  { name: "Cherry shade 8", value: "#560B1B" },
  { name: "Mango shade 8", value: "#5F4502" },
  { name: "Jade shade 8", value: "#115039" },
  { name: "Sky shade 8", value: "#03425E" },
  { name: "Amethyst shade 8", value: "#260859" },
  { name: "Charcoal shade 8", value: "#272E3A" },
  { name: "Turquoise shade 8", value: "#105048" },
  { name: "Pink shade 8", value: "#5A0732" },
] as const;
// Keep earlier account and backup colors valid without mixing them into the shade grid.
const LEGACY_ACCOUNT_COLORS = ["#FFF1F2","#FFF0DE","#FFF9CC","#ECFCCB","#E0FFFA","#BAE6FD","#F3E8FF","#F1F5F9","#FECDD3","#FED7AA","#F3E5AB","#D9F99D","#99F6E4","#A5B4FC","#D8B4FE","#E2E8F0","#FDA4AF","#FDBA74","#FDE047","#A3E635","#5EEAD4","#86A8B8","#B6A0C5","#CBD5E1","#FB7185","#E5A34D","#F2C94C","#A4B6A0","#14B8A6","#6366F1","#E879F9","#94A3B8","#BE123C","#FB923C","#D4AF37","#65A30D","#0891B2","#2563EB","#A78BFA","#64748B","#9d174d","#D5775F","#C99713","#059669","#0f766e","#1d4ed8","#C026D3","#475569","#9B111E","#9a3412","#926B12","#166534","#115E59","#1E40AF","#5b21b6","#1E293B","#5C102B","#574034","#60470E","#123D25","#083D3A","#172554","#3B0764","#0F172A"] as const;
export const ACCOUNT_COLORS = [...ACCOUNT_COLOR_OPTIONS.map((option) => option.value), ...LEGACY_ACCOUNT_COLORS];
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
  investmentHoldings?: InvestmentHolding[];
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type InvestmentHolding = { id: string; name: string; openingBalance: number; archivedAt?: string };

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
  investmentHoldingId?: string | null;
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
  investmentHoldingId?: string | null;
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
  familyUsageCategoryId?: string;
  investmentGainCategoryId?: string;
  investmentLossCategoryId?: string;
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

export type AccountInput = Pick<Account, "name" | "type" | "openingBalance" | "color"> & Partial<Pick<Account, "currencyCode" | "currentRate" | "currencyBalances" | "investmentHoldings">>;
export type CategoryInput = Pick<Category, "name" | "kind">;
export type TransactionInput = Pick<
  FinanceTransaction,
  "kind" | "amount" | "accountId" | "destinationAccountId" | "investmentHoldingId" | "category" | "date" | "effectiveAt" | "description"
> & { rate?: number | null; destinationAmount?: number | null; currencyCode?: string; destinationCurrencyCode?: string | null; collections?: ExpenseCollectionInput[] };
export type ValuationInput = Pick<Valuation, "accountId" | "investmentHoldingId" | "value" | "date" | "note">;
export type TngCheckpointInput = Pick<TngCheckpoint, "reportedBalance" | "effectiveAt">;
export type TngSetupInput = {
  cardName: string;
  baseline: TngCheckpointInput;
};

export const BACKUP_VERSION = 11;

export interface QianBackup {
  format: "qian-backup";
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  data: Snapshot;
}

export interface DataStore {
  initialize(): Promise<void>;
  getSnapshot(): Promise<Snapshot>;
  createAccount(input: AccountInput): Promise<Account>;
  updateAccount(id: string, input: AccountInput): Promise<Account>;
  deleteAccount(id: string): Promise<void>;
  createInvestmentHolding(accountId: string, name: string): Promise<InvestmentHolding>;
  deleteInvestmentHolding(accountId: string, holdingId: string): Promise<void>;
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
