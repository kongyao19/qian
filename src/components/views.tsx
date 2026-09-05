import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Banknote,
  AlertTriangle,
  Clock3,
  CreditCard,
  ChevronRight,
  CircleDollarSign,
  Download,
  Landmark,
  PackageOpen,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
  Upload,
  WalletCards,
  Archive,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { accountActivity, balancesByAccount, investmentMoneyIn, monthTotals, totalForType, totalForTypeResult } from "../data/calculations";
import { accountToMyr } from "../data/currency";
import { analyzeTngCard, transactionEffectiveAt } from "../data/tng";
import type { Account, AccountType, Category, CategoryKind, ExpenseCollection, FinanceTransaction, QianBackup, Snapshot, TngCheckpoint, Valuation } from "../data/types";
import { FAMILY_USAGE_CATEGORY } from "../data/types";
import { formatDate, formatDateTime, formatMoney, formatNativeMoney, monthLabel } from "../lib/utils";
import { Button, Card, Dialog, Input, Select } from "./ui";

const accountLabels: Record<AccountType, string> = {
  liquid: "Liquid cash",
  investment: "Investments",
};

const accountDescriptions: Record<AccountType, string> = {
  liquid: "Savings accounts, cash and e-wallets",
  investment: "Funds and investments with manual valuations",
};

const typeIcons = { liquid: WalletCards, investment: TrendingUp };

function EmptyState({ icon: Icon = PackageOpen, title, body, action }: {
  icon?: typeof PackageOpen; title: string; body: string; action?: React.ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon"><Icon size={22} /></div>
      <h3>{title}</h3><p>{body}</p>{action}
    </div>
  );
}

function StatCard({ label, value, hint, icon: Icon, accent, onClick }: {
  label: string; value: string; hint: string; icon: typeof Banknote; accent?: boolean; onClick?: () => void;
}) {
  return (
    <button className={`stat-card ${accent ? "stat-card-accent" : ""}`} onClick={onClick} type="button">
      <span className="stat-top"><span>{label}</span><Icon size={17} /></span>
      <strong className="money stat-value">{value}</strong>
      <span className="stat-hint">{hint}</span>
    </button>
  );
}

