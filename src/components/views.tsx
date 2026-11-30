import { DatePicker } from "./DatePicker";
import { AccountPicker, ThemedSelect } from "./AccountPicker";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  Clock3,
  CreditCard,
  ChevronRight,
  CheckCircle2,
  CircleDollarSign,
  Download,
  HandCoins,
  Minus,
  PackageOpen,
  Pencil,
  Plus,
  RefreshCw,
  ReceiptText,
  ShieldCheck,
  TrendingUp,
  Upload,
  WalletCards,
  Archive,
  RotateCcw,
  Trash2,
  TrendingDown,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { investmentSource, investmentSummary, reportingTransactions, valuationChange, accountActivity, accountTotalMyr, balancesByAccount, currencyBalancesByAccount, monthTotals, totalForTypeResult } from "../data/calculations";
import { accountCurrencies, currencyInUse, toMyr } from "../data/currency";
import { familyUsageCategory, analyzeTngCard, checkpointOrder, isFamilyReload, reportingKind } from "../data/tng";
import type { Account, AccountType, Category, CategoryKind, CurrencyDefinition, ExpenseCollection, FinanceTransaction, QianBackup, Snapshot, TngCheckpoint, Valuation } from "../data/types";
import { accountTextColor, formatDate, formatMoney, formatNativeMoney, monthLabel } from "../lib/utils";
import { Button, Card, Dialog, Field, Input } from "./ui";
import { FortuneIcon, InvestmentIcon, LiquidCashIcon, MonthPicker, ProsperitySeal, YuanbaoIcon } from "./prosperity";
import { SpendingDonut, type SpendingCategoryDatum } from "./spending-donut";
import { PortfolioAllocation } from "./portfolio-allocation";

function gainTone(amount: number | null): string {
  return amount === null || amount === 0 ? "" : amount < 0 ? "negative" : "positive";
}

