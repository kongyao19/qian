import { useCallback, useEffect, useLayoutEffect, useState, type FormEvent } from "react";
import { AlertCircle, Copy, CreditCard, Eye, EyeOff, HandCoins, LayoutDashboard, List, Minus, Plus, ReceiptText, Settings2, Square, Landmark, X } from "lucide-react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { changePassword, initializeAppLock, setupPassword, unlockApp } from "./data/auth";
import { createBackup, parseBackup } from "./data/backup";
import { getStore, readBackupFile, writeBackupFile } from "./data/store";
import { analyzeTng } from "./data/tng";
import type { Account, AccountInput, AccountType, Category, CategoryKind, CurrencyDefinition, DataStore, FinanceTransaction, QianBackup, Snapshot, TngCheckpoint, TngCheckpointInput, TngSetupInput, TransactionInput, TransactionKind, Valuation, ValuationInput } from "./data/types";
import { defaultCurrencies } from "./data/currency";
import { currentMonth, errorMessage } from "./lib/utils";
import { AccountDialog, TngCheckpointDialog, TngSetupDialog, TransactionDialog, ValuationDialog } from "./components/forms";
import { AccountDetailView, AccountsView, BackupView, DashboardView, TngCardView, TransactionDetailDialog, TransactionsView } from "./components/views";
import { Button, Dialog, Field, Input, Spinner } from "./components/ui";
import { BrandMark, CoinIcon, ProsperityWatermark, YuanbaoIcon } from "./components/prosperity";

type View = { name: "dashboard" } | { name: "accounts"; filter?: AccountType } | { name: "account"; id: string } | { name: "income" | "expenses" | "transactions"; month?: string; category?: string } | { name: "tng" } | { name: "backup" };
type Toast = { id: number; message: string; type: "success" | "error" };

const emptySnapshot: Snapshot = { currencies: defaultCurrencies(), accounts: [], transactions: [], expenseCollections: [], valuations: [], categories: [], tngCards: [], tngCheckpoints: [], settings: { currency: "MYR", lastAccountId: null } };

function WindowTitleBar({ access = false }: { access?: boolean }) {
  const runningInTauri = isTauri();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!runningInTauri) return;
    const appWindow = getCurrentWindow();
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const syncMaximized = () => void appWindow.isMaximized().then((value) => { if (!disposed) setMaximized(value); });
    syncMaximized();
    void appWindow.onResized(syncMaximized).then((stop) => { if (disposed) stop(); else unlisten = stop; });
    return () => { disposed = true; unlisten?.(); };
  }, [runningInTauri]);

  if (!runningInTauri) return null;
  const appWindow = getCurrentWindow();
  const toggleMaximize = async () => {
    await appWindow.toggleMaximize();
    setMaximized(await appWindow.isMaximized());
  };
  return (
    <div className={`window-titlebar${access ? " window-titlebar-access" : ""}`}>
      <div className="window-drag-region" data-tauri-drag-region aria-hidden="true" />
      <div className="window-controls">
        <button type="button" onClick={() => void appWindow.minimize()} aria-label="Minimize window" title="Minimize"><Minus size={14} /></button>
        <button type="button" onClick={() => void toggleMaximize()} aria-label={maximized ? "Restore window" : "Maximize window"} title={maximized ? "Restore" : "Maximize"}>{maximized ? <Copy className="restore-icon" size={13} /> : <Square size={12} />}</button>
        <button type="button" className="window-close" onClick={() => void appWindow.close()} aria-label="Close window" title="Close"><X size={15} /></button>
      </div>
    </div>
  );
}

