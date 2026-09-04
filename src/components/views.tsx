import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Banknote,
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
} from "lucide-react";
import { accountActivity, balancesByAccount, monthTotals, totalForType } from "../data/calculations";
import type { Account, AccountType, FinanceTransaction, QianLaiBackup, Snapshot, Valuation } from "../data/types";
import { formatDate, formatMoney, monthLabel } from "../lib/utils";
import { Button, Card, Dialog, Select } from "./ui";

const accountLabels: Record<AccountType, string> = {
  liquid: "Liquid cash",
  investment: "Investments",
  other: "Other assets",
};

const accountDescriptions: Record<AccountType, string> = {
  liquid: "Savings accounts, cash and e-wallets",
  investment: "Funds and investments with manual valuations",
  other: "Other assets you want included in your total",
};

const typeIcons = { liquid: WalletCards, investment: TrendingUp, other: Landmark };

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

export function DashboardView({ snapshot, month, onMonthChange, onNavigateAccounts, onOpenAccount, onEditTransaction, onAddAccount, onAddTransaction }: {
  snapshot: Snapshot; month: string; onMonthChange: (month: string) => void; onNavigateAccounts: (type?: AccountType) => void;
  onOpenAccount: (id: string) => void; onEditTransaction: (transaction: FinanceTransaction) => void; onAddAccount: () => void; onAddTransaction: () => void;
}) {
  const { currency } = snapshot.settings;
  const cash = totalForType(snapshot, "liquid");
  const investments = totalForType(snapshot, "investment");
  const other = totalForType(snapshot, "other");
  const total = cash + investments + other;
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
          <div><p className="eyebrow">Start here</p><h2>Add your first financial account</h2><p>QianLai begins empty. Add a savings account, wallet, investment, or other asset with its real opening value.</p></div>
          <Button onClick={onAddAccount}><Plus size={17} /> Add account</Button>
        </Card>
      ) : (
        <div className="stats-grid">
          <StatCard label="Total assets" value={formatMoney(total, currency)} hint="Everything you track" icon={CircleDollarSign} accent onClick={() => onNavigateAccounts()} />
          <StatCard label="Liquid cash" value={formatMoney(cash, currency)} hint="Available to spend" icon={Banknote} onClick={() => onNavigateAccounts("liquid")} />
          <StatCard label="Investments" value={formatMoney(investments, currency)} hint="Latest tracked value" icon={TrendingUp} onClick={() => onNavigateAccounts("investment")} />
          <StatCard label="Other assets" value={formatMoney(other, currency)} hint="Non-cash value" icon={Landmark} onClick={() => onNavigateAccounts("other")} />
        </div>
      )}

      <section>
        <div className="section-title"><div><p className="eyebrow">{monthLabel(month)}</p><h2>Cash flow</h2></div></div>
        <div className="cashflow-grid">
          <Card className="flow-card income"><span className="flow-icon"><ArrowDownLeft size={18} /></span><div><span>Income</span><strong className="money">{formatMoney(monthly.income, currency)}</strong></div></Card>
          <Card className="flow-card expense"><span className="flow-icon"><ArrowUpRight size={18} /></span><div><span>Expenses</span><strong className="money">{formatMoney(monthly.expenses, currency)}</strong></div></Card>
          <Card className="flow-card net"><span className="flow-icon"><ArrowRight size={18} /></span><div><span>Income minus expenses</span><strong className={`money ${monthly.net < 0 ? "negative" : ""}`}>{formatMoney(monthly.net, currency)}</strong></div></Card>
        </div>
      </section>

      <div className="dashboard-grid">
        <Card className="panel">
          <div className="panel-header"><div><p className="eyebrow">Where it went</p><h2>Spending by category</h2></div><span className="panel-total money">{formatMoney(monthly.expenses, currency)}</span></div>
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

        <Card className="panel">
          <div className="panel-header"><div><p className="eyebrow">Latest activity</p><h2>Recent transactions</h2></div>{snapshot.accounts.length > 0 && <Button variant="ghost" size="sm" onClick={onAddTransaction}><Plus size={15} /> Add</Button>}</div>
          {recent.length ? <div className="transaction-list">{recent.map((item) => <TransactionRow key={item.id} transaction={item} currency={currency} accounts={accountMap} onClick={() => onEditTransaction(item)} />)}</div>
            : <EmptyState title="No transactions yet" body="Your newest income, expenses and transfers will show up here." action={snapshot.accounts.length > 0 && <Button variant="secondary" size="sm" onClick={onAddTransaction}><Plus size={15} /> Add transaction</Button>} />}
        </Card>
      </div>
    </div>
  );
}