export function DashboardView({ snapshot, month, onMonthChange, onNavigateAccounts, onNavigateTransactions, onNavigateAllTransactions, onOpenAccount, onEditTransaction, onAddAccount, onAddTransaction, onCreateCategory, onRenameCategory, onArchiveCategory, onDeleteCategory }: {
  snapshot: Snapshot; month: string; onMonthChange: (month: string) => void; onNavigateAccounts: (type?: AccountType) => void;
  onOpenAccount: (id: string) => void; onEditTransaction: (transaction: FinanceTransaction) => void; onAddAccount: () => void; onAddTransaction: () => void;
  onNavigateTransactions: (kind: "income" | "expense", month: string) => void;
  onNavigateAllTransactions: () => void;
  onCreateCategory: (name: string, kind: CategoryKind) => Promise<Category>; onRenameCategory: (id: string, name: string, kind: CategoryKind) => Promise<void>; onArchiveCategory: (id: string, archived: boolean) => Promise<void>; onDeleteCategory: (id: string) => Promise<void>;
}) {
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const { currency } = snapshot.settings;
  const cash = totalForType(snapshot, "liquid");
  const investments = totalForType(snapshot, "investment");
  const invested = investmentMoneyIn(snapshot);
  const investmentGain = investments - invested;
  const total = cash + investments;
  const totalsComplete = totalForTypeResult(snapshot, "liquid").complete && totalForTypeResult(snapshot, "investment").complete;
  const monthly = monthTotals(snapshot, month);
  const recent = [...snapshot.transactions].sort((a, b) => `${b.date}|${b.createdAt}`.localeCompare(`${a.date}|${a.createdAt}`)).slice(0, 7);
  const accountMap = Object.fromEntries(snapshot.accounts.map((item) => [item.id, item]));
  const categoryMax = monthly.spendingByCategory[0]?.amount || 1;

  return (
    <div className="page-stack">
      <div className="page-heading dashboard-heading">
        <div><p className="eyebrow">Financial overview</p><h1>Your money, clearly.</h1><p>Assets and cash flow stay separate, so your spending picture remains honest.</p></div>
        <label className="month-picker"><span>Viewing month</span><input type="month" value={month} onChange={(e) => onMonthChange(e.target.value)} aria-label="Dashboard month" /></label>
      </div>

      {snapshot.accounts.length === 0 ? (
        <Card className="welcome-card">
          <div className="welcome-mark"><CircleDollarSign size={28} /></div>
          <div><p className="eyebrow">Start here</p><h2>Add your first financial account</h2><p>Qian begins empty. Add a savings account, wallet, or investment with its real opening value.</p></div>
          <Button onClick={onAddAccount}><Plus size={17} /> Add account</Button>
        </Card>
      ) : (
        <div className="stats-grid three">
          <StatCard label="Total assets" value={formatMoney(total, currency)} hint={totalsComplete ? "Everything you track" : "Incomplete · a foreign rate is unavailable"} icon={CircleDollarSign} accent onClick={() => onNavigateAccounts()} />
          <StatCard label="Liquid cash" value={formatMoney(cash, currency)} hint="Available to spend" icon={Banknote} onClick={() => onNavigateAccounts("liquid")} />
          <StatCard label="Investments" value={formatMoney(investments, currency)} hint="Latest tracked value" icon={TrendingUp} onClick={() => onNavigateAccounts("investment")} />
        </div>
      )}

      {snapshot.accounts.some((account) => account.type === "investment") && <section>
        <div className="section-title"><div><p className="eyebrow">Portfolio</p><h2>Investment performance</h2></div></div>
        <Card className="investment-overview">
          <div className="investment-summary-metrics">
            <div><span>Money invested</span><strong className="money">{formatMoney(invested, currency)}</strong></div>
            <div><span>Current value</span><strong className="money">{formatMoney(investments, currency)}</strong></div>
            <div><span>Unrealized gain / loss</span><strong className={`money ${investmentGain < 0 ? "negative" : "positive"}`}>{formatMoney(investmentGain, currency)}</strong></div>
          </div>
          <div className="investment-account-list">{snapshot.accounts.filter((account) => account.type === "investment").map((account) => {
            const nativeValue = balancesByAccount(snapshot)[account.id]; const currentValue = accountToMyr(account, nativeValue); const moneyIn = investmentMoneyIn(snapshot, account.id); const gain = currentValue === null ? null : currentValue - moneyIn;
            return <button type="button" key={account.id} onClick={() => onOpenAccount(account.id)}><span><strong>{account.name}</strong><small>{formatMoney(moneyIn, currency)} invested</small></span><span><strong className="money">{formatNativeMoney(nativeValue, account.currencyCode)}</strong><small className={gain !== null && gain < 0 ? "negative" : "positive"}>{currentValue === null ? "MYR unavailable" : formatMoney(currentValue, currency)}</small></span><ChevronRight size={16} /></button>;
          })}</div>
        </Card>
      </section>}

      <section>
        <div className="section-title"><div><p className="eyebrow">{monthLabel(month)}</p><h2>Cash flow</h2></div></div>
        <div className="cashflow-grid">
          <button type="button" className="card flow-card income" onClick={() => onNavigateTransactions("income", month)}><span className="flow-icon"><ArrowDownLeft size={18} /></span><div><span>Income</span><strong className="money">{formatMoney(monthly.income, currency)}</strong></div></button>
          <button type="button" className="card flow-card expense" onClick={() => onNavigateTransactions("expense", month)}><span className="flow-icon"><ArrowUpRight size={18} /></span><div><span>Expenses</span><strong className="money">{formatMoney(monthly.expenses, currency)}</strong></div></button>
          <Card className="flow-card net"><span className="flow-icon"><ArrowRight size={18} /></span><div><span>Net cash flow</span><strong className={`money ${monthly.net < 0 ? "negative" : ""}`}>{formatMoney(monthly.net, currency)}</strong></div></Card>
        </div>
      </section>

      <div className="dashboard-grid">
        <Card className="panel">
          <button type="button" className="panel-header category-manage-toggle" onClick={() => setCategoriesOpen((value) => !value)} aria-expanded={categoriesOpen}><div><p className="eyebrow">Where it went</p><h2>Spending by category</h2></div><span><span className="panel-total money">{formatMoney(monthly.expenses, currency)}</span><ChevronRight size={17} /></span></button>
          {monthly.spendingByCategory.length ? (
            <div className="category-list">
              {monthly.spendingByCategory.map((item, index) => (
                <div className="category-item" key={item.category}>
                  <div className="category-line"><span><i style={{ backgroundColor: `hsl(${152 - index * 8} 42% ${37 + index * 4}%)` }} />{item.category}</span><strong className="money">{formatMoney(item.amount, currency)}</strong></div>
                  <div className="bar-track"><div className="bar-fill" style={{ width: `${Math.max(5, item.amount / categoryMax * 100)}%` }} /></div>
                </div>
              ))}
            </div>
          ) : <EmptyState title="No spending this month" body="Expenses you add for this month will appear here by category." action={snapshot.accounts.length > 0 && <Button variant="secondary" size="sm" onClick={onAddTransaction}><Plus size={15} /> Add expense</Button>} />}
        </Card>

        <Card className="panel transaction-dashboard-card">
          <div className="panel-header recent-header"><div><p className="eyebrow">Latest activity</p><h2>Recent transactions</h2></div><div className="recent-actions"><Button className="recent-view" variant="secondary" size="sm" onClick={onNavigateAllTransactions}>All transactions <ChevronRight size={14} /></Button>{snapshot.accounts.length > 0 && <Button className="recent-add" size="icon" onClick={onAddTransaction} aria-label="Add transaction" title="Add transaction"><Plus size={17} /></Button>}</div></div>
          {recent.length ? <div className="transaction-list">{recent.map((item) => <TransactionRow key={item.id} transaction={item} currency={currency} accounts={accountMap} collections={snapshot.expenseCollections} onClick={() => onEditTransaction(item)} />)}</div>
            : <EmptyState title="No transactions yet" body="Your newest income, expenses and transfers will show up here." action={snapshot.accounts.length > 0 && <Button variant="secondary" size="sm" onClick={onAddTransaction}><Plus size={15} /> Add transaction</Button>} />}
        </Card>
      </div>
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
  const referenced = (category: Category) => snapshot.transactions.some((item) => item.kind === category.kind && item.category?.toLocaleLowerCase() === category.name.toLocaleLowerCase());
  async function create(event: FormEvent) { event.preventDefault(); setWorking(true); setError(""); try { await onCreate(name, kind); setName(""); } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); } finally { setWorking(false); } }
  async function rename(category: Category) { setWorking(true); setError(""); try { await onRename(category.id, editName, category.kind); setEditing(null); } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); } finally { setWorking(false); } }
  async function remove(category: Category) { if (!window.confirm(`Remove the unused “${category.name}” category?`)) return; setWorking(true); setError(""); try { await onDelete(category.id); } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); } finally { setWorking(false); } }
  const groups: Array<{ kind: CategoryKind; label: string }> = [{ kind: "expense", label: "Expense categories" }, { kind: "income", label: "Income categories" }];
  return <section className="category-manager" aria-label="Category management"><div className="category-manager-heading"><div><h3>Manage categories</h3><p>Archived categories stay in history but disappear from new transactions.</p></div></div><form className="category-create" onSubmit={create}><Select aria-label="New category type" value={kind} onChange={(event) => setKind(event.target.value as CategoryKind)}><option value="expense">Expense</option><option value="income">Income</option></Select><Input value={name} onChange={(event) => setName(event.target.value)} placeholder="New category name" maxLength={50} /><Button size="sm" type="submit" disabled={working || !name.trim()}><Plus size={14} /> Add</Button></form>{error && <div className="form-error" role="alert">{error}</div>}<div className="category-groups">{groups.map((group) => <div key={group.kind}><h4>{group.label}</h4><div className="managed-category-list">{snapshot.categories.filter((item) => item.kind === group.kind).map((category) => { const protectedCategory = category.kind === "expense" && category.name.toLocaleLowerCase() === FAMILY_USAGE_CATEGORY.toLocaleLowerCase(); const used = referenced(category); return <div className="managed-category" key={category.id}>{editing === category.id ? <><Input value={editName} onChange={(event) => setEditName(event.target.value)} autoFocus maxLength={50} /><Button size="sm" onClick={() => rename(category)} disabled={working}>Save</Button><Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button></> : <><span><strong>{category.name}</strong><small>{protectedCategory ? "System-managed for TNG calculations" : category.hidden ? "Archived" : used ? "Used in transaction history" : "Unused"}</small></span>{!protectedCategory && <><Button size="sm" variant="ghost" onClick={() => { setEditing(category.id); setEditName(category.name); }}>Rename</Button>{used ? <Button size="sm" variant="ghost" onClick={() => onArchive(category.id, !category.hidden)}>{category.hidden ? <RotateCcw size={14} /> : <Archive size={14} />}{category.hidden ? "Restore" : "Archive"}</Button> : <Button size="sm" variant="ghost" onClick={() => remove(category)}><Trash2 size={14} /> Remove</Button>}</>}</>}</div>; })}</div></div>)}</div></section>;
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
  const isIncomingTransfer = transaction.kind === "transfer" && transaction.destinationAccountId === perspectiveAccountId;
  const positive = transaction.kind === "income" || isIncomingTransfer;
  const Icon = transaction.kind === "income" ? ArrowDownLeft : transaction.kind === "expense" ? ArrowUpRight : ArrowRight;
  const sourceIsInvestment = accounts[transaction.accountId]?.type === "investment";
  const destinationIsInvestment = accounts[transaction.destinationAccountId || ""]?.type === "investment";
  const transferTitle = destinationIsInvestment && !sourceIsInvestment ? "Invested" : sourceIsInvestment && !destinationIsInvestment ? "Withdrawn" : "Transfer";
  const title = transaction.description || (transaction.kind === "transfer" ? transferTitle : transaction.category) || "Transaction";
  const subtitle = transaction.kind === "transfer"
    ? `${accounts[transaction.accountId]?.name || "Unknown"} → ${accounts[transaction.destinationAccountId || ""]?.name || "Unknown"}`
    : `${transaction.category} · ${accounts[transaction.accountId]?.name || "Unknown account"}`;
  const collectionSummary = expenseCollectionSummary(transaction, collections);
  const displayAccount = isIncomingTransfer ? accounts[transaction.destinationAccountId || ""] : accounts[transaction.accountId];
  const nativeAmount = isIncomingTransfer ? transaction.destinationAmount ?? transaction.amount : transaction.kind === "expense" ? collectionSummary.net : transaction.amount;
  const myrAmount = isIncomingTransfer ? transaction.destinationMyrAmount : transaction.myrAmount;
  return (
    <button type="button" className="transaction-row" onClick={onClick} disabled={!onClick}>
      <span className={`transaction-icon ${transaction.kind}`} style={{ borderLeft: `3px solid ${accounts[transaction.accountId]?.color || "transparent"}` }}><Icon size={16} /></span>
      <span className="transaction-copy"><strong>{title}</strong><span>{subtitle}{myrAmount !== null && displayAccount?.currencyCode !== "MYR" ? ` · ${formatMoney(myrAmount ?? 0, "MYR")}` : ""}{collectionSummary.outstanding > 0 && <em className="to-collect-flag">To collect {formatNativeMoney(collectionSummary.outstanding, accounts[transaction.accountId]?.currencyCode || currency)}</em>}</span></span>
      <span className="transaction-date">{formatDate(transaction.date)}</span>
      <strong className={`money transaction-amount ${positive ? "positive" : transaction.kind === "expense" || transaction.kind === "transfer" ? "negative" : ""}`}>
        {positive ? "+" : transaction.kind === "expense" || transaction.kind === "transfer" ? "−" : ""}{formatNativeMoney(nativeAmount, displayAccount?.currencyCode || currency).replace("-", "")}
      </strong>
      <ChevronRight className="row-chevron" size={16} />
    </button>
  );
}