export default function App() {
  const [store, setStore] = useState<DataStore | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot>(emptySnapshot);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [access, setAccess] = useState<"checking" | "setup" | "locked" | "unlocked">("checking");
  const [fatalError, setFatalError] = useState("");
  const [view, setView] = useState<View>({ name: "dashboard" });
  const [month, setMonth] = useState(currentMonth());
  const [accountDialog, setAccountDialog] = useState<{ open: boolean; account: Account | null; defaultType: AccountType }>({ open: false, account: null, defaultType: "liquid" });
  const [transactionDialog, setTransactionDialog] = useState<{ open: boolean; transaction: FinanceTransaction | null; accountId?: string; destinationId?: string; kind?: TransactionKind; fixedKind?: TransactionKind; fixedAccountId?: string; fixedDestinationId?: string; mode?: "standard" | "investment"; tngTiming?: boolean }>({ open: false, transaction: null });
  const [valuationAccount, setValuationAccount] = useState<Account | null>(null);
  const [valuationToDelete, setValuationToDelete] = useState<Valuation | null>(null);
  const [pendingBackup, setPendingBackup] = useState<QianBackup | null>(null);
  const [tngSetupOpen, setTngSetupOpen] = useState(false);
  const [selectedTngCardId, setSelectedTngCardId] = useState<string | null>(null);
  const [tngCheckpoint, setTngCheckpoint] = useState<{ open: boolean; checkpoint: TngCheckpoint | null }>({ open: false, checkpoint: null });
  const [checkpointToDelete, setCheckpointToDelete] = useState<TngCheckpoint | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [selectedTransaction, setSelectedTransaction] = useState<FinanceTransaction | null>(null);

  useLayoutEffect(() => {
    document.scrollingElement?.scrollTo({ top: 0, left: 0 });
    document.querySelector<HTMLElement>(".main-content")?.scrollTo({ top: 0, left: 0 });
  }, [view]);

  const notify = useCallback((message: string, type: Toast["type"] = "success") => {
    const id = Date.now() + Math.random();
    setToasts((items) => [...items, { id, message, type }]);
    window.setTimeout(() => setToasts((items) => items.filter((item) => item.id !== id)), 3600);
  }, []);

  const refresh = useCallback(async (activeStore = store) => {
    if (!activeStore) return;
    setSnapshot(await activeStore.getSnapshot());
  }, [store]);

  const openStore = useCallback(() => {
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

  useEffect(() => {
    let active = true;
    initializeAppLock().then((configured) => { if (active) setAccess(configured ? "locked" : "setup"); })
      .catch((error) => { if (active) { setFatalError(error instanceof Error ? error.message : String(error)); setStatus("error"); } });
    return () => { active = false; };
  }, []);

  function accessGranted() { setAccess("unlocked"); openStore(); }

  async function saveAccount(input: AccountInput) {
    if (!store) return;
    if (accountDialog.account) await store.updateAccount(accountDialog.account.id, input);
    else await store.createAccount(input);
    await refresh(); notify(accountDialog.account ? "Account updated." : "Account added.");
  }
  async function createCurrency(input: Pick<CurrencyDefinition, "code" | "name" | "symbol">) {
    if (!store) throw new Error("Data store is not ready.");
    const currency = await store.createCurrency(input); await refresh(); notify("Currency added."); return currency;
  }
  async function deleteAccount() {
    if (!store || !accountDialog.account) return;
    const accountId = accountDialog.account.id;
    await store.deleteAccount(accountId);
    if (view.name === "account" && view.id === accountId) setView({ name: "accounts" });
    await refresh(); notify("Account removed. Transfers were preserved; its income and expenses were deleted.");
  }
  async function archiveCurrency(code: string, archived: boolean) { if (!store) return; await store.setCurrencyArchived(code, archived); await refresh(); notify(archived ? "Currency archived." : "Currency restored."); }
  async function deleteCurrency(code: string) { if (!store) return; await store.deleteCurrency(code); await refresh(); notify("Currency removed."); }
  async function saveTransaction(input: TransactionInput) {
    if (!store) return;
    if (transactionDialog.transaction) await store.updateTransaction(transactionDialog.transaction.id, input);
    else await store.createTransaction(input);
    const next = await store.getSnapshot(); setSnapshot(next);
    const tngNeedsAttention = analyzeTng(next).some((item) => item.status !== "reconciled");
    notify(tngNeedsAttention ? "Transaction saved. A TNG interval now needs correction." : transactionDialog.transaction ? "Transaction updated." : "Transaction saved.", tngNeedsAttention ? "error" : "success");
  }
  async function createCategory(name: string, kind: CategoryKind): Promise<Category> {
    if (!store) throw new Error("Data store is not ready.");
    const category = await store.createCategory({ name, kind }); await refresh(); notify("Category created."); return category;
  }
  async function renameCategory(id: string, name: string, kind: CategoryKind) { if (!store) return; await store.updateCategory(id, { name, kind }); await refresh(); notify("Category renamed."); }
  async function archiveCategory(id: string, archived: boolean) { if (!store) return; await store.setCategoryArchived(id, archived); await refresh(); notify(archived ? "Category archived." : "Category restored."); }
  async function removeCategory(id: string) { if (!store) return; await store.deleteCategory(id); await refresh(); notify("Category removed."); }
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
  async function configureTng(input: TngSetupInput) {
    if (!store) return; await store.configureTng(input);
    const next = await store.getSnapshot(); setSnapshot(next); setSelectedTngCardId(next.tngCards.at(-1)?.id || null);
    notify("TNG Card baseline saved.");
  }
  async function saveTngCheckpoint(input: TngCheckpointInput) {
    if (!store) return;
    if (tngCheckpoint.checkpoint) await store.updateTngCheckpoint(tngCheckpoint.checkpoint.id, input);
    else {
      const cardId = snapshot.tngCards.some((item) => item.id === selectedTngCardId) ? selectedTngCardId : snapshot.tngCards[0]?.id;
      if (!cardId) throw new Error("Choose a TNG card.");
      await store.createTngCheckpoint(cardId, input);
    }
    const next = await store.getSnapshot(); setSnapshot(next);
    const needsAttention = analyzeTng(next).some((item) => item.status !== "reconciled");
    notify(needsAttention ? "Checkpoint saved. An interval needs correction." : tngCheckpoint.checkpoint ? "Balance checkpoint corrected." : "Balance checkpoint saved.", needsAttention ? "error" : "success");
  }
  async function deleteTngCheckpoint() {
    if (!store || !checkpointToDelete) return;
    await store.deleteTngCheckpoint(checkpointToDelete.id); setCheckpointToDelete(null);
    const next = await store.getSnapshot(); setSnapshot(next);
    const needsAttention = analyzeTng(next).some((item) => item.status !== "reconciled");
    notify(needsAttention ? "Checkpoint deleted. The joined interval needs correction." : "Balance checkpoint deleted and intervals recalculated.", needsAttention ? "error" : "success");
  }
  async function exportBackup() {
    try {
      const filename = `qian-backup-${new Date().toISOString().slice(0, 10)}.json`;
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
  if (access !== "unlocked" && status !== "error") return <><WindowTitleBar access /><AccessGate mode={access} onReady={accessGranted} /></>;
  if (status === "loading") return <><WindowTitleBar /><div className="app-state"><BrandMark large /><Spinner label="Opening Qian" /><p>Opening your private ledger…</p></div></>;
  if (status === "error") return <><WindowTitleBar /><div className="app-state error-state"><BrandMark large /><h1>Qian couldn’t open</h1><p>{fatalError}</p><Button onClick={() => window.location.reload()}>Try again</Button></div></>;

  const detailAccount = view.name === "account" ? snapshot.accounts.find((item) => item.id === view.id) : null;
  const openAddTransaction = (accountId?: string, kind?: TransactionKind, destinationId?: string) => {
    const mode = accountId && snapshot.accounts.find((item) => item.id === accountId)?.type === "investment" ? "investment" : "standard";
    const tngTiming = !!accountId && snapshot.tngCards.some((card) => card.accountId === accountId);
    setTransactionDialog({ open: true, transaction: null, accountId, kind, destinationId, mode, tngTiming });
  };
  const openAccountDialog = (defaultType: AccountType = "liquid") => setAccountDialog({ open: true, account: null, defaultType });
  const editTransaction = (transaction: FinanceTransaction) => {
    if (transaction.systemManaged) { notify("Family usage is managed from its TNG balance checkpoint.", "error"); return; }
    const source = snapshot.accounts.find((item) => item.id === transaction.accountId);
    const destination = snapshot.accounts.find((item) => item.id === transaction.destinationAccountId);
    const isInvestmentMovement = transaction.kind === "transfer" && [source, destination].filter((item) => item?.type === "investment").length === 1;
    const tngIds = new Set(snapshot.tngCards.map((card) => card.accountId));
    const tngTiming = tngIds.has(transaction.accountId) || (!!transaction.destinationAccountId && tngIds.has(transaction.destinationAccountId));
    setTransactionDialog({ open: true, transaction, mode: isInvestmentMovement ? "investment" : "standard", tngTiming });
  };

  return (
    <div className={`app-shell${isTauri() ? " has-custom-titlebar" : ""}`}>
      <WindowTitleBar />
      <aside className="sidebar">
        <div className="brand">
          <BrandMark />
          <div>
            <strong>Qian</strong>
            <span className="brand-subtitle">招财进宝</span>
          </div>
        </div>
        <nav aria-label="Main navigation">
          <button className={view.name === "dashboard" ? "active" : ""} onClick={() => setView({ name: "dashboard" })}><LayoutDashboard size={19} /><span>Overview</span></button>
          <button className={view.name === "accounts" || view.name === "account" ? "active" : ""} onClick={() => setView({ name: "accounts" })}><Landmark size={19} /><span>Accounts</span></button>
          <button className={view.name === "income" ? "active" : ""} onClick={() => setView({ name: "income" })}><HandCoins size={19} /><span>Income</span></button>
          <button className={view.name === "expenses" ? "active" : ""} onClick={() => setView({ name: "expenses" })}><ReceiptText size={19} strokeWidth={1.9} /><span>Expenses</span></button>
          <button className={view.name === "transactions" ? "active" : ""} onClick={() => setView({ name: "transactions" })}><List size={19} /><span>Transactions</span></button>
          <button className={view.name === "tng" ? "active" : ""} onClick={() => setView({ name: "tng" })}><CreditCard size={19} /><span>TNG Card</span></button>
          <button className={view.name === "backup" ? "active" : ""} onClick={() => setView({ name: "backup" })}><Settings2 size={19} /><span>Settings</span></button>
        </nav>
        <div className="sidebar-bottom">
          <div className="private-note">
            <span className="status-dot pulse-gold" />
            <div>
              <strong>Local Vault</strong>
              <span>Private &amp; Offline</span>
            </div>
          </div>
          <Button className="add-transaction shadow-gold" onClick={() => openAddTransaction()} disabled={!snapshot.accounts.some((account) => !account.deletedAt)}>
            <Plus size={18} />
            <span>Add transaction</span>
          </Button>
        </div>
      </aside>
      <main className="main-content relative overflow-hidden">
        <ProsperityWatermark />
        <header className="mobile-header">
          <div className="brand">
            <BrandMark />
            <div className="flex items-center gap-1.5">
              <strong>Qian</strong>
              <small className="text-gold-600 font-black tracking-wider text-[11px]">招财进宝</small>
            </div>
          </div>
          <Button size="sm" onClick={() => openAddTransaction()} disabled={!snapshot.accounts.some((account) => !account.deletedAt)}><Plus size={16} /> Add</Button>
        </header>
        <header className="desktop-header">
          <strong className="desktop-header-title">财源广进 · 日进斗金</strong>
          <div className="header-meta">
            <span className="header-local"><span className="status-dot pulse-gold" /> Private &amp; offline ledger</span>
          </div>
        </header>
        {view.name === "dashboard" && <DashboardView snapshot={snapshot} month={month} onMonthChange={setMonth} onNavigateAccounts={(filter) => setView({ name: "accounts", filter })} onNavigateTransactions={(kind, selectedMonth, category) => setView({ name: kind === "income" ? "income" : "expenses", month: selectedMonth, category })} onNavigateAllTransactions={() => setView({ name: "transactions" })} onOpenAccount={(id) => setView({ name: "account", id })} onEditTransaction={setSelectedTransaction} onAddAccount={() => openAccountDialog("liquid")} onAddTransaction={() => openAddTransaction()} onCreateCategory={createCategory} onRenameCategory={renameCategory} onArchiveCategory={archiveCategory} onDeleteCategory={removeCategory} />}
        {view.name === "accounts" && <AccountsView snapshot={snapshot} filter={view.filter} onFilter={(filter) => setView({ name: "accounts", filter })} onOpenAccount={(id) => setView({ name: "account", id })} onOpenTngCard={(cardId) => { setSelectedTngCardId(cardId); setView({ name: "tng" }); }} onEditAccount={(account) => setAccountDialog({ open: true, account, defaultType: account.type })} onAddAccount={(type) => openAccountDialog(type || "liquid")} onArchiveCurrency={archiveCurrency} onDeleteCurrency={deleteCurrency} />}
        {view.name === "account" && detailAccount && <AccountDetailView snapshot={snapshot} account={detailAccount} onBack={() => setView({ name: "accounts" })} onEdit={() => setAccountDialog({ open: true, account: detailAccount, defaultType: detailAccount.type })} onUpdateValue={() => setValuationAccount(detailAccount)} onAddTransaction={() => openAddTransaction(detailAccount.id)} onEditTransaction={setSelectedTransaction} onDeleteValuation={setValuationToDelete} />}
        {(view.name === "income" || view.name === "expenses" || view.name === "transactions") && <TransactionsView snapshot={snapshot} mode={view.name === "income" ? "income" : view.name === "expenses" ? "expense" : "all"} initialMonth={view.month} initialCategory={view.category} onOpenTransaction={setSelectedTransaction} onAddTransaction={() => openAddTransaction(undefined, view.name === "income" ? "income" : view.name === "expenses" ? "expense" : undefined)} />}
        {view.name === "tng" && <TngCardView snapshot={snapshot} selectedCardId={selectedTngCardId} onSelectCard={setSelectedTngCardId} month={month} onMonthChange={setMonth} onSetup={() => setTngSetupOpen(true)} onUpdateBalance={() => setTngCheckpoint({ open: true, checkpoint: null })} onReload={() => { const card = snapshot.tngCards.find((item) => item.id === selectedTngCardId) || snapshot.tngCards[0]; const accountId = card?.accountId; setTransactionDialog({ open: true, transaction: null, destinationId: accountId, kind: "transfer", fixedKind: "transfer", fixedDestinationId: accountId, mode: "standard", tngTiming: true }); }} onAddExpense={() => { const card = snapshot.tngCards.find((item) => item.id === selectedTngCardId) || snapshot.tngCards[0]; const accountId = card?.accountId; setTransactionDialog({ open: true, transaction: null, accountId, kind: "expense", fixedKind: "expense", fixedAccountId: accountId, mode: "standard", tngTiming: true }); }} onEditTransaction={editTransaction} onOpenTransaction={setSelectedTransaction} onEditCheckpoint={(checkpoint) => { setSelectedTngCardId(checkpoint.cardId); setTngCheckpoint({ open: true, checkpoint }); }} onDeleteCheckpoint={setCheckpointToDelete} />}
        {view.name === "backup" && <BackupView snapshot={snapshot} pendingBackup={pendingBackup} onExport={exportBackup} onChooseRestore={chooseRestore} onConfirmRestore={restoreBackup} onCancelRestore={() => setPendingBackup(null)} onChangePassword={() => setChangePasswordOpen(true)} />}
      </main>

      <nav className="mobile-nav" aria-label="Mobile navigation"><button className={view.name === "dashboard" ? "active" : ""} onClick={() => setView({ name: "dashboard" })}><LayoutDashboard size={19} /><span>Overview</span></button><button className={view.name === "accounts" || view.name === "account" ? "active" : ""} onClick={() => setView({ name: "accounts" })}><Landmark size={19} /><span>Accounts</span></button><button className={["income", "expenses", "transactions"].includes(view.name) ? "active" : ""} onClick={() => setView({ name: "transactions" })}><List size={19} /><span>Transactions</span></button><button className={view.name === "tng" ? "active" : ""} onClick={() => setView({ name: "tng" })}><CreditCard size={19} /><span>TNG</span></button><button className={view.name === "backup" ? "active" : ""} onClick={() => setView({ name: "backup" })}><Settings2 size={19} /><span>Settings</span></button></nav>
      <AccountDialog open={accountDialog.open} onOpenChange={(open) => setAccountDialog((value) => ({ ...value, open }))} currencies={snapshot.currencies} account={accountDialog.account} defaultType={accountDialog.defaultType} currencyLocked={!!accountDialog.account && (accountDialog.account.openingBalance !== 0 || snapshot.transactions.some((item) => item.accountId === accountDialog.account?.id || item.destinationAccountId === accountDialog.account?.id))} tngManaged={!!accountDialog.account && snapshot.tngCards.some((card) => card.accountId === accountDialog.account?.id)} onSubmit={saveAccount} onDelete={accountDialog.account ? deleteAccount : undefined} onCreateCurrency={createCurrency} />
      <TransactionDialog open={transactionDialog.open} onOpenChange={(open) => setTransactionDialog((value) => ({ ...value, open }))} snapshot={snapshot} transaction={transactionDialog.transaction} initialKind={transactionDialog.kind} initialAccountId={transactionDialog.accountId} initialDestinationId={transactionDialog.destinationId} fixedKind={transactionDialog.fixedKind} fixedAccountId={transactionDialog.fixedAccountId} fixedDestinationId={transactionDialog.fixedDestinationId} mode={transactionDialog.mode} tngTiming={transactionDialog.tngTiming} onSubmit={saveTransaction} onDelete={transactionDialog.transaction ? deleteTransaction : undefined} onCreateCategory={createCategory} />
      <ValuationDialog open={!!valuationAccount} onOpenChange={(open) => !open && setValuationAccount(null)} account={valuationAccount} currency={valuationAccount?.currencyCode || snapshot.settings.currency} onSubmit={saveValuation} />
      <TngSetupDialog open={tngSetupOpen} onOpenChange={setTngSetupOpen} snapshot={snapshot} onSubmit={configureTng} />
      <TngCheckpointDialog open={tngCheckpoint.open} onOpenChange={(open) => setTngCheckpoint((value) => ({ ...value, open }))} currency={snapshot.settings.currency} checkpoint={tngCheckpoint.checkpoint} onSubmit={saveTngCheckpoint} />
      <ChangePasswordDialog open={changePasswordOpen} onOpenChange={setChangePasswordOpen} onChanged={() => notify("Password changed.")} />
      <TransactionDetailDialog open={!!selectedTransaction} onOpenChange={(open) => !open && setSelectedTransaction(null)} transaction={selectedTransaction} snapshot={snapshot} onEdit={(item) => { setSelectedTransaction(null); editTransaction(item); }} onOpenTng={(cardId) => { setSelectedTransaction(null); setSelectedTngCardId(cardId); setView({ name: "tng" }); }} />
      <Dialog open={!!valuationToDelete} onOpenChange={(open) => !open && setValuationToDelete(null)} title="Delete this valuation?" description="The account balance will be recalculated from its previous activity." width="sm" footer={<><Button variant="secondary" onClick={() => setValuationToDelete(null)}>Cancel</Button><Button variant="danger" onClick={deleteValuation}>Delete valuation</Button></>}>
        <div className="restore-summary"><div className="confirm-icon"><ReceiptText size={22} /></div><p>This value update will be permanently removed. Transactions and earlier valuations will remain unchanged.</p></div>
      </Dialog>
      <Dialog open={!!checkpointToDelete} onOpenChange={(open) => !open && setCheckpointToDelete(null)} title="Delete this balance checkpoint?" description="Affected intervals will be recalculated from the remaining checkpoints." width="sm" footer={<><Button variant="secondary" onClick={() => setCheckpointToDelete(null)}>Cancel</Button><Button variant="danger" onClick={deleteTngCheckpoint}>Delete and recalculate</Button></>}>
        <div className="restore-summary"><div className="confirm-icon"><CreditCard size={22} /></div><p>The linked generated family expense will be updated or removed. Recorded reloads and personal transactions remain unchanged.</p></div>
      </Dialog>
      <div className="toast-region" aria-live="polite">{toasts.map((toast) => <div key={toast.id} className={`toast ${toast.type}`}><span>{toast.message}</span><button aria-label="Dismiss notification" onClick={() => setToasts((items) => items.filter((item) => item.id !== toast.id))}><X size={15} /></button></div>)}</div>
    </div>
  );
}

function AccessGate({ mode, onReady }: { mode: "checking" | "setup" | "locked"; onReady: () => void }) {
  const [password, setPassword] = useState(""); const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false); const [error, setError] = useState(""); const [working, setWorking] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); if (mode === "checking") return;
    if (mode === "setup" && password !== confirm) return setError("Passwords do not match.");
    setWorking(true); setError("");
    try { if (mode === "setup") await setupPassword(password); else await unlockApp(password); setPassword(""); setConfirm(""); onReady(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); setPassword(""); }
    finally { setWorking(false); }
  }
  if (mode === "checking") return <div className="access-shell"><main className="access-loading"><Spinner label="Checking app lock" /><p>Opening Qian…</p></main></div>;
  return <div className="access-shell">
    <div className="access-art" aria-hidden="true">
      <span className="bg-char-cai">財</span>
      <span className="bg-char-fu">福</span>
      <b className="banner-top">兴旺发 · 招财进宝</b>
      <b className="banner-side">财神赐福 · 富贵吉祥</b>
      <b className="banner-bot">日进斗金 · 金玉满堂</b>
      <div className="art-item item-yb-1"><YuanbaoIcon size={96} /></div>
      <div className="art-item item-yb-2"><YuanbaoIcon size={76} /></div>
      <div className="art-item item-yb-3"><YuanbaoIcon size={56} /></div>
      <div className="art-item item-yb-4"><YuanbaoIcon size={64} /></div>
      <div className="art-item item-coin-1"><CoinIcon size={74} /></div>
      <div className="art-item item-coin-2"><CoinIcon size={54} /></div>
      <div className="art-item item-coin-3"><CoinIcon size={62} /></div>
      <div className="art-item item-coin-4"><CoinIcon size={46} /></div>
      <div className="art-item item-coin-5"><CoinIcon size={40} /></div>
      <div className="art-item item-coin-6"><CoinIcon size={58} /></div>
    </div>
    <main className="access-main">
    <section className="access-intro"><div className="access-emblem"><BrandMark large /><div><span>QIAN</span><strong>招财进宝</strong></div></div><p className="eyebrow">Private by design</p><h1>{mode === "setup" ? "Your money stays yours." : "Welcome back."}</h1><p>{mode === "setup" ? "Add a password before you continue. Everything already in Qian remains stored locally and unchanged." : "Your financial overview is ready when you are."}</p><ul><li>Stored on this computer</li><li>No account or online sign-in</li><li>Locked again whenever the app closes</li></ul></section>
    <form className="unlock-card" onSubmit={submit} autoComplete="off"><div className="unlock-copy"><p className="eyebrow">{mode === "setup" ? "First-time setup" : "App locked"}</p><h2>{mode === "setup" ? "Set an app password" : "Enter your password"}</h2><p>{mode === "setup" ? "You’ll use it each time you open Qian." : "Continue to your private ledger."}</p></div><div className="unlock-fields"><Field label="Password" htmlFor="app-password"><div className="password-field"><Input id="app-password" className="unlock-input" type={show ? "text" : "password"} value={password} onChange={(e) => { setPassword(e.target.value); if (error) setError(""); }} aria-invalid={!!error} aria-describedby={error ? "access-error" : undefined} autoFocus /><button type="button" onClick={() => setShow((value) => !value)} aria-label={show ? "Hide password" : "Show password"}>{show ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></Field>{mode === "setup" && <Field label="Confirm password" htmlFor="confirm-password"><Input id="confirm-password" className="unlock-input" type={show ? "text" : "password"} value={confirm} onChange={(e) => { setConfirm(e.target.value); if (error) setError(""); }} aria-invalid={!!error} aria-describedby={error ? "access-error" : undefined} /></Field>}</div><div className="access-status">{error && <div id="access-error" className="access-error" role="alert"><AlertCircle size={17} /><span>{error}</span></div>}</div><Button className="unlock-submit" type="submit" disabled={working}>{working ? "Please wait…" : mode === "setup" ? "Save password and continue" : "Unlock"}</Button><p className="unlock-note">{mode === "setup" ? "There is no password recovery bypass." : "Your password never leaves this computer."}</p></form>
  </main></div>;
}

function ChangePasswordDialog({ open, onOpenChange, onChanged }: { open: boolean; onOpenChange: (open: boolean) => void; onChanged: () => void }) {
  const [current, setCurrent] = useState(""); const [next, setNext] = useState(""); const [confirm, setConfirm] = useState(""); const [error, setError] = useState(""); const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) { setCurrent(""); setNext(""); setConfirm(""); setError(""); } }, [open]);
  async function submit(event: FormEvent) { event.preventDefault(); if (next !== confirm) return setError("New passwords do not match."); setSaving(true); setError(""); try { await changePassword(current, next); onOpenChange(false); onChanged(); } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); } finally { setSaving(false); } }
  return <Dialog open={open} onOpenChange={onOpenChange} title="Change password" description="Your current password is required. Financial backups do not replace this app password." error={error} footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" form="change-password-form" disabled={saving}>{saving ? "Changing…" : "Change password"}</Button></>}><form id="change-password-form" className="form-stack" onSubmit={submit} autoComplete="off"><Field label="Current password" htmlFor="current-password"><Input id="current-password" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} /></Field><Field label="New password" htmlFor="new-password"><Input id="new-password" type="password" value={next} onChange={(e) => setNext(e.target.value)} /></Field><Field label="Confirm new password" htmlFor="confirm-new-password"><Input id="confirm-new-password" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field></form></Dialog>;
}