const investmentReturnFormat = new Intl.NumberFormat(undefined, {
  style: "percent",
  signDisplay: "exceptZero",
  useGrouping: false,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function UnrealizedGain({ amount, rate, currency }: { amount: number | null; rate: number | null; currency: string }) {
  return (
    <strong className={`money ${gainTone(amount)}`}>
      {amount === null ? "MYR unavailable" : `${amount > 0 ? "+" : ""}${formatMoney(amount, currency)}`}
      <span className="investment-gain-rate" title={rate === null ? "Unrealized return unavailable" : "Unrealized return on money invested"}>
        {rate === null ? "—" : investmentReturnFormat.format(rate)}
      </span>
    </strong>
  );
}

const accountLabels: Record<AccountType, string> = {
  liquid: "Liquid cash",
  investment: "Investments",
};

const accountDescriptions: Record<AccountType, string> = {
  liquid: "Savings accounts, cash and e-wallets",
  investment: "Funds and investments with manual valuations",
};

const typeIcons = { liquid: LiquidCashIcon, investment: InvestmentIcon };

function EmptyState({ icon: Icon = PackageOpen, title, body, action }: {
  icon?: React.ComponentType<{ size?: number }>; title: string; body: string; action?: React.ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon"><Icon size={22} /></div>
      <h3>{title}</h3><p>{body}</p>{action}
    </div>
  );
}

function StatCard({ label, value, hint, icon: Icon, accent, onClick, sealText }: {
  label: string; value: string; hint: string; icon: React.ComponentType<{ size?: number }>; accent?: boolean; onClick?: () => void; sealText?: string;
}) {
  return (
    <button className={`stat-card relative overflow-hidden ${accent ? "stat-card-accent" : ""}`} onClick={onClick} type="button">
      {accent && (
        <div aria-hidden="true" className="pointer-events-none absolute right-2 bottom-1 transform translate-x-3 translate-y-2">
          <YuanbaoIcon size={90} />
        </div>
      )}
      <span className="stat-top">
        <span className="flex items-center gap-1.5">
          {label}
          {sealText && <ProsperitySeal text={sealText} />}
        </span>
        <Icon size={17} />
      </span>
      <strong className="money stat-value">{value}</strong>
      {hint && <span className="stat-hint">{hint}</span>}
    </button>
  );
}

export function DashboardView({ snapshot, month, onMonthChange, onNavigateAccounts, onNavigateTransactions, onNavigateAllTransactions, onOpenAccount, onEditTransaction, onAddAccount, onAddTransaction, onCreateCategory, onRenameCategory, onArchiveCategory, onDeleteCategory }: {
  snapshot: Snapshot; month: string; onMonthChange: (month: string) => void; onNavigateAccounts: (type?: AccountType) => void;
  onOpenAccount: (id: string) => void; onEditTransaction: (transaction: FinanceTransaction) => void; onAddAccount: () => void; onAddTransaction: () => void;
  onNavigateTransactions: (kind: "income" | "expense", month: string, category?: string) => void;
  onNavigateAllTransactions: () => void;
  onCreateCategory: (name: string, kind: CategoryKind) => Promise<Category>; onRenameCategory: (id: string, name: string, kind: CategoryKind) => Promise<void>; onArchiveCategory: (id: string, archived: boolean) => Promise<void>; onDeleteCategory: (id: string) => Promise<void>;
}) {
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const { currency } = snapshot.settings;
  const { amount: cash, complete: cashComplete } = totalForTypeResult(snapshot, "liquid");
  const holdings = snapshot.accounts.filter((account) => account.type === "investment" && !account.deletedAt).map((account) => {
    const { invested, investedMyr, unrealized, unrealizedMyr } = investmentSummary(snapshot, account);
    return {
      id: account.id,
      name: account.name,
      color: account.color,
      currentValue: accountTotalMyr(snapshot, account),
      investedMyr,
      unrealizedMyr,
      returnRate: invested > 0 ? unrealized / invested : null,
    };
  });
  const investments = holdings.reduce((sum, item) => sum + (item.currentValue ?? 0), 0);
  const invested = holdings.reduce((sum, item) => sum + item.investedMyr, 0);
  const investmentGain = holdings.reduce((sum, item) => sum + (item.unrealizedMyr ?? 0), 0);
  const investmentReturn = invested > 0 && holdings.every((item) => item.unrealizedMyr !== null)
    ? investmentGain / invested
    : null;
  const total = cash + investments;
  const totalsComplete = cashComplete && holdings.every((item) => item.currentValue !== null);
  const monthly = monthTotals(snapshot, month);
  const transactions = reportingTransactions(snapshot);
  const recent = [...transactions].sort((a, b) => `${b.date}|${b.createdAt}`.localeCompare(`${a.date}|${a.createdAt}`)).slice(0, 5);
  const accountMap = Object.fromEntries(snapshot.accounts.map((item) => [item.id, item]));
  const liquidIds = new Set(snapshot.accounts.filter((account) => account.type === "liquid").map((account) => account.id));
  const categoryCounts = transactions
    .filter((item) => item.kind === "expense" && item.date.startsWith(month) && (liquidIds.has(item.accountId) || investmentSource(item)))
    .reduce<Record<string, number>>((counts, item) => {
      const category = item.category || "Uncategorised";
      counts[category] = (counts[category] || 0) + 1;
      return counts;
    }, {});
  const spendingCategories: SpendingCategoryDatum[] = monthly.spendingByCategory.map((item) => ({
    ...item,
    transactionCount: categoryCounts[item.category] || 0,
    colorKey: snapshot.categories.find((category) => category.kind === "expense" && category.name.toLocaleLowerCase() === item.category.toLocaleLowerCase())?.id || item.category.toLocaleLowerCase(),
  }));

  return (
    <div className="page-stack dashboard-page">
      <div className="page-heading dashboard-heading">
        <div><h1>Your overview</h1></div>
        <MonthPicker value={month} onChange={onMonthChange} label="Dashboard month" />
      </div>

      {snapshot.accounts.filter((account) => !account.deletedAt).length === 0 ? (
        <Card className="welcome-card">
          <div className="welcome-mark"><CircleDollarSign size={28} /></div>
          <div><p className="eyebrow">Start here</p><h2>Add your first financial account</h2><p>Qian begins empty. Add a savings account, wallet, or investment with its opening value.</p></div>
          <Button onClick={onAddAccount}><Plus size={17} /> Add account</Button>
        </Card>
      ) : (
        <div className="stats-grid three">
          <StatCard label="Total assets" value={formatMoney(total, currency)} hint={totalsComplete ? "" : "Incomplete · a foreign rate is unavailable"} icon={CircleDollarSign} accent sealText="大吉" onClick={() => onNavigateAccounts()} />
          <StatCard label="Liquid cash" value={formatMoney(cash, currency)} hint="" icon={LiquidCashIcon} sealText="兴旺" onClick={() => onNavigateAccounts("liquid")} />
          <StatCard label="Investments" value={formatMoney(investments, currency)} hint="" icon={InvestmentIcon} sealText="财盛" onClick={() => onNavigateAccounts("investment")} />
        </div>
      )}

      <section>
        <div className="section-title"><div><p className="eyebrow">{monthLabel(month)}</p><h2>Cash flow</h2></div></div>
        <div className="cashflow-grid">
          <button type="button" className="card flow-card income" onClick={() => onNavigateTransactions("income", month)}><span className="flow-icon"><FortuneIcon kind="income" /></span><div><span>Income</span><strong className="money">{formatMoney(monthly.income, currency)}</strong></div></button>
          <button type="button" className="card flow-card expense" onClick={() => onNavigateTransactions("expense", month)}><span className="flow-icon"><FortuneIcon kind="expense" /></span><div><span>Expenses</span><strong className="money">{formatMoney(monthly.expenses, currency)}</strong></div></button>
          <Card className="flow-card net"><span className={`flow-icon ${monthly.net > 0 ? "net-positive" : monthly.net < 0 ? "net-negative" : "net-neutral"}`}>{monthly.net > 0 ? <TrendingUp size={23} /> : monthly.net < 0 ? <TrendingDown size={23} /> : <Minus size={23} />}</span><div><span>Net cash flow</span><strong className={`money ${monthly.net > 0 ? "positive" : monthly.net < 0 ? "negative" : ""}`}>{formatMoney(monthly.net, currency)}</strong></div></Card>
        </div>
      </section>

      <div className="dashboard-grid">
        <Card className="panel spending-panel">
          <div className="panel-header spending-header"><div><h2>Spending by category</h2></div><Button variant="ghost" size="sm" onClick={() => setCategoriesOpen(true)}><Pencil size={14} /> Manage categories</Button></div>
          {monthly.spendingByCategory.length ? <SpendingDonut items={spendingCategories} total={monthly.expenses} currency={currency} onSelect={(category) => onNavigateTransactions("expense", month, category)} />
            : <EmptyState title="No spending this month" body="Expenses you add for this month will appear here by category." action={snapshot.accounts.some((account) => !account.deletedAt) && <Button variant="secondary" size="sm" onClick={onAddTransaction}><Plus size={15} /> Add expense</Button>} />}
        </Card>

        <Card className="panel transaction-dashboard-card">
          <div className="panel-header recent-header"><div><h2>Recent transactions</h2></div><div className="recent-actions"><Button className="recent-view" variant="secondary" size="sm" onClick={onNavigateAllTransactions}>All transactions <ChevronRight size={14} /></Button>{snapshot.accounts.some((account) => !account.deletedAt) && <Button className="recent-add" size="icon" onClick={onAddTransaction} aria-label="Add transaction" title="Add transaction"><Plus size={17} /></Button>}</div></div>
          {recent.length ? <div className="transaction-list">{recent.map((item) => <TransactionRow key={item.id} transaction={item} currency={currency} accounts={accountMap} collections={snapshot.expenseCollections} onClick={() => onEditTransaction(item)} />)}</div>
            : <EmptyState title="No transactions yet" body="Your newest income, expenses and transfers will show up here." action={snapshot.accounts.some((account) => !account.deletedAt) && <Button variant="secondary" size="sm" onClick={onAddTransaction}><Plus size={15} /> Add transaction</Button>} />}
        </Card>
      </div>

      {holdings.length > 0 && <section>
        <div className="section-title"><div><h2>Investment performance</h2></div></div>
        <div className="investment-grid">
          <Card className="investment-overview">
            <div className="investment-summary-metrics">
              <div><span>Money invested</span><strong className="money">{formatMoney(invested, currency)}</strong></div>
              <div><span>Current value</span><strong className="money">{formatMoney(investments, currency)}</strong></div>
              <div><span>Unrealized gain / loss</span><UnrealizedGain amount={investmentGain} rate={investmentReturn} currency={currency} /></div>
            </div>
            <div className="investment-account-list">
              {holdings.map(({ id, name, currentValue, investedMyr, unrealizedMyr, returnRate }) => (
                <button type="button" className="investment-account-row" key={id} onClick={() => onOpenAccount(id)}>
                  <span><strong>{name}</strong><small>{formatMoney(investedMyr, currency)} invested</small></span>
                  <strong className="money">{currentValue === null ? "MYR unavailable" : formatMoney(currentValue, currency)}</strong>
                  <UnrealizedGain amount={unrealizedMyr} rate={returnRate} currency={currency} />
                </button>
              ))}
            </div>
          </Card>
          <PortfolioAllocation holdings={holdings} currency={currency} onOpenAccount={onOpenAccount} />
        </div>
      </section>}

      <Dialog open={categoriesOpen} onOpenChange={setCategoriesOpen} title="Manage categories" description="Create and organize income and expense categories without opening a transaction." width="lg" footer={<Button onClick={() => setCategoriesOpen(false)}>Done</Button>}><CategoryManager snapshot={snapshot} onCreate={onCreateCategory} onRename={onRenameCategory} onArchive={onArchiveCategory} onDelete={onDeleteCategory} /></Dialog>
    </div>
  );
}

function CategoryManager({ snapshot, onCreate, onRename, onArchive, onDelete }: {
  snapshot: Snapshot; onCreate: (name: string, kind: CategoryKind) => Promise<Category>;
  onRename: (id: string, name: string, kind: CategoryKind) => Promise<void>;
  onArchive: (id: string, archived: boolean) => Promise<void>; onDelete: (id: string) => Promise<void>;
}) {
  const [kind, setKind] = useState<CategoryKind>("expense"); const [name, setName] = useState("");
  const [editing, setEditing] = useState<string | null>(null); const [editName, setEditName] = useState("");
  const [error, setError] = useState(""); const [working, setWorking] = useState(false);
  const transactions = reportingTransactions(snapshot);
  const referenced = (category: Category) => transactions.some((item) => reportingKind(item) === category.kind && item.category?.toLocaleLowerCase() === category.name.toLocaleLowerCase());
  async function create(event: FormEvent) { event.preventDefault(); setWorking(true); setError(""); try { await onCreate(name, kind); setName(""); } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); } finally { setWorking(false); } }
  async function rename(category: Category) { setWorking(true); setError(""); try { await onRename(category.id, editName, category.kind); setEditing(null); } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); } finally { setWorking(false); } }
  async function remove(category: Category) { if (!window.confirm(`Remove the unused “${category.name}” category?`)) return; setWorking(true); setError(""); try { await onDelete(category.id); } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); } finally { setWorking(false); } }
  const groups: Array<{ kind: CategoryKind; label: string }> = [{ kind: "expense", label: "Expense categories" }, { kind: "income", label: "Income categories" }];
  return (
    <section className="category-manager" aria-label="Category management">
      <div className="category-manager-heading"><div><h3>Manage categories</h3><p>Archived categories stay in history but disappear from new transactions.</p></div></div>
      <form className="category-create" onSubmit={create}>
        <ThemedSelect aria-label="New category type" placeholder="Type" value={kind} onChange={(value) => setKind(value as CategoryKind)} options={[{"id":"expense","name":"Expense"}, {"id":"income","name":"Income"}]} />
        <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="New category name" maxLength={50} />
        <Button className="category-add-button" type="submit" disabled={working || !name.trim()}>Add</Button>
      </form>
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="category-groups">
        {groups.map((group) => <div key={group.kind}>
          <h4>{group.label}</h4>
          <div className="managed-category-list">
            {snapshot.categories.filter((item) => item.kind === group.kind).map((category) => {
              const protectedCategory = snapshot.tngCards.length > 0 && category.kind === "expense" && category.name === familyUsageCategory(snapshot);
              const used = protectedCategory || referenced(category);
              return <div className="managed-category" key={category.id}>
                {editing === category.id ? <div className="managed-category-editor">
                  <Input value={editName} onChange={(event) => setEditName(event.target.value)} autoFocus maxLength={50} />
                  <div className="category-edit-actions">
                    <button className="category-text-action category-text-action-save" type="button" onClick={() => rename(category)} disabled={working}>Save</button>
                    <button className="category-text-action" type="button" onClick={() => setEditing(null)}>Cancel</button>
                  </div>
                </div> : <>
                  <span><strong>{category.name}</strong><small>{category.hidden ? "Archived" : used ? "Used in transaction history" : "Unused"}</small></span>
                  <div className="managed-category-actions">
                    <button className="category-icon-action" type="button" aria-label={`Rename ${category.name}`} title="Rename" onClick={() => { setEditing(category.id); setEditName(category.name); }}><Pencil size={16} /></button>
                    {used
                      ? <button className="category-icon-action" type="button" aria-label={`${category.hidden ? "Restore" : "Archive"} ${category.name}`} title={category.hidden ? "Restore" : "Archive"} onClick={() => onArchive(category.id, !category.hidden)}>{category.hidden ? <RotateCcw size={16} /> : <Archive size={16} />}</button>
                      : <button className="category-icon-action category-icon-action-remove" type="button" aria-label={`Delete ${category.name}`} title="Delete" onClick={() => remove(category)}><Trash2 size={16} /></button>}
                  </div>
                </>}
              </div>;
            })}
          </div>
        </div>)}
      </div>
    </section>
  );
}