export type TransactionFilters = { mode: "all" | "income" | "expense"; from: string; to: string; accountId: string; category: string; query: string; kind: "all" | "income" | "expense" | "transfer" };
export function filterTransactions(transactions: FinanceTransaction[], filters: TransactionFilters): FinanceTransaction[] {
  const fixedKind = filters.mode === "all" ? null : filters.mode;
  return transactions.filter((item) => {
    if (fixedKind && item.kind !== fixedKind) return false;
    if (!fixedKind && filters.kind !== "all" && item.kind !== filters.kind) return false;
    if (filters.from && item.date < filters.from || filters.to && item.date > filters.to) return false;
    if (filters.accountId && item.accountId !== filters.accountId && item.destinationAccountId !== filters.accountId) return false;
    if (filters.category && item.category !== filters.category) return false;
    if (filters.query.trim() && !item.description?.toLocaleLowerCase().includes(filters.query.trim().toLocaleLowerCase())) return false;
    return true;
  }).sort((a, b) => `${b.date}|${b.createdAt}`.localeCompare(`${a.date}|${a.createdAt}`));
}
export function transactionTotals(transactions: FinanceTransaction[], collections: ExpenseCollection[] = []) {
  const totals = { income: 0, expense: 0, transfer: 0 };
  transactions.forEach((item) => { const collected = collections.filter((row) => row.transactionId === item.id && row.collected).reduce((sum, row) => sum + (row.receivedMyrAmount ?? 0), 0); totals[item.kind] += item.kind === "expense" ? (item.myrAmount ?? 0) - collected : item.myrAmount ?? 0; }); return totals;
}