export function TransactionRow({ transaction, accounts, currency, onClick, perspectiveAccountId }: {
  transaction: FinanceTransaction; accounts: Record<string, Account>; currency: string; onClick: () => void; perspectiveAccountId?: string;
}) {
  const isIncomingTransfer = transaction.kind === "transfer" && transaction.destinationAccountId === perspectiveAccountId;
  const positive = transaction.kind === "income" || isIncomingTransfer;
  const Icon = transaction.kind === "income" ? ArrowDownLeft : transaction.kind === "expense" ? ArrowUpRight : ArrowRight;
  const title = transaction.description || (transaction.kind === "transfer" ? "Transfer" : transaction.category) || "Transaction";
  const subtitle = transaction.kind === "transfer"
    ? `${accounts[transaction.accountId]?.name || "Unknown"} → ${accounts[transaction.destinationAccountId || ""]?.name || "Unknown"}`
    : `${transaction.category} · ${accounts[transaction.accountId]?.name || "Unknown account"}`;
  return (
    <button type="button" className="transaction-row" onClick={onClick}>
      <span className={`transaction-icon ${transaction.kind}`}><Icon size={16} /></span>
      <span className="transaction-copy"><strong>{title}</strong><span>{subtitle}</span></span>
      <span className="transaction-date">{formatDate(transaction.date)}</span>
      <strong className={`money transaction-amount ${positive ? "positive" : transaction.kind === "expense" || transaction.kind === "transfer" ? "negative" : ""}`}>
        {positive ? "+" : transaction.kind === "expense" || transaction.kind === "transfer" ? "−" : ""}{formatMoney(transaction.amount, currency).replace("-", "")}
      </strong>
      <ChevronRight className="row-chevron" size={16} />
    </button>
  );
}