export function expenseCollectionSummary(transaction: FinanceTransaction, collections: ExpenseCollection[]) {
  const rows = transaction.kind === "expense" ? collections.filter((item) => item.transactionId === transaction.id) : [];
  const collected = rows.filter((item) => item.collected).reduce((sum, item) => sum + item.amount, 0);
  const outstanding = rows.filter((item) => !item.collected).reduce((sum, item) => sum + item.amount, 0);
  return { rows, collected, outstanding, net: transaction.amount - collected };
}

export function TransactionRow({ transaction, accounts, currency, collections = [], onClick, perspectiveAccountId }: {
  transaction: FinanceTransaction; accounts: Record<string, Account>; currency: string; collections?: ExpenseCollection[]; onClick?: () => void; perspectiveAccountId?: string;
}) {
  const movement = transaction.kind === "transfer" || !!transaction.destinationAccountId && !!investmentSource(transaction);
  const isIncomingTransfer = movement && transaction.destinationAccountId === perspectiveAccountId;
  const positive = transaction.kind === "income" || isIncomingTransfer;
  const Icon = transaction.kind === "income" ? HandCoins : transaction.kind === "expense" ? ReceiptText : ArrowLeftRight;
  const sourceIsInvestment = accounts[transaction.accountId]?.type === "investment";
  const destinationIsInvestment = accounts[transaction.destinationAccountId || ""]?.type === "investment";
  const transferTitle = destinationIsInvestment && !sourceIsInvestment ? "Invested" : sourceIsInvestment && !destinationIsInvestment ? "Withdrawn" : "Transfer";
  const title = transaction.description || (transaction.kind === "transfer" ? transferTitle : transaction.category) || "Transaction";
  const subtitle = movement
    ? `${transaction.category ? `${transaction.category} · ` : ""}${accounts[transaction.accountId]?.name || "Unknown"} → ${accounts[transaction.destinationAccountId || ""]?.name || "Unknown"}`
    : `${transaction.category} · ${accounts[transaction.accountId]?.name || "Unknown account"}`;
  const collectionSummary = expenseCollectionSummary(transaction, collections);
  const displayCurrency = isIncomingTransfer ? transaction.destinationCurrencyCode || transaction.currencyCode : transaction.currencyCode;
  const nativeAmount = isIncomingTransfer ? transaction.destinationAmount ?? transaction.amount : transaction.kind === "expense" ? collectionSummary.net : transaction.amount;
  const myrAmount = isIncomingTransfer ? transaction.destinationMyrAmount : transaction.myrAmount;
  return (
    <button type="button" className="transaction-row" onClick={onClick} disabled={!onClick}>
      <span className={`transaction-icon ${transaction.kind}`}><Icon size={18} strokeWidth={1.9} /></span>
      <span className="transaction-copy"><strong>{title}</strong><span>{subtitle}{myrAmount !== null && displayCurrency !== "MYR" ? ` · ${formatMoney(myrAmount ?? 0, "MYR")}` : ""}{collectionSummary.outstanding > 0 && <em className="to-collect-flag">To collect {formatNativeMoney(collectionSummary.outstanding, transaction.currencyCode || currency)}</em>}</span></span>
      <span className="transaction-date">{formatDate(transaction.date)}</span>
      <strong className={`money transaction-amount ${transaction.kind === "transfer" ? "transfer" : positive ? "positive" : transaction.kind === "expense" ? "negative" : ""}`}>
        {transaction.kind === "transfer" ? "" : positive ? "+" : transaction.kind === "expense" ? "−" : ""}{formatNativeMoney(nativeAmount, displayCurrency || currency).replace("-", "")}
      </strong>
      <ChevronRight className="row-chevron" size={16} />
    </button>
  );
}

export type TransactionFilters = { mode: "all" | "income" | "expense"; from: string; to: string; accountIds: string[]; categories: string[]; query: string; kind: "all" | "income" | "expense" | "transfer" };
export function filterTransactions(transactions: FinanceTransaction[], filters: TransactionFilters): FinanceTransaction[] {
  const fixedKind = filters.mode === "all" ? null : filters.mode;
  return transactions.filter((item) => {
    if (fixedKind && reportingKind(item) !== fixedKind) return false;
    if (!fixedKind && filters.kind !== "all" && reportingKind(item) !== filters.kind) return false;
    if (filters.from && item.date < filters.from || filters.to && item.date > filters.to) return false;
    if (filters.accountIds.length && !filters.accountIds.includes(item.accountId) && !filters.accountIds.includes(item.destinationAccountId || "")) return false;
    if (filters.categories.length && !filters.categories.includes(item.category || "Uncategorised")) return false;
    if (filters.query.trim() && !item.description?.toLocaleLowerCase().includes(filters.query.trim().toLocaleLowerCase())) return false;
    return true;
  }).sort((a, b) => `${b.date}|${b.createdAt}`.localeCompare(`${a.date}|${a.createdAt}`));
}
export function transactionTotals(transactions: FinanceTransaction[], collections: ExpenseCollection[] = []) {
  const totals = { income: 0, expense: 0, transfer: 0 };
  transactions.forEach((item) => { const collected = collections.filter((row) => row.transactionId === item.id && row.collected).reduce((sum, row) => sum + (row.receivedMyrAmount ?? 0), 0); totals[reportingKind(item)] += isFamilyReload(item) ? -(item.myrAmount ?? 0) : item.kind === "expense" ? (item.myrAmount ?? 0) - collected : item.myrAmount ?? 0; }); return totals;
}

