import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Check, ChevronDown, Plus, Search, Trash2 } from "lucide-react";
import type {
  Account, AccountInput, AccountType, Category, CategoryKind, CurrencyDefinition, ExpenseCollectionInput, FinanceTransaction, Snapshot,
  TngCheckpoint, TngCheckpointInput, TngSetupInput, TransactionInput, TransactionKind, ValuationInput,
} from "../data/types";
import { DEFAULT_EXPENSE_CATEGORIES } from "../data/types";
import { ACCOUNT_COLORS } from "../data/types";
import { toMyr } from "../data/currency";
import { accountTextColor, errorMessage, localDateTimeInput, moneyInput, normalizeLocalDateTime, parseMoney, todayIso } from "../lib/utils";
import { Button, Dialog, Field, Input, MoneyInput, Segmented, Select, Textarea } from "./ui";

type AsyncSubmit<T> = (input: T) => Promise<void>;
type CollectionDraft = Omit<ExpenseCollectionInput, "amount" | "receivedAmount"> & { key: string; amount: string; receivedAmount: string };

export function accountDialogType(account: Account | null | undefined, creationDefault: AccountType): AccountType {
  return account?.type || creationDefault;
}

export function transactionCategoryOnOpen(transaction: FinanceTransaction | null | undefined): string {
  return transaction?.category || "";
}

export function standardTransactionAccounts(snapshot: Snapshot, transaction?: FinanceTransaction | null): Account[] {
  return snapshot.accounts.filter((account) => {
    const isCurrentEndpoint = !!transaction && (account.id === transaction.accountId || account.id === transaction.destinationAccountId);
    if (account.deletedAt) return false;
    return account.type === "liquid" || isCurrentEndpoint;
  });
}

export function defaultCashAccountId(accounts: Account[], kind: TransactionKind, initialAccountId?: string, fixedAccountId?: string): string {
  if (fixedAccountId) return fixedAccountId;
  if (kind === "transfer") return "";
  if (initialAccountId && accounts.some((account) => account.id === initialAccountId)) return initialAccountId;
  return accounts.find((account) => account.name.trim().toLocaleLowerCase() === "tng ewallet")?.id || "";
}

export function selectableCategories(categories: Category[], kind: CategoryKind, currentHistorical?: string | null): Category[] {
  return categories.filter((item) => item.kind === kind && (!item.hidden || item.name === currentHistorical)).sort((a, b) => {
    if (kind === "expense") {
      const aIndex = DEFAULT_EXPENSE_CATEGORIES.indexOf(a.name as (typeof DEFAULT_EXPENSE_CATEGORIES)[number]);
      const bIndex = DEFAULT_EXPENSE_CATEGORIES.indexOf(b.name as (typeof DEFAULT_EXPENSE_CATEGORIES)[number]);
      if (aIndex >= 0 || bIndex >= 0) return (aIndex < 0 ? Number.MAX_SAFE_INTEGER : aIndex) - (bIndex < 0 ? Number.MAX_SAFE_INTEGER : bIndex);
    }
    return a.name.localeCompare(b.name);
  });
}

function CurrencyPicker({ currencies, value, disabled, currentCode, onChange, onAddCurrency }: {
  currencies: CurrencyDefinition[]; value: string; disabled: boolean; currentCode?: string; onChange: (code: string) => void; onAddCurrency: () => void;
}) {
  const [query, setQuery] = useState(value); const [open, setOpen] = useState(false); const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { setQuery(value); }, [value]);
  useEffect(() => {
    function close(event: MouseEvent) {
      if (!root.current?.contains(event.target as Node)) { setOpen(false); setQuery(value); }
    }
    document.addEventListener("mousedown", close); return () => document.removeEventListener("mousedown", close);
  }, [value]);
  const available = currencies.filter((item) => !item.archived || item.code === currentCode);
  const search = query.trim().toLocaleLowerCase();
  const filtered = available.filter((item) => !search || item.code.toLocaleLowerCase().includes(search) || item.name.toLocaleLowerCase().includes(search));
  function choose(code: string) { onChange(code); setQuery(code); setOpen(false); }
  return <div className="category-picker" ref={root}>
    <div className="category-input-wrap"><Search size={15} /><Input id="account-currency" role="combobox" aria-expanded={open} aria-controls="account-currency-list" autoComplete="off" disabled={disabled}
      aria-activedescendant={open && filtered[active] ? `currency-option-${filtered[active].code}` : undefined}
      value={query} onClick={() => { if (!disabled) { setQuery(""); setOpen(true); setActive(0); } }} onFocus={() => { if (!disabled) { setQuery(""); setOpen(true); setActive(0); } }}
      onChange={(event) => { setQuery(event.target.value.toUpperCase()); setOpen(true); setActive(0); }}
      onKeyDown={(event) => {
        if (event.key === "Escape") { setOpen(false); setQuery(value); }
        if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); setActive((index) => Math.min(index + 1, Math.max(0, filtered.length - 1))); }
        if (event.key === "ArrowUp") { event.preventDefault(); setOpen(true); setActive((index) => Math.max(0, index - 1)); }
        if (event.key === "Enter" && open && filtered[active]) { event.preventDefault(); choose(filtered[active].code); }
      }} placeholder="Search currencies" /><ChevronDown size={15} /></div>
    {open && <div className="category-popover" id="account-currency-list" role="listbox">
      {filtered.length ? filtered.map((item, index) => <button type="button" id={`currency-option-${item.code}`} role="option" aria-selected={item.code === value} className={index === active ? "active" : ""} key={item.code} onMouseEnter={() => setActive(index)} onClick={() => choose(item.code)}><span><strong>{item.code}</strong> — {item.name}</span>{item.code === value && <Check size={15} />}</button>) : <p className="category-empty">No matching currency</p>}
      <button type="button" className="create-category" onClick={() => { setOpen(false); setQuery(value); onAddCurrency(); }}><Plus size={14} /> Add a new currency</button>
    </div>}
  </div>;
}

