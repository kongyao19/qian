import { DatePicker } from "./DatePicker";
import { AccountPicker, ThemedSelect } from "./AccountPicker";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Check, ChevronDown, Plus, Search, Trash2 } from "lucide-react";
import type {
  Account, AccountInput, AccountType, Category, CategoryKind, CurrencyDefinition, ExpenseCollectionInput, FinanceTransaction, Snapshot,
  TngCheckpoint, TngCheckpointInput, TngSetupInput, TransactionInput, TransactionKind, ValuationInput,
} from "../data/types";
import { DEFAULT_EXPENSE_CATEGORIES } from "../data/types";
import { ACCOUNT_COLORS, ACCOUNT_COLOR_OPTIONS } from "../data/types";
import { collectionReceivingAccounts } from "../data/validation";
import { accountCurrencies, accountCurrency, toMyr } from "../data/currency";
import { investmentSummary } from "../data/calculations";
import { accountTextColor, errorMessage, moneyInput, parseMoney, todayIso } from "../lib/utils";
import { Button, Dialog, Field, Input, MoneyInput, Segmented, Textarea } from "./ui";

type AsyncSubmit<T> = (input: T) => Promise<void>;
type CollectionDraft = Omit<ExpenseCollectionInput, "amount" | "receivedAmount" | "receivedCurrencyCode"> & { key: string; amount: string };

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

function CurrencyPicker({ id = "account-currency", currencies, value, disabled, currentCode, onChange, onAddCurrency }: {
  id?: string; currencies: CurrencyDefinition[]; value: string; disabled: boolean; currentCode?: string; onChange: (code: string) => void; onAddCurrency: () => void;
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
  return <div className="category-picker" ref={root} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) { setOpen(false); setQuery(value); } }}>
    <div className="category-input-wrap"><Search size={15} /><Input id={id} role="combobox" aria-expanded={open} aria-controls={`${id}-list`} autoComplete="off" disabled={disabled}
      aria-activedescendant={open ? filtered[active] ? `${id}-option-${filtered[active].code}` : `${id}-create` : undefined}
      value={query} onClick={() => { if (!disabled) { setQuery(""); setOpen(true); setActive(0); } }} onFocus={() => { if (!disabled) { setQuery(""); setOpen(true); setActive(0); } }}
      onChange={(event) => { setQuery(event.target.value.toUpperCase()); setOpen(true); setActive(0); }}
      onKeyDown={(event) => {
        if (event.key === "Escape") { setOpen(false); setQuery(value); }
        if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); setActive((index) => Math.min(index + 1, filtered.length)); }
        if (event.key === "ArrowUp") { event.preventDefault(); setOpen(true); setActive((index) => Math.max(0, index - 1)); }
        if (event.key === "Enter" && open) { event.preventDefault(); if (filtered[active]) choose(filtered[active].code); else { setOpen(false); setQuery(value); onAddCurrency(); } }
      }} placeholder="Search currencies" /><ChevronDown size={15} /></div>
    {open && <div className="category-popover"><div className="category-options" id={`${id}-list`} role="listbox">
      {filtered.length ? filtered.map((item, index) => <button type="button" id={`${id}-option-${item.code}`} role="option" aria-selected={item.code === value} className={index === active ? "active" : ""} key={item.code} onMouseEnter={() => setActive(index)} onClick={() => choose(item.code)}><span><strong>{item.code}</strong> — {item.name}</span>{item.code === value && <Check size={15} />}</button>) : <p className="category-empty">No matching currency</p>}
      <button type="button" id={`${id}-create`} role="option" aria-selected={false} className={`create-category${active === filtered.length ? " active" : ""}`} onMouseEnter={() => setActive(filtered.length)} onClick={() => { setOpen(false); setQuery(value); onAddCurrency(); }}><Plus size={14} /> Add a new currency</button>
    </div></div>}
  </div>;
}

