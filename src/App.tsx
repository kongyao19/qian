import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { AlertCircle, Copy, CreditCard, HandCoins, LayoutDashboard, List, Minus, Plus, ReceiptText, Settings2, Square, Landmark, X } from "lucide-react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { authorizeSensitiveAction, changePassword, continueWithoutPassword, hasAppPassword, initializeAppLock, removeAppPassword, setupPassword, unlockApp } from "./data/auth";
import { inspectBackup, clearPendingRestore, decryptBackup, serializeBackup, readPendingRestore, stageBackupRestore } from "./data/backup";
import { getStore, readBackupFile, writeBackupFile } from "./data/store";
import type { Account, AccountInput, AccountType, Category, CategoryKind, CurrencyDefinition, DataStore, FinanceTransaction, QianBackup, Snapshot, TngCheckpoint, TngCheckpointInput, TngSetupInput, TransactionInput, TransactionKind, Valuation, ValuationInput } from "./data/types";
import { investmentSource } from "./data/calculations";
import { defaultCurrencies } from "./data/currency";
import { currentMonth, errorMessage, todayIso } from "./lib/utils";
import { AccountDialog, TngCheckpointDialog, TngSetupDialog, TransactionDialog, ValuationDialog } from "./components/forms";
import { AccountDetailView, AccountsView, BackupView, DashboardView, TngCardView, TransactionDetailDialog, TransactionsView } from "./components/views";
import { Button, Dialog, Field, PasswordInput, Spinner } from "./components/ui";
import { BrandMark, CoinIcon, ProsperityWatermark, YuanbaoIcon } from "./components/prosperity";

type View = { name: "dashboard" } | { name: "accounts"; filter?: AccountType } | { name: "account"; id: string } | { name: "income" | "expenses" | "transactions"; month?: string; category?: string; accountId?: string } | { name: "tng" } | { name: "backup" };
type Toast = { id: number; message: string; type: "success" | "error" };

const emptySnapshot: Snapshot = { currencies: defaultCurrencies(), accounts: [], transactions: [], expenseCollections: [], valuations: [], categories: [], tngCards: [], tngCheckpoints: [], settings: { currency: "MYR", lastAccountId: null } };