export function AccountDialog({ open, onOpenChange, currencies, account, defaultType = "liquid", tngManaged = false, currencyLocked = false, onSubmit, onDelete, onCreateCurrency }: {
  open: boolean; onOpenChange: (value: boolean) => void; currencies: CurrencyDefinition[]; account?: Account | null;
  defaultType?: AccountType; tngManaged?: boolean; currencyLocked?: boolean; onSubmit: AsyncSubmit<AccountInput>;
  onDelete?: () => Promise<void>;
  onCreateCurrency: (input: Pick<CurrencyDefinition, "code" | "name" | "symbol">) => Promise<CurrencyDefinition>;
}) {
  const [name, setName] = useState("");
  const [type, setType] = useState<AccountType>(defaultType);
  const [opening, setOpening] = useState("0.00");
  const [color, setColor] = useState<string>(ACCOUNT_COLORS[0]);
  const [currencyCode, setCurrencyCode] = useState("MYR"); const [rate, setRate] = useState("1.00");
  const [addingCurrency, setAddingCurrency] = useState(false); const [newCode, setNewCode] = useState(""); const [newName, setNewName] = useState(""); const [newSymbol, setNewSymbol] = useState("");
  const [error, setError] = useState(""); const [saving, setSaving] = useState(false); const [confirmDelete, setConfirmDelete] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return;
    setName(account?.name || ""); setType(accountDialogType(account, defaultType));
    setOpening(account ? moneyInput(account.openingBalance) : "0.00"); setColor(account?.color || ACCOUNT_COLORS[0]);
    setCurrencyCode(account?.currencyCode || "MYR"); setRate(moneyInput(account?.currentRate ?? 100)); setAddingCurrency(false); setError(""); setConfirmDelete(false);
    window.setTimeout(() => nameRef.current?.focus(), 50);
  }, [open, account, defaultType]);
  async function submit(event: FormEvent) {
    event.preventDefault(); const amount = parseMoney(opening);
    if (!name.trim()) return setError("Enter an account name.");
    if (amount === null) return setError("Enter an opening balance.");
    const parsedRate = currencyCode === "MYR" ? 100 : parseMoney(rate);
    if (!currencies.some((item) => item.code === currencyCode && (!item.archived || item.code === account?.currencyCode))) return setError("Choose an available currency.");
    if (parsedRate === null || parsedRate <= 0) return setError("Enter a positive conversion rate.");
    setSaving(true); setError("");
    try { await onSubmit({ name, type, openingBalance: amount, color, currencyCode, currentRate: parsedRate }); onOpenChange(false); }
    catch (reason) { setError(errorMessage(reason, "Could not save the account.")); }
    finally { setSaving(false); }
  }
  async function remove() {
    if (!onDelete) return;
    setSaving(true); setError("");
    try { await onDelete(); onOpenChange(false); }
    catch (reason) { setError(errorMessage(reason, "Could not delete the account.")); setConfirmDelete(false); }
    finally { setSaving(false); }
  }
  return <Dialog open={open} onOpenChange={(value) => !saving && onOpenChange(value)} title={account ? `Edit ${account.name}` : "Add an account"}
    description={tngManaged ? "Update this card’s name and color. Its ledger rules remain managed by TNG Card." : account ? "Update the account details without losing its history." : type === "investment" ? "Start with the amount you have already put into this investment." : "Start with the balance this account has today."}
    error={error}
    footer={confirmDelete ? <><p className="mr-auto text-sm text-red-700">Remove this account? All transactions except transfers will be deleted.</p><Button type="button" variant="secondary" onClick={() => setConfirmDelete(false)} disabled={saving}>Keep it</Button><Button type="button" variant="danger" onClick={() => void remove()} disabled={saving}>{saving ? "Deleting…" : "Yes, remove"}</Button></> : <>{account && onDelete && <Button className="mr-auto" type="button" variant="ghost" onClick={() => setConfirmDelete(true)} disabled={saving}>Delete</Button>}<Button type="button" variant="secondary" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button><Button type="submit" form="account-form" disabled={saving}>{saving ? "Saving…" : account ? "Save changes" : "Add account"}</Button></>}>
    <form id="account-form" onSubmit={submit} className="form-stack" autoComplete="off">
      <Field label="Account name" htmlFor="account-name"><Input ref={nameRef} id="account-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Daily wallet" maxLength={80} /></Field>
      <Field label="Account type" htmlFor="account-type" hint={tngManaged ? "TNG cards must remain Liquid cash for balance reconciliation." : undefined}><Select id="account-type" value={type} disabled={tngManaged} onChange={(e) => setType(e.target.value as AccountType)}><option value="liquid">Liquid cash</option><option value="investment">Investment</option></Select></Field>
      <Field label="Currency" htmlFor="account-currency" hint={currencyLocked ? "Create a new account to use a different currency." : "Click to view all currencies, or type to search."}><CurrencyPicker currencies={currencies} value={currencyCode} currentCode={account?.currencyCode} disabled={tngManaged || currencyLocked} onChange={(code) => { setCurrencyCode(code); if (code === "MYR") setRate("1.00"); }} onAddCurrency={() => setAddingCurrency(true)} /></Field>
      {addingCurrency && <div className="form-grid"><Field label="Code" htmlFor="new-currency-code"><Input id="new-currency-code" value={newCode} maxLength={3} onChange={(e) => setNewCode(e.target.value.toUpperCase())} /></Field><Field label="Display name" htmlFor="new-currency-name"><Input id="new-currency-name" value={newName} onChange={(e) => setNewName(e.target.value)} /></Field><Field label="Symbol (optional)" htmlFor="new-currency-symbol"><Input id="new-currency-symbol" value={newSymbol} onChange={(e) => setNewSymbol(e.target.value)} /></Field><Button type="button" variant="secondary" onClick={async () => { try { const created = await onCreateCurrency({ code: newCode, name: newName, symbol: newSymbol || null }); setCurrencyCode(created.code); setAddingCurrency(false); } catch (reason) { setError(errorMessage(reason, "Could not add currency.")); } }}>Save currency</Button></div>}
      <Field label={`${type === "investment" ? "Initial money invested" : "Opening balance"} (${currencyCode})`} htmlFor="opening-balance" hint={tngManaged ? "Use the TNG Card balance checkpoints to correct this value." : account ? "Changing this recalculates the account's current figures." : undefined}>
        <MoneyInput id="opening-balance" value={opening} onValueChange={setOpening} onRejectedPaste={setError} aria-label="Opening balance" disabled={tngManaged} />
      </Field>
      {currencyCode !== "MYR" && <Field label={`Rate · 1 ${currencyCode} = RM`} htmlFor="account-rate" hint="Manual rate with two decimal places."><MoneyInput id="account-rate" value={rate} onValueChange={setRate} onRejectedPaste={setError} /></Field>}
      {currencyCode !== "MYR" && parseMoney(opening) !== null && parseMoney(rate) !== null && <p className="field-hint">MYR preview: {moneyInput(toMyr(parseMoney(opening)!, parseMoney(rate)) ?? 0)}</p>}
      <Field label="Card color" htmlFor="account-color-preview">
        <div className="color-picker" role="radiogroup" aria-label="Account card color">{ACCOUNT_COLORS.map((option) => <button key={option} type="button" role="radio" aria-checked={color === option} aria-label={`Select ${option} account color`} className={color === option ? "selected" : ""} style={{ backgroundColor: option, color: accountTextColor(option) }} onClick={() => setColor(option)}>{color === option && <Check size={16} />}</button>)}</div>
        <div id="account-color-preview" className="account-color-preview" style={{ backgroundColor: color, color: accountTextColor(color) }}><span>{name.trim() || "Account preview"}</span><strong>{moneyInput(parseMoney(opening) || 0)}</strong></div>
      </Field>
    </form>
  </Dialog>;
}