export function AccountDialog({ open, onOpenChange, currencies, account, defaultType = "liquid", tngManaged = false, currencyLocked = false, typeLocked = false, onSubmit, onDelete, onCreateCurrency }: {
  open: boolean; onOpenChange: (value: boolean) => void; currencies: CurrencyDefinition[]; account?: Account | null;
  defaultType?: AccountType; tngManaged?: boolean; currencyLocked?: boolean; typeLocked?: boolean; onSubmit: AsyncSubmit<AccountInput>;
  onDelete?: () => Promise<void>;
  onCreateCurrency: (input: Pick<CurrencyDefinition, "code" | "name" | "symbol">) => Promise<CurrencyDefinition>;
}) {
  const [name, setName] = useState("");
  const [type, setType] = useState<AccountType>(defaultType);
  const [opening, setOpening] = useState("0.00");
  const [color, setColor] = useState<string>(ACCOUNT_COLORS[0]);
  const [colorsExpanded, setColorsExpanded] = useState(false);
  const [currencyCode, setCurrencyCode] = useState("MYR"); const [rate, setRate] = useState("1.00");
  const [additionalCurrencies, setAdditionalCurrencies] = useState<Array<{ currencyCode: string; opening: string; rate: string }>>([]);
  const [nextCurrency, setNextCurrency] = useState("");
  const [addingCurrency, setAddingCurrency] = useState<"primary" | "additional" | null>(null); const [currencyError, setCurrencyError] = useState(""); const [creatingCurrency, setCreatingCurrency] = useState(false); const [newCode, setNewCode] = useState(""); const [newName, setNewName] = useState(""); const [newSymbol, setNewSymbol] = useState("");
  const [error, setError] = useState(""); const [saving, setSaving] = useState(false); const [confirmDelete, setConfirmDelete] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return;
    setColorsExpanded(false);
    setName(account?.name || ""); setType(accountDialogType(account, defaultType));
    setOpening(account ? moneyInput(account.openingBalance) : "0.00"); setColor(account?.color || ACCOUNT_COLORS[0]);
    const holdings = account ? accountCurrencies(account) : [];
    setCurrencyCode(holdings[0]?.currencyCode || "MYR"); setRate(moneyInput(holdings[0]?.currentRate ?? 100));
    setAdditionalCurrencies(holdings.slice(1).map((item) => ({ currencyCode: item.currencyCode, opening: moneyInput(item.openingBalance), rate: moneyInput(item.currentRate) })));
    setNextCurrency(""); setAddingCurrency(null); setError(""); setConfirmDelete(false);
    window.setTimeout(() => nameRef.current?.focus(), 50);
  }, [open, account, defaultType]);
  function openCurrencyDialog(target: "primary" | "additional") {
    setNewCode(""); setNewName(""); setNewSymbol(""); setCurrencyError(""); setAddingCurrency(target);
  }
  async function createCurrency(event: FormEvent) {
    event.preventDefault(); event.stopPropagation();
    if (creatingCurrency) return;
    setCreatingCurrency(true); setCurrencyError("");
    try {
      const created = await onCreateCurrency({ code: newCode, name: newName, symbol: newSymbol || null });
      if (addingCurrency === "additional") setNextCurrency(created.code);
      else { setCurrencyCode(created.code); setRate(created.code === "MYR" ? "1.00" : "0.00"); }
      setAddingCurrency(null);
    } catch (reason) { setCurrencyError(errorMessage(reason, "Could not add currency.")); }
    finally { setCreatingCurrency(false); }
  }
  async function submit(event: FormEvent) {
    event.preventDefault(); const amount = parseMoney(opening);
    if (!name.trim()) return setError("Enter an account name.");
    if (type === "investment" && additionalCurrencies.length) return setError("Investment accounts support only one currency. Remove additional currencies before saving.");
    if (amount === null) return setError("Enter an opening balance.");
    const parsedRate = currencyCode === "MYR" ? 100 : parseMoney(rate);
    if (!currencies.some((item) => item.code === currencyCode && (!item.archived || item.code === account?.currencyCode))) return setError("Choose an available currency.");
    if (parsedRate === null || parsedRate <= 0) return setError("Enter a positive conversion rate.");
    const currencyBalances = [{ currencyCode, openingBalance: amount, currentRate: parsedRate, rateUpdatedAt: account?.rateUpdatedAt || "" }];
    for (const item of additionalCurrencies) {
      const itemOpening = parseMoney(item.opening); const itemRate = item.currencyCode === "MYR" ? 100 : parseMoney(item.rate);
      if (itemOpening === null) return setError(`Enter an opening balance for ${item.currencyCode}.`);
      if (itemRate === null || itemRate <= 0) return setError(`Enter a positive conversion rate for ${item.currencyCode}.`);
      currencyBalances.push({ currencyCode: item.currencyCode, openingBalance: itemOpening, currentRate: itemRate, rateUpdatedAt: "" });
    }
    setSaving(true); setError("");
    try { await onSubmit({ name, type, openingBalance: amount, color, currencyCode, currentRate: parsedRate, currencyBalances }); onOpenChange(false); }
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
    footer={confirmDelete ? <><p className="mr-auto text-sm text-red-700">{account?.type === "investment" ? "Remove this investment from active accounts? Withdrawn cash and gain/loss history will be preserved." : "Remove this account? All transactions except transfers will be deleted."}</p><Button type="button" variant="secondary" onClick={() => setConfirmDelete(false)} disabled={saving}>Keep it</Button><Button type="button" variant="danger" onClick={() => void remove()} disabled={saving}>{saving ? "Deleting…" : "Yes, remove"}</Button></> : <>{account && onDelete && <Button className="mr-auto" type="button" variant="danger" onClick={() => setConfirmDelete(true)} disabled={saving}>Delete</Button>}<Button type="button" variant="secondary" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button><Button type="submit" form="account-form" disabled={saving}>{saving ? "Saving…" : account ? "Save changes" : "Add account"}</Button></>}>
    <form id="account-form" onSubmit={submit} className="form-stack" autoComplete="off">
      <Field label="Account name" htmlFor="account-name"><Input ref={nameRef} id="account-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Daily wallet" maxLength={80} /></Field>
      <Field label="Account type" htmlFor="account-type" hint={tngManaged ? "TNG cards must remain Liquid cash for balance reconciliation." : typeLocked ? "Create a new account to use a different account type." : undefined}><ThemedSelect id="account-type" value={type} disabled={tngManaged || typeLocked} onChange={(value) => { const nextType = value as AccountType; if (nextType === "investment" && additionalCurrencies.length) { setError("Remove additional currencies before changing this account to an investment."); return; } setType(nextType); setNextCurrency(""); setError(""); }} options={[{"id":"liquid","name":"Liquid cash"}, {"id":"investment","name":"Investment"}]} /></Field>
      <Field label="Currency" htmlFor="account-currency" hint={currencyLocked ? "Create a new account to use a different currency." : "Click to view all currencies, or type to search."}><CurrencyPicker currencies={currencies.filter((item) => !additionalCurrencies.some((row) => row.currencyCode === item.code))} value={currencyCode} currentCode={account?.currencyCode} disabled={tngManaged || currencyLocked} onChange={(code) => { setCurrencyCode(code); if (nextCurrency === code) setNextCurrency(""); if (code !== currencyCode) setRate(code === "MYR" ? "1.00" : "0.00"); }} onAddCurrency={() => openCurrencyDialog("primary")} /></Field>
      <div className={type === "liquid" ? "account-currency-section" : "form-stack"}>
        {type === "liquid" && <div className="account-currency-heading"><strong>{currencyCode}</strong><span>Primary currency</span></div>}
        <div className={currencyCode !== "MYR" ? "form-grid" : undefined}>
          <Field label={type === "investment" ? "Initial money invested" : "Opening balance"} htmlFor="opening-balance" hint={tngManaged ? "Use TNG balance checkpoints to correct this value." : undefined}>
            <MoneyInput id="opening-balance" value={opening} onValueChange={setOpening} onRejectedPaste={setError} disabled={tngManaged} />
          </Field>
          {currencyCode !== "MYR" && <Field label={`Rate · 1 ${currencyCode} = RM`} htmlFor="account-rate" hint="Manual rate with two decimal places.">
            <MoneyInput id="account-rate" value={rate} onValueChange={setRate} onRejectedPaste={setError} disabled={tngManaged} />
          </Field>}
        </div>
        {currencyCode !== "MYR" && (parseMoney(rate) ?? 0) > 0 && parseMoney(opening) !== null && <p className="field-hint">MYR preview: {moneyInput(toMyr(parseMoney(opening)!, parseMoney(rate)) ?? 0)}</p>}
      </div>
      {!tngManaged && additionalCurrencies.map((item, index) => <section className="account-currency-section account-currency-extra" key={item.currencyCode} aria-labelledby={`heading-${item.currencyCode}`}>
        <div className="account-currency-heading"><strong id={`heading-${item.currencyCode}`}>{item.currencyCode}</strong><span>Additional currency</span></div>
        <div className="account-currency-fields">
          <Field label={type === "investment" ? "Initial money invested" : "Opening balance"} htmlFor={`opening-${item.currencyCode}`}><MoneyInput id={`opening-${item.currencyCode}`} value={item.opening} onValueChange={(value) => setAdditionalCurrencies((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, opening: value } : row))} onRejectedPaste={setError} /></Field>
          <Field label={`Rate · 1 ${item.currencyCode} = RM`} htmlFor={`rate-${item.currencyCode}`} hint={item.currencyCode === "MYR" ? "Fixed MYR rate." : "Manual rate with two decimal places."}><MoneyInput id={`rate-${item.currencyCode}`} value={item.currencyCode === "MYR" ? "1.00" : item.rate} disabled={item.currencyCode === "MYR"} onValueChange={(value) => setAdditionalCurrencies((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, rate: value } : row))} onRejectedPaste={setError} /></Field>
          <button type="button" className="category-icon-action category-icon-action-remove" aria-label={`Remove ${item.currencyCode}`} title={`Remove ${item.currencyCode}`} onClick={() => setAdditionalCurrencies((rows) => rows.filter((_, rowIndex) => rowIndex !== index))}><Trash2 size={16} /></button>
        </div>
      </section>)}
      {!tngManaged && type === "liquid" && <Field label="Add another currency (optional)" htmlFor="additional-currency" hint="Click to view all currencies, or type to search."><div className="form-grid"><CurrencyPicker id="additional-currency" currencies={currencies.filter((item) => item.code !== currencyCode && !additionalCurrencies.some((row) => row.currencyCode === item.code))} value={nextCurrency} disabled={false} onChange={setNextCurrency} onAddCurrency={() => openCurrencyDialog("additional")} /><Button type="button" variant="secondary" disabled={!nextCurrency} onClick={() => { setAdditionalCurrencies((rows) => [...rows, { currencyCode: nextCurrency, opening: "0.00", rate: nextCurrency === "MYR" ? "1.00" : "0.00" }]); setNextCurrency(""); }}><Plus size={14} /> Add currency</Button></div></Field>}
      <Field label="Card color" htmlFor="account-color-preview">
        <div className="account-color-options">
          <div id="account-color-options" role="radiogroup" aria-label="Account card color" className="color-picker">
            {(colorsExpanded ? ACCOUNT_COLOR_OPTIONS : ACCOUNT_COLOR_OPTIONS.slice(0, 8)).map((option) =>
              <button key={option.value} type="button" role="radio" aria-checked={color === option.value} aria-label={`Select ${option.name} account color`} title={option.name} className={color === option.value ? "selected" : ""} style={{ backgroundColor: option.value, color: accountTextColor(option.value) }} onClick={() => setColor(option.value)}>{color === option.value && <Check size={16} />}</button>
            )}
          </div>
          {!colorsExpanded && <button type="button" className="color-picker-toggle" aria-expanded={false} aria-controls="account-color-options" onClick={() => setColorsExpanded(true)}>More colors<ChevronDown size={14} /></button>}
        </div>
        <div id="account-color-preview" className="account-color-preview" style={{ backgroundColor: color, color: accountTextColor(color) }}><span>{name.trim() || "Account preview"}</span><strong>{moneyInput(parseMoney(opening) || 0)}</strong></div>
      </Field>
    </form>
    <Dialog open={open && addingCurrency !== null} onOpenChange={(value) => { if (!value && !creatingCurrency) setAddingCurrency(null); }} title="Create currency" description="Add a currency to your list and select it for this account." error={currencyError} width="sm"
      footer={<><Button type="button" variant="secondary" disabled={creatingCurrency} onClick={() => setAddingCurrency(null)}>Cancel</Button><Button type="submit" form="create-currency-form" disabled={creatingCurrency}>{creatingCurrency ? "Creating…" : "Create currency"}</Button></>}>
      <form id="create-currency-form" onSubmit={createCurrency} className="form-stack" autoComplete="off">
        <Field label="Code" htmlFor="new-currency-code"><Input id="new-currency-code" value={newCode} maxLength={3} disabled={creatingCurrency} onChange={(e) => setNewCode(e.target.value.toUpperCase())} placeholder="e.g. NZD" /></Field>
        <Field label="Display name" htmlFor="new-currency-name"><Input id="new-currency-name" value={newName} disabled={creatingCurrency} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. New Zealand Dollar" /></Field>
        <Field label="Symbol (optional)" htmlFor="new-currency-symbol"><Input id="new-currency-symbol" value={newSymbol} disabled={creatingCurrency} onChange={(e) => setNewSymbol(e.target.value)} placeholder="e.g. NZ$" /></Field>
      </form>
    </Dialog>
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
  async function create() {
    const name = query.trim(); if (!name) return setError("Enter a category name.");
    setCreating(true); setError("");
    try { const category = await onCreate(name, kind); onChange(category.name); setQuery(category.name); setOpen(false); }
    catch (reason) { setError(errorMessage(reason, "Could not create the category.")); }
    finally { setCreating(false); }
  }
  return <div className="category-picker" ref={root} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) { setOpen(false); setQuery(value); } }}>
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
    {open && <div className="category-popover"><div className="category-options" tabIndex={-1} id={`${id}-list`} role="listbox">
      {filtered.map((item, index) => <button type="button" id={`${id}-option-${item.id}`} role="option" aria-selected={item.name === value} className={index === active ? "active" : ""} key={item.id} onMouseEnter={() => setActive(index)} onClick={() => { onChange(item.name); setQuery(item.name); setOpen(false); }}><span>{item.name}</span>{item.name === value && <Check size={15} />}</button>)}
      {!exact && query.trim() && <button type="button" className="create-category" onClick={create} disabled={creating}><Plus size={15} /><span>{creating ? "Creating…" : `Create “${query.trim()}”`}</span></button>}
      {!filtered.length && (exact || !query.trim()) && <p>No matching categories.</p>}
    </div></div>}
    {error && <p className="field-error" role="alert">{error}</p>}
  </div>;
}

