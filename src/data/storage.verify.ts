import assert from "node:assert/strict";
import { continueWithoutPassword } from "./auth";
import { BrowserStore, getStore } from "./store";

const saved = new Map<string, string>();
let failSave = false;
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => {
    if (failSave) throw new Error("Simulated storage quota exceeded");
    saved.set(key, value);
  },
  removeItem: (key: string) => saved.delete(key),
} });
await continueWithoutPassword();
const store = new BrowserStore();
await store.initialize();
const before = await store.getSnapshot();
failSave = true;
await assert.rejects(() => store.createAccount({ name: "Unsaved", type: "liquid", color: "#166534", openingBalance: 100 }), /quota/);
assert.deepEqual(await store.getSnapshot(), before, "a failed save cannot change in-memory balances");
failSave = false;
const reopened = new BrowserStore(); await reopened.initialize();
assert.deepEqual(await reopened.getSnapshot(), before, "disk and memory agree after failure");

const queued = await getStore();
await Promise.all(["First", "Second"].map((name) => queued.createAccount({ name, type: "liquid", color: "#166534", openingBalance: 100 })));
assert.deepEqual((await queued.getSnapshot()).accounts.map((account) => account.name), ["First", "Second"], "simultaneous saves cannot overwrite one another");
await assert.rejects(() => queued.createAccount({ name: "", type: "liquid", color: "#166534", openingBalance: 100 }));
assert.equal((await queued.getSnapshot()).accounts.length, 2, "a rejected operation does not block the queue");
console.log("Storage checks passed: failed-save rollback, reopen consistency, concurrent updates, and queue recovery.");
