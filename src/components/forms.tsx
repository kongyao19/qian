import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Trash2 } from "lucide-react";
import type { Account, AccountInput, FinanceTransaction, Snapshot, TransactionInput, TransactionKind, ValuationInput } from "../data/types";
import { EXPENSE_CATEGORIES } from "../data/types";
import { errorMessage, moneyInput, parseMoney, todayIso } from "../lib/utils";
import { Button, Dialog, Field, Input, Segmented, Select, Textarea } from "./ui";

type AsyncSubmit<T> = (input: T) => Promise<void>;

export function AccountDialog({ open, onOpenChange, currency, account, onSubmit }: {
  open: boolean;
  onOpenChange: (value: boolean) => void;
  currency: string;
  account?: Account | null;
  onSubmit: AsyncSubmit<AccountInput>;
}) {
  const [name, setName] = useState("");
  const [type, setType] = useState<Account["type"]>("liquid");
  const [opening, setOpening] = useState("0.00");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setName(account?.name || "");
    setType(account?.type || "liquid");
    setOpening(account ? moneyInput(account.openingBalance) : "0.00");
    setError("");
    window.setTimeout(() => nameRef.current?.focus(), 50);
  }, [open, account]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const amount = parseMoney(opening);
    if (!name.trim()) return setError("Enter an account name.");
    if (amount === null) return setError("Enter a valid opening balance with up to 2 decimal places.");
    setSaving(true); setError("");
    try {
      await onSubmit({ name, type, openingBalance: amount });
      onOpenChange(false);
    } catch (reason) {
      setError(errorMessage(reason, "Could not save the account."));
    } finally { setSaving(false); }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => !saving && onOpenChange(value)} title={account ? "Edit account" : "Add an account"}
      description={account ? "Update the account details without losing its history." : "Start with the balance this account has today."}
      footer={<><Button type="button" variant="secondary" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button><Button type="submit" form="account-form" disabled={saving}>{saving ? "Saving…" : account ? "Save changes" : "Add account"}</Button></>}>
      <form id="account-form" onSubmit={submit} className="form-stack">
        <Field label="Account name" htmlFor="account-name">
          <Input ref={nameRef} id="account-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Daily wallet" maxLength={80} />
        </Field>
        <Field label="Account type" htmlFor="account-type">
          <Select id="account-type" value={type} onChange={(e) => setType(e.target.value as Account["type"])}>
            <option value="liquid">Liquid cash</option>
            <option value="investment">Investment</option>
            <option value="other">Other asset</option>
          </Select>
        </Field>
        <Field label={`Opening balance (${currency})`} htmlFor="opening-balance" hint={account ? "Changing this recalculates the account's current balance." : undefined}>
          <Input id="opening-balance" value={opening} onChange={(e) => setOpening(e.target.value)} inputMode="decimal" placeholder="0.00" />
        </Field>
        {error && <div className="form-error" role="alert">{error}</div>}
      </form>
    </Dialog>
  );
}