type TransactionDialogProps = {
  open: boolean; onOpenChange: (value: boolean) => void; snapshot: Snapshot; transaction?: FinanceTransaction | null;
  initialKind?: TransactionKind; initialAccountId?: string; initialDestinationId?: string; fixedKind?: TransactionKind;
  fixedAccountId?: string; fixedDestinationId?: string; onSubmit: AsyncSubmit<TransactionInput>;
  onDelete?: () => Promise<void>; onCreateCategory: (name: string, kind: CategoryKind) => Promise<Category>;
  mode?: "standard" | "investment"; tngCard?: boolean;
};

export function TransactionDialog(props: TransactionDialogProps) {
  return props.mode === "investment" ? <InvestmentTransactionDialog {...props} /> : <StandardTransactionDialog {...props} />;
}

function StandardTransactionDialog({ open, onOpenChange, snapshot, transaction, initialKind = "expense", initialAccountId,
  initialDestinationId, fixedKind, fixedAccountId, fixedDestinationId, onSubmit, onDelete, onCreateCategory, tngCard = false }: TransactionDialogProps) {
  const [kind, setKind] = useState<TransactionKind>(initialKind); const [amount, setAmount] = useState("0.00");
  const [accountId, setAccountId] = useState(""); const [destinationId, setDestinationId] = useState("");
  const [currencyCode, setCurrencyCode] = useState("MYR");
  const [category, setCategory] = useState(""); const [date, setDate] = useState(todayIso());
  const [description, setDescription] = useState(""); const [error, setError] = useState("");
  const [collections, setCollections] = useState<CollectionDraft[]>([]);
  const sourceIsTng = snapshot.tngCards.some((card) => card.accountId === accountId);
  const receivingAccounts = collectionReceivingAccounts(snapshot, currencyCode);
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
    setKind(startingKind); setAmount(transaction ? moneyInput(transaction.amount) : "0.00");
    const originalAccountActive = !!transaction && snapshot.accounts.some((item) => item.id === transaction.accountId && !item.deletedAt);
    const originalDestinationActive = !!transaction?.destinationAccountId && snapshot.accounts.some((item) => item.id === transaction.destinationAccountId && !item.deletedAt);
    setAccountId(transaction ? originalAccountActive ? transaction.accountId : "" : fixedAccountId || preferredAccount);
    setDestinationId(transaction ? originalDestinationActive ? transaction.destinationAccountId || "" : "" : fixedDestinationId || "");
    const startingAccountId = transaction ? transaction.accountId : fixedAccountId || preferredAccount;
    setCurrencyCode(transaction?.currencyCode || accountCurrencies(snapshot.accounts.find((item) => item.id === startingAccountId) || availableAccounts[0]!).at(0)?.currencyCode || "MYR");
    setCategory(transactionCategoryOnOpen(transaction)); setDate(transaction?.date || todayIso());
    setDescription(transaction?.description || ""); setError(""); setConfirmDelete(false);
    setCollections(transaction ? snapshot.expenseCollections.filter((item) => item.transactionId === transaction.id).map((item) => ({ key: item.id, id: item.id, personName: item.personName, amount: moneyInput(item.amount), collected: item.collected, receivingAccountId: item.receivingAccountId, collectedDate: item.collectedDate })) : []);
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
    if (kind === "transfer" && (!destinationId || accountId === destinationId)) return setError("Choose two different accounts for a transfer.");
    const source = snapshot.accounts.find((item) => item.id === accountId);
    const destination = snapshot.accounts.find((item) => item.id === destinationId);
    const sourceHolding = source ? accountCurrency(source, currencyCode) : null;
    if (kind === "transfer" && !accountCurrency(destination, currencyCode)) return setError("The destination account does not support that currency.");
    const parsedRate = currencyCode === "MYR" ? 100 : sourceHolding?.currentRate;
    if (!parsedRate || parsedRate <= 0) return setError("Set a conversion rate on the selected account first.");
    if (kind !== "transfer" && !category.trim()) return setError("Choose or create a category.");
    if (sourceIsTng && collections.length) return setError("Remove existing collections before saving this TNG expense.");
    const collectionInputs: ExpenseCollectionInput[] = [];
    for (const row of collections) {
      const rowAmount = parseMoney(row.amount);
      if (!row.personName.trim()) return setError("Enter a name for every collection row.");
      if (rowAmount === null || rowAmount <= 0) return setError("Every collection amount must be greater than zero.");
      const receivingId = row.collected ? row.receivingAccountId : null;
      const receiving = receivingAccounts.find((item) => item.id === receivingId);
      const receivedCurrencyCode = row.collected ? currencyCode : null;
      if (row.collected && !receiving) return setError("Choose a non-TNG receiving account with the expense currency.");
      const actualReceived = row.collected ? rowAmount : null;
      collectionInputs.push({ id: row.id, personName: row.personName, amount: rowAmount, receivedAmount: actualReceived, receivedCurrencyCode, collected: row.collected, receivingAccountId: receivingId, collectedDate: row.collected ? row.collectedDate || todayIso() : null });
    }
    if (collectionInputs.reduce((sum, row) => sum + row.amount, 0) > minor) return setError("Total collection amounts cannot exceed the original expense.");
    setSaving(true); setError("");
    try {
      await onSubmit({ kind, amount: minor, currencyCode, destinationCurrencyCode: kind === "transfer" ? currencyCode : null, rate: parsedRate, destinationAmount: kind === "transfer" ? minor : null, accountId, destinationAccountId: kind === "transfer" ? destinationId : null,
        category: kind === "transfer" ? null : category, date,
        effectiveAt: null, description: description || null, collections: kind === "expense" ? collectionInputs : [] });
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
  const addCollection = () => setCollections((items) => [...items, { key: `draft_${Date.now()}_${items.length}`, personName: "", amount: "0.00", collected: false, receivingAccountId: null, collectedDate: null }]);
  const updateCollection = (key: string, input: Partial<CollectionDraft>) => setCollections((items) => items.map((item) => item.key === key ? { ...item, ...input } : item));
  const removeCollection = (row: CollectionDraft) => { if (row.collected && !window.confirm(`Remove ${row.personName || "this person"}? The linked collection credit will be reversed.`)) return; setCollections((items) => items.filter((item) => item.key !== row.key)); };
  const toggleCollected = (row: CollectionDraft, collected: boolean) => {
    const receivingId = receivingAccounts.find((item) => item.id === row.receivingAccountId)?.id
      || receivingAccounts.find((item) => item.id === accountId)?.id || null;
    updateCollection(row.key, { collected, receivingAccountId: collected ? receivingId : null,
      collectedDate: collected ? row.collectedDate || todayIso() : null });
  };
  function changeCollectionCurrency(code: string) {
    const eligible = collectionReceivingAccounts(snapshot, code);
    setCollections((items) => items.map((row) => ({ ...row,
      receivingAccountId: eligible.some((account) => account.id === row.receivingAccountId) ? row.receivingAccountId : null,
    })));
  }
  return <Dialog open={open} onOpenChange={(value) => !saving && onOpenChange(value)} title={transaction ? "Edit transaction" : tngCard ? fixedKind === "transfer" ? "Reload TNG card" : fixedKind === "expense" ? "Add TNG expense" : "Add TNG card movement" : "Add cash transaction"}
    width={kind === "expense" ? "lg" : "md"}
    error={error}
    footer={confirmDelete ? <><p className="mr-auto text-sm text-red-700">{collections.some((item) => item.collected) ? "Delete the expense and reverse its collection credits?" : "Delete this permanently?"}</p><Button variant="secondary" onClick={() => setConfirmDelete(false)} disabled={saving}>Keep it</Button><Button variant="danger" onClick={remove} disabled={saving}>Yes, delete</Button></> : <>{transaction && onDelete && <Button className="mr-auto" type="button" variant="danger" onClick={() => setConfirmDelete(true)} disabled={saving}>Delete</Button>}<Button type="button" variant="secondary" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button><Button type="submit" form="transaction-form" disabled={saving}>{saving ? "Saving…" : transaction ? "Save changes" : "Save transaction"}</Button></>}>
    <form id="transaction-form" onSubmit={submit} className="form-stack">
      {!fixedKind && <Segmented value={kind} onChange={changeKind} ariaLabel="Transaction type" options={[{ value: "expense", label: "Expense" }, { value: "income", label: "Income" }, { value: "transfer", label: "Transfer" }]} />}
      <div className="form-grid">
        <Field label={`Amount (${currencyCode || "currency"})`} htmlFor="transaction-amount"><MoneyInput ref={amountRef} id="transaction-amount" value={amount} onValueChange={setAmount} onRejectedPaste={setError} /></Field>
        <Field label="Date" htmlFor="transaction-date"><DatePicker id="transaction-date" value={date} onChange={(value) => setDate(value)} /></Field>
      </div>
      <Field label={kind === "transfer" ? "From account" : "Account"} htmlFor="transaction-account"><AccountPicker id="transaction-account" value={accountId} disabled={!!fixedAccountId} onChange={(value) => { const nextId = value; if (collections.length && snapshot.tngCards.some((card) => card.accountId === nextId)) { setError("Remove collection rows before switching to a TNG card."); return; } const nextAccount = snapshot.accounts.find((item) => item.id === nextId); const nextCode = accountCurrencies(nextAccount!)[0]?.currencyCode || "MYR"; setAccountId(nextId); setCurrencyCode(nextCode); changeCollectionCurrency(nextCode); if (destinationAccount && !accountCurrency(destinationAccount, nextCode)) setDestinationId(""); }} placeholder="Choose an account" accounts={availableAccounts.filter((item) => item.id !== fixedDestinationId && (!fixedDestinationId || accountCurrencies(item).some((holding) => accountCurrency(snapshot.accounts.find((account) => account.id === fixedDestinationId)!, holding.currencyCode))))} /></Field>
      {sourceAccount && accountCurrencies(sourceAccount).length > 1 && <Field label="Currency" htmlFor="transaction-currency"><ThemedSelect id="transaction-currency" value={currencyCode} onChange={(value) => { setCurrencyCode(value); changeCollectionCurrency(value); if (destinationAccount && !accountCurrency(destinationAccount, value)) setDestinationId(""); }} options={accountCurrencies(sourceAccount).map((item) => ({ id: item.currencyCode, name: item.currencyCode }))} /></Field>}
      {kind === "transfer" ? <><div className="transfer-preview"><span>{sourceName || "From"}</span><ArrowRight size={16} /><span>{destinationName || "To"}</span></div><Field label="To account" htmlFor="destination-account"><AccountPicker id="destination-account" value={destinationId} disabled={!!fixedDestinationId} onChange={(value) => setDestinationId(value)} placeholder="Choose a destination" accounts={availableAccounts.filter((item) => item.id !== accountId && accountCurrencies(item).some((holding) => holding.currencyCode === currencyCode))} /></Field></>
      : <Field label="Category" htmlFor="transaction-category"><CategoryPicker id="transaction-category" kind={kind} categories={snapshot.categories} value={category} onChange={setCategory} onCreate={onCreateCategory} currentHistorical={transaction?.category} /></Field>}
      <Field label="Description (optional)" htmlFor="transaction-description"><Textarea id="transaction-description" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Add a short note" maxLength={240} /></Field>
      {sourceIsTng && collections.length > 0 && <div className="safety-note"><span>TNG expenses no longer support collections.</span><Button type="button" variant="secondary" onClick={() => { if (window.confirm("Remove these existing collections? Any linked collection credits will be reversed when you save.")) setCollections([]); }}>Remove collections</Button></div>}
      {kind === "expense" && !sourceIsTng && <section className="collection-editor"><div className="collection-editor-heading"><div><strong>Collect from others</strong><span>Optional</span></div><Button type="button" size="sm" variant="secondary" onClick={addCollection}><Plus size={14} /> Add person</Button></div>{collections.length > 0 && <div className="collection-rows">{collections.map((row) => { return <div className="collection-row" key={row.key}><div className="collection-row-main"><Input aria-label="Person name" value={row.personName} onChange={(event) => updateCollection(row.key, { personName: event.target.value })} placeholder="Name" maxLength={80} /><MoneyInput aria-label={`Amount to collect from ${row.personName || "person"}`} value={row.amount} onValueChange={(value) => updateCollection(row.key, { amount: value })} onRejectedPaste={setError} placeholder="Amount" /><label className="collection-check"><input type="checkbox" checked={row.collected} onChange={(event) => toggleCollected(row, event.target.checked)} /><span>Collected</span></label><button type="button" className="collection-remove" onClick={() => removeCollection(row)} aria-label={`Remove ${row.personName || "collection row"}`}><Trash2 size={15} /></button></div>{row.collected && <div className="collection-received"><span>Received into</span><AccountPicker aria-label={`Receiving account for ${row.personName || "collection"}`} value={receivingAccounts.some((item) => item.id === row.receivingAccountId) ? row.receivingAccountId! : ""} onChange={(value) => updateCollection(row.key, { receivingAccountId: value })} placeholder={`Choose a ${currencyCode} account`} accounts={receivingAccounts} /><span>{currencyCode}</span><DatePicker aria-label={`Collection date for ${row.personName || "collection"}`} value={row.collectedDate || todayIso()} onChange={(value) => updateCollection(row.key, { collectedDate: value })} /></div>}</div>; })}</div>}</section>}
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
  const [investmentCurrency, setInvestmentCurrency] = useState("MYR");
  const [amount, setAmount] = useState("0.00"); const [date, setDate] = useState(todayIso()); const [description, setDescription] = useState("");
  const [error, setError] = useState(""); const [saving, setSaving] = useState(false); const [confirmDelete, setConfirmDelete] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);
  const noteEdited = useRef(false);
  const fixedInvestment = !!initialAccountId && investmentAccounts.some((item) => item.id === initialAccountId) && !transaction;
  const selectedInvestment = investmentAccounts.find((item) => item.id === investmentId);
  const hasUnrealizedGain = useMemo(() => selectedInvestment ? investmentSummary({
    ...snapshot,
    transactions: snapshot.transactions.filter((item) => item.date <= date),
    valuations: snapshot.valuations.filter((item) => item.date <= date),
    expenseCollections: snapshot.expenseCollections.filter((item) => item.collectedDate && item.collectedDate <= date),
  }, selectedInvestment).unrealized > 0 : false, [snapshot, selectedInvestment, date]);
  const compatibleCashAccounts = cashAccounts.filter((item) => !selectedInvestment || accountCurrencies(item).some((holding) => holding.currencyCode === investmentCurrency));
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
    setInvestmentCurrency(transaction?.currencyCode || accountCurrencies(originalInvestment || investmentAccounts.find((item) => item.id === initialAccountId) || investmentAccounts[0])[0]?.currencyCode || "MYR");
    setCashId(transaction ? originalCash && !originalCash.deletedAt ? originalCash.id : "" : "");
    setAmount(transaction ? moneyInput(transaction.amount) : "0.00"); setDate(transaction?.date || todayIso());
    setDescription(transaction?.description || ""); noteEdited.current = false; setError(""); setConfirmDelete(false);
    window.setTimeout(() => amountRef.current?.focus(), 50);
  }, [open, transaction, initialAccountId, snapshot.accounts, snapshot.tngCards]);
  useEffect(() => {
    if (open && !transaction && !noteEdited.current) setDescription(action === "withdraw" && hasUnrealizedGain ? "Investment gain" : "");
  }, [open, transaction, action, hasUnrealizedGain]);
  async function submit(event: FormEvent) {
    event.preventDefault(); const minor = parseMoney(amount);
    if (minor === null || minor <= 0) return setError("Enter an amount greater than zero.");
    if (!investmentId) return setError("Choose an investment.");
    if (!cashId) return setError("Add or choose a liquid cash account for this movement.");
    if (!date) return setError("Choose a transaction date.");
    const source = snapshot.accounts.find((item) => item.id === (action === "invest" ? cashId : investmentId))!;
    const destination = snapshot.accounts.find((item) => item.id === (action === "invest" ? investmentId : cashId))!;
    if (!accountCurrency(source, investmentCurrency) || !accountCurrency(destination, investmentCurrency)) return setError("Both accounts must support the selected currency.");
    setSaving(true); setError("");
    try {
      await onSubmit({ kind: "transfer", amount: minor, currencyCode: investmentCurrency, destinationCurrencyCode: investmentCurrency, rate: accountCurrency(source, investmentCurrency)?.currentRate, destinationAmount: minor, accountId: action === "invest" ? cashId : investmentId,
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
    description="Withdrawals take gains first as income, then return invested money. Withdrawing the full value records any remaining loss."
    error={error}
    footer={confirmDelete ? <><p className="mr-auto text-sm text-red-700">Delete this permanently?</p><Button variant="secondary" onClick={() => setConfirmDelete(false)} disabled={saving}>Keep it</Button><Button variant="danger" onClick={remove} disabled={saving}>Yes, delete</Button></> : <>{transaction && onDelete && <Button className="mr-auto" type="button" variant="danger" onClick={() => setConfirmDelete(true)} disabled={saving}>Delete</Button>}<Button type="button" variant="secondary" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button><Button type="submit" form="investment-transaction-form" disabled={saving}>{saving ? "Saving…" : transaction ? "Save changes" : action === "invest" ? "Record investment" : "Record withdrawal"}</Button></>}>
    <form id="investment-transaction-form" onSubmit={submit} className="form-stack">
      <Segmented value={action} onChange={setAction} ariaLabel="Investment movement type" options={[{ value: "invest", label: "Invest" }, { value: "withdraw", label: "Withdraw" }]} />
      <div className="form-grid"><Field label={`Amount (${investmentCurrency || "currency"})`} htmlFor="investment-amount"><MoneyInput ref={amountRef} id="investment-amount" value={amount} onValueChange={setAmount} onRejectedPaste={setError} /></Field><Field label="Date" htmlFor="investment-date"><DatePicker id="investment-date" value={date} onChange={(value) => setDate(value)} /></Field></div>
      <Field label="Investment" htmlFor="investment-account"><AccountPicker id="investment-account" value={investmentId} disabled={fixedInvestment} onChange={(value) => { const nextId = value; const nextInvestment = investmentAccounts.find((item) => item.id === nextId); const nextCode = accountCurrencies(nextInvestment)[0]?.currencyCode || "MYR"; setInvestmentId(nextId); setInvestmentCurrency(nextCode); if (cashId && !accountCurrency(snapshot.accounts.find((item) => item.id === cashId), nextCode)) setCashId(""); }} placeholder="Choose an investment" accounts={investmentAccounts} /></Field>
      <Field label={action === "invest" ? "Paid from" : "Deposit to"} htmlFor="investment-cash-account"><AccountPicker id="investment-cash-account" value={cashId} onChange={(value) => setCashId(value)} placeholder="Choose liquid cash" accounts={compatibleCashAccounts} /></Field>
      <Field label="Note (optional)" htmlFor="investment-description"><Textarea id="investment-description" value={description} onChange={(e) => { noteEdited.current = true; setDescription(e.target.value); }} placeholder={action === "invest" ? "e.g. Monthly contribution" : "e.g. Partial withdrawal"} maxLength={240} /></Field>
    </form>
  </Dialog>;
}

export function ValuationDialog({ open, onOpenChange, account, currency, onSubmit }: {
  open: boolean; onOpenChange: (value: boolean) => void; account: Account | null; currency: string; onSubmit: AsyncSubmit<ValuationInput>;
}) {
  const [value, setValue] = useState("0.00"); const [date, setDate] = useState(todayIso()); const [note, setNote] = useState("");
  const [error, setError] = useState(""); const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) { setValue("0.00"); setDate(todayIso()); setNote(""); setError(""); } }, [open]);
  async function submit(event: FormEvent) {
    event.preventDefault(); const minor = parseMoney(value); if (minor === null) return setError("Enter a current value."); if (!account) return;
    setSaving(true); setError(""); try { await onSubmit({ accountId: account.id, value: minor, date, note: note || null }); onOpenChange(false); }
    catch (reason) { setError(errorMessage(reason, "Could not save this valuation.")); } finally { setSaving(false); }
  }
  return <Dialog open={open} onOpenChange={onOpenChange} title="Update current value" description={`Record a new value for ${account?.name || "this asset"}. A zero value records any remaining invested money as an actual loss.`} error={error}
    footer={<><Button variant="secondary" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button><Button type="submit" form="valuation-form" disabled={saving}>{saving ? "Saving…" : "Save value"}</Button></>}>
    <form id="valuation-form" onSubmit={submit} className="form-stack"><Field label={`Current value (${currency})`} htmlFor="valuation-value"><MoneyInput id="valuation-value" value={value} onValueChange={setValue} onRejectedPaste={setError} autoFocus /></Field><Field label="Valuation date" htmlFor="valuation-date"><DatePicker id="valuation-date" value={date} onChange={(value) => setDate(value)} /></Field><Field label="Note (optional)" htmlFor="valuation-note"><Input id="valuation-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Month-end statement" maxLength={120} /></Field></form>
  </Dialog>;
}