function CategoryPicker({ id, kind, categories, value, onChange, onCreate, currentHistorical }: {
  id: string; kind: CategoryKind; categories: Category[]; value: string; onChange: (value: string) => void;
  onCreate: (name: string, kind: CategoryKind) => Promise<Category>; currentHistorical?: string | null;
}) {
  const [query, setQuery] = useState(value); const [open, setOpen] = useState(false); const [creating, setCreating] = useState(false);
  const [error, setError] = useState(""); const [active, setActive] = useState(0); const root = useRef<HTMLDivElement>(null);
  useEffect(() => { setQuery(value); }, [value]);
  useEffect(() => {
    function close(event: MouseEvent) {
      if (!root.current?.contains(event.target as Node)) { setOpen(false); setQuery(value); }
    }
    document.addEventListener("mousedown", close); return () => document.removeEventListener("mousedown", close);
  }, [value]);
  const available = selectableCategories(categories, kind, currentHistorical);
  const filtered = available.filter((item) => item.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const exact = categories.find((item) => item.kind === kind && item.name.toLocaleLowerCase() === query.trim().toLocaleLowerCase());
  const genericName = /^others?$/i.test(query.trim());
  async function create() {
    const name = query.trim(); if (!name) return setError("Enter a category name.");
    setCreating(true); setError("");
    try { const category = await onCreate(name, kind); onChange(category.name); setQuery(category.name); setOpen(false); }
    catch (reason) { setError(errorMessage(reason, "Could not create the category.")); }
    finally { setCreating(false); }
  }
  return <div className="category-picker" ref={root}>
    <div className="category-input-wrap"><Search size={15} /><Input id={id} role="combobox" aria-expanded={open} aria-controls={`${id}-list`} autoComplete="off"
      aria-activedescendant={open && filtered[active] ? `${id}-option-${filtered[active].id}` : undefined}
      value={query} onFocus={() => { setQuery(""); setOpen(true); setActive(0); }} onChange={(event) => { setQuery(event.target.value); setOpen(true); setActive(0); setError(""); }}
      onKeyDown={(event) => {
        if (event.key === "Escape") { setOpen(false); setQuery(value); }
        if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); setActive((value) => Math.min(value + 1, Math.max(0, filtered.length - 1))); }
        if (event.key === "ArrowUp") { event.preventDefault(); setOpen(true); setActive((value) => Math.max(0, value - 1)); }
        if (event.key === "Enter" && open) {
          event.preventDefault();
          if (filtered[active]) { onChange(filtered[active].name); setQuery(filtered[active].name); setOpen(false); }
          else if (!exact && query.trim()) void create();
        }
      }} placeholder="Search categories" /><ChevronDown size={15} /></div>
    {open && <div className="category-popover" id={`${id}-list`} role="listbox">
      {filtered.map((item, index) => <button type="button" id={`${id}-option-${item.id}`} role="option" aria-selected={item.name === value} className={index === active ? "active" : ""} key={item.id} onMouseEnter={() => setActive(index)} onClick={() => { onChange(item.name); setQuery(item.name); setOpen(false); }}><span>{item.name}</span>{item.name === value && <Check size={15} />}</button>)}
      {!exact && query.trim() && !genericName && <button type="button" className="create-category" onClick={create} disabled={creating}><Plus size={15} /><span>{creating ? "Creating…" : `Create “${query.trim()}”`}</span></button>}
      {!filtered.length && (exact || !query.trim()) && <p>No matching categories.</p>}
      {genericName && !exact && <p>Choose a more specific category name.</p>}
    </div>}
    {error && <p className="field-error" role="alert">{error}</p>}
  </div>;
}