export function TransactionsView({ snapshot, mode, initialMonth, initialCategory, initialAccountId, onOpenTransaction, onAddTransaction }: {
  snapshot: Snapshot; mode: "all" | "income" | "expense"; initialMonth?: string; initialCategory?: string; initialAccountId?: string;
  onOpenTransaction: (transaction: FinanceTransaction) => void; onAddTransaction: () => void;
}) {
  const initialFrom = initialMonth ? `${initialMonth}-01` : "";
  const initialTo = initialMonth ? new Date(Date.UTC(Number(initialMonth.slice(0, 4)), Number(initialMonth.slice(5, 7)), 0)).toISOString().slice(0, 10) : "";
  const [from, setFrom] = useState(initialFrom); const [to, setTo] = useState(initialTo);
  const [accountIds, setAccountIds] = useState<string[]>(initialAccountId ? [initialAccountId] : []);
  const [categoryNames, setCategoryNames] = useState<string[]>(initialCategory ? [initialCategory] : []);
  const [query, setQuery] = useState(""); const [kind, setKind] = useState<"all" | "income" | "expense" | "transfer">("all");
  const [collectionFilter, setCollectionFilter] = useState<"all" | "to_collect">("all");
  const fixedKind = mode === "all" ? null : mode;
  const transactions = reportingTransactions(snapshot);
  const categories = [...new Map(snapshot.categories.filter((item) => mode === "all" || item.kind === mode).map(({ name, hidden }) => [name, { name, hidden }])).values()];
  for (const item of transactions) {
    if (investmentSource(item) && item.category && (mode === "all" || item.kind === mode) && !categories.some((category) => category.name === item.category)) categories.push({ name: item.category, hidden: false });
  }
  categories.sort((a, b) => a.name.localeCompare(b.name));
  const appliedCategories = categoryNames.filter((name) => categories.some((item) => item.name === name));
  useEffect(() => { if (appliedCategories.length !== categoryNames.length) setCategoryNames(appliedCategories); }, [categoryNames, appliedCategories]);
  const baseFiltered = filterTransactions(transactions, { mode, from, to, accountIds, categories: appliedCategories, query, kind });
  const filtered = mode === "expense" && collectionFilter === "to_collect" ? baseFiltered.filter((item) => expenseCollectionSummary(item, snapshot.expenseCollections).outstanding > 0) : baseFiltered;
  const activeCount = [from, to, ...accountIds, ...appliedCategories, query.trim(), mode === "all" && kind !== "all" ? kind : "", mode === "expense" && collectionFilter !== "all" ? collectionFilter : ""].filter(Boolean).length;
  const totals = transactionTotals(filtered, snapshot.expenseCollections);
  const title = mode === "income" ? "Income" : mode === "expense" ? "Expenses" : "Transactions";
  const reset = () => { setFrom(""); setTo(""); setAccountIds([]); setCategoryNames([]); setQuery(""); setKind("all"); setCollectionFilter("all"); };
  const hasAnyForMode = transactions.some((item) => !fixedKind || item.kind === fixedKind);
  const accountMap = Object.fromEntries(snapshot.accounts.map((item) => [item.id, item]));
  return <div className="page-stack">
    <div className="page-heading inline-heading"><div><p className="eyebrow">Ledger</p><h1>{title}</h1><p>{mode === "all" ? "Income, expenses and transfers in one searchable history." : `${title} entries with filters and a clear running total.`}</p></div><Button onClick={onAddTransaction}><Plus size={16} /> Add transaction</Button></div>
    <Card className="transaction-filters"><div className="filter-grid">
      <label><span>From</span><DatePicker value={from} onChange={(value) => setFrom(value)} /></label>
      <label><span>To</span><DatePicker value={to} onChange={(value) => setTo(value)} /></label>
      <label><span>Account</span><ThemedSelect multiple aria-label="Account filter" value={accountIds} onChange={setAccountIds} options={[{ id: "", name: "All accounts" }, ...snapshot.accounts.filter((account) => !account.deletedAt)]} /></label>
      <label><span>Category</span><ThemedSelect multiple aria-label="Category filter" value={appliedCategories} onChange={setCategoryNames} options={[{ id: "", name: "All categories" }, ...categories.map((item) => ({ id: item.name, name: `${item.name}${item.hidden ? " (archived)" : ""}` }))]} /></label>
      {mode === "all" && <label><span>Type</span><ThemedSelect value={kind} onChange={(value) => setKind(value as typeof kind)} options={[{"id":"all","name":"All types"}, {"id":"income","name":"Income"}, {"id":"expense","name":"Expense"}, {"id":"transfer","name":"Transfer"}]} /></label>}
      {mode === "expense" && <label><span>Collection</span><ThemedSelect value={collectionFilter} onChange={(value) => setCollectionFilter(value as typeof collectionFilter)} options={[{"id":"all","name":"All expenses"}, {"id":"to_collect","name":"To collect"}]} /></label>}
      <label className="search-filter"><span>Description</span><Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search descriptions" /></label>
    </div><div className="filter-summary"><span>{activeCount ? `${activeCount} active filter${activeCount === 1 ? "" : "s"}` : "No active filters"}</span><Button size="sm" variant="ghost" onClick={reset} disabled={!activeCount}><RotateCcw size={14} /> Reset filters</Button></div></Card>
    <div className={`transaction-totals ${mode === "all" ? "three" : ""}`}>{(mode === "all" || mode === "income") && <Card><span>Filtered income</span><strong className="money positive">{formatMoney(totals.income, snapshot.settings.currency)}</strong></Card>}{(mode === "all" || mode === "expense") && <Card><span>Filtered expenses</span><strong className="money negative">{formatMoney(totals.expense, snapshot.settings.currency)}</strong></Card>}{mode === "all" && <Card><span>Filtered transfers</span><strong className="money">{formatMoney(totals.transfer, snapshot.settings.currency)}</strong></Card>}</div>
    <Card className="transaction-page-list">{filtered.length ? <div className="transaction-list">{filtered.map((item) => <TransactionRow key={item.id} transaction={item} accounts={accountMap} currency={snapshot.settings.currency} collections={snapshot.expenseCollections} onClick={() => onOpenTransaction(item)} />)}</div> : <EmptyState title={hasAnyForMode ? "No matching transactions" : `No ${title.toLocaleLowerCase()} yet`} body={hasAnyForMode ? "Try clearing one or more filters." : "New entries will appear here after you add them."} action={hasAnyForMode ? <Button variant="secondary" onClick={reset}>Reset filters</Button> : <Button onClick={onAddTransaction}><Plus size={15} /> Add transaction</Button>} />}</Card>
  </div>;
}

export function TransactionDetailDialog({ open, onOpenChange, transaction, snapshot, onEdit, onOpenTng }: {
  open: boolean; onOpenChange: (open: boolean) => void; transaction: FinanceTransaction | null; snapshot: Snapshot; onEdit: (transaction: FinanceTransaction) => void; onOpenTng: (cardId: string) => void;
}) {
  if (!transaction) return null;
  const source = snapshot.accounts.find((item) => item.id === transaction.accountId);
  const destination = snapshot.accounts.find((item) => item.id === transaction.destinationAccountId);
  const checkpoint = transaction.tngCheckpointId ? snapshot.tngCheckpoints.find((item) => item.id === transaction.tngCheckpointId) : null;
  const systemCard = checkpoint ? snapshot.tngCards.find((item) => item.id === checkpoint.cardId) : snapshot.tngCards.find((item) => item.accountId === transaction.accountId);
  const collection = expenseCollectionSummary(transaction, snapshot.expenseCollections);
  const investmentEntry = investmentSource(transaction);
  return <Dialog open={open} onOpenChange={onOpenChange} title="Transaction details" description={transaction.systemManaged ? "This family spending or reload was inferred from TNG balance checkpoints." : investmentEntry ? "Calculated from the investment history. Changes to the original entry recalculate its related income, transfers and loss." : "Review the complete ledger entry."} footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>Close</Button>{transaction.systemManaged ? systemCard && <Button onClick={() => onOpenTng(systemCard.id)}>Open TNG Card</Button> : <Button onClick={() => onEdit(transaction)}>{investmentEntry?.kind === "valuation" ? "View investment" : "Edit transaction"}</Button>}</>}>
    <dl className={`transaction-details ${transaction.kind === "transfer" ? "transfer" : ""}`}>
      <div><dt>Type</dt><dd>{transaction.kind[0].toUpperCase() + transaction.kind.slice(1)}</dd></div>
      <div><dt>{collection.rows.length ? "Original amount" : transaction.kind === "transfer" ? "Amount sent" : "Amount"}</dt><dd className="money">{formatNativeMoney(transaction.amount, transaction.currencyCode || "MYR")}</dd></div>
      {transaction.kind === "transfer" && destination && <div><dt>Amount received</dt><dd className="money">{formatNativeMoney(transaction.destinationAmount ?? transaction.amount, transaction.destinationCurrencyCode || transaction.currencyCode)}</dd></div>}
      {collection.rows.length > 0 && <><div><dt>Collected amount</dt><dd className="money positive">{formatNativeMoney(collection.collected, transaction.currencyCode || "MYR")}</dd></div><div><dt>Net expense</dt><dd className="money">{formatNativeMoney(collection.net, transaction.currencyCode || "MYR")}</dd></div><div><dt>Still to collect</dt><dd className={`money ${collection.outstanding ? "negative" : ""}`}>{formatNativeMoney(collection.outstanding, transaction.currencyCode || "MYR")}</dd></div></>}
      <div><dt>Date</dt><dd>{formatDate(transaction.date)}</dd></div><div><dt>Account</dt><dd><i style={{ backgroundColor: source?.color }} />{source?.name || "Unknown account"}</dd></div>{destination && <div><dt>Destination</dt><dd><i style={{ backgroundColor: destination.color }} />{destination.name} · {destination.currencyCode}</dd></div>}{transaction.category && <div><dt>Category</dt><dd>{transaction.category}</dd></div>}<div><dt>Description</dt><dd>{transaction.description || "—"}</dd></div>
    </dl>
    {collection.rows.length > 0 && <section className="collection-detail"><div className="collection-detail-heading"><strong>Collection status</strong>{collection.outstanding > 0 && <span>To collect {formatMoney(collection.outstanding, snapshot.settings.currency)}</span>}</div>{collection.rows.map((row) => <div className="collection-detail-row" key={row.id}><span className={`collection-status ${row.collected ? "collected" : "pending"}`} aria-hidden="true">{row.collected ? <CheckCircle2 size={17} /> : <Clock3 size={17} />}</span><span><strong>{row.personName}</strong><small>{row.collected && row.collectedDate ? `Collected ${formatDate(row.collectedDate)} into ${snapshot.accounts.find((item) => item.id === row.receivingAccountId)?.name || "account"}` : "Not collected"}</small></span><b className="money">{formatMoney(row.amount, snapshot.settings.currency)}</b></div>)}</section>}
    {transaction.systemManaged && <div className="system-managed-note"><ShieldCheck size={18} /><div><strong>Managed by TNG Card</strong><p>Correct this amount by updating the reported balance{checkpoint ? ` from ${formatDate(checkpoint.effectiveAt.slice(0, 10))}` : " checkpoint"} or the underlying reload and personal activity. It cannot be edited or deleted directly.</p></div></div>}
  </Dialog>;
}