export function AccountsView({ snapshot, filter, onFilter, onOpenAccount, onAddAccount }: {
  snapshot: Snapshot; filter?: AccountType; onFilter: (type?: AccountType) => void; onOpenAccount: (id: string) => void; onAddAccount: () => void;
}) {
  const balances = balancesByAccount(snapshot);
  const groups = (["liquid", "investment", "other"] as const).filter((type) => !filter || type === filter);
  return (
    <div className="page-stack">
      <div className="page-heading inline-heading"><div><p className="eyebrow">Assets</p><h1>Accounts</h1><p>Every balance starts with a value you provide—nothing here is invented.</p></div><Button onClick={onAddAccount}><Plus size={17} /> Add account</Button></div>
      <div className="filter-tabs" role="tablist" aria-label="Account type filter">
        <button className={!filter ? "active" : ""} onClick={() => onFilter()}>All</button>
        <button className={filter === "liquid" ? "active" : ""} onClick={() => onFilter("liquid")}>Liquid cash</button>
        <button className={filter === "investment" ? "active" : ""} onClick={() => onFilter("investment")}>Investments</button>
        <button className={filter === "other" ? "active" : ""} onClick={() => onFilter("other")}>Other assets</button>
      </div>
      {snapshot.accounts.length === 0 ? <Card><EmptyState icon={WalletCards} title="No accounts yet" body="Add the real accounts and assets you want to track. Your dashboard will update automatically." action={<Button onClick={onAddAccount}><Plus size={16} /> Add your first account</Button>} /></Card> : (
        <div className="account-groups">
          {groups.map((type) => {
            const accounts = snapshot.accounts.filter((item) => item.type === type);
            const Icon = typeIcons[type];
            if (!accounts.length && filter) return <Card key={type}><EmptyState icon={Icon} title={`No ${accountLabels[type].toLowerCase()} yet`} body={accountDescriptions[type]} action={<Button onClick={onAddAccount}><Plus size={16} /> Add account</Button>} /></Card>;
            if (!accounts.length) return null;
            return <section key={type} className="account-group"><div className="account-group-heading"><div className="type-icon"><Icon size={18} /></div><div><h2>{accountLabels[type]}</h2><p>{accountDescriptions[type]}</p></div><strong className="money">{formatMoney(accounts.reduce((sum, a) => sum + balances[a.id], 0), snapshot.settings.currency)}</strong></div><div className="account-grid">{accounts.map((account) => <button className="account-card" key={account.id} onClick={() => onOpenAccount(account.id)}><span className="account-card-top"><span className="mini-type">{accountLabels[account.type]}</span><ChevronRight size={17} /></span><span className="account-name">{account.name}</span><strong className="money account-balance">{formatMoney(balances[account.id], snapshot.settings.currency)}</strong><span className="opening">Opened at {formatMoney(account.openingBalance, snapshot.settings.currency)}</span></button>)}</div></section>;
          })}
        </div>
      )}
    </div>
  );
}

export function AccountDetailView({ snapshot, account, onBack, onEdit, onUpdateValue, onAddTransaction, onEditTransaction, onDeleteValuation }: {
  snapshot: Snapshot; account: Account; onBack: () => void; onEdit: () => void; onUpdateValue: () => void; onAddTransaction: () => void;
  onEditTransaction: (item: FinanceTransaction) => void; onDeleteValuation: (item: Valuation) => void;
}) {
  const balance = balancesByAccount(snapshot)[account.id];
  const activity = accountActivity(snapshot, account.id);
  const accounts = Object.fromEntries(snapshot.accounts.map((item) => [item.id, item]));
  return (
    <div className="page-stack">
      <button className="back-link" onClick={onBack}><ArrowLeft size={16} /> All accounts</button>
      <div className="account-hero"><div><span className="type-pill">{accountLabels[account.type]}</span><h1>{account.name}</h1><p>Current balance</p><strong className="money hero-balance">{formatMoney(balance, snapshot.settings.currency)}</strong></div><div className="hero-actions"><Button variant="secondary" onClick={onEdit}><Pencil size={16} /> Edit</Button>{account.type !== "liquid" && <Button variant="secondary" onClick={onUpdateValue}><RefreshCw size={16} /> Update value</Button>}<Button onClick={onAddTransaction}><Plus size={16} /> Add transaction</Button></div></div>
      <div className="detail-metrics"><Card><span>Opening balance</span><strong className="money">{formatMoney(account.openingBalance, snapshot.settings.currency)}</strong></Card><Card><span>Transactions</span><strong>{snapshot.transactions.filter((item) => item.accountId === account.id || item.destinationAccountId === account.id).length}</strong></Card><Card><span>Valuation updates</span><strong>{snapshot.valuations.filter((item) => item.accountId === account.id).length}</strong></Card></div>
      <Card className="panel"><div className="panel-header"><div><p className="eyebrow">Full ledger</p><h2>Account activity</h2></div></div>{activity.length ? <div className="transaction-list">{activity.map((event) => event.type === "transaction" ? <TransactionRow key={event.item.id} transaction={event.item} accounts={accounts} currency={snapshot.settings.currency} perspectiveAccountId={account.id} onClick={() => onEditTransaction(event.item)} /> : <button key={event.item.id} className="transaction-row" onClick={() => onDeleteValuation(event.item)}><span className="transaction-icon valuation"><TrendingUp size={16} /></span><span className="transaction-copy"><strong>{event.item.note || "Valuation update"}</strong><span>Value set manually</span></span><span className="transaction-date">{formatDate(event.item.date)}</span><strong className="money transaction-amount">{formatMoney(event.item.value, snapshot.settings.currency)}</strong><ChevronRight className="row-chevron" size={16} /></button>)}</div> : <EmptyState title="No activity yet" body="Transactions and manual value updates for this account will appear here." action={<Button variant="secondary" size="sm" onClick={onAddTransaction}><Plus size={15} /> Add transaction</Button>} />}</Card>
    </div>
  );
}