export function TngSetupDialog({ open, onOpenChange, snapshot, onSubmit }: {
  open: boolean; onOpenChange: (value: boolean) => void; snapshot: Snapshot; onSubmit: AsyncSubmit<TngSetupInput>;
}) {
  const [name, setName] = useState("TNG Card");
  const [balance, setBalance] = useState("0.00"); const [effectiveAt, setEffectiveAt] = useState(todayIso());
  const [error, setError] = useState(""); const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) { setName("TNG Card"); setBalance("0.00"); setEffectiveAt(todayIso()); setError(""); } }, [open]);
  async function submit(event: FormEvent) {
    event.preventDefault(); const minor = parseMoney(balance);
    if (minor === null) return setError("Enter the actual card balance.");
    if (!effectiveAt) return setError("Choose the baseline date.");
    if (!name.trim()) return setError("Enter a card name.");
    setSaving(true); setError("");
    try { await onSubmit({ cardName: name, baseline: { reportedBalance: minor, effectiveAt: effectiveAt } }); onOpenChange(false); }
    catch (reason) { setError(errorMessage(reason, "Could not set up the TNG card.")); } finally { setSaving(false); }
  }
  return <Dialog open={open} onOpenChange={(value) => !saving && onOpenChange(value)} title="Set up TNG Card" description="Name the card and start reconciliation from a balance you have actually checked." error={error} footer={<><Button variant="secondary" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button><Button type="submit" form="tng-setup-form" disabled={saving}>{saving ? "Setting up…" : "Add card"}</Button></>}>
    <form id="tng-setup-form" onSubmit={submit} className="form-stack">
      <Field label="Card name" htmlFor="tng-name"><Input id="tng-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Family TNG Card" maxLength={80} /></Field>
      <div className="form-grid"><Field label={`Baseline balance (${snapshot.settings.currency})`} htmlFor="tng-baseline"><MoneyInput id="tng-baseline" value={balance} onValueChange={setBalance} onRejectedPaste={setError} /></Field><Field label="Date" htmlFor="tng-baseline-date"><DatePicker id="tng-baseline-date" value={effectiveAt} onChange={(value) => setEffectiveAt(value)} /></Field></div>
      <p className="field-hint">This balance is the starting point. Family usage is inferred only between later balance updates.</p>
    </form>
  </Dialog>;
}