export function AccountsView({ snapshot, filter, onFilter, onOpenAccount, onOpenTngCard, onEditAccount, onAddAccount, onArchiveCurrency, onDeleteCurrency, onEditCurrency }: {
  snapshot: Snapshot; filter?: AccountType; onFilter: (type?: AccountType) => void; onOpenAccount: (id: string) => void;
  onOpenTngCard: (cardId: string) => void; onEditAccount: (account: Account) => void; onAddAccount: (type?: AccountType) => void;
  onArchiveCurrency: (code: string, archived: boolean) => Promise<void>; onDeleteCurrency: (code: string) => Promise<void>;
  onEditCurrency: (code: string, input: Pick<CurrencyDefinition, "code" | "name" | "symbol">) => Promise<void>;
}) {
  const [currenciesOpen, setCurrenciesOpen] = useState(false);
  const [editingCurrency, setEditingCurrency] = useState<CurrencyDefinition | null>(null);
  const [currencyDraft, setCurrencyDraft] = useState({ code: "", name: "", symbol: "" });
  const [currencyError, setCurrencyError] = useState("");
  const [currencyWorking, setCurrencyWorking] = useState(false);
  async function currencyAction(action: () => Promise<void>) {
    setCurrencyWorking(true); setCurrencyError("");
    try { await action(); } catch (error) { setCurrencyError(error instanceof Error ? error.message : String(error)); }
    finally { setCurrencyWorking(false); }
  }
  const balances = balancesByAccount(snapshot);
  const visibleAccounts = snapshot.accounts.filter((account) => !account.deletedAt);
  const tngCardByAccount = new Map(snapshot.tngCards.map((card) => [card.accountId, card.id]));
  const groups = (["liquid", "investment"] as const).filter((type) => !filter || type === filter);
  return (
    <div className="page-stack">
      <div className="page-heading inline-heading"><div><p className="eyebrow">Assets</p><h1>Accounts</h1><p>Track your cash and investments in one place.</p></div><div className="heading-actions"><Button className="month-picker-trigger" variant="secondary" onClick={() => { setCurrencyError(""); setCurrenciesOpen(true); }}><CircleDollarSign size={16} /> Manage currencies</Button><Button onClick={() => onAddAccount(filter)}><Plus size={17} /> Add account</Button></div></div>
      <div className="filter-tabs"><div className="filter-tab-scroll" role="tablist" aria-label="Account type filter">
        <button className={!filter ? "active" : ""} onClick={() => onFilter()}>All</button>
        <button className={filter === "liquid" ? "active" : ""} onClick={() => onFilter("liquid")}>Liquid cash</button>
        <button className={filter === "investment" ? "active" : ""} onClick={() => onFilter("investment")}>Investments</button>
      </div></div>
      {visibleAccounts.length === 0 ? <Card><EmptyState icon={WalletCards} title="No accounts yet" body="Add the real accounts and assets you want to track. Your dashboard will update automatically." action={<Button onClick={() => onAddAccount("liquid")}><Plus size={16} /> Add your first account</Button>} /></Card> : (
        <div className="account-groups">
          {groups.map((type) => {
            const accounts = visibleAccounts.filter((item) => item.type === type);
            const Icon = typeIcons[type];
            if (!accounts.length && filter) return <Card key={type}><EmptyState icon={Icon} title={`No ${accountLabels[type].toLowerCase()} yet`} body={accountDescriptions[type]} action={<Button onClick={() => onAddAccount(type)}><Plus size={16} /> Add account</Button>} /></Card>;
            if (!accounts.length) return null;
            const groupResult = totalForTypeResult({ ...snapshot, accounts }, type);
            return <section key={type} className="account-group"><div className="account-group-heading"><div className="type-icon"><Icon size={18} /></div><div><h2>{accountLabels[type]}</h2><p>{accountDescriptions[type]}</p></div><strong className="money gold-badge">{formatNativeMoney(groupResult.amount, "RM", true)}{!groupResult.complete && " · incomplete"}</strong></div><div className="account-grid">{accounts.map((account) => { const tngCardId = tngCardByAccount.get(account.id); const holdings = accountCurrencies(account); const myr = accountTotalMyr(snapshot, account); return <article className="account-card account-card-colored" style={{ backgroundColor: account.color, color: accountTextColor(account.color) }} key={account.id}><button type="button" className="account-card-main" onClick={() => tngCardId ? onOpenTngCard(tngCardId) : onOpenAccount(account.id)}><span className="account-card-top"><span className="mini-type">{tngCardId ? "TNG Card" : `${accountLabels[account.type]} · ${holdings.map((item) => item.currencyCode).join(" / ")}`}</span><ChevronRight size={17} /></span><span className="account-name">{account.name}</span><strong className="money account-balance">{holdings.length > 1 ? myr === null ? "MYR unavailable" : formatNativeMoney(myr, "MYR") : formatNativeMoney(balances[account.id], account.currencyCode)}</strong></button><div className="account-card-footer">{holdings.length === 1 && account.currencyCode !== "MYR" && <span className="money account-card-conversion">{myr === null ? "MYR unavailable" : `${formatNativeMoney(myr, "MYR")} · Rate ${((account.currentRate ?? 0) / 100).toFixed(2)}`}</span>}<button type="button" className="account-card-edit" onClick={() => onEditAccount(account)} aria-label={`Edit ${account.name}`}><Pencil size={14} /><span>Edit</span></button></div></article>; })}</div></section>;
          })}
        </div>
      )}
      <Dialog open={currenciesOpen} onOpenChange={setCurrenciesOpen} title="Manage currencies" description="MYR is protected. Edit currencies, remove unused ones, or archive currencies that are in use." error={editingCurrency ? undefined : currencyError} width="lg" footer={<Button onClick={() => setCurrenciesOpen(false)}>Done</Button>}>
        <div className="managed-category-list">{snapshot.currencies.map((item) => { const inUse = currencyInUse(snapshot, item.code); const protectedCurrency = item.code === "MYR"; return <div className="managed-category" key={item.code}><span><strong>{item.code} · {item.name}</strong><small>{protectedCurrency ? "Reporting currency · protected" : `${inUse ? "In use" : item.builtIn ? "Built in · unused" : "Custom · unused"}${item.archived ? " · archived" : ""}`}</small></span>{!protectedCurrency && <div className="managed-category-actions currency-actions"><Button type="button" size="sm" variant="ghost" aria-label={`Edit ${item.code}`} title="Edit currency" disabled={currencyWorking} onClick={() => { setEditingCurrency(item); setCurrencyDraft({ code: item.code, name: item.name, symbol: item.symbol || "" }); setCurrencyError(""); }}><Pencil size={14} /> Edit</Button>{inUse ? <Button size="sm" variant="ghost" disabled={currencyWorking} onClick={() => void currencyAction(() => onArchiveCurrency(item.code, !item.archived))}>{item.archived ? <RotateCcw size={14} /> : <Archive size={14} />}{item.archived ? "Restore" : "Archive"}</Button> : <Button size="sm" variant="ghost" className="currency-remove" disabled={currencyWorking} onClick={() => void currencyAction(() => onDeleteCurrency(item.code))}><Trash2 size={14} /> Remove</Button>}</div>}</div>; })}</div>
      </Dialog>
      <Dialog open={!!editingCurrency} onOpenChange={(open) => { if (!open && !currencyWorking) { setEditingCurrency(null); setCurrencyError(""); } }} title="Edit currency" description="Changing a currency code also updates its linked accounts and activity." error={currencyError} footer={<><Button variant="secondary" disabled={currencyWorking} onClick={() => { setEditingCurrency(null); setCurrencyError(""); }}>Cancel</Button><Button form="edit-currency-form" type="submit" disabled={currencyWorking}>{currencyWorking ? "Saving…" : "Save changes"}</Button></>}>
        <form id="edit-currency-form" className="form-stack" onSubmit={(event) => { event.preventDefault(); if (editingCurrency) void currencyAction(async () => { await onEditCurrency(editingCurrency.code, currencyDraft); setEditingCurrency(null); }); }}>
          <Field label="Currency code" htmlFor="edit-currency-code"><Input id="edit-currency-code" value={currencyDraft.code} maxLength={3} disabled={currencyWorking} onChange={(event) => setCurrencyDraft((draft) => ({ ...draft, code: event.target.value.toUpperCase() }))} /></Field>
          <Field label="Currency name" htmlFor="edit-currency-name"><Input id="edit-currency-name" value={currencyDraft.name} disabled={currencyWorking} onChange={(event) => setCurrencyDraft((draft) => ({ ...draft, name: event.target.value }))} /></Field>
          <Field label="Symbol (optional)" htmlFor="edit-currency-symbol"><Input id="edit-currency-symbol" value={currencyDraft.symbol} disabled={currencyWorking} onChange={(event) => setCurrencyDraft((draft) => ({ ...draft, symbol: event.target.value }))} /></Field>
        </form>
      </Dialog>
    </div>
  );
}