function accountStructureLocked(snapshot: Snapshot, account: Account | null): boolean {
  return !!account && (account.openingBalance !== 0
    || snapshot.transactions.some((item) => item.accountId === account.id || item.destinationAccountId === account.id)
    || snapshot.valuations.some((item) => item.accountId === account.id)
    || snapshot.expenseCollections.some((item) => item.receivingAccountId === account.id));
}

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
  const [accountDialog, setAccountDialog] = useState<{ open: boolean; account: Account | null; defaultType: AccountType; addHolding?: boolean }>({ open: false, account: null, defaultType: "liquid" });
  const [transactionDialog, setTransactionDialog] = useState<{ open: boolean; transaction: FinanceTransaction | null; accountId?: string; destinationId?: string; kind?: TransactionKind; fixedKind?: TransactionKind; fixedAccountId?: string; fixedDestinationId?: string; mode?: "standard" | "investment"; tngCard?: boolean }>({ open: false, transaction: null });
  const [valuationTarget, setValuationTarget] = useState<{ account: Account; holdingId?: string } | null>(null);
  const [valuationToDelete, setValuationToDelete] = useState<Valuation | null>(null);
  const [pendingBackup, setPendingBackup] = useState<QianBackup | null>(null);
  const [passwordTask, setPasswordTask] = useState<"export" | "restore" | "replace" | "reset" | "remove" | null>(null);
  const [restoreContent, setRestoreContent] = useState<string | null>(null);
  const restorePassword = useRef<string | null>(null);
  const [restoreWorking, setRestoreWorking] = useState(false);
  const [exportWorking, setExportWorking] = useState(false);
  const [restoreError, setRestoreError] = useState("");
  const [tngSetupOpen, setTngSetupOpen] = useState(false);
  const [selectedTngCardId, setSelectedTngCardId] = useState<string | null>(null);
  const [tngCheckpoint, setTngCheckpoint] = useState<{ open: boolean; checkpoint: TngCheckpoint | null }>({ open: false, checkpoint: null });
  const [checkpointToDelete, setCheckpointToDelete] = useState<TngCheckpoint | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [passwordConfigured, setPasswordConfigured] = useState(false);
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
    initializeAppLock().then((configured) => { if (active) { setPasswordConfigured(configured); setAccess(configured ? "locked" : "setup"); } })
      .catch((error) => { if (active) { setFatalError(error instanceof Error ? error.message : String(error)); setStatus("error"); } });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    readPendingRestore().then((content) => {
      if (active && content) { setRestoreContent(content); setPasswordTask("restore"); setView({ name: "backup" }); }
    }).catch((error) => { if (active) notify(errorMessage(error, "Could not read the pending backup."), "error"); });
    return () => { active = false; };
  }, [notify]);

  function accessGranted(configured: boolean) { setPasswordConfigured(configured); setAccess("unlocked"); openStore(); }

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
    await refresh(); notify(accountDialog.account.type === "investment" ? "Investment removed. Withdrawn cash and gain/loss history were preserved." : "Account removed. Transfers were preserved; its income and expenses were deleted.");
  }
  async function archiveCurrency(code: string, archived: boolean) { if (!store) return; await store.setCurrencyArchived(code, archived); await refresh(); notify(archived ? "Currency archived." : "Currency restored."); }
  async function editCurrency(code: string, input: Pick<CurrencyDefinition, "code" | "name" | "symbol">) {
    if (!store) throw new Error("Data store is not ready.");
    await store.updateCurrency(code, input); await refresh(); notify("Currency updated.");
  }
  async function deleteCurrency(code: string) { if (!store) return; await store.deleteCurrency(code); await refresh(); notify("Currency removed."); }
  async function saveTransaction(input: TransactionInput) {
    if (!store) return;
    if (transactionDialog.transaction) await store.updateTransaction(transactionDialog.transaction.id, input);
    else await store.createTransaction(input);
    const next = await store.getSnapshot(); setSnapshot(next);
    notify(transactionDialog.transaction ? "Transaction updated." : "Transaction saved.");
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
  async function deleteHolding(holdingId: string) {
    if (!store || !valuationTarget) return;
    await store.deleteInvestmentHolding(valuationTarget.account.id, holdingId);
    await refresh(); notify("Holding removed.");
  }
  async function createHolding(accountId: string, name: string) {
    if (!store) throw new Error("Data store is not ready.");
    const holding = await store.createInvestmentHolding(accountId, name);
    await refresh(); notify("Holding added.");
    return holding;
  }
  async function deleteValuation() {
    if (!store || !valuationToDelete) return;
    try { await store.deleteValuation(valuationToDelete.id); setValuationToDelete(null); await refresh(); notify("Valuation update deleted."); }
    catch (error) { notify(errorMessage(error, "Could not delete this valuation."), "error"); }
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
    notify(tngCheckpoint.checkpoint ? "Balance checkpoint corrected." : "Balance checkpoint saved.");
  }
  async function deleteTngCheckpoint() {
    if (!store || !checkpointToDelete) return;
    await store.deleteTngCheckpoint(checkpointToDelete.id); setCheckpointToDelete(null);
    const next = await store.getSnapshot(); setSnapshot(next);
    notify("Balance checkpoint deleted and intervals recalculated.");
  }
  async function chooseRestore() {
    try {
      const content = await readBackupFile();
      if (!content) return;
      const backup = inspectBackup(content);
      const protectedBackup = backup.format === "qian-encrypted-backup";
      if (protectedBackup) await stageBackupRestore(content); else await clearPendingRestore();
      restorePassword.current = null;
      setRestoreError(""); setRestoreContent(content);
      setPendingBackup(protectedBackup ? null : backup);
      setPasswordTask(protectedBackup ? "restore" : null);
    } catch (error) { notify(errorMessage(error, "Could not read this backup."), "error"); }
  }
  async function cancelRestore() {
    await clearPendingRestore();
    restorePassword.current = null;
    setRestoreContent(null); setPendingBackup(null); setPasswordTask(null); setRestoreError("");
  }
  async function openExport() {
    if (exportWorking) return;
    setExportWorking(true);
    try {
      if (restoreContent || pendingBackup) await cancelRestore();
      if (await hasAppPassword()) setPasswordTask("export");
      else { setPasswordTask(null); await exportBackup(); }
    } catch (error) { notify(errorMessage(error, "Could not export backup."), "error"); }
    finally { setExportWorking(false); }
  }
  async function exportBackup(password = ""): Promise<boolean> {
    if (!store) throw new Error("Data store is not ready.");
    await authorizeSensitiveAction(password);
    const content = await serializeBackup(await store.getSnapshot(), await hasAppPassword() ? password : null);
    const now = new Date();
    const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map((value) => String(value).padStart(2, "0")).join("");
    const exported = await writeBackupFile(`qian-backup-${todayIso(now).replaceAll("-", "")}-${time}.json`, content, password);
    if (exported) notify("Backup exported.");
    return exported;
  }
  async function submitPasswordTask(password: string) {
    if (!store) throw new Error("Data store is not ready.");
    if (passwordTask === "export") {
      await exportBackup(password);
    } else if (passwordTask === "restore") {
      if (!restoreContent) throw new Error("Choose a backup first.");
      const backup = await decryptBackup(restoreContent, password);
      restorePassword.current = password;
      setPendingBackup(backup); setRestoreError("");
    } else if (passwordTask === "replace") {
      await restoreBackup(password);
    } else if (passwordTask === "remove") {
      await removeAppPassword(password);
      await continueWithoutPassword();
      setPasswordConfigured(false); notify("Password removed.");
    } else if (passwordTask === "reset") {
      await clearPendingRestore();
      await store.reset(password);
      window.location.reload();
    }
    setPasswordTask(null);
  }
  async function restoreBackup(currentPassword?: string) {
    if (!store || !pendingBackup || !restoreContent || restoreWorking) return;
    if (passwordConfigured && currentPassword === undefined) { setRestoreError(""); setPasswordTask("replace"); return; }
    setRestoreWorking(true); setRestoreError("");
    try {
      await clearPendingRestore();
      await store.restoreBackupFile(restoreContent, restorePassword.current, currentPassword);
      restorePassword.current = null;
      setPendingBackup(null); setRestoreContent(null); setSnapshot(emptySnapshot);
      const configured = await initializeAppLock();
      setPasswordConfigured(configured); setAccess(configured ? "locked" : "setup"); window.location.reload();
    } catch (error) {
      if (currentPassword !== undefined) throw error;
      setRestoreError(errorMessage(error, "Restore failed."));
    }
    finally { setRestoreWorking(false); }
  }
  if (access !== "unlocked" && status !== "error") return <><WindowTitleBar access /><AccessGate mode={access} onReady={accessGranted} /></>;
  if (status === "loading") return <><WindowTitleBar /><div className="app-state"><BrandMark large /><Spinner label="Opening Qian" /><p>Opening your private ledger…</p></div></>;
  if (status === "error") return <><WindowTitleBar /><div className="app-state error-state"><BrandMark large /><h1>Qian couldn’t open</h1><p>{fatalError}</p><Button onClick={() => window.location.reload()}>Try again</Button></div></>;

  const detailAccount = view.name === "account" ? snapshot.accounts.find((item) => item.id === view.id) : null;
  const accountLocked = accountStructureLocked(snapshot, accountDialog.account);
  const openAddTransaction = (accountId?: string, kind?: TransactionKind, destinationId?: string) => {
    const mode = accountId && snapshot.accounts.find((item) => item.id === accountId)?.type === "investment" ? "investment" : "standard";
    const tngCard = !!accountId && snapshot.tngCards.some((card) => card.accountId === accountId);
    setTransactionDialog({ open: true, transaction: null, accountId, kind, destinationId, mode, tngCard });
  };
  const openAccountDialog = (defaultType: AccountType = "liquid") => setAccountDialog({ open: true, account: null, defaultType });
  const editTransaction = (transaction: FinanceTransaction) => {
    const origin = investmentSource(transaction);
    if (origin?.kind === "valuation") { setView({ name: "account", id: origin.accountId }); return; }
    if (origin) {
      const original = snapshot.transactions.find((item) => item.id === origin.id);
      if (!original) { notify("This investment movement no longer exists.", "error"); return; }
      transaction = original;
    }
    if (transaction.systemManaged) { notify("Family usage is managed from its TNG balance checkpoint.", "error"); return; }
    const source = snapshot.accounts.find((item) => item.id === transaction.accountId);
    const destination = snapshot.accounts.find((item) => item.id === transaction.destinationAccountId);
    const isInvestmentMovement = transaction.kind === "transfer" && [source, destination].filter((item) => item?.type === "investment").length === 1;
    const tngIds = new Set(snapshot.tngCards.map((card) => card.accountId));
    const tngCard = tngIds.has(transaction.accountId) || (!!transaction.destinationAccountId && tngIds.has(transaction.destinationAccountId));
    setTransactionDialog({ open: true, transaction, mode: isInvestmentMovement ? "investment" : "standard", tngCard });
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
        <div className="sidebar-ornaments" aria-hidden="true">
          <span className="sidebar-character sidebar-character-cai">财</span>
          <span className="sidebar-coin-top"><CoinIcon size={34} /></span>
          <span className="sidebar-ingot"><YuanbaoIcon size={70} /></span>
          <span className="sidebar-coin-bottom"><CoinIcon size={44} /></span>
        </div>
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
        {view.name === "accounts" && <AccountsView snapshot={snapshot} filter={view.filter} onFilter={(filter) => setView({ name: "accounts", filter })} onOpenAccount={(id) => setView({ name: "account", id })} onOpenTngCard={(cardId) => { setSelectedTngCardId(cardId); setView({ name: "tng" }); }} onEditAccount={(account) => setAccountDialog({ open: true, account, defaultType: account.type })} onAddAccount={(type) => openAccountDialog(type || "liquid")} onArchiveCurrency={archiveCurrency} onDeleteCurrency={deleteCurrency} onEditCurrency={editCurrency} />}
        {view.name === "account" && detailAccount && <AccountDetailView snapshot={snapshot} account={detailAccount} onBack={() => setView({ name: "accounts" })} onEdit={() => setAccountDialog({ open: true, account: detailAccount, defaultType: detailAccount.type })} onAddHolding={() => setAccountDialog({ open: true, account: detailAccount, defaultType: detailAccount.type, addHolding: true })} onUpdateValue={(holdingId) => setValuationTarget({ account: detailAccount, holdingId })} onAddTransaction={() => openAddTransaction(detailAccount.id)} onEditTransaction={setSelectedTransaction} onDeleteValuation={setValuationToDelete} />}
        {(view.name === "income" || view.name === "expenses" || view.name === "transactions") && <TransactionsView snapshot={snapshot} mode={view.name === "income" ? "income" : view.name === "expenses" ? "expense" : "all"} initialMonth={view.month} initialCategory={view.category} initialAccountId={view.accountId} onOpenTransaction={setSelectedTransaction} onAddTransaction={() => openAddTransaction(undefined, view.name === "income" ? "income" : view.name === "expenses" ? "expense" : undefined)} />}
        {view.name === "tng" && <TngCardView snapshot={snapshot} selectedCardId={selectedTngCardId} onSelectCard={setSelectedTngCardId} month={month} onMonthChange={setMonth} onSetup={() => setTngSetupOpen(true)} onUpdateBalance={() => setTngCheckpoint({ open: true, checkpoint: null })} onReload={() => { const card = snapshot.tngCards.find((item) => item.id === selectedTngCardId) || snapshot.tngCards[0]; const accountId = card?.accountId; setTransactionDialog({ open: true, transaction: null, destinationId: accountId, kind: "transfer", fixedKind: "transfer", fixedDestinationId: accountId, mode: "standard", tngCard: true }); }} onAddExpense={() => { const card = snapshot.tngCards.find((item) => item.id === selectedTngCardId) || snapshot.tngCards[0]; const accountId = card?.accountId; setTransactionDialog({ open: true, transaction: null, accountId, kind: "expense", fixedKind: "expense", fixedAccountId: accountId, mode: "standard", tngCard: true }); }} onOpenTransaction={setSelectedTransaction} onEditCheckpoint={(checkpoint) => { setSelectedTngCardId(checkpoint.cardId); setTngCheckpoint({ open: true, checkpoint }); }} onDeleteCheckpoint={setCheckpointToDelete} onAllActivities={(accountId) => setView({ name: "transactions", accountId })} onDeleteCard={async (accountId) => { if (!store) throw new Error("Data store is not ready."); await store.deleteAccount(accountId); await refresh(); setSelectedTngCardId(null); notify("TNG card removed. Linked transfers were preserved."); }} />}
        {view.name === "backup" && <BackupView exportWorking={exportWorking} restoreProtected={restorePassword.current !== null} passwordConfigured={passwordConfigured} onRemovePassword={() => setPasswordTask("remove")} snapshot={snapshot} pendingBackup={passwordTask ? null : pendingBackup} onExport={openExport} onChooseRestore={chooseRestore} onConfirmRestore={() => void restoreBackup()} onCancelRestore={() => void cancelRestore().catch((error) => setRestoreError(errorMessage(error, "Could not cancel restore.")))} onChangePassword={() => setChangePasswordOpen(true)} onReset={() => setPasswordTask("reset")} restoreWorking={restoreWorking} restoreError={restoreError} />}
      </main>

      <nav className="mobile-nav" aria-label="Mobile navigation"><button className={view.name === "dashboard" ? "active" : ""} onClick={() => setView({ name: "dashboard" })}><LayoutDashboard size={19} /><span>Overview</span></button><button className={view.name === "accounts" || view.name === "account" ? "active" : ""} onClick={() => setView({ name: "accounts" })}><Landmark size={19} /><span>Accounts</span></button><button className={["income", "expenses", "transactions"].includes(view.name) ? "active" : ""} onClick={() => setView({ name: "transactions" })}><List size={19} /><span>Transactions</span></button><button className={view.name === "tng" ? "active" : ""} onClick={() => setView({ name: "tng" })}><CreditCard size={19} /><span>TNG</span></button><button className={view.name === "backup" ? "active" : ""} onClick={() => setView({ name: "backup" })}><Settings2 size={19} /><span>Settings</span></button></nav>
      <PasswordTaskDialog passwordConfigured={passwordConfigured} task={passwordTask} onExport={openExport} onSubmit={submitPasswordTask} onCancel={async () => { if (passwordTask === "restore") await cancelRestore(); else setPasswordTask(null); }} />
      <AccountDialog open={accountDialog.open} onOpenChange={(open) => setAccountDialog((value) => ({ ...value, open }))} currencies={snapshot.currencies} account={accountDialog.account} defaultType={accountDialog.defaultType} addHoldingOnOpen={accountDialog.addHolding} currencyLocked={accountLocked} typeLocked={accountLocked} tngManaged={!!accountDialog.account && snapshot.tngCards.some((card) => card.accountId === accountDialog.account?.id)} onSubmit={saveAccount} onDelete={accountDialog.account ? deleteAccount : undefined} onCreateCurrency={createCurrency} />
      <TransactionDialog open={transactionDialog.open} onOpenChange={(open) => setTransactionDialog((value) => ({ ...value, open }))} snapshot={snapshot} transaction={transactionDialog.transaction} initialKind={transactionDialog.kind} initialAccountId={transactionDialog.accountId} initialDestinationId={transactionDialog.destinationId} fixedKind={transactionDialog.fixedKind} fixedAccountId={transactionDialog.fixedAccountId} fixedDestinationId={transactionDialog.fixedDestinationId} mode={transactionDialog.mode} tngCard={transactionDialog.tngCard} onSubmit={saveTransaction} onDelete={transactionDialog.transaction ? deleteTransaction : undefined} onCreateCategory={createCategory} onCreateHolding={createHolding} />
      <ValuationDialog open={!!valuationTarget} onOpenChange={(open) => !open && setValuationTarget(null)} account={valuationTarget?.account ?? null} snapshot={snapshot} initialHoldingId={valuationTarget?.holdingId} onSubmit={saveValuation} onDelete={deleteHolding} />
      <TngSetupDialog open={tngSetupOpen} onOpenChange={setTngSetupOpen} snapshot={snapshot} onSubmit={configureTng} />
      <TngCheckpointDialog open={tngCheckpoint.open} onOpenChange={(open) => setTngCheckpoint((value) => ({ ...value, open }))} currency={snapshot.settings.currency} checkpoint={tngCheckpoint.checkpoint} onSubmit={saveTngCheckpoint} />
      <ChangePasswordDialog passwordConfigured={passwordConfigured} open={changePasswordOpen} onOpenChange={setChangePasswordOpen} onChanged={() => { setPasswordConfigured(true); notify(passwordConfigured ? "Password changed." : "Password added."); }} />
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

function AccessGate({ mode, onReady }: { mode: "checking" | "setup" | "locked"; onReady: (configured: boolean) => void }) {
  const [settingUp, setSettingUp] = useState(false);
  const [password, setPassword] = useState(""); const [confirm, setConfirm] = useState("");
  const [error, setError] = useState(""); const [working, setWorking] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); if (working || mode === "checking" || (mode === "setup" && !settingUp)) return;
    if (mode === "setup" && password !== confirm) return setError("Passwords do not match.");
    setWorking(true); setError("");
    try { if (mode === "setup") await setupPassword(password); else await unlockApp(password); setPassword(""); setConfirm(""); onReady(true); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); setPassword(""); }
    finally { setWorking(false); }
  }
  async function skipPassword() {
    if (working) return;
    setWorking(true); setError("");
    try { await continueWithoutPassword(); setPassword(""); setConfirm(""); onReady(false); }
    catch (reason) { setError(errorMessage(reason, "Could not continue.")); }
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
    <section className="access-intro"><div className="access-emblem"><BrandMark large /><div><span>QIAN</span><strong>招财进宝</strong></div></div><p className="eyebrow">Private by design</p><h1>{mode === "setup" ? "Your money stays yours." : "Welcome back."}</h1><p>{mode === "setup" ? "Protect Qian with a password, or continue without one. Your existing data stays unchanged." : "Your financial overview is ready when you are."}</p><ul><li>Stored on this device</li><li>No account or online sign-in</li><li>{mode === "setup" ? "Password protection is optional and recommended" : "Locked again whenever the app closes"}</li></ul></section>
    <form className="unlock-card" onSubmit={submit} autoComplete="off"><div className="unlock-copy"><p className="eyebrow">{mode === "setup" ? "Password protection" : "App locked"}</p><h2>{mode === "setup" ? settingUp ? "Set an app password" : "Protect your Qian" : "Enter your password"}</h2><p>{mode === "setup" ? "A password is recommended. Without one, anyone using this device can open Qian." : "Continue to your private ledger."}</p></div>{(mode === "locked" || settingUp) && <div className="unlock-fields"><Field label="Password" htmlFor="app-password"><PasswordInput id="app-password" className="unlock-input" disabled={working} value={password} onChange={(e) => { setPassword(e.target.value); if (error) setError(""); }} aria-invalid={!!error} aria-describedby={error ? "access-error" : undefined} autoFocus /></Field>{mode === "setup" && <Field label="Confirm password" htmlFor="confirm-password"><PasswordInput id="confirm-password" className="unlock-input" value={confirm} onChange={(e) => { setConfirm(e.target.value); if (error) setError(""); }} aria-invalid={!!error} aria-describedby={error ? "access-error" : undefined} /></Field>}</div>}<div className="access-status">{error && <div id="access-error" className="access-error" role="alert"><AlertCircle size={17} /><span>{error}</span></div>}</div>{mode === "setup" && !settingUp ? <Button key="choose-password" className="unlock-submit" type="button" disabled={working} onClick={(event) => { event.preventDefault(); setError(""); setSettingUp(true); }}>Set up password (recommended)</Button> : <Button key="submit-password" className="unlock-submit" type="submit" disabled={working}>{working ? "Please wait…" : mode === "setup" ? "Save password and continue" : "Unlock"}</Button>}{mode === "setup" && <Button className="unlock-submit mt-3" type="button" variant="secondary" disabled={working} onClick={() => void skipPassword()}>Continue without password</Button>}<p className="unlock-note">{mode === "setup" ? "Without a password, we’ll offer this choice each time you open Qian." : "Your password never leaves this device."}</p></form>
  </main></div>;
}