export function TransactionsView({ snapshot, mode, initialMonth, onOpenTransaction, onAddTransaction }: {
  snapshot: Snapshot; mode: "all" | "income" | "expense"; initialMonth?: string;
  onOpenTransaction: (transaction: FinanceTransaction) => void; onAddTransaction: () => void;
}) {
  const initialFrom = initialMonth ? `${initialMonth}-01` : "";
  const initialTo = initialMonth ? new Date(Date.UTC(Number(initialMonth.slice(0, 4)), Number(initialMonth.slice(5, 7)), 0)).toISOString().slice(0, 10) : "";
  const [from, setFrom] = useState(initialFrom); const [to, setTo] = useState(initialTo);
  const [accountId, setAccountId] = useState(""); const [category, setCategory] = useState("");
  const [query, setQuery] = useState(""); const [kind, setKind] = useState<"all" | "income" | "expense" | "transfer">("all");
  const [collectionFilter, setCollectionFilter] = useState<"all" | "to_collect">("all");
  const fixedKind = mode === "all" ? null : mode;
  const baseFiltered = filterTransactions(snapshot.transactions, { mode, from, to, accountId, category, query, kind });
  const filtered = mode === "expense" && collectionFilter === "to_collect" ? baseFiltered.filter((item) => expenseCollectionSummary(item, snapshot.expenseCollections).outstanding > 0) : baseFiltered;
  const activeCount = [from, to, accountId, category, query.trim(), mode === "all" && kind !== "all" ? kind : "", mode === "expense" && collectionFilter !== "all" ? collectionFilter : ""].filter(Boolean).length;
  const totals = transactionTotals(filtered, snapshot.expenseCollections);
  const title = mode === "income" ? "Income" : mode === "expense" ? "Expenses" : "Transactions";
  const reset = () => { setFrom(""); setTo(""); setAccountId(""); setCategory(""); setQuery(""); setKind("all"); setCollectionFilter("all"); };
  const categories = snapshot.categories.filter((item) => mode === "all" || item.kind === mode).sort((a, b) => a.name.localeCompare(b.name));
  const hasAnyForMode = snapshot.transactions.some((item) => !fixedKind || item.kind === fixedKind);
  const accountMap = Object.fromEntries(snapshot.accounts.map((item) => [item.id, item]));
  return <div className="page-stack">
    <div className="page-heading inline-heading"><div><p className="eyebrow">Ledger</p><h1>{title}</h1><p>{mode === "all" ? "Income, expenses and transfers in one searchable history." : `${title} entries with filters and a clear running total.`}</p></div><Button onClick={onAddTransaction}><Plus size={16} /> Add transaction</Button></div>
    <Card className="transaction-filters"><div className="filter-grid">
      <label><span>From</span><Input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
      <label><span>To</span><Input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
      <label><span>Account</span><Select value={accountId} onChange={(event) => setAccountId(event.target.value)}><option value="">All accounts</option>{snapshot.accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</Select></label>
      <label><span>Category</span><Select value={category} onChange={(event) => setCategory(event.target.value)}><option value="">All categories</option>{categories.map((item) => <option key={item.id} value={item.name}>{item.name}{item.hidden ? " (archived)" : ""}</option>)}</Select></label>
      {mode === "all" && <label><span>Type</span><Select value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}><option value="all">All types</option><option value="income">Income</option><option value="expense">Expense</option><option value="transfer">Transfer</option></Select></label>}
      {mode === "expense" && <label><span>Collection</span><Select value={collectionFilter} onChange={(event) => setCollectionFilter(event.target.value as typeof collectionFilter)}><option value="all">All expenses</option><option value="to_collect">To collect</option></Select></label>}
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
  return <Dialog open={open} onOpenChange={onOpenChange} title="Transaction details" description={transaction.systemManaged ? "This expense was generated from a TNG reported-balance interval." : "Review the complete ledger entry."} footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>Close</Button>{transaction.systemManaged ? systemCard && <Button onClick={() => onOpenTng(systemCard.id)}>Open TNG Card</Button> : <Button onClick={() => onEdit(transaction)}>Edit transaction</Button>}</>}>
    <dl className="transaction-details">
      <div><dt>Type</dt><dd>{transaction.kind[0].toUpperCase() + transaction.kind.slice(1)}</dd></div>
      <div><dt>{collection.rows.length ? "Original amount" : transaction.kind === "transfer" ? "Amount sent" : "Amount"}</dt><dd className="money">{formatNativeMoney(transaction.amount, source?.currencyCode || "MYR")}</dd></div>
      {transaction.kind === "transfer" && destination && <div><dt>Amount received</dt><dd className="money">{formatNativeMoney(transaction.destinationAmount ?? transaction.amount, destination.currencyCode)}</dd></div>}
      {source?.currencyCode !== "MYR" && <><div><dt>Rate applied</dt><dd>1 {source?.currencyCode} = RM{((transaction.rate ?? 0) / 100).toFixed(2)}</dd></div><div><dt>MYR equivalent</dt><dd className="money">{transaction.myrAmount === null ? "Unavailable" : formatMoney(transaction.myrAmount, "MYR")}</dd></div></>}
      {collection.rows.length > 0 && <><div><dt>Collected amount</dt><dd className="money positive">{formatNativeMoney(collection.collected, source?.currencyCode || "MYR")}</dd></div><div><dt>Net expense</dt><dd className="money">{formatNativeMoney(collection.net, source?.currencyCode || "MYR")}</dd></div><div><dt>Still to collect</dt><dd className={`money ${collection.outstanding ? "negative" : ""}`}>{formatNativeMoney(collection.outstanding, source?.currencyCode || "MYR")}</dd></div></>}
      <div><dt>Date</dt><dd>{formatDate(transaction.date)}</dd></div>{transaction.effectiveAt && <div><dt>Effective time</dt><dd>{formatDateTime(transaction.effectiveAt)}</dd></div>}<div><dt>Account</dt><dd><i style={{ backgroundColor: source?.color }} />{source?.name || "Unknown account"}</dd></div>{destination && <div><dt>Destination</dt><dd><i style={{ backgroundColor: destination.color }} />{destination.name} · {destination.currencyCode}</dd></div>}{transaction.category && <div><dt>Category</dt><dd>{transaction.category}</dd></div>}<div><dt>Description</dt><dd>{transaction.description || "—"}</dd></div>
    </dl>
    {collection.rows.length > 0 && <section className="collection-detail"><div className="collection-detail-heading"><strong>Collection checklist</strong>{collection.outstanding > 0 && <span>To collect {formatMoney(collection.outstanding, snapshot.settings.currency)}</span>}</div>{collection.rows.map((row) => <div className="collection-detail-row" key={row.id}><input type="checkbox" checked={row.collected} readOnly aria-label={`${row.personName} ${row.collected ? "collected" : "not collected"}`} /><span><strong>{row.personName}</strong><small>{row.collected && row.collectedDate ? `Collected ${formatDate(row.collectedDate)} into ${snapshot.accounts.find((item) => item.id === row.receivingAccountId)?.name || "account"}` : "Not collected"}</small></span><b className="money">{formatMoney(row.amount, snapshot.settings.currency)}</b></div>)}</section>}
    {transaction.systemManaged && <div className="system-managed-note"><ShieldCheck size={18} /><div><strong>Managed by TNG Card</strong><p>Correct this amount by updating the reported balance{checkpoint ? ` from ${formatDateTime(checkpoint.effectiveAt)}` : " checkpoint"} or the underlying reload and personal activity. It cannot be edited or deleted directly.</p></div></div>}
  </Dialog>;
}