export function AccountDetailView({ snapshot, account, onBack, onEdit, onUpdateValue, onAddTransaction, onEditTransaction, onDeleteValuation }: {
  snapshot: Snapshot; account: Account; onBack: () => void; onEdit: () => void; onUpdateValue: () => void; onAddTransaction: () => void;
  onEditTransaction: (item: FinanceTransaction) => void; onDeleteValuation: (item: Valuation) => void;
}) {
  const [currencyFilter, setCurrencyFilter] = useState<{ accountId: string; codes: string[] }>({ accountId: account.id, codes: [] });
  const balance = balancesByAccount(snapshot)[account.id];
  const holdings = accountCurrencies(account); const currencyBalances = currencyBalancesByAccount(snapshot)[account.id];
  const selectedCodes = currencyFilter.accountId === account.id ? currencyFilter.codes.filter((code) => holdings.some((item) => item.currencyCode === code)) : [];
  const matchesCurrency = (code: string) => !selectedCodes.length || selectedCodes.includes(code);
  const visibleHoldings = holdings.filter((item) => matchesCurrency(item.currencyCode));
  const metricCurrency = visibleHoldings.length === 1 ? visibleHoldings[0].currencyCode : "MYR";
  const aggregate = visibleHoldings.length > 1;
  const myrBalance = accountTotalMyr(snapshot, account);
  const activity = accountActivity(snapshot, account.id).filter((event) => matchesCurrency(
    event.type === "collection" ? event.item.receivedCurrencyCode || account.currencyCode
      : event.type === "valuation" ? account.currencyCode
      : event.item.destinationAccountId === account.id ? event.item.destinationCurrencyCode || event.item.currencyCode : event.item.currencyCode,
  ));
  const accounts = Object.fromEntries(snapshot.accounts.map((item) => [item.id, item]));
  const isInvestment = account.type === "investment";
  const investment = isInvestment ? investmentSummary(snapshot, account) : null;
  const moneyIn = investment?.investedMyr ?? 0;
  const nativeMoneyIn = investment?.invested ?? 0;
  const openedAt = visibleHoldings.reduce((sum, item) => sum + (aggregate ? toMyr(item.openingBalance, item.currentRate) ?? 0 : item.openingBalance), 0);
  const openedAtMyr = visibleHoldings.reduce((sum, item) => sum + (toMyr(item.openingBalance, item.currentRate) ?? 0), 0);
  let liquidIn = 0; let liquidOut = 0; let liquidInMyr = 0; let liquidOutMyr = 0;
  for (const event of activity) {
    if (event.type === "collection") { liquidIn += aggregate ? event.item.receivedMyrAmount ?? 0 : event.item.receivedAmount ?? event.item.amount; liquidInMyr += event.item.receivedMyrAmount ?? 0; continue; }
    if (event.type !== "transaction") continue;
    const item = event.item;
    const incoming = item.kind === "income" || item.destinationAccountId === account.id;
    const amount = item.destinationAccountId === account.id
      ? aggregate ? item.destinationMyrAmount ?? 0 : item.destinationAmount ?? item.amount
      : aggregate ? item.myrAmount ?? 0 : item.amount;
    const myrAmount = item.destinationAccountId === account.id ? item.destinationMyrAmount ?? 0 : item.myrAmount ?? 0;
    if (incoming) { liquidIn += amount; liquidInMyr += myrAmount; }
    else { liquidOut += amount; liquidOutMyr += myrAmount; }
  }
  const metricValue = (amount: number, myrAmount: number | null, signed = false) => <><span className={signed ? gainTone(amount) : undefined}>{formatNativeMoney(amount, metricCurrency)}</span>{!aggregate && metricCurrency !== "MYR" && <small className={`text-xs font-medium ${signed ? gainTone(myrAmount) : ""}`}> / {myrAmount === null ? "MYR unavailable" : formatNativeMoney(myrAmount, "MYR")}</small>}</>;
  return (
    <div className="page-stack">
      <button className="back-link" onClick={onBack}><ArrowLeft size={16} /> All accounts</button>
      <div className="account-hero" style={{ backgroundColor: account.color, borderColor: account.color, color: accountTextColor(account.color) }}><div><span className="type-pill">{accountLabels[account.type]} · {holdings.map((item) => item.currencyCode).join(" / ")}</span><h1>{account.name}</h1><p>{isInvestment ? "Current market value" : "Current balance"}</p><strong className="money hero-balance">{holdings.length > 1 ? myrBalance === null ? "MYR unavailable" : formatNativeMoney(myrBalance, "MYR") : formatNativeMoney(balance, account.currencyCode)}</strong>{holdings.length > 1 ? <div className="currency-summary-list">{holdings.map((item) => <div key={item.currencyCode} className="currency-summary-row"><strong className="money text-sm">{formatNativeMoney(currencyBalances[item.currencyCode] || 0, item.currencyCode)}</strong>{item.currencyCode !== "MYR" && <small>1 {item.currencyCode} = MYR {(item.currentRate / 100).toFixed(2)}</small>}</div>)}</div> : account.currencyCode !== "MYR" && <p>{myrBalance === null ? "MYR equivalent unavailable" : `${formatNativeMoney(myrBalance, "MYR")} · Rate ${((account.currentRate ?? 0) / 100).toFixed(2)}`}</p>}</div><div className="hero-actions"><Button variant="secondary" onClick={onEdit}><Pencil size={16} /> Edit details</Button>{isInvestment && <Button variant="secondary" onClick={onUpdateValue}><RefreshCw size={16} /> Update value</Button>}<Button onClick={onAddTransaction}><Plus size={16} /> {isInvestment ? "Invest / withdraw" : "Add transaction"}</Button></div></div>

      {isInvestment && holdings.length === 1
        ? <div className="detail-metrics"><Card><span>Money invested</span><strong className="money">{metricValue(nativeMoneyIn, moneyIn)}</strong></Card><Card><span>Actual gain / loss</span><strong className="money">{metricValue(investment?.actual ?? 0, investment?.actualMyr ?? 0, true)}</strong></Card><Card><span>Unrealized gain / loss</span><strong className="money">{metricValue(investment?.unrealized ?? 0, investment?.unrealizedMyr ?? null, true)}</strong></Card></div>
        : <div className="detail-metrics"><Card><span>Opened at</span><strong className="money">{metricValue(openedAt, openedAtMyr)}</strong></Card><Card><span>Money in</span><strong className="money positive">{metricValue(liquidIn, liquidInMyr)}</strong></Card><Card><span>Money out</span><strong className="money negative">{metricValue(liquidOut, liquidOutMyr)}</strong></Card></div>}
      {holdings.length > 1 && <div>
        <p className="field-hint mb-2">Select currencies to filter the figures above and activity below.</p>
        <div className="detail-metrics">{holdings.map((item) => <button type="button" className={`card currency-balance-filter ${selectedCodes.includes(item.currencyCode) ? "active" : ""}`} aria-pressed={selectedCodes.includes(item.currencyCode)} key={item.currencyCode} onClick={() => setCurrencyFilter({ accountId: account.id, codes: selectedCodes.includes(item.currencyCode) ? selectedCodes.filter((code) => code !== item.currencyCode) : [...selectedCodes, item.currencyCode] })}><span>{item.currencyCode} balance</span><strong className="money">{formatNativeMoney(currencyBalances[item.currencyCode] || 0, item.currencyCode)}{item.currencyCode !== "MYR" && <small className="text-xs font-medium"> / {formatNativeMoney(toMyr(currencyBalances[item.currencyCode] || 0, item.currentRate) ?? 0, "MYR")}</small>}</strong></button>)}</div>
      </div>}
      <Card className="panel"><div className="panel-header"><div><p className="eyebrow">Full ledger</p><h2>Account activity</h2></div></div>{activity.length ? <div className="transaction-list">{activity.map((event) => {
        if (event.type === "transaction") return <TransactionRow key={event.item.id} transaction={event.item} accounts={accounts} currency={snapshot.settings.currency} collections={snapshot.expenseCollections} perspectiveAccountId={account.id} onClick={() => onEditTransaction(event.item)} />;
        if (event.type === "collection") { const expense = snapshot.transactions.find((item) => item.id === event.item.transactionId); const receivedCode = event.item.receivedCurrencyCode || account.currencyCode; return <button key={`collection_${event.item.id}`} className="transaction-row" onClick={() => expense && onEditTransaction(expense)}><span className="transaction-icon income"><HandCoins size={18} strokeWidth={1.9} /></span><span className="transaction-copy"><strong>Collected from {event.item.personName}</strong><span>Expense reimbursement · {expense?.description || expense?.category || "Expense"}{receivedCode !== "MYR" && event.item.receivedMyrAmount !== null ? ` · ${formatNativeMoney(event.item.receivedMyrAmount, "MYR")}` : ""}</span></span><span className="transaction-date">{formatDate(event.item.collectedDate!)}</span><strong className="money transaction-amount positive">+{formatNativeMoney(event.item.receivedAmount ?? event.item.amount, receivedCode)}</strong><ChevronRight className="row-chevron" size={16} /></button>; }
        const { previous, change } = valuationChange(snapshot, account, event.item);
        return <button key={event.item.id} className="transaction-row" onClick={() => onDeleteValuation(event.item)}><span className="transaction-icon valuation"><TrendingUp size={16} /></span><span className="transaction-copy"><strong>{event.item.note || "Valuation update"}</strong><span>{formatNativeMoney(previous, account.currencyCode)} &rarr; {formatNativeMoney(event.item.value, account.currencyCode)}</span></span><span className="transaction-date">{formatDate(event.item.date)}</span><strong className={`money transaction-amount ${gainTone(change)}`}>{change > 0 ? "+" : ""}{formatNativeMoney(change, account.currencyCode)}</strong><ChevronRight className="row-chevron" size={16} /></button>;
      })}</div> : <EmptyState title={selectedCodes.length ? "No activity for selected currencies" : "No activity yet"} body={isInvestment ? "Investments, withdrawals and valuation updates will appear here." : "Income, expenses, transfers and collected reimbursements will appear here."} action={<Button variant="secondary" size="sm" onClick={onAddTransaction}><Plus size={15} /> {isInvestment ? "Invest or withdraw" : "Add transaction"}</Button>} />}</Card>
    </div>
  );
}