type TransactionDialogProps = {
  open: boolean; onOpenChange: (value: boolean) => void; snapshot: Snapshot; transaction?: FinanceTransaction | null;
  initialKind?: TransactionKind; initialAccountId?: string; initialDestinationId?: string; fixedKind?: TransactionKind;
  fixedAccountId?: string; fixedDestinationId?: string; onSubmit: AsyncSubmit<TransactionInput>;
  onDelete?: () => Promise<void>; onCreateCategory: (name: string, kind: CategoryKind) => Promise<Category>;
  mode?: "standard" | "investment"; tngTiming?: boolean;
};

export function TransactionDialog(props: TransactionDialogProps) {
  return props.mode === "investment" ? <InvestmentTransactionDialog {...props} /> : <StandardTransactionDialog {...props} />;
}

function StandardTransactionDialog({ open, onOpenChange, snapshot, transaction, initialKind = "expense", initialAccountId,
  initialDestinationId, fixedKind, fixedAccountId, fixedDestinationId, onSubmit, onDelete, onCreateCategory, tngTiming = false }: TransactionDialogProps) {
  const [kind, setKind] = useState<TransactionKind>(initialKind); const [amount, setAmount] = useState("");
  const [accountId, setAccountId] = useState(""); const [destinationId, setDestinationId] = useState("");
  const [category, setCategory] = useState(""); const [date, setDate] = useState(todayIso());
  const [effectiveAt, setEffectiveAt] = useState(localDateTimeInput());
  const [description, setDescription] = useState(""); const [error, setError] = useState("");
  const [collections, setCollections] = useState<CollectionDraft[]>([]);
  const [saving, setSaving] = useState(false); const [confirmDelete, setConfirmDelete] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);
  const initializedForCurrentOpen = useRef(false);
  const availableAccounts = useMemo(() => standardTransactionAccounts(snapshot, transaction), [snapshot.accounts, transaction]);
  const preferredAccount = useMemo(() => {
    const sourceAccounts = availableAccounts.filter((item) => item.id !== fixedDestinationId);
    return defaultCashAccountId(sourceAccounts, fixedKind || initialKind, initialAccountId, fixedAccountId);
  }, [fixedAccountId, fixedDestinationId, fixedKind, initialAccountId, initialKind, availableAccounts]);
  useEffect(() => {
    if (!open) { initializedForCurrentOpen.current = false; return; }
    if (initializedForCurrentOpen.current) return;
    initializedForCurrentOpen.current = true;
    const startingKind = transaction?.kind || fixedKind || initialKind;
    setKind(startingKind); setAmount(transaction ? moneyInput(transaction.amount) : "");
    const originalAccountActive = !!transaction && snapshot.accounts.some((item) => item.id === transaction.accountId && !item.deletedAt);
    const originalDestinationActive = !!transaction?.destinationAccountId && snapshot.accounts.some((item) => item.id === transaction.destinationAccountId && !item.deletedAt);
    setAccountId(transaction ? originalAccountActive ? transaction.accountId : "" : fixedAccountId || preferredAccount);
    setDestinationId(transaction ? originalDestinationActive ? transaction.destinationAccountId || "" : "" : fixedDestinationId || "");
    setCategory(transactionCategoryOnOpen(transaction)); setDate(transaction?.date || todayIso());
    setEffectiveAt(transaction?.effectiveAt?.slice(0, 16) || (transaction ? `${transaction.date}T12:00` : localDateTimeInput()));
    setDescription(transaction?.description || ""); setError(""); setConfirmDelete(false);
    setCollections(transaction ? snapshot.expenseCollections.filter((item) => item.transactionId === transaction.id).map((item) => ({ key: item.id, id: item.id, personName: item.personName, amount: moneyInput(item.amount), receivedAmount: item.receivedAmount ? moneyInput(item.receivedAmount) : "", collected: item.collected, receivingAccountId: item.receivingAccountId, collectedDate: item.collectedDate })) : []);
    window.setTimeout(() => amountRef.current?.focus(), 50);
  }, [open, transaction, fixedKind, fixedAccountId, fixedDestinationId, initialKind, initialDestinationId, preferredAccount, availableAccounts]);
  function changeKind(next: TransactionKind) {
    if (collections.length && next !== "expense") {
      if (transaction) { setError("Remove collection rows before changing the transaction type."); return; }
      setCollections([]);
    }
    setError("");
    setKind(next);
    if (next === "transfer") {
      setAccountId(fixedAccountId || "");
      setDestinationId(fixedDestinationId || "");
    } else if (kind === "transfer") {
      setAccountId(defaultCashAccountId(availableAccounts, next, initialAccountId, fixedAccountId));
      setDestinationId("");
    }
    if (next !== "transfer" && !snapshot.categories.some((item) => item.kind === next && item.name === category)) setCategory("");
  }
  async function submit(event: FormEvent) {
    event.preventDefault(); const minor = parseMoney(amount);
    if (minor === null || minor <= 0) return setError("Enter an amount greater than zero.");
    if (!accountId) return setError("Choose an account.");
    if (!date) return setError("Choose a transaction date.");
    if (tngTiming && !effectiveAt) return setError("Choose when this TNG movement occurred.");
    if (kind === "transfer" && (!destinationId || accountId === destinationId)) return setError("Choose two different accounts for a transfer.");
    const source = snapshot.accounts.find((item) => item.id === accountId);
    const destination = snapshot.accounts.find((item) => item.id === destinationId);
    if (kind === "transfer" && source?.currencyCode !== destination?.currencyCode) return setError("Transfers require two accounts with the same currency.");
    const parsedRate = source?.currencyCode === "MYR" ? 100 : source?.currentRate;
    if (!parsedRate || parsedRate <= 0) return setError("Set a conversion rate on the selected account first.");
    if (kind !== "transfer" && !category.trim()) return setError("Choose or create a category.");
    const collectionInputs: ExpenseCollectionInput[] = [];
    for (const row of collections) {
      const rowAmount = parseMoney(row.amount);
      if (!row.personName.trim()) return setError("Enter a name for every collection row.");
      if (rowAmount === null || rowAmount <= 0) return setError("Every collection amount must be greater than zero.");
      const receivingId = row.collected ? row.receivingAccountId || accountId : null;
      const receiving = snapshot.accounts.find((item) => item.id === receivingId);
      if (row.collected && source?.currencyCode !== receiving?.currencyCode) return setError("Collections must be received into an account with the same currency.");
      const actualReceived = row.collected ? rowAmount : null;
      collectionInputs.push({ id: row.id, personName: row.personName, amount: rowAmount, receivedAmount: actualReceived, collected: row.collected, receivingAccountId: receivingId, collectedDate: row.collected ? row.collectedDate || todayIso() : null });
    }
    if (collectionInputs.reduce((sum, row) => sum + row.amount, 0) > minor) return setError("Total collection amounts cannot exceed the original expense.");
    setSaving(true); setError("");
    try {
      await onSubmit({ kind, amount: minor, rate: parsedRate, destinationAmount: kind === "transfer" ? minor : null, accountId, destinationAccountId: kind === "transfer" ? destinationId : null,
        category: kind === "transfer" ? null : category, date: tngTiming ? effectiveAt.slice(0, 10) : date,
        effectiveAt: tngTiming ? normalizeLocalDateTime(effectiveAt) : null, description: description || null, collections: kind === "expense" ? collectionInputs : [] });
      onOpenChange(false);
    } catch (reason) { setError(errorMessage(reason, "Could not save the transaction.")); }
    finally { setSaving(false); }
  }
  async function remove() {
    if (!onDelete) return; setSaving(true); setError("");
    try { await onDelete(); onOpenChange(false); }
    catch (reason) { setError(errorMessage(reason, "Could not delete the transaction.")); setConfirmDelete(false); }
    finally { setSaving(false); }
  }
  const sourceName = snapshot.accounts.find((item) => item.id === accountId)?.name;
  const destinationName = snapshot.accounts.find((item) => item.id === destinationId)?.name;
  const sourceAccount = snapshot.accounts.find((item) => item.id === accountId);
  const destinationAccount = snapshot.accounts.find((item) => item.id === destinationId);
  const addCollection = () => setCollections((items) => [...items, { key: `draft_${Date.now()}_${items.length}`, personName: "", amount: "", receivedAmount: "", collected: false, receivingAccountId: null, collectedDate: null }]);
  const updateCollection = (key: string, input: Partial<CollectionDraft>) => setCollections((items) => items.map((item) => item.key === key ? { ...item, ...input } : item));
  const removeCollection = (row: CollectionDraft) => { if (row.collected && !window.confirm(`Remove ${row.personName || "this person"}? The linked collection credit will be reversed.`)) return; setCollections((items) => items.filter((item) => item.key !== row.key)); };
  const toggleCollected = (row: CollectionDraft, collected: boolean) => updateCollection(row.key, { collected, receivingAccountId: collected ? row.receivingAccountId || accountId : row.receivingAccountId, collectedDate: collected ? row.collectedDate || todayIso() : row.collectedDate });
  return <Dialog open={open} onOpenChange={(value) => !saving && onOpenChange(value)} title={transaction ? "Edit transaction" : tngTiming ? fixedKind === "transfer" ? "Reload TNG card" : fixedKind === "expense" ? "Add TNG expense" : "Add TNG card movement" : "Add cash transaction"}
    description={tngTiming ? "Use the time the movement happened so TNG balance intervals stay accurate." : undefined} width={kind === "expense" ? "lg" : "md"}
    error={error}
    footer={confirmDelete ? <><p className="mr-auto text-sm text-red-700">{collections.some((item) => item.collected) ? "Delete the expense and reverse its collection credits?" : "Delete this permanently?"}</p><Button variant="secondary" onClick={() => setConfirmDelete(false)} disabled={saving}>Keep it</Button><Button variant="danger" onClick={remove} disabled={saving}>Yes, delete</Button></> : <>{transaction && onDelete && <Button className="mr-auto" type="button" variant="ghost" onClick={() => setConfirmDelete(true)} disabled={saving}>Delete</Button>}<Button type="button" variant="secondary" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button><Button type="submit" form="transaction-form" disabled={saving}>{saving ? "Saving…" : transaction ? "Save changes" : "Save transaction"}</Button></>}>
    <form id="transaction-form" onSubmit={submit} className="form-stack">
      {!fixedKind && <Segmented value={kind} onChange={changeKind} ariaLabel="Transaction type" options={[{ value: "expense", label: "Expense" }, { value: "income", label: "Income" }, { value: "transfer", label: "Transfer" }]} />}
      <div className="form-grid">
        <Field label={`Amount (${sourceAccount?.currencyCode || "currency"})`} htmlFor="transaction-amount"><MoneyInput ref={amountRef} id="transaction-amount" value={amount} onValueChange={setAmount} onRejectedPaste={setError} /></Field>
        {tngTiming
          ? <Field label="Movement date & time" htmlFor="transaction-time" hint={transaction && !transaction.effectiveAt ? "Choose whether it occurred before or after the card balance update that day." : undefined}><Input id="transaction-time" type="datetime-local" step="60" value={effectiveAt} onChange={(e) => { setEffectiveAt(e.target.value); setDate(e.target.value.slice(0, 10)); }} /></Field>
          : <Field label="Date" htmlFor="transaction-date"><Input id="transaction-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>}
      </div>
      <Field label={kind === "transfer" ? "From account" : "Account"} htmlFor="transaction-account"><Select id="transaction-account" value={accountId} disabled={!!fixedAccountId} onChange={(e) => { const nextId = e.target.value; const nextAccount = snapshot.accounts.find((item) => item.id === nextId); setAccountId(nextId); if (destinationAccount && destinationAccount.currencyCode !== nextAccount?.currencyCode) setDestinationId(""); }}><option value="" disabled>Choose an account</option>{availableAccounts.filter((item) => item.id !== fixedDestinationId && (!fixedDestinationId || item.currencyCode === snapshot.accounts.find((account) => account.id === fixedDestinationId)?.currencyCode)).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></Field>
      {kind === "transfer" ? <><div className="transfer-preview"><span>{sourceName || "From"}</span><ArrowRight size={16} /><span>{destinationName || "To"}</span></div><Field label="To account" htmlFor="destination-account"><Select id="destination-account" value={destinationId} disabled={!!fixedDestinationId} onChange={(e) => setDestinationId(e.target.value)}><option value="" disabled>Choose a destination</option>{availableAccounts.filter((item) => item.id !== accountId && (!sourceAccount || item.currencyCode === sourceAccount.currencyCode)).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></Field></>
      : <Field label="Category" htmlFor="transaction-category"><CategoryPicker id="transaction-category" kind={kind} categories={snapshot.categories} value={category} onChange={setCategory} onCreate={onCreateCategory} currentHistorical={transaction?.category} /></Field>}
      <Field label="Description (optional)" htmlFor="transaction-description"><Textarea id="transaction-description" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Add a short note" maxLength={240} /></Field>
      {kind === "expense" && <section className="collection-editor"><div className="collection-editor-heading"><div><strong>Collect from others</strong><span>Optional</span></div><Button type="button" size="sm" variant="secondary" onClick={addCollection}><Plus size={14} /> Add person</Button></div>{collections.length > 0 && <div className="collection-rows">{collections.map((row) => <div className="collection-row" key={row.key}><div className="collection-row-main"><Input aria-label="Person name" value={row.personName} onChange={(event) => updateCollection(row.key, { personName: event.target.value })} placeholder="Name" maxLength={80} /><MoneyInput aria-label={`Amount to collect from ${row.personName || "person"}`} value={row.amount} onValueChange={(value) => updateCollection(row.key, { amount: value })} onRejectedPaste={setError} placeholder="Amount" /><label className="collection-check"><input type="checkbox" checked={row.collected} onChange={(event) => toggleCollected(row, event.target.checked)} /><span>Collected</span></label><button type="button" className="collection-remove" onClick={() => removeCollection(row)} aria-label={`Remove ${row.personName || "collection row"}`}><Trash2 size={15} /></button></div>{row.collected && <div className="collection-received"><span>Received into</span><Select aria-label={`Receiving account for ${row.personName || "collection"}`} value={row.receivingAccountId || accountId} onChange={(event) => updateCollection(row.key, { receivingAccountId: event.target.value })}>{snapshot.accounts.filter((item) => item.type === "liquid" && !item.deletedAt && (!sourceAccount || item.currencyCode === sourceAccount.currencyCode)).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</Select><Input aria-label={`Collection date for ${row.personName || "collection"}`} type="date" value={row.collectedDate || todayIso()} onChange={(event) => updateCollection(row.key, { collectedDate: event.target.value })} /></div>}</div>)}</div>}</section>}
    </form>
  </Dialog>;
}

function InvestmentTransactionDialog({ open, onOpenChange, snapshot, transaction, initialAccountId, onSubmit, onDelete }: TransactionDialogProps) {
  const investmentAccounts = snapshot.accounts.filter((item) => item.type === "investment" && !item.deletedAt);
  const tngAccountIds = new Set(snapshot.tngCards.map((card) => card.accountId));
  const currentCashEndpoint = transaction?.accountId && snapshot.accounts.find((item) => item.id === transaction.accountId)?.type === "liquid" ? transaction.accountId : transaction?.destinationAccountId;
  const cashAccounts = snapshot.accounts.filter((item) => item.type === "liquid" && !item.deletedAt && (!tngAccountIds.has(item.id) || item.id === currentCashEndpoint));
  const [action, setAction] = useState<"invest" | "withdraw">("invest");
  const [investmentId, setInvestmentId] = useState(""); const [cashId, setCashId] = useState("");
  const [amount, setAmount] = useState(""); const [date, setDate] = useState(todayIso()); const [description, setDescription] = useState("");
  const [error, setError] = useState(""); const [saving, setSaving] = useState(false); const [confirmDelete, setConfirmDelete] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);
  const fixedInvestment = !!initialAccountId && investmentAccounts.some((item) => item.id === initialAccountId) && !transaction;
  const selectedInvestment = investmentAccounts.find((item) => item.id === investmentId);
  const compatibleCashAccounts = cashAccounts.filter((item) => !selectedInvestment || item.currencyCode === selectedInvestment.currencyCode);
  useEffect(() => {
    if (!open) return;
    const originalSource = transaction ? snapshot.accounts.find((item) => item.id === transaction.accountId) : null;
    const originalDestination = transaction ? snapshot.accounts.find((item) => item.id === transaction.destinationAccountId) : null;
    const sourceIsInvestment = originalSource?.type === "investment";
    const destinationIsInvestment = originalDestination?.type === "investment";
    const originalInvestment = sourceIsInvestment ? originalSource : destinationIsInvestment ? originalDestination : null;
    const originalCash = originalSource?.type === "liquid" ? originalSource : originalDestination?.type === "liquid" ? originalDestination : null;
    setAction(sourceIsInvestment ? "withdraw" : "invest");
    setInvestmentId(transaction ? originalInvestment && !originalInvestment.deletedAt ? originalInvestment.id : "" : initialAccountId || investmentAccounts[0]?.id || "");
    setCashId(transaction ? originalCash && !originalCash.deletedAt ? originalCash.id : "" : "");
    setAmount(transaction ? moneyInput(transaction.amount) : ""); setDate(transaction?.date || todayIso());
    setDescription(transaction?.description || ""); setError(""); setConfirmDelete(false);
    window.setTimeout(() => amountRef.current?.focus(), 50);
  }, [open, transaction, initialAccountId, snapshot.accounts, snapshot.tngCards]);
  async function submit(event: FormEvent) {
    event.preventDefault(); const minor = parseMoney(amount);
    if (minor === null || minor <= 0) return setError("Enter an amount greater than zero.");
    if (!investmentId) return setError("Choose an investment.");
    if (!cashId) return setError("Add or choose a liquid cash account for this movement.");
    if (!date) return setError("Choose a transaction date.");
    const source = snapshot.accounts.find((item) => item.id === (action === "invest" ? cashId : investmentId))!;
    const destination = snapshot.accounts.find((item) => item.id === (action === "invest" ? investmentId : cashId))!;
    if (source.currencyCode !== destination.currencyCode) return setError("Investment transfers require accounts with the same currency.");
    setSaving(true); setError("");
    try {
      await onSubmit({ kind: "transfer", amount: minor, rate: source.currentRate, destinationAmount: minor, accountId: action === "invest" ? cashId : investmentId,
        destinationAccountId: action === "invest" ? investmentId : cashId, category: null, date, effectiveAt: null,
        description: description || null });
      onOpenChange(false);
    } catch (reason) { setError(errorMessage(reason, "Could not save this investment movement.")); }
    finally { setSaving(false); }
  }
  async function remove() {
    if (!onDelete) return; setSaving(true); setError("");
    try { await onDelete(); onOpenChange(false); }
    catch (reason) { setError(errorMessage(reason, "Could not delete this investment movement.")); setConfirmDelete(false); }
    finally { setSaving(false); }
  }
  return <Dialog open={open} onOpenChange={(value) => !saving && onOpenChange(value)} title={transaction ? "Edit investment movement" : "Add investment movement"}
    description="Record money invested or withdrawn. Market changes belong in valuation updates."
    error={error}
    footer={confirmDelete ? <><p className="mr-auto text-sm text-red-700">Delete this permanently?</p><Button variant="secondary" onClick={() => setConfirmDelete(false)} disabled={saving}>Keep it</Button><Button variant="danger" onClick={remove} disabled={saving}>Yes, delete</Button></> : <>{transaction && onDelete && <Button className="mr-auto" type="button" variant="ghost" onClick={() => setConfirmDelete(true)} disabled={saving}>Delete</Button>}<Button type="button" variant="secondary" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button><Button type="submit" form="investment-transaction-form" disabled={saving}>{saving ? "Saving…" : transaction ? "Save changes" : action === "invest" ? "Record investment" : "Record withdrawal"}</Button></>}>
    <form id="investment-transaction-form" onSubmit={submit} className="form-stack">
      <Segmented value={action} onChange={setAction} ariaLabel="Investment movement type" options={[{ value: "invest", label: "Invest" }, { value: "withdraw", label: "Withdraw" }]} />
      <div className="form-grid"><Field label={`Amount (${snapshot.accounts.find((item) => item.id === (action === "invest" ? cashId : investmentId))?.currencyCode || "currency"})`} htmlFor="investment-amount"><MoneyInput ref={amountRef} id="investment-amount" value={amount} onValueChange={setAmount} onRejectedPaste={setError} /></Field><Field label="Date" htmlFor="investment-date"><Input id="investment-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field></div>
      <Field label="Investment" htmlFor="investment-account"><Select id="investment-account" value={investmentId} disabled={fixedInvestment} onChange={(e) => { const nextId = e.target.value; const nextInvestment = investmentAccounts.find((item) => item.id === nextId); setInvestmentId(nextId); if (cashId && snapshot.accounts.find((item) => item.id === cashId)?.currencyCode !== nextInvestment?.currencyCode) setCashId(""); }}><option value="" disabled>Choose an investment</option>{investmentAccounts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></Field>
      <Field label={action === "invest" ? "Paid from" : "Deposit to"} htmlFor="investment-cash-account"><Select id="investment-cash-account" value={cashId} onChange={(e) => setCashId(e.target.value)}><option value="" disabled>Choose liquid cash</option>{compatibleCashAccounts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></Field>
      <Field label="Note (optional)" htmlFor="investment-description"><Textarea id="investment-description" value={description} onChange={(e) => setDescription(e.target.value)} placeholder={action === "invest" ? "e.g. Monthly contribution" : "e.g. Partial withdrawal"} maxLength={240} /></Field>
    </form>
  </Dialog>;
}

export function ValuationDialog({ open, onOpenChange, account, currency, onSubmit }: {
  open: boolean; onOpenChange: (value: boolean) => void; account: Account | null; currency: string; onSubmit: AsyncSubmit<ValuationInput>;
}) {
  const [value, setValue] = useState(""); const [date, setDate] = useState(todayIso()); const [note, setNote] = useState("");
  const [error, setError] = useState(""); const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) { setValue(""); setDate(todayIso()); setNote(""); setError(""); } }, [open]);
  async function submit(event: FormEvent) {
    event.preventDefault(); const minor = parseMoney(value); if (minor === null) return setError("Enter a current value."); if (!account) return;
    setSaving(true); setError(""); try { await onSubmit({ accountId: account.id, value: minor, date, note: note || null }); onOpenChange(false); }
    catch (reason) { setError(errorMessage(reason, "Could not save this valuation.")); } finally { setSaving(false); }
  }
  return <Dialog open={open} onOpenChange={onOpenChange} title="Update current value" description={`Record a new value for ${account?.name || "this asset"}. This will not count as income.`} error={error}
    footer={<><Button variant="secondary" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button><Button type="submit" form="valuation-form" disabled={saving}>{saving ? "Saving…" : "Save value"}</Button></>}>
    <form id="valuation-form" onSubmit={submit} className="form-stack"><Field label={`Current value (${currency})`} htmlFor="valuation-value"><MoneyInput id="valuation-value" value={value} onValueChange={setValue} onRejectedPaste={setError} autoFocus /></Field><Field label="Valuation date" htmlFor="valuation-date"><Input id="valuation-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field><Field label="Note (optional)" htmlFor="valuation-note"><Input id="valuation-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Month-end statement" maxLength={120} /></Field></form>
  </Dialog>;
}

export function TngSetupDialog({ open, onOpenChange, snapshot, onSubmit }: {
  open: boolean; onOpenChange: (value: boolean) => void; snapshot: Snapshot; onSubmit: AsyncSubmit<TngSetupInput>;
}) {
  const [name, setName] = useState("TNG Card");
  const [balance, setBalance] = useState(""); const [effectiveAt, setEffectiveAt] = useState(localDateTimeInput());
  const [error, setError] = useState(""); const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) { setName("TNG Card"); setBalance(""); setEffectiveAt(localDateTimeInput()); setError(""); } }, [open]);
  async function submit(event: FormEvent) {
    event.preventDefault(); const minor = parseMoney(balance);
    if (minor === null) return setError("Enter the actual card balance.");
    if (!effectiveAt) return setError("Choose the baseline date and time.");
    if (!name.trim()) return setError("Enter a card name.");
    setSaving(true); setError("");
    try { await onSubmit({ cardName: name, baseline: { reportedBalance: minor, effectiveAt: normalizeLocalDateTime(effectiveAt) } }); onOpenChange(false); }
    catch (reason) { setError(errorMessage(reason, "Could not set up the TNG card.")); } finally { setSaving(false); }
  }
  return <Dialog open={open} onOpenChange={(value) => !saving && onOpenChange(value)} title="Set up TNG Card" description="Name the card and start reconciliation from a balance you have actually checked." error={error} footer={<><Button variant="secondary" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button><Button type="submit" form="tng-setup-form" disabled={saving}>{saving ? "Setting up…" : "Set baseline"}</Button></>}>
    <form id="tng-setup-form" onSubmit={submit} className="form-stack">
      <Field label="Card name" htmlFor="tng-name"><Input id="tng-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Family TNG Card" maxLength={80} /></Field>
      <div className="form-grid"><Field label={`Baseline balance (${snapshot.settings.currency})`} htmlFor="tng-baseline"><MoneyInput id="tng-baseline" value={balance} onValueChange={setBalance} onRejectedPaste={setError} /></Field><Field label="Balance date & time" htmlFor="tng-baseline-time"><Input id="tng-baseline-time" type="datetime-local" value={effectiveAt} onChange={(e) => setEffectiveAt(e.target.value)} /></Field></div>
      <p className="field-hint">This balance is the starting point. Family usage is inferred only between later balance updates.</p>
    </form>
  </Dialog>;
}