export function TransactionDialog({ open, onOpenChange, snapshot, transaction, initialKind = "expense", initialAccountId, onSubmit, onDelete }: {
  open: boolean;
  onOpenChange: (value: boolean) => void;
  snapshot: Snapshot;
  transaction?: FinanceTransaction | null;
  initialKind?: TransactionKind;
  initialAccountId?: string;
  onSubmit: AsyncSubmit<TransactionInput>;
  onDelete?: () => Promise<void>;
}) {
  const [kind, setKind] = useState<TransactionKind>(initialKind);
  const [amount, setAmount] = useState("");
  const [accountId, setAccountId] = useState("");
  const [destinationId, setDestinationId] = useState("");
  const [category, setCategory] = useState("");
  const [date, setDate] = useState(todayIso());
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);

  const preferredAccount = useMemo(() => {
    const wanted = initialAccountId || snapshot.settings.lastAccountId;
    return snapshot.accounts.some((item) => item.id === wanted) ? wanted! : snapshot.accounts[0]?.id || "";
  }, [initialAccountId, snapshot.accounts, snapshot.settings.lastAccountId]);

  useEffect(() => {
    if (!open) return;
    setKind(transaction?.kind || initialKind);
    setAmount(transaction ? moneyInput(transaction.amount) : "");
    setAccountId(transaction?.accountId || preferredAccount);
    setDestinationId(transaction?.destinationAccountId || snapshot.accounts.find((item) => item.id !== preferredAccount)?.id || "");
    setCategory(transaction?.category || (initialKind === "expense" ? EXPENSE_CATEGORIES[0] : ""));
    setDate(transaction?.date || todayIso());
    setDescription(transaction?.description || "");
    setError(""); setConfirmDelete(false);
    window.setTimeout(() => amountRef.current?.focus(), 50);
  }, [open, transaction, initialKind, preferredAccount, snapshot.accounts]);

  function changeKind(next: TransactionKind) {
    setKind(next);
    if (next === "expense" && !category) setCategory(EXPENSE_CATEGORIES[0]);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const minor = parseMoney(amount);
    if (minor === null || minor <= 0) return setError("Enter an amount greater than zero, with up to 2 decimal places.");
    if (!accountId) return setError("Choose an account.");
    if (kind === "transfer" && accountId === destinationId) return setError("Choose two different accounts for a transfer.");
    if (kind !== "transfer" && !category.trim()) return setError("Enter a category.");
    setSaving(true); setError("");
    try {
      await onSubmit({
        kind, amount: minor, accountId,
        destinationAccountId: kind === "transfer" ? destinationId : null,
        category: kind === "transfer" ? null : category,
        date, description: description || null,
      });
      onOpenChange(false);
    } catch (reason) {
      setError(errorMessage(reason, "Could not save the transaction."));
    } finally { setSaving(false); }
  }

  async function remove() {
    if (!onDelete) return;
    setSaving(true); setError("");
    try { await onDelete(); onOpenChange(false); }
    catch (reason) { setError(errorMessage(reason, "Could not delete the transaction.")); setConfirmDelete(false); }
    finally { setSaving(false); }
  }

  const sourceName = snapshot.accounts.find((item) => item.id === accountId)?.name;
  const destinationName = snapshot.accounts.find((item) => item.id === destinationId)?.name;

  return (
    <Dialog open={open} onOpenChange={(value) => !saving && onOpenChange(value)} title={transaction ? "Edit transaction" : "Add transaction"}
      description="Amounts are stored precisely to two decimal places."
      footer={confirmDelete ? <><p className="mr-auto text-sm text-red-700">Delete this permanently?</p><Button variant="secondary" onClick={() => setConfirmDelete(false)} disabled={saving}>Keep it</Button><Button variant="danger" onClick={remove} disabled={saving}>Yes, delete</Button></> : <>{transaction && onDelete && <Button className="mr-auto" type="button" variant="ghost" onClick={() => setConfirmDelete(true)} disabled={saving}><Trash2 size={16} /> Delete</Button>}<Button type="button" variant="secondary" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button><Button type="submit" form="transaction-form" disabled={saving}>{saving ? "Saving…" : transaction ? "Save changes" : "Save transaction"}</Button></>}>
      <form id="transaction-form" onSubmit={submit} className="form-stack">
        <Segmented value={kind} onChange={changeKind} ariaLabel="Transaction type" options={[
          { value: "expense", label: "Expense" }, { value: "income", label: "Income" }, { value: "transfer", label: "Transfer" },
        ]} />
        <div className="form-grid">
          <Field label={`Amount (${snapshot.settings.currency})`} htmlFor="transaction-amount">
            <Input ref={amountRef} id="transaction-amount" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0.00" />
          </Field>
          <Field label="Date" htmlFor="transaction-date">
            <Input id="transaction-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        <Field label={kind === "transfer" ? "From account" : "Account"} htmlFor="transaction-account">
          <Select id="transaction-account" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="" disabled>Choose an account</option>
            {snapshot.accounts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </Select>
        </Field>
        {kind === "transfer" ? (
          <>
            <div className="transfer-preview"><span>{sourceName || "From"}</span><ArrowRight size={16} /><span>{destinationName || "To"}</span></div>
            <Field label="To account" htmlFor="destination-account">
              <Select id="destination-account" value={destinationId} onChange={(e) => setDestinationId(e.target.value)}>
                <option value="" disabled>Choose a destination</option>
                {snapshot.accounts.filter((item) => item.id !== accountId).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </Select>
            </Field>
          </>
        ) : kind === "expense" ? (
          <Field label="Category" htmlFor="transaction-category">
            <Select id="transaction-category" value={category} onChange={(e) => setCategory(e.target.value)}>
              {EXPENSE_CATEGORIES.map((item) => <option key={item}>{item}</option>)}
            </Select>
          </Field>
        ) : (
          <Field label="Category" htmlFor="transaction-category" hint="Use a label that makes sense to you, such as Salary or Allowance.">
            <Input id="transaction-category" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Enter a category" maxLength={50} />
          </Field>
        )}
        <Field label="Description (optional)" htmlFor="transaction-description">
          <Textarea id="transaction-description" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Add a short note" maxLength={240} />
        </Field>
        {error && <div className="form-error" role="alert">{error}</div>}
      </form>
    </Dialog>
  );
}

export function ValuationDialog({ open, onOpenChange, account, currency, onSubmit }: {
  open: boolean; onOpenChange: (value: boolean) => void; account: Account | null; currency: string; onSubmit: AsyncSubmit<ValuationInput>;
}) {
  const [value, setValue] = useState("");
  const [date, setDate] = useState(todayIso());
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) { setValue(""); setDate(todayIso()); setNote(""); setError(""); } }, [open]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    const minor = parseMoney(value);
    if (minor === null) return setError("Enter a valid value with up to 2 decimal places.");
    if (!account) return;
    setSaving(true); setError("");
    try { await onSubmit({ accountId: account.id, value: minor, date, note: note || null }); onOpenChange(false); }
    catch (reason) { setError(errorMessage(reason, "Could not save this valuation.")); }
    finally { setSaving(false); }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Update current value" description={`Record a new value for ${account?.name || "this asset"}. This will not count as income.`}
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button><Button type="submit" form="valuation-form" disabled={saving}>{saving ? "Saving…" : "Save value"}</Button></>}>
      <form id="valuation-form" onSubmit={submit} className="form-stack">
        <Field label={`Current value (${currency})`} htmlFor="valuation-value"><Input id="valuation-value" value={value} onChange={(e) => setValue(e.target.value)} inputMode="decimal" placeholder="0.00" autoFocus /></Field>
        <Field label="Valuation date" htmlFor="valuation-date"><Input id="valuation-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Note (optional)" htmlFor="valuation-note"><Input id="valuation-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Month-end statement" maxLength={120} /></Field>
        {error && <div className="form-error" role="alert">{error}</div>}
      </form>
    </Dialog>
  );
}