export function TngCardView({ snapshot, selectedCardId, onSelectCard, month, onMonthChange, onSetup, onUpdateBalance, onReload, onAddExpense,
  onOpenTransaction, onEditCheckpoint, onDeleteCheckpoint, onDeleteCard, onAllActivities }: {
  snapshot: Snapshot; selectedCardId: string | null; onSelectCard: (id: string) => void;
  month: string; onMonthChange: (value: string) => void; onSetup: () => void;
  onUpdateBalance: () => void; onReload: () => void; onAddExpense: () => void;
  onEditCheckpoint: (item: TngCheckpoint) => void;
  onOpenTransaction: (item: FinanceTransaction) => void;
  onDeleteCheckpoint: (item: TngCheckpoint) => void;
  onDeleteCard: (accountId: string) => Promise<void>; onAllActivities: (accountId: string) => void;
}) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  if (!snapshot.tngCards.length) return <div className="page-stack tng-width">
    <div className="page-heading"><p className="eyebrow">Shared card</p><h1>TNG Card</h1><p>Name your card and start from a balance you have actually checked.</p></div>
    <Card><EmptyState icon={CreditCard} title="Set a balance baseline" body="Family usage is inferred only between future reported balances." action={<Button onClick={onSetup}><Plus size={16} /> Set up TNG Card</Button>} /></Card>
  </div>;
  const card = snapshot.tngCards.find((item) => item.id === selectedCardId) || snapshot.tngCards[0];
  const accountId = card.accountId;
  const account = snapshot.accounts.find((item) => item.id === accountId)!;
  const checkpoints = snapshot.tngCheckpoints.filter((item) => item.cardId === card.id).sort((a, b) => checkpointOrder(b).localeCompare(checkpointOrder(a)));
  const last = checkpoints[0];
  const calculated = balancesByAccount(snapshot)[accountId];
  const intervals = analyzeTngCard(snapshot, card.id);
  const intervalByCheckpoint = new Map(intervals.map((item) => [item.checkpoint.id, item]));
  const monthTransactions = snapshot.transactions.filter((item) => item.date.startsWith(month));
  const reloads = monthTransactions.filter((item) => item.kind === "transfer" && item.destinationAccountId === accountId).reduce((sum, item) => sum + (item.destinationAmount ?? item.amount), 0);
  const personal = monthTransactions.filter((item) => item.kind === "expense" && item.accountId === accountId && !item.systemManaged).reduce((sum, item) => sum + item.amount, 0);
  const family = monthTransactions.filter((item) => item.accountId === accountId && item.systemManaged).reduce((sum, item) => sum + (isFamilyReload(item) ? -item.amount : item.amount), 0);
  const accountMap = Object.fromEntries(snapshot.accounts.map((item) => [item.id, item]));
  const activity = snapshot.transactions.filter((item) => item.accountId === accountId || item.destinationAccountId === accountId)
    .sort((a, b) => `${b.date}|${b.createdAt}`.localeCompare(`${a.date}|${a.createdAt}`));
  const checkpointRow = (checkpoint: TngCheckpoint, showLabels = false) => {
    const interval = intervalByCheckpoint.get(checkpoint.id);
    return <div className="checkpoint-row" key={checkpoint.id}><div><strong className="money">{formatNativeMoney(checkpoint.reportedBalance, "MYR")}</strong><span>{formatDate(checkpoint.effectiveAt.slice(0, 10))}</span>
      <small>{!interval ? "Baseline" : interval.familySpending < 0 ? `${formatNativeMoney(-interval.familySpending, "MYR")} family reload · offsets family spending` : `${formatNativeMoney(interval.familySpending, "MYR")} inferred family spending`}</small>
    </div><div className="checkpoint-actions">
      <Button type="button" variant="ghost" size={showLabels ? "sm" : "icon"} className={showLabels ? undefined : "category-icon-action"} title="Edit checkpoint" aria-label={`Edit checkpoint ${formatDate(checkpoint.effectiveAt.slice(0, 10))}`} onClick={() => onEditCheckpoint(checkpoint)}><Pencil size={16} />{showLabels && "Edit"}</Button>
      <Button type="button" variant="ghost" size={showLabels ? "sm" : "icon"} className={showLabels ? "category-icon-action-remove" : "category-icon-action category-icon-action-remove"} title="Delete checkpoint" aria-label={`Delete checkpoint ${formatDate(checkpoint.effectiveAt.slice(0, 10))}`} disabled={checkpoints.length === 1} onClick={() => onDeleteCheckpoint(checkpoint)}><Trash2 size={16} />{showLabels && "Delete"}</Button>
    </div></div>;
  };
  return <div className="page-stack tng-width">
    <div className="page-heading dashboard-heading"><div><p className="eyebrow">Shared cards</p><h1>TNG Card</h1><p>Each card has its own balance checkpoints, activity, and inferred family usage.</p></div><div className="heading-actions"><MonthPicker value={month} onChange={onMonthChange} label="TNG month" /><Button onClick={onSetup}><Plus size={16} /> Add card</Button></div></div>
    <div className="card-switcher" role="tablist" aria-label="TNG cards">{snapshot.tngCards.map((item) => { const cardAccount = snapshot.accounts.find((account) => account.id === item.accountId); return <button type="button" role="tab" aria-selected={item.id === card.id} className={item.id === card.id ? "active" : ""} key={item.id} onClick={() => onSelectCard(item.id)}><CreditCard size={16} /><span>{cardAccount?.name || "TNG Card"}</span></button>; })}</div>
    <div className="account-hero tng-hero" style={{ backgroundColor: account.color, borderColor: account.color, color: accountTextColor(account.color) }}>
      <div className="tng-hero-header"><span className="type-pill">TNG CARD</span><Button variant="secondary" size="sm" onClick={() => { setDeleteError(""); setDeleteOpen(true); }}><Trash2 size={16} /> Delete card</Button></div>
      <div><h1>{account.name}</h1><p>Current balance</p><strong className="money hero-balance">{formatNativeMoney(calculated, "MYR")}</strong></div>
      <div className="hero-actions"><Button variant="secondary" onClick={onReload}><Plus size={16} /> Reload card</Button><Button variant="secondary" onClick={onAddExpense}><ReceiptText size={16} /> Add my expense</Button><Button onClick={onUpdateBalance}><RefreshCw size={16} /> Update balance</Button></div>
    </div>
    <p className="checkpoint-caveat"><Clock3 size={16} /> Family spending is inferred through {formatDate(last.effectiveAt.slice(0, 10))}. A balance higher than expected means a family reload; a lower balance means family spending.</p>
    <section><div className="section-title"><div><p className="eyebrow">{monthLabel(month)}</p><h2>Card movement</h2></div></div><div className="cashflow-grid"><Card className="flow-card income"><span className="flow-icon"><FortuneIcon kind="income" /></span><div><span>My reloads</span><strong className="money">{formatMoney(reloads, snapshot.settings.currency)}</strong></div></Card><Card className="flow-card expense"><span className="flow-icon"><FortuneIcon kind="expense" /></span><div><span>My spending</span><strong className="money">{formatMoney(personal, snapshot.settings.currency)}</strong></div></Card><Card className="flow-card family"><span className="flow-icon"><FortuneIcon kind="family" /></span><div><span>Inferred family spending</span><strong className="money">{formatMoney(family, snapshot.settings.currency)}</strong></div></Card></div></section>
    <div className="tng-columns">
      <Card className="panel"><div className="panel-header"><div><p className="eyebrow">Balance updates</p><h2>Checkpoint history</h2></div>{checkpoints.length > 4 && <Button className="recent-view" variant="secondary" size="sm" onClick={() => setHistoryOpen(true)}>All checkpoints <ChevronRight size={14} /></Button>}</div><div className="checkpoint-list">{checkpoints.slice(0, 4).map((checkpoint) => checkpointRow(checkpoint))}</div></Card>
      <Card className="panel"><div className="panel-header"><div><p className="eyebrow">Card ledger</p><h2>Activity</h2></div>{activity.length > 5 && <Button className="recent-view" variant="secondary" size="sm" onClick={() => onAllActivities(accountId)}>All activities <ChevronRight size={14} /></Button>}</div>{activity.length ? <div className="transaction-list">{activity.slice(0, 5).map((item) => <TransactionRow key={item.id} transaction={item} accounts={accountMap} currency={snapshot.settings.currency} collections={snapshot.expenseCollections} perspectiveAccountId={accountId} onClick={() => onOpenTransaction(item)} />)}</div> : <EmptyState title="No activity since setup" body="Reloads, personal expenses, refunds, and inferred family usage will appear here." />}</Card>
    </div>
    <Dialog open={historyOpen} onOpenChange={setHistoryOpen} title="Checkpoint history" description={account.name} width="lg" footer={<Button variant="secondary" onClick={() => setHistoryOpen(false)}>Close</Button>}><div className="checkpoint-list">{checkpoints.map((checkpoint) => checkpointRow(checkpoint, true))}</div></Dialog>
    <Dialog open={deleteOpen} onOpenChange={(open) => !deleting && setDeleteOpen(open)} title={`Delete ${account.name}?`} description="Review what will be removed before continuing." error={deleteError} width="sm" footer={<><Button variant="secondary" disabled={deleting} onClick={() => setDeleteOpen(false)}>Cancel</Button><Button variant="danger" disabled={deleting} onClick={async () => { setDeleting(true); try { await onDeleteCard(accountId); setDeleteOpen(false); } catch (error) { setDeleteError(error instanceof Error ? error.message : "Could not delete the card."); } finally { setDeleting(false); } }}>{deleting ? "Deleting…" : "Delete card"}</Button></>}>
      <div className="checkpoint-caveat"><AlertTriangle size={20} className="mt-0.5 shrink-0" /><div><strong>This will delete the card, its checkpoints, income, expenses, and collections.</strong><p className="mt-2">Linked transfers are preserved. Export a backup first if you may need to recover this card.</p></div></div>
    </Dialog>
  </div>;
}