export function AccountsView({ snapshot, filter, onFilter, onOpenAccount, onOpenTngCard, onEditAccount, onAddAccount, onArchiveCurrency, onDeleteCurrency }: {
  snapshot: Snapshot; filter?: AccountType; onFilter: (type?: AccountType) => void; onOpenAccount: (id: string) => void;
  onOpenTngCard: (cardId: string) => void; onEditAccount: (account: Account) => void; onAddAccount: (type?: AccountType) => void;
  onArchiveCurrency: (code: string, archived: boolean) => void; onDeleteCurrency: (code: string) => void;
}) {
  const [currenciesOpen, setCurrenciesOpen] = useState(false);
  const balances = balancesByAccount(snapshot);
  const visibleAccounts = snapshot.accounts;
  const tngCardByAccount = new Map(snapshot.tngCards.map((card) => [card.accountId, card.id]));
  const groups = (["liquid", "investment"] as const).filter((type) => !filter || type === filter);
  return (
    <div className="page-stack">
      <div className="page-heading inline-heading"><div><p className="eyebrow">Assets</p><h1>Accounts</h1><p>Every balance starts with a value you provide—nothing here is invented.</p></div><div className="heading-actions"><Button variant="secondary" onClick={() => setCurrenciesOpen(true)}><CircleDollarSign size={16} /> Manage currencies</Button><Button onClick={() => onAddAccount(filter)}><Plus size={17} /> Add account</Button></div></div>
      <div className="filter-tabs" role="tablist" aria-label="Account type filter">
        <button className={!filter ? "active" : ""} onClick={() => onFilter()}>All</button>
        <button className={filter === "liquid" ? "active" : ""} onClick={() => onFilter("liquid")}>Liquid cash</button>
        <button className={filter === "investment" ? "active" : ""} onClick={() => onFilter("investment")}>Investments</button>
      </div>
      {visibleAccounts.length === 0 ? <Card><EmptyState icon={WalletCards} title="No accounts yet" body="Add the real accounts and assets you want to track. Your dashboard will update automatically." action={<Button onClick={() => onAddAccount("liquid")}><Plus size={16} /> Add your first account</Button>} /></Card> : (
        <div className="account-groups">
          {groups.map((type) => {
            const accounts = visibleAccounts.filter((item) => item.type === type);
            const Icon = typeIcons[type];
            if (!accounts.length && filter) return <Card key={type}><EmptyState icon={Icon} title={`No ${accountLabels[type].toLowerCase()} yet`} body={accountDescriptions[type]} action={<Button onClick={() => onAddAccount(type)}><Plus size={16} /> Add account</Button>} /></Card>;
            if (!accounts.length) return null;
            const groupResult = totalForTypeResult({ ...snapshot, accounts }, type);
            return <section key={type} className="account-group"><div className="account-group-heading"><div className="type-icon"><Icon size={18} /></div><div><h2>{accountLabels[type]}</h2><p>{accountDescriptions[type]}</p></div><strong className="money">{formatMoney(groupResult.amount, "MYR")}{!groupResult.complete && " · incomplete"}</strong></div><div className="account-grid">{accounts.map((account) => { const tngCardId = tngCardByAccount.get(account.id); const myr = accountToMyr(account, balances[account.id]); return <article className="account-card account-card-colored" style={{ backgroundColor: account.color }} key={account.id}><button type="button" className="account-card-main" onClick={() => tngCardId ? onOpenTngCard(tngCardId) : onOpenAccount(account.id)}><span className="account-card-top"><span className="mini-type">{tngCardId ? "TNG Card" : `${accountLabels[account.type]} · ${account.currencyCode}`}</span><ChevronRight size={17} /></span><span className="account-name">{account.name}</span><strong className="money account-balance">{formatNativeMoney(balances[account.id], account.currencyCode)}</strong><span className="opening">{account.currencyCode === "MYR" ? (tngCardId ? "Open TNG card details" : "Reporting currency") : myr === null ? "MYR equivalent unavailable" : `${formatMoney(myr, "MYR")} · 1 ${account.currencyCode} = RM${((account.currentRate ?? 0) / 100).toFixed(2)}`}</span></button><button type="button" className="account-card-edit" onClick={() => onEditAccount(account)} aria-label={`Edit ${account.name}`}><Pencil size={14} /><span>Edit</span></button></article>; })}</div></section>;
          })}
        </div>
      )}
      <Dialog open={currenciesOpen} onOpenChange={setCurrenciesOpen} title="Manage currencies" description="MYR is protected. Remove unused currencies, or archive currencies that are already used by accounts." width="lg" footer={<Button onClick={() => setCurrenciesOpen(false)}>Done</Button>}>
        <div className="managed-category-list">{snapshot.currencies.map((item) => { const inUse = snapshot.accounts.some((account) => account.currencyCode === item.code); const protectedCurrency = item.code === "MYR"; return <div className="managed-category" key={item.code}><span><strong>{item.code} · {item.name}</strong><small>{protectedCurrency ? "Reporting currency · protected" : inUse ? item.archived ? "Used by an account · archived" : "Used by an account" : item.builtIn ? "Built in · unused" : "Custom · unused"}</small></span>{!protectedCurrency && (inUse ? <Button size="sm" variant="ghost" onClick={() => onArchiveCurrency(item.code, !item.archived)}>{item.archived ? <RotateCcw size={14} /> : <Archive size={14} />}{item.archived ? "Restore" : "Archive"}</Button> : <Button size="sm" variant="ghost" onClick={() => onDeleteCurrency(item.code)}><Trash2 size={14} /> Remove</Button>)}</div>; })}</div>
      </Dialog>
    </div>
  );
}