export function TngCheckpointDialog({ open, onOpenChange, currency, checkpoint, onSubmit }: {
  open: boolean; onOpenChange: (value: boolean) => void; currency: string; checkpoint?: TngCheckpoint | null; onSubmit: AsyncSubmit<TngCheckpointInput>;
}) {
  const [balance, setBalance] = useState(""); const [effectiveAt, setEffectiveAt] = useState(localDateTimeInput());
  const [error, setError] = useState(""); const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) { setBalance(checkpoint ? moneyInput(checkpoint.reportedBalance) : ""); setEffectiveAt(checkpoint?.effectiveAt.slice(0, 16) || localDateTimeInput()); setError(""); } }, [open, checkpoint]);
  async function submit(event: FormEvent) {
    event.preventDefault(); const minor = parseMoney(balance); if (minor === null) return setError("Enter the actual card balance."); if (!effectiveAt) return setError("Choose when you checked it.");
    setSaving(true); setError(""); try { await onSubmit({ reportedBalance: minor, effectiveAt: normalizeLocalDateTime(effectiveAt) }); onOpenChange(false); }
    catch (reason) { setError(errorMessage(reason, "Could not save this balance update.")); } finally { setSaving(false); }
  }
  return <Dialog open={open} onOpenChange={(value) => !saving && onOpenChange(value)} title={checkpoint ? "Correct balance update" : "Update TNG balance"} description="Qian compares this checkpoint with recorded movements since the previous report." error={error} footer={<><Button variant="secondary" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button><Button type="submit" form="tng-checkpoint-form" disabled={saving}>{saving ? "Calculating…" : "Save balance"}</Button></>}>
    <form id="tng-checkpoint-form" className="form-stack" onSubmit={submit}><div className="form-grid"><Field label={`Actual remaining balance (${currency})`} htmlFor="tng-balance"><MoneyInput id="tng-balance" value={balance} onValueChange={setBalance} onRejectedPaste={setError} autoFocus /></Field><Field label="Checked at" htmlFor="tng-balance-time"><Input id="tng-balance-time" type="datetime-local" value={effectiveAt} onChange={(e) => setEffectiveAt(e.target.value)} /></Field></div></form>
  </Dialog>;
}