function ChangePasswordDialog({ open, onOpenChange, onChanged, passwordConfigured }: { passwordConfigured: boolean; open: boolean; onOpenChange: (open: boolean) => void; onChanged: () => void }) {
  const [current, setCurrent] = useState(""); const [next, setNext] = useState(""); const [confirm, setConfirm] = useState(""); const [error, setError] = useState(""); const [saving, setSaving] = useState(false);
  const [verified, setVerified] = useState(false);
  const needsVerification = passwordConfigured && !verified;
  useEffect(() => { setCurrent(""); setNext(""); setConfirm(""); setError(""); setVerified(false); }, [open]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (needsVerification && !current) return setError("Enter your current password.");
    if (!needsVerification && next !== confirm) return setError("New passwords do not match.");
    setSaving(true); setError("");
    try {
      if (needsVerification) { await unlockApp(current); setVerified(true); }
      else { if (passwordConfigured) await changePassword(current, next); else await setupPassword(next); onOpenChange(false); onChanged(); }
    } catch (reason) { setError(errorMessage(reason, "Could not change password.")); }
    finally { setSaving(false); }
  }
  return <Dialog open={open} onOpenChange={(value) => { if (!saving) onOpenChange(value); }} title={passwordConfigured ? "Change password" : "Add password"}
    description={!needsVerification ? "Choose your new app password." : "Verify your current password before choosing a new one."}
    error={error} footer={<><Button variant="secondary" disabled={saving} onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" form="change-password-form" disabled={saving}>{saving ? "Please wait…" : needsVerification ? "Verify password" : passwordConfigured ? "Change password" : "Add password"}</Button></>}>
    <form id="change-password-form" className="form-stack" onSubmit={submit} autoComplete="off">
      {needsVerification ? <Field key="current" label="Current password" htmlFor="current-password"><PasswordInput id="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} disabled={saving} autoFocus /></Field> : <>
        <Field key="new" label="New password" htmlFor="new-password"><PasswordInput id="new-password" value={next} onChange={(e) => setNext(e.target.value)} disabled={saving} autoFocus /></Field>
        <Field label="Confirm new password" htmlFor="confirm-new-password"><PasswordInput id="confirm-new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} disabled={saving} /></Field>
      </>}
    </form>
  </Dialog>;
}

function PasswordTaskDialog({ task, onSubmit, onCancel, onExport, passwordConfigured }: {
  passwordConfigured: boolean;
  task: "export" | "restore" | "replace" | "reset" | "remove" | null; onSubmit: (password: string) => Promise<void>; onCancel: () => Promise<void>; onExport: () => void;
}) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  useEffect(() => { setPassword(""); setError(""); }, [task]);
  const reset = task === "reset";
  const restore = task === "restore";
  const removing = task === "remove";
  const replacing = task === "replace";
  const needsPassword = !reset || passwordConfigured;
  async function cancel() {
    if (working) return;
    try { await onCancel(); setPassword(""); } catch (reason) { setError(errorMessage(reason, "Could not cancel.")); }
  }
  return <Dialog open={!!task} onOpenChange={(open) => { if (!open) void cancel(); }} title={replacing ? "Replace current data?" : removing ? "Remove app password?" : reset ? "Reset Qian?" : restore ? "Unlock backup" : "Protect your backup"}
    description={removing ? "Enter your current password to remove app protection. Anyone using this device can then open Qian. Existing backups keep their passwords."
      : reset ? `${passwordConfigured ? "Enter your current password to clear" : "This will clear"} all financial data and reset Qian to its defaults. The app will restart. Exported backups are kept.`
      : replacing ? "Enter your current app password to authorize replacing your current data with this backup."
      : restore ? "Enter the password used when this backup was exported. After you confirm the restore, Qian will restart and use this password for app sign-in."
      : "Enter your current app password. This backup will be encrypted with it; you will need this exact password to restore it later."}
    error={error} footer={<>{reset && <Button className="mr-auto" disabled={working} onClick={onExport}>Export backup</Button>}<Button variant="secondary" disabled={working} onClick={() => void cancel()}>Cancel</Button><Button type="submit" form="backup-password-form" variant={reset || removing || replacing ? "danger" : "primary"} disabled={working}>{working ? "Please wait…" : replacing ? "Replace and restore" : reset ? "Clear all and restart" : removing ? "Remove password" : restore ? "Unlock backup" : "Export backup"}</Button></>}>
    <form id="backup-password-form" className="form-stack" onSubmit={async (event) => {
      event.preventDefault(); if (working) return;
      setWorking(true); setError("");
      try { await onSubmit(password); setPassword(""); } catch (reason) { setError(errorMessage(reason, "Could not complete this action.")); }
      finally { setWorking(false); }
    }}>{needsPassword && <Field label={restore ? "Backup password" : "Current app password"} htmlFor="backup-password"><PasswordInput id="backup-password" value={password} onChange={(event) => setPassword(event.target.value)} disabled={working} autoFocus /></Field>}</form>
  </Dialog>;
}