export function AccountDetailView({ snapshot, account, onBack, onEdit, onUpdateValue, onAddTransaction, onEditTransaction, onDeleteValuation }: {
  snapshot: Snapshot; account: Account; onBack: () => void; onEdit: () => void; onUpdateValue: () => void; onAddTransaction: () => void;
  onEditTransaction: (item: FinanceTransaction) => void; onDeleteValuation: (item: Valuation) => void;
}) {
  const balance = balancesByAccount(snapshot)[account.id];
  const myrBalance = accountToMyr(account, balance);
  const activity = accountActivity(snapshot, account.id);
  const accounts = Object.fromEntries(snapshot.accounts.map((item) => [item.id, item]));
  const isInvestment = account.type === "investment";
  const moneyIn = isInvestment ? investmentMoneyIn(snapshot, account.id) : 0;
  const accountTransactions = snapshot.transactions.filter((item) => item.accountId === account.id || item.destinationAccountId === account.id);
  const liquidIn = accountTransactions.reduce((sum, item) => sum + (item.kind === "income" && item.accountId === account.id ? item.amount : item.kind === "transfer" && item.destinationAccountId === account.id ? item.destinationAmount ?? item.amount : 0), 0)
    + snapshot.expenseCollections.filter((item) => item.collected && item.receivingAccountId === account.id).reduce((sum, item) => sum + (item.receivedAmount ?? item.amount), 0);
  const liquidOut = accountTransactions.reduce((sum, item) => sum + (item.kind === "expense" && item.accountId === account.id || item.kind === "transfer" && item.accountId === account.id ? item.amount : 0), 0);
  return (
    <div className="page-stack">
      <button className="back-link" onClick={onBack}><ArrowLeft size={16} /> All accounts</button>
      <div className="account-hero" style={{ backgroundColor: account.color, borderColor: account.color }}><div><span className="type-pill">{accountLabels[account.type]} · {account.currencyCode}</span><h1>{account.name}</h1><p>{isInvestment ? "Current market value" : "Current balance"}</p><strong className="money hero-balance">{formatNativeMoney(balance, account.currencyCode)}</strong>{account.currencyCode !== "MYR" && <p>{myrBalance === null ? "MYR equivalent unavailable" : `${formatMoney(myrBalance, "MYR")} · 1 ${account.currencyCode} = RM${((account.currentRate ?? 0) / 100).toFixed(2)} · updated ${account.rateUpdatedAt ? formatDateTime(account.rateUpdatedAt) : "unknown"}`}</p>}</div><div className="hero-actions"><Button variant="secondary" onClick={onEdit}><Pencil size={16} /> Edit details</Button>{isInvestment && <Button variant="secondary" onClick={onUpdateValue}><RefreshCw size={16} /> Update value</Button>}<Button onClick={onAddTransaction}><Plus size={16} /> {isInvestment ? "Invest / withdraw" : "Add transaction"}</Button></div></div>
      {isInvestment
        ? <div className="detail-metrics"><Card><span>Money invested</span><strong className="money">{formatMoney(moneyIn, "MYR")}</strong></Card><Card><span>Current value in MYR</span><strong className="money">{myrBalance === null ? "Unavailable" : formatMoney(myrBalance, "MYR")}</strong></Card><Card><span>Unrealized gain / loss</span><strong className={`money ${myrBalance !== null && myrBalance - moneyIn < 0 ? "negative" : "positive"}`}>{myrBalance === null ? "Unavailable" : formatMoney(myrBalance - moneyIn, "MYR")}</strong></Card></div>
        : <div className="detail-metrics"><Card><span>Opened at</span><strong className="money">{formatNativeMoney(account.openingBalance, account.currencyCode)}</strong></Card><Card><span>Money in</span><strong className="money positive">{formatNativeMoney(liquidIn, account.currencyCode)}</strong></Card><Card><span>Money out</span><strong className="money negative">{formatNativeMoney(liquidOut, account.currencyCode)}</strong></Card></div>}
      <Card className="panel"><div className="panel-header"><div><p className="eyebrow">Full ledger</p><h2>Account activity</h2></div></div>{activity.length ? <div className="transaction-list">{activity.map((event) => {
        if (event.type === "transaction") return <TransactionRow key={event.item.id} transaction={event.item} accounts={accounts} currency={snapshot.settings.currency} collections={snapshot.expenseCollections} perspectiveAccountId={account.id} onClick={() => onEditTransaction(event.item)} />;
        if (event.type === "collection") { const expense = snapshot.transactions.find((item) => item.id === event.item.transactionId); return <button key={`collection_${event.item.id}`} className="transaction-row" onClick={() => expense && onEditTransaction(expense)}><span className="transaction-icon income"><ArrowDownLeft size={16} /></span><span className="transaction-copy"><strong>Collected from {event.item.personName}</strong><span>Expense reimbursement · {expense?.description || expense?.category || "Expense"}{account.currencyCode !== "MYR" && event.item.receivedMyrAmount !== null ? ` · ${formatMoney(event.item.receivedMyrAmount, "MYR")}` : ""}</span></span><span className="transaction-date">{formatDate(event.item.collectedDate!)}</span><strong className="money transaction-amount positive">+{formatNativeMoney(event.item.receivedAmount ?? event.item.amount, account.currencyCode)}</strong><ChevronRight className="row-chevron" size={16} /></button>; }
        return <button key={event.item.id} className="transaction-row" onClick={() => onDeleteValuation(event.item)}><span className="transaction-icon valuation"><TrendingUp size={16} /></span><span className="transaction-copy"><strong>{event.item.note || "Valuation update"}</strong><span>Value set manually</span></span><span className="transaction-date">{formatDate(event.item.date)}</span><strong className="money transaction-amount">{formatMoney(event.item.value, snapshot.settings.currency)}</strong><ChevronRight className="row-chevron" size={16} /></button>;
      })}</div> : <EmptyState title="No activity yet" body={isInvestment ? "Investments, withdrawals and valuation updates will appear here." : "Income, expenses, transfers and collected reimbursements will appear here."} action={<Button variant="secondary" size="sm" onClick={onAddTransaction}><Plus size={15} /> {isInvestment ? "Invest or withdraw" : "Add transaction"}</Button>} />}</Card>
    </div>
  );
}