export function BackupView({ snapshot, pendingBackup, onExport, onChooseRestore, onConfirmRestore, onCancelRestore, currency, onCurrency }: {
  snapshot: Snapshot; pendingBackup: QianLaiBackup | null; onExport: () => void; onChooseRestore: () => void; onConfirmRestore: () => void; onCancelRestore: () => void; currency: string; onCurrency: (value: string) => void;
}) {
  return (
    <div className="page-stack settings-width">
      <div className="page-heading"><p className="eyebrow">Data & preferences</p><h1>Backup and settings</h1><p>Your live SQLite database stays in this repository. Backups contain everything needed to recover it.</p></div>
      <Card className="settings-card"><div className="settings-icon"><CircleDollarSign size={21} /></div><div className="settings-copy"><h2>Currency</h2><p>QianLai uses one currency throughout. Changing this updates display labels and does not convert amounts.</p></div><Select aria-label="Currency" value={currency} onChange={(e) => onCurrency(e.target.value)} className="currency-select"><option value="MYR">MYR — Malaysian Ringgit</option><option value="SGD">SGD — Singapore Dollar</option><option value="USD">USD — US Dollar</option><option value="CNY">CNY — Chinese Yuan</option><option value="EUR">EUR — Euro</option><option value="GBP">GBP — Pound Sterling</option></Select></Card>
      <div className="backup-grid"><Card className="backup-card"><div className="backup-icon"><Download size={22} /></div><h2>Export a backup</h2><p>Save all accounts, transactions, valuations, and settings in one versioned JSON file.</p><dl><div><dt>Accounts</dt><dd>{snapshot.accounts.length}</dd></div><div><dt>Transactions</dt><dd>{snapshot.transactions.length}</dd></div><div><dt>Valuations</dt><dd>{snapshot.valuations.length}</dd></div></dl><Button onClick={onExport}><Download size={16} /> Export complete backup</Button></Card><Card className="backup-card"><div className="backup-icon muted"><Upload size={22} /></div><h2>Restore a backup</h2><p>The file is fully validated before you are asked to replace your current data.</p><div className="safety-note"><ShieldCheck size={18} /><span>Invalid files cannot modify the live database.</span></div><Button variant="secondary" onClick={onChooseRestore}><Upload size={16} /> Choose backup file</Button></Card></div>
      <Card className="data-location"><Landmark size={19} /><div><strong>Live data location</strong><code>data/qianlai.db</code><p>The folder is created on first desktop launch and excluded from Git.</p></div></Card>
      <Dialog open={!!pendingBackup} onOpenChange={(open) => !open && onCancelRestore()} title="Replace all current data?" description="This action cannot be undone unless you already have a backup." width="sm" footer={<><Button variant="secondary" onClick={onCancelRestore}>Cancel</Button><Button variant="danger" onClick={onConfirmRestore}>Replace and restore</Button></>}>
        {pendingBackup && <div className="restore-summary"><div className="confirm-icon"><RefreshCw size={22} /></div><p>This validated backup contains <strong>{pendingBackup.data.accounts.length} accounts</strong> and <strong>{pendingBackup.data.transactions.length} transactions</strong>. Your current database will be replaced. Export it first if you may need it later.</p></div>}
      </Dialog>
    </div>
  );
}
