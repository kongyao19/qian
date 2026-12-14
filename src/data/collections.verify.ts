import assert from "node:assert/strict";
import { BrowserStore } from "./store";
import { setupPassword } from "./auth";
import { collectionReceivingAccounts, validateBackup } from "./validation";
import { createBackup, decryptBackup, parseBackup, serializeBackup } from "./backup";
import type { ExpenseCollectionInput, TransactionInput } from "./types";

const saved = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { value: {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => saved.set(key, value),
  removeItem: (key: string) => saved.delete(key),
}, configurable: true });
await setupPassword("test");
const store = new BrowserStore(); await store.initialize();
const cash = await store.createAccount({ name: "MYR", type: "liquid", color: "#166534", openingBalance: 10000 });
const foreign = await store.createAccount({ name: "USD", type: "liquid", color: "#166534", openingBalance: 10000, currencyCode: "USD", currentRate: 450 });
const multi = await store.createAccount({ name: "Multi", type: "liquid", color: "#166534", openingBalance: 10000, currencyBalances: [
  { currencyCode: "MYR", openingBalance: 10000, currentRate: 100, rateUpdatedAt: "2026-09-11" },
  { currencyCode: "USD", openingBalance: 10000, currentRate: 450, rateUpdatedAt: "2026-09-11" },
] });
await store.createAccount({ name: "Investment", type: "investment", color: "#166534", openingBalance: 10000 });
await store.configureTng({ cardName: "TNG", baseline: { reportedBalance: 10000, effectiveAt: "2026-09-01" } });
const tng = (await store.getSnapshot()).tngCards[0].accountId;
const row: ExpenseCollectionInput = { personName: "Family", amount: 200, collected: true, receivingAccountId: cash.id, collectedDate: "2026-09-11" };
const expense: TransactionInput = { kind: "expense", amount: 1000, accountId: cash.id, destinationAccountId: null, category: "Lunch", date: "2026-09-11", effectiveAt: null, description: null, collections: [row] };
assert.deepEqual(collectionReceivingAccounts(await store.getSnapshot(), "MYR").map((a) => a.id), [cash.id, multi.id]);
assert.deepEqual(collectionReceivingAccounts(await store.getSnapshot(), "USD").map((a) => a.id), [foreign.id, multi.id]);
await assert.rejects(() => store.createTransaction({ ...expense, collections: [{ ...row, receivingAccountId: foreign.id }] }), /expense currency/);
await assert.rejects(() => store.createTransaction({ ...expense, collections: [{ ...row, receivingAccountId: multi.id, receivedCurrencyCode: "USD" }] }), /same currency/);
await assert.rejects(() => store.createTransaction({ ...expense, collections: [{ ...row, receivingAccountId: tng }] }), /non-TNG/);
await assert.rejects(() => store.createTransaction({ ...expense, accountId: tng }), /TNG expenses/);
await assert.rejects(() => store.createTransaction({ ...expense, accountId: tng, collections: [{ ...row, collected: false, receivingAccountId: null, collectedDate: null }] }), /TNG expenses/);
await assert.rejects(() => store.createTransaction({ ...expense, collections: [{ ...row, receivedAmount: 300 }] }), /received amount/);
const transaction = await store.createTransaction({ ...expense, accountId: foreign.id, collections: [{ ...row, receivingAccountId: multi.id }] });
let snapshot = await store.getSnapshot();
assert.equal(snapshot.expenseCollections[0].receivedCurrencyCode, "USD", "uses expense currency, not receiving account primary currency");
assert.equal(snapshot.expenseCollections[0].receivedAmount, 200);
const before = JSON.stringify(snapshot);
await assert.rejects(() => store.updateTransaction(transaction.id, { ...expense, accountId: foreign.id, collections: [{ ...row, receivingAccountId: cash.id }] }), /expense currency/);
await assert.rejects(() => store.updateTransaction(transaction.id, { ...expense, accountId: tng }), /TNG expenses/);
assert.equal(JSON.stringify(await store.getSnapshot()), before, "failed edits cannot alter balances");
const validBackup = createBackup(snapshot);
validateBackup(structuredClone(validBackup));
for (const change of [
  (backup: typeof validBackup) => { backup.data.expenseCollections[0].receivedCurrencyCode = "MYR"; },
  (backup: typeof validBackup) => { backup.data.expenseCollections[0].receivingAccountId = tng; },
  (backup: typeof validBackup) => { backup.data.transactions.find((item) => item.id === transaction.id)!.accountId = tng; },
]) {
  const invalid = structuredClone(validBackup); change(invalid);
  assert.throws(() => validateBackup(invalid));
}
await store.updateTransaction(transaction.id, { ...expense, accountId: foreign.id, collections: [] });
assert.equal((await store.getSnapshot()).expenseCollections.length, 0);
await store.createTransaction({ ...expense, accountId: tng, collections: [] });
await assert.rejects(() => store.createTransaction({ ...expense, kind: "transfer", category: null, destinationAccountId: foreign.id, destinationCurrencyCode: "USD", collections: [] }), /same currency/);
await store.createTransaction({ ...expense, kind: "transfer", category: null, accountId: foreign.id, destinationAccountId: multi.id, collections: [] });
snapshot = await store.getSnapshot();
assert.equal(snapshot.transactions.at(-1)?.destinationCurrencyCode, "USD");
// Old records remain readable and can be corrected individually, without blocking unrelated saves.
const legacy = structuredClone(validBackup);
legacy.data.expenseCollections[0].receivedCurrencyCode = "MYR";
legacy.data.expenseCollections[0].receivedMyrAmount = 200;
saved.set("qian-browser-preview-v1", JSON.stringify(legacy));
const reopened = new BrowserStore(); await reopened.initialize();
assert.equal((await reopened.getSnapshot()).expenseCollections[0].receivedCurrencyCode, "MYR");
const historical = await reopened.getSnapshot();
assert.deepEqual(parseBackup(await serializeBackup(historical, null)).data, historical);
assert.deepEqual((await decryptBackup(await serializeBackup(historical, "x"), "x")).data, historical);
await reopened.createTransaction({ ...expense, collections: [] });
assert.equal((await reopened.getSnapshot()).expenseCollections[0].receivedCurrencyCode, "MYR");
await reopened.updateTransaction(transaction.id, { ...expense, accountId: foreign.id, collections: [{ ...row, receivingAccountId: multi.id }] });
assert.equal((await reopened.getSnapshot()).expenseCollections[0].receivedCurrencyCode, "USD");
saved.set("qian-browser-preview-v1", "{invalid");
await assert.rejects(() => new BrowserStore().initialize());
assert.equal(saved.get("qian-browser-preview-v1"), "{invalid", "invalid saved data must never be silently erased");
console.log("Collection checks passed: eligible accounts, matching multi-currency balance, TNG exclusions, exact amounts, atomic edits, backup validation, deletion, transfer defaults, and legacy data preservation.");