export function TngCardView({ snapshot, selectedCardId, onSelectCard, month, onMonthChange, onSetup, onUpdateBalance, onReload, onAddExpense,
  onEditTransaction, onOpenTransaction, onEditCheckpoint, onDeleteCheckpoint }: {
  snapshot: Snapshot; selectedCardId: string | null; onSelectCard: (id: string) => void;
  month: string; onMonthChange: (value: string) => void; onSetup: () => void;
  onUpdateBalance: () => void; onReload: () => void; onAddExpense: () => void;
  onEditTransaction: (item: FinanceTransaction) => void; onEditCheckpoint: (item: TngCheckpoint) => void;
  onOpenTransaction: (item: FinanceTransaction) => void;
  onDeleteCheckpoint: (item: TngCheckpoint) => void;
}) {
  if (!snapshot.tngCards.length) return <div className="page-stack tng-width">
    <div className="page-heading"><p className="eyebrow">Shared card</p><h1>TNG Card</h1><p>Name your card and start from a balance you have actually checked.</p></div>
    <Card><EmptyState icon={CreditCard} title="Set a balance baseline" body="Family usage is inferred only between future reported balances." action={<Button onClick={onSetup}><Plus size={16} /> Set up TNG Card</Button>} /></Card>
  </div>;
  const card = snapshot.tngCards.find((item) => item.id === selectedCardId) || snapshot.tngCards[0];
  const accountId = card.accountId;
  const account = snapshot.accounts.find((item) => item.id === accountId)!;
  const checkpoints = snapshot.tngCheckpoints.filter((item) => item.cardId === card.id).sort((a, b) => b.effectiveAt.localeCompare(a.effectiveAt));
  const last = checkpoints[0];
  const calculated = balancesByAccount(snapshot)[accountId];
  const intervals = analyzeTngCard(snapshot, card.id);
  const intervalByCheckpoint = new Map(intervals.map((item) => [item.checkpoint.id, item]));
  const monthTransactions = snapshot.transactions.filter((item) => item.date.startsWith(month));
  const reloads = monthTransactions.filter((item) => item.kind === "transfer" && item.destinationAccountId === accountId).reduce((sum, item) => sum + (item.destinationAmount ?? item.amount), 0);
  const personal = monthTransactions.filter((item) => item.kind === "expense" && item.accountId === accountId && !item.systemManaged).reduce((sum, item) => sum + item.amount, 0);
  const family = monthTransactions.filter((item) => item.kind === "expense" && item.accountId === accountId && item.systemManaged).reduce((sum, item) => sum + item.amount, 0);
  const accountMap = Object.fromEntries(snapshot.accounts.map((item) => [item.id, item]));
  const activity = snapshot.transactions.filter((item) => item.accountId === accountId || item.destinationAccountId === accountId)
    .sort((a, b) => `${transactionEffectiveAt(b)}|${b.createdAt}`.localeCompare(`${transactionEffectiveAt(a)}|${a.createdAt}`));
  return <div className="page-stack tng-width">
    <div className="page-heading dashboard-heading"><div><p className="eyebrow">Shared cards</p><h1>TNG Card</h1><p>Each card has its own balance checkpoints, activity, and inferred family usage.</p></div><div className="heading-actions"><label className="month-picker"><span>Viewing month</span><input type="month" value={month} onChange={(e) => onMonthChange(e.target.value)} aria-label="TNG month" /></label><Button onClick={onSetup}><Plus size={16} /> Add card</Button></div></div>
    <div className="card-switcher" role="tablist" aria-label="TNG cards">{snapshot.tngCards.map((item) => { const cardAccount = snapshot.accounts.find((account) => account.id === item.accountId); return <button type="button" role="tab" aria-selected={item.id === card.id} className={item.id === card.id ? "active" : ""} key={item.id} onClick={() => onSelectCard(item.id)}><CreditCard size={16} /><span>{cardAccount?.name || "TNG Card"}</span></button>; })}</div>
    <div className="selected-card-title"><div><p className="eyebrow">Selected card</p><h2>{account.name}</h2></div></div>
    <div className="tng-balance-grid">
      <Card className="reported-balance"><span className="stat-top"><span>Last reported balance</span><CreditCard size={18} /></span><strong className="money stat-value">{formatMoney(last.reportedBalance, snapshot.settings.currency)}</strong><span className="stat-hint">Checked {formatDateTime(last.effectiveAt)}</span></Card>
      <Card className="calculated-balance"><span className="stat-top"><span>Calculated from activity</span><RefreshCw size={18} /></span><strong className="money stat-value">{formatMoney(calculated, snapshot.settings.currency)}</strong><span className="stat-hint">Includes all recorded account movements</span></Card>
      <div className="tng-actions"><Button onClick={onUpdateBalance}><RefreshCw size={16} /> Update balance</Button><Button variant="secondary" onClick={onReload}><ArrowDownLeft size={16} /> Reload card</Button><Button variant="secondary" onClick={onAddExpense}><ArrowUpRight size={16} /> Add my expense</Button></div>
    </div>
    <p className="checkpoint-caveat"><Clock3 size={16} /> Family usage is known only for the interval ending at the latest checkpoint. No usage since {formatDateTime(last.effectiveAt)} is implied.</p>
    <section><div className="section-title"><div><p className="eyebrow">{monthLabel(month)}</p><h2>Card movement</h2></div></div><div className="cashflow-grid"><Card className="flow-card income"><span className="flow-icon"><ArrowDownLeft size={18} /></span><div><span>Reloads</span><strong className="money">{formatMoney(reloads, snapshot.settings.currency)}</strong></div></Card><Card className="flow-card expense"><span className="flow-icon"><ArrowUpRight size={18} /></span><div><span>My spending</span><strong className="money">{formatMoney(personal, snapshot.settings.currency)}</strong></div></Card><Card className="flow-card net"><span className="flow-icon"><WalletCards size={18} /></span><div><span>Inferred family spending</span><strong className="money">{formatMoney(family, snapshot.settings.currency)}</strong></div></Card></div></section>
    {intervals.some((item) => item.status !== "reconciled") && <div className="interval-alerts" role="status">{intervals.filter((item) => item.status !== "reconciled").map((interval) => <div className="interval-alert" key={interval.checkpoint.id}><AlertTriangle size={18} /><div><strong>{interval.status === "invalid" ? `Unresolved discrepancy: ${formatMoney(interval.discrepancy, snapshot.settings.currency)}` : "Exact transaction time needed"}</strong><p>{interval.status === "invalid" ? `The reported balance at ${formatDateTime(interval.checkpoint.effectiveAt)} is higher than the prior balance and recorded net movements allow. No family expense is shown for this interval.` : `One or more date-only movements share a checkpoint day. Edit them and choose a time before or after the balance update; no family expense is shown until then.`}</p>{interval.ambiguousTransactionIds.map((id) => { const item = snapshot.transactions.find((transaction) => transaction.id === id); return item ? <Button key={id} size="sm" variant="secondary" onClick={() => onEditTransaction(item)}>Set time for {item.description || item.category || "transaction"}</Button> : null; })}</div></div>)}</div>}
    <div className="tng-columns">
      <Card className="panel"><div className="panel-header"><div><p className="eyebrow">Reported balances</p><h2>Checkpoint history</h2></div></div><div className="checkpoint-list">{checkpoints.map((checkpoint, index) => { const interval = intervalByCheckpoint.get(checkpoint.id); return <div className="checkpoint-row" key={checkpoint.id}><div><strong className="money">{formatMoney(checkpoint.reportedBalance, snapshot.settings.currency)}</strong><span>{formatDateTime(checkpoint.effectiveAt)}</span>{interval && <small className={interval.status === "reconciled" ? "positive" : "negative"}>{interval.status === "reconciled" ? interval.familySpending ? `${formatMoney(interval.familySpending, snapshot.settings.currency)} family usage · interval ${formatDateTime(interval.previous.effectiveAt)} to ${formatDateTime(interval.checkpoint.effectiveAt)}` : "Reconciled · no family usage" : interval.status === "ambiguous" ? "Needs transaction placement" : "Unresolved discrepancy"}</small>}{!interval && <small>Baseline · no earlier spending inferred</small>}</div><div className="checkpoint-actions"><Button size="sm" variant="ghost" onClick={() => onEditCheckpoint(checkpoint)}>Edit</Button><Button size="sm" variant="ghost" onClick={() => onDeleteCheckpoint(checkpoint)} disabled={checkpoints.length === 1}>Delete</Button></div></div>; })}</div></Card>
      <Card className="panel"><div className="panel-header"><div><p className="eyebrow">Card ledger</p><h2>Activity</h2></div></div>{activity.length ? <div className="transaction-list">{activity.map((item) => <TransactionRow key={item.id} transaction={item} accounts={accountMap} currency={snapshot.settings.currency} collections={snapshot.expenseCollections} perspectiveAccountId={accountId} onClick={() => onOpenTransaction(item)} />)}</div> : <EmptyState title="No activity since setup" body="Reloads, personal expenses, refunds, and inferred family usage will appear here." />}</Card>
    </div>
  </div>;
}