export function TngCheckpointDialog({ open, onOpenChange, currency, checkpoint, onSubmit }: {
  open: boolean; onOpenChange: (value: boolean) => void; currency: string; checkpoint?: TngCheckpoint | null; onSubmit: AsyncSubmit<TngCheckpointInput>;
}) {
  const [balance, setBalance] = useState("0.00"); const [effectiveAt, setEffectiveAt] = useState(todayIso());
  const [error, setError] = useState(""); const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) { setBalance(checkpoint ? moneyInput(checkpoint.reportedBalance) : "0.00"); setEffectiveAt(checkpoint?.effectiveAt.slice(0, 10) || todayIso()); setError(""); } }, [open, checkpoint]);
  async function submit(event: FormEvent) {
    event.preventDefault(); const minor = parseMoney(balance); if (minor === null) return setError("Enter the actual card balance."); if (!effectiveAt) return setError("Choose when you checked it.");
    setSaving(true); setError(""); try { await onSubmit({ reportedBalance: minor, effectiveAt: effectiveAt }); onOpenChange(false); }
    catch (reason) { setError(errorMessage(reason, "Could not save this balance update.")); } finally { setSaving(false); }
  }
  return <Dialog open={open} onOpenChange={(value) => !saving && onOpenChange(value)} title={checkpoint ? "Correct balance update" : "Update TNG balance"} description="Qian compares this checkpoint with recorded movements since the previous report." error={error} footer={<><Button variant="secondary" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button><Button type="submit" form="tng-checkpoint-form" disabled={saving}>{saving ? "Calculating…" : "Save balance"}</Button></>}>
    <form id="tng-checkpoint-form" className="form-stack" onSubmit={submit}><div className="form-grid"><Field label={`Remaining balance (${currency})`} htmlFor="tng-balance"><MoneyInput id="tng-balance" value={balance} onValueChange={setBalance} onRejectedPaste={setError} autoFocus /></Field><Field label="Date" htmlFor="tng-balance-date"><DatePicker id="tng-balance-date" value={effectiveAt} onChange={(value) => setEffectiveAt(value)} /></Field></div></form>
  </Dialog>;

}