export function BackupView({ exportWorking = false, restoreProtected = true, passwordConfigured = true, onRemovePassword, snapshot, pendingBackup, onExport, onChooseRestore, onConfirmRestore, onCancelRestore, onChangePassword, onReset, restoreWorking, restoreError }: {
  exportWorking?: boolean; restoreProtected?: boolean; passwordConfigured?: boolean; onRemovePassword: () => void;
  snapshot: Snapshot; pendingBackup: QianBackup | null; onExport: () => void; onChooseRestore: () => void; onConfirmRestore: () => void; onCancelRestore: () => void; onChangePassword: () => void; onReset: () => void; restoreWorking: boolean; restoreError: string;
}) {
  return (
    <div className="page-stack settings-width">
      <div className="page-heading"><p className="eyebrow">Preferences & data</p><h1>Settings</h1><p>Manage app security and backups.</p></div>
      <Card className="settings-card"><div className="settings-icon"><ShieldCheck size={21} /></div><div className="settings-copy"><h2>App password</h2><p>{passwordConfigured ? "Qian asks for your password each time it opens. Your current password is required to change or remove it." : "No app password is set. Add one to protect Qian, or continue without one each time you open the app."}</p></div><div className="settings-password-actions"><Button className="month-picker-trigger settings-action" variant="secondary" onClick={onChangePassword}>{passwordConfigured ? "Change password" : "Add password"}</Button>{passwordConfigured && <Button className="month-picker-trigger settings-action" variant="secondary" onClick={onRemovePassword}>Remove password</Button>}</div></Card>
      <div className="backup-grid"><Card className="backup-card"><div className="backup-heading"><div className="backup-icon"><Download size={22} /></div><h2>Export a backup</h2></div><p>{passwordConfigured ? "Save all financial data in one encrypted file, protected by your current app password. You will need that same password to open this backup, even if you change or remove your app password later." : "Save all financial data in a file without a password. Anyone with this file can read and restore it. Store it somewhere safe."}</p><dl><div><dt>Accounts</dt><dd>{snapshot.accounts.filter((account) => !account.deletedAt).length}</dd></div><div><dt>Transactions</dt><dd>{snapshot.transactions.length}</dd></div><div><dt>TNG cards</dt><dd>{snapshot.tngCards.length}</dd></div></dl><Button className="month-picker-trigger settings-action" variant="secondary" disabled={exportWorking} onClick={onExport}>{exportWorking ? "Exporting…" : "Export backup"}</Button></Card><Card className="backup-card"><div className="backup-heading"><div className="backup-icon muted"><Upload size={22} /></div><h2>Restore a backup</h2></div><p>Protected backups require their export-time password; password-free backups open without a password prompt. After you confirm, Qian restarts with the backup’s password protection.</p><div className="safety-note"><ShieldCheck size={18} /><span>Your data is replaced only after the file is validated and you confirm. Restoring a password-free backup also removes the current app password.</span></div><Button className="month-picker-trigger settings-action" variant="secondary" onClick={onChooseRestore}>Choose backup file</Button></Card></div>
      <Card className="settings-card"><div className="settings-icon"><RotateCcw size={21} /></div><div className="settings-copy"><h2>Reset</h2><p>Permanently clears all financial data and settings, then restarts with defaults. Export a backup first if you wish to recover your data.</p></div><Button variant="secondary" className="month-picker-trigger settings-action" onClick={onReset}>Reset app</Button></Card>
      <Dialog open={!!pendingBackup} onOpenChange={(open) => !open && !restoreWorking && onCancelRestore()} error={restoreError} title="Replace all current data?" description={restoreProtected ? "This replaces your data and app password, then restarts Qian. Use the backup’s password to sign in." : "This replaces your data and removes app password protection, then restarts Qian."} footer={<><Button className="mr-auto" disabled={restoreWorking} onClick={onExport}>Export backup</Button><Button variant="secondary" disabled={restoreWorking} onClick={onCancelRestore}>Cancel</Button><Button variant="danger" disabled={restoreWorking} onClick={onConfirmRestore}>{restoreWorking ? "Restoring…" : "Replace and restore"}</Button></>}>
        {pendingBackup && <div className="restore-summary"><div className="confirm-icon"><RefreshCw size={22} /></div><p>This validated backup contains <strong>{pendingBackup.data.accounts.filter((account) => !account.deletedAt).length} accounts</strong> and <strong>{pendingBackup.data.transactions.length} transactions</strong>. Your current database will be replaced. {restoreProtected ? "Qian will use this backup’s password." : "Qian will have no app password."} Export your current data first if you may need it later.</p></div>}
      </Dialog>
    </div>
  );
}