export function BackupView({ snapshot, pendingBackup, onExport, onChooseRestore, onConfirmRestore, onCancelRestore, onChangePassword }: {
  snapshot: Snapshot; pendingBackup: QianBackup | null; onExport: () => void; onChooseRestore: () => void; onConfirmRestore: () => void; onCancelRestore: () => void; onChangePassword: () => void;
}) {
  return (
    <div className="page-stack settings-width">
      <div className="page-heading"><p className="eyebrow">Preferences & data</p><h1>Settings</h1><p>Manage app security and backups. Account currencies are managed from the Accounts page.</p></div>
      <Card className="settings-card"><div className="settings-icon"><ShieldCheck size={21} /></div><div className="settings-copy"><h2>App password</h2><p>Change the local password used to unlock Qian. The current password is required.</p></div><Button variant="secondary" onClick={onChangePassword}>Change password</Button></Card>
      <div className="backup-grid"><Card className="backup-card"><div className="backup-icon"><Download size={22} /></div><h2>Export a backup</h2><p>Save all accounts, transactions, collections, valuations, categories, and TNG checkpoints in one versioned JSON file.</p><dl><div><dt>Accounts</dt><dd>{snapshot.accounts.length}</dd></div><div><dt>Transactions</dt><dd>{snapshot.transactions.length}</dd></div><div><dt>Collections</dt><dd>{snapshot.expenseCollections.length}</dd></div><div><dt>Categories</dt><dd>{snapshot.categories.length}</dd></div><div><dt>TNG cards</dt><dd>{snapshot.tngCards.length}</dd></div><div><dt>TNG checkpoints</dt><dd>{snapshot.tngCheckpoints.length}</dd></div></dl><Button onClick={onExport}><Download size={16} /> Export complete backup</Button></Card><Card className="backup-card"><div className="backup-icon muted"><Upload size={22} /></div><h2>Restore a backup</h2><p>The file is fully validated before you are asked to replace your current data.</p><div className="safety-note"><ShieldCheck size={18} /><span>Invalid files cannot modify the live database.</span></div><Button variant="secondary" onClick={onChooseRestore}><Upload size={16} /> Choose backup file</Button></Card></div>
      <Card className="data-location"><Landmark size={19} /><div><strong>Live data location</strong><code>data/qian.db</code><p>The folder is created on first desktop launch and excluded from Git.</p></div></Card>
      <Dialog open={!!pendingBackup} onOpenChange={(open) => !open && onCancelRestore()} title="Replace all current data?" description="This action cannot be undone unless you already have a backup." width="sm" footer={<><Button variant="secondary" onClick={onCancelRestore}>Cancel</Button><Button variant="danger" onClick={onConfirmRestore}>Replace and restore</Button></>}>
        {pendingBackup && <div className="restore-summary"><div className="confirm-icon"><RefreshCw size={22} /></div><p>This validated backup contains <strong>{pendingBackup.data.accounts.length} accounts</strong> and <strong>{pendingBackup.data.transactions.length} transactions</strong>. Your current database will be replaced. Export it first if you may need it later.</p></div>}
      </Dialog>
    </div>
  );
}
