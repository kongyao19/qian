import assert from "node:assert/strict";
import { BrowserStore } from "./store";
import { setupPassword } from "./auth";
import { currencyInUse } from "./currency";
import { accountTotalMyr } from "./calculations";
import { createBackup, parseBackup } from "./backup";

const saved = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { value: {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => saved.set(key, value),
  removeItem: (key: string) => saved.delete(key),
}, configurable: true });
await setupPassword("test");
const store = new BrowserStore(); await store.initialize();
await store.createCurrency({ code: "FAF", name: "Original", symbol: null });
await store.createCurrency({ code: "TYY", name: "Other", symbol: null });
const account = await store.createAccount({ name: "Multi", type: "liquid", color: "#166534", openingBalance: 1000,
  currencyCode: "MYR", currentRate: 100, currencyBalances: [
    { currencyCode: "MYR", openingBalance: 1000, currentRate: 100, rateUpdatedAt: "2026-09-10" },
    { currencyCode: "FAF", openingBalance: 5000, currentRate: 200, rateUpdatedAt: "2026-09-10" },
  ] });
let snapshot = await store.getSnapshot();
assert.equal(currencyInUse(snapshot, "FAF"), true);
assert.equal(currencyInUse(snapshot, "TYY"), false);
await assert.rejects(() => store.deleteCurrency("FAF"), /used by an account/);
await store.createTransaction({ kind: "expense", amount: 1000, rate: 200, currencyCode: "FAF",
  accountId: account.id, destinationAccountId: null, category: "Lunch", date: "2026-09-10", effectiveAt: null, description: null,
  collections: [{ personName: "Family", amount: 200, collected: true, receivingAccountId: account.id,
    receivedCurrencyCode: "FAF", receivedAmount: 200, collectedDate: "2026-09-10" }] });
snapshot = await store.getSnapshot();
const foreign = await store.createAccount({ name: "Foreign", type: "liquid", color: "#166534", openingBalance: 0, currencyCode: "FAF", currentRate: 200 });
await store.createTransaction({ kind: "transfer", amount: 100, rate: 200, currencyCode: "FAF", destinationCurrencyCode: "FAF",
  accountId: account.id, destinationAccountId: foreign.id, category: null, date: "2026-09-10", effectiveAt: null, description: null });
snapshot = await store.getSnapshot();
const balance = accountTotalMyr(snapshot, snapshot.accounts[0]);
await store.updateCurrency("FAF", { code: "NEW", name: "Renamed", symbol: "N" });
snapshot = await store.getSnapshot();
assert.equal(snapshot.accounts[0].currencyBalances[1].currencyCode, "NEW");
assert.equal(snapshot.transactions[0].currencyCode, "NEW");
assert.equal(snapshot.expenseCollections[0].receivedCurrencyCode, "NEW");
assert.equal(snapshot.accounts.find((item) => item.id === foreign.id)?.currencyCode, "NEW");
assert.equal(snapshot.transactions.find((item) => item.kind === "transfer")?.destinationCurrencyCode, "NEW");
assert.equal(accountTotalMyr(snapshot, snapshot.accounts[0]), balance);
assert.equal(currencyInUse(snapshot, "NEW"), true);
assert.equal(currencyInUse(snapshot, "FAF"), false);
await assert.rejects(() => store.updateCurrency("NEW", { code: "TYY", name: "Duplicate", symbol: null }), /already exists/);
await assert.rejects(() => store.updateCurrency("NEW", { code: "N", name: "Invalid", symbol: null }));
await assert.rejects(() => store.updateCurrency("MYR", { code: "MYR", name: "Changed", symbol: null }), /protected/);
await store.updateCurrency("USD", { code: "XYZ", name: "Changed", symbol: null });
assert.equal((await store.getSnapshot()).currencies.some((item) => item.code === "USD"), false);
assert.equal((await store.getSnapshot()).currencies.find((item) => item.code === "XYZ")?.name, "Changed");
await store.updateCurrency("XYZ", { code: "USD", name: "US Dollar", symbol: "$" });
await store.updateCurrency("USD", { code: "USD", name: "US Dollar", symbol: "$" });
await store.setCurrencyArchived("NEW", true);
await store.deleteCurrency("TYY");
snapshot = await store.getSnapshot();
assert.equal(parseBackup(JSON.stringify(createBackup(snapshot))).data.currencies.find((item) => item.code === "NEW")?.archived, true);
const restarted = new BrowserStore(); await restarted.initialize();
assert.deepEqual((await restarted.getSnapshot()).currencies, snapshot.currencies);
assert.equal(currencyInUse({ ...snapshot, accounts: [], expenseCollections: [] }, "NEW"), true);
console.log("Currency checks passed: multi-currency usage, safe edits, linked records, protection, deletion, backup, and restart.");
