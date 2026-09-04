import { useCallback, useEffect, useState } from "react";
import { ArchiveRestore, LayoutDashboard, Plus, ReceiptText, Settings2, WalletCards, X } from "lucide-react";
import { createBackup, parseBackup } from "./data/backup";
import { getStore, readBackupFile, writeBackupFile } from "./data/store";
import type { Account, AccountInput, AccountType, DataStore, FinanceTransaction, QianLaiBackup, Snapshot, TransactionInput, Valuation, ValuationInput } from "./data/types";
import { currentMonth, errorMessage } from "./lib/utils";
import { AccountDialog, TransactionDialog, ValuationDialog } from "./components/forms";
import { AccountDetailView, AccountsView, BackupView, DashboardView } from "./components/views";
import { Button, Dialog, Spinner } from "./components/ui";

type View = { name: "dashboard" } | { name: "accounts"; filter?: AccountType } | { name: "account"; id: string } | { name: "backup" };
type Toast = { id: number; message: string; type: "success" | "error" };

const emptySnapshot: Snapshot = { accounts: [], transactions: [], valuations: [], settings: { currency: "MYR", lastAccountId: null } };

export default function App() {
  const [store, setStore] = useState<DataStore | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot>(emptySnapshot);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [fatalError, setFatalError] = useState("");
  const [view, setView] = useState<View>({ name: "dashboard" });
  const [month, setMonth] = useState(currentMonth());
  const [accountDialog, setAccountDialog] = useState<{ open: boolean; account: Account | null }>({ open: false, account: null });
  const [transactionDialog, setTransactionDialog] = useState<{ open: boolean; transaction: FinanceTransaction | null; accountId?: string }>({ open: false, transaction: null });
  const [valuationAccount, setValuationAccount] = useState<Account | null>(null);
  const [valuationToDelete, setValuationToDelete] = useState<Valuation | null>(null);
  const [pendingBackup, setPendingBackup] = useState<QianLaiBackup | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const notify = useCallback((message: string, type: Toast["type"] = "success") => {
    const id = Date.now() + Math.random();
    setToasts((items) => [...items, { id, message, type }]);
    window.setTimeout(() => setToasts((items) => items.filter((item) => item.id !== id)), 3600);
  }, []);

  const refresh = useCallback(async (activeStore = store) => {
    if (!activeStore) return;
    setSnapshot(await activeStore.getSnapshot());
  }, [store]);

  useEffect(() => {
    let mounted = true;
    getStore().then(async (dataStore) => {
      if (!mounted) return;
      setStore(dataStore);
      setSnapshot(await dataStore.getSnapshot());
      setStatus("ready");
    }).catch((error) => {
      if (!mounted) return;
      setFatalError(error instanceof Error ? error.message : String(error));
      setStatus("error");
    });
    return () => { mounted = false; };
  }, []);

  async function saveAccount(input: AccountInput) {
    if (!store) return;
    if (accountDialog.account) await store.updateAccount(accountDialog.account.id, input);
    else await store.createAccount(input);
    await refresh(); notify(accountDialog.account ? "Account updated." : "Account added.");
  }
  async function saveTransaction(input: TransactionInput) {
    if (!store) return;
    if (transactionDialog.transaction) await store.updateTransaction(transactionDialog.transaction.id, input);
    else await store.createTransaction(input);
    await refresh(); notify(transactionDialog.transaction ? "Transaction updated." : "Transaction saved.");
  }
  async function deleteTransaction() {
    if (!store || !transactionDialog.transaction) return;
    await store.deleteTransaction(transactionDialog.transaction.id); await refresh(); notify("Transaction deleted.");
  }
  async function saveValuation(input: ValuationInput) {
    if (!store) return;
    await store.createValuation(input); await refresh(); notify("Asset value updated.");
  }
  async function deleteValuation() {
    if (!store || !valuationToDelete) return;
    await store.deleteValuation(valuationToDelete.id); setValuationToDelete(null); await refresh(); notify("Valuation update deleted.");
  }
  async function exportBackup() {
    try {
      const filename = `qianlai-backup-${new Date().toISOString().slice(0, 10)}.json`;
      if (await writeBackupFile(filename, JSON.stringify(createBackup(snapshot), null, 2))) notify("Complete backup exported.");
    } catch (error) { notify(errorMessage(error, "Backup export failed."), "error"); }
  }
  async function chooseRestore() {
    try {
      const content = await readBackupFile();
      if (content) setPendingBackup(parseBackup(content));
    } catch (error) { notify(errorMessage(error, "Could not read this backup."), "error"); }
  }
  async function restoreBackup() {
    if (!store || !pendingBackup) return;
    try { await store.restore(pendingBackup); await refresh(); setPendingBackup(null); setView({ name: "dashboard" }); notify("Backup restored successfully."); }
    catch (error) { notify(errorMessage(error, "Restore failed. Your existing data was kept."), "error"); }
  }
  async function updateCurrency(currency: string) {
    if (!store) return;
    try { await store.updateSettings({ currency }); await refresh(); notify(`Currency changed to ${currency}.`); }
    catch (error) { notify(errorMessage(error, "Could not update currency."), "error"); }
  }

  if (status === "loading") return <div className="app-state"><div className="brand-mark large"><span>Q</span></div><Spinner label="Opening QianLai" /><p>Opening your private ledger…</p></div>;
  if (status === "error") return <div className="app-state error-state"><div className="brand-mark large"><span>Q</span></div><h1>QianLai couldn’t open</h1><p>{fatalError}</p><Button onClick={() => window.location.reload()}>Try again</Button></div>;

  const detailAccount = view.name === "account" ? snapshot.accounts.find((item) => item.id === view.id) : null;
  const openAddTransaction = (accountId?: string) => setTransactionDialog({ open: true, transaction: null, accountId });

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark"><span>Q</span></div><div><strong>QianLai</strong><span>Personal finance</span></div></div>
        <nav aria-label="Main navigation">
          <button className={view.name === "dashboard" ? "active" : ""} onClick={() => setView({ name: "dashboard" })}><LayoutDashboard size={19} /><span>Overview</span></button>
          <button className={view.name === "accounts" || view.name === "account" ? "active" : ""} onClick={() => setView({ name: "accounts" })}><WalletCards size={19} /><span>Accounts</span></button>
          <button className={view.name === "backup" ? "active" : ""} onClick={() => setView({ name: "backup" })}><ArchiveRestore size={19} /><span>Backup</span></button>
        </nav>
        <div className="sidebar-bottom"><div className="private-note"><span className="status-dot" /><div><strong>Local only</strong><span>Stored on this laptop</span></div></div><Button className="add-transaction" onClick={() => openAddTransaction()} disabled={!snapshot.accounts.length}><Plus size={18} /><span>Add transaction</span></Button></div>
      </aside>
      <main className="main-content">
        <header className="mobile-header"><div className="brand"><div className="brand-mark"><span>Q</span></div><strong>QianLai</strong></div><Button size="sm" onClick={() => openAddTransaction()} disabled={!snapshot.accounts.length}><Plus size={16} /> Add</Button></header>
        {view.name === "dashboard" && <DashboardView snapshot={snapshot} month={month} onMonthChange={setMonth} onNavigateAccounts={(filter) => setView({ name: "accounts", filter })} onOpenAccount={(id) => setView({ name: "account", id })} onEditTransaction={(transaction) => setTransactionDialog({ open: true, transaction })} onAddAccount={() => setAccountDialog({ open: true, account: null })} onAddTransaction={() => openAddTransaction()} />}
        {view.name === "accounts" && <AccountsView snapshot={snapshot} filter={view.filter} onFilter={(filter) => setView({ name: "accounts", filter })} onOpenAccount={(id) => setView({ name: "account", id })} onAddAccount={() => setAccountDialog({ open: true, account: null })} />}
        {view.name === "account" && detailAccount && <AccountDetailView snapshot={snapshot} account={detailAccount} onBack={() => setView({ name: "accounts" })} onEdit={() => setAccountDialog({ open: true, account: detailAccount })} onUpdateValue={() => setValuationAccount(detailAccount)} onAddTransaction={() => openAddTransaction(detailAccount.id)} onEditTransaction={(transaction) => setTransactionDialog({ open: true, transaction, accountId: detailAccount.id })} onDeleteValuation={setValuationToDelete} />}
        {view.name === "backup" && <BackupView snapshot={snapshot} pendingBackup={pendingBackup} onExport={exportBackup} onChooseRestore={chooseRestore} onConfirmRestore={restoreBackup} onCancelRestore={() => setPendingBackup(null)} currency={snapshot.settings.currency} onCurrency={updateCurrency} />}
      </main>

      <nav className="mobile-nav" aria-label="Mobile navigation"><button className={view.name === "dashboard" ? "active" : ""} onClick={() => setView({ name: "dashboard" })}><LayoutDashboard size={19} /><span>Overview</span></button><button className={view.name === "accounts" || view.name === "account" ? "active" : ""} onClick={() => setView({ name: "accounts" })}><WalletCards size={19} /><span>Accounts</span></button><button className={view.name === "backup" ? "active" : ""} onClick={() => setView({ name: "backup" })}><Settings2 size={19} /><span>Settings</span></button></nav>
      <AccountDialog open={accountDialog.open} onOpenChange={(open) => setAccountDialog((value) => ({ ...value, open }))} currency={snapshot.settings.currency} account={accountDialog.account} onSubmit={saveAccount} />
      <TransactionDialog open={transactionDialog.open} onOpenChange={(open) => setTransactionDialog((value) => ({ ...value, open }))} snapshot={snapshot} transaction={transactionDialog.transaction} initialAccountId={transactionDialog.accountId} onSubmit={saveTransaction} onDelete={transactionDialog.transaction ? deleteTransaction : undefined} />
      <ValuationDialog open={!!valuationAccount} onOpenChange={(open) => !open && setValuationAccount(null)} account={valuationAccount} currency={snapshot.settings.currency} onSubmit={saveValuation} />
      <Dialog open={!!valuationToDelete} onOpenChange={(open) => !open && setValuationToDelete(null)} title="Delete this valuation?" description="The account balance will be recalculated from its previous activity." width="sm" footer={<><Button variant="secondary" onClick={() => setValuationToDelete(null)}>Cancel</Button><Button variant="danger" onClick={deleteValuation}>Delete valuation</Button></>}>
        <div className="restore-summary"><div className="confirm-icon"><ReceiptText size={22} /></div><p>This value update will be permanently removed. Transactions and earlier valuations will remain unchanged.</p></div>
      </Dialog>
      <div className="toast-region" aria-live="polite">{toasts.map((toast) => <div key={toast.id} className={`toast ${toast.type}`}><span>{toast.message}</span><button aria-label="Dismiss notification" onClick={() => setToasts((items) => items.filter((item) => item.id !== toast.id))}><X size={15} /></button></div>)}</div>
    </div>
  );
}
