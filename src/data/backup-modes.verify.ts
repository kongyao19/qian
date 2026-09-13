import assert from "node:assert/strict";
import { BrowserStore } from "./store";
import { continueWithoutPassword, hasAppPassword, initializeAppLock, setupPassword, unlockApp } from "./auth";
import { backupRequiresPassword, createBackup, parseBackup, serializeBackup } from "./backup";
import { DEFAULT_EXPENSE_CATEGORIES } from "./types";

const saved = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { value: {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => saved.set(key, value),
  removeItem: (key: string) => saved.delete(key),
}, configurable: true });
assert.deepEqual([...DEFAULT_EXPENSE_CATEGORIES], ["Breakfast", "Lunch", "Dinner", "Badminton"]);
await initializeAppLock(); await continueWithoutPassword();
const store = new BrowserStore(); await store.initialize();
const account = await store.createAccount({ name: "Deleted", type: "liquid", color: "#166534", openingBalance: 1000 });
await store.deleteAccount(account.id);
const snapshot = await store.getSnapshot();
const plain = await serializeBackup(snapshot, null);
assert.equal(backupRequiresPassword(plain), false);
assert.equal(parseBackup(plain).data.accounts.length, 0, "unreferenced deleted accounts are omitted");
assert.equal(snapshot.accounts.length, 1, "export must not mutate live history");
await store.restoreBackupFile(plain);
assert.equal(await hasAppPassword(), false);
const source = await store.createAccount({ name: "Source", type: "liquid", color: "#166534", openingBalance: 1000 });
const destination = await store.createAccount({ name: "Destination", type: "liquid", color: "#166534", openingBalance: 0 });
await store.createTransaction({ kind: "transfer", amount: 200, accountId: source.id, destinationAccountId: destination.id,
  category: null, date: "2026-09-11", effectiveAt: null, description: null });
await store.deleteAccount(destination.id);
const history = createBackup(await store.getSnapshot());
assert.equal(history.data.accounts.filter((item) => !item.deletedAt).length, 1);
assert.ok(history.data.accounts.some((item) => item.id === destination.id), "transfers retain their historical account reference");
parseBackup(JSON.stringify(history));
await setupPassword("protected");
const encrypted = await serializeBackup(await store.getSnapshot(), "protected");
assert.equal(backupRequiresPassword(encrypted), true);
await assert.rejects(() => store.restoreBackupFile(encrypted), /password/);
await assert.rejects(() => store.restoreBackupFile(encrypted, "wrong"), /Incorrect/);
const beforeRestore = await store.getSnapshot();
await assert.rejects(() => store.restoreBackupFile(plain), /Incorrect/);
await assert.rejects(() => store.restoreBackupFile(encrypted, "protected", "wrong"), /Incorrect/);
assert.deepEqual(await store.getSnapshot(), beforeRestore);
await store.restoreBackupFile(plain, null, "protected");
assert.equal(await hasAppPassword(), false, "restoring a password-free backup removes current protection");
assert.equal(await initializeAppLock(), false);
await continueWithoutPassword();
await store.restoreBackupFile(encrypted, "protected");
assert.equal(await initializeAppLock(), true);
await unlockApp("protected");
assert.equal((await store.getSnapshot()).transactions.length, 1);
assert.throws(() => backupRequiresPassword('{"format":"unknown"}'));
assert.throws(() => backupRequiresPassword('{"format":"qian-encrypted-backup"}'));
const legacy = createBackup(await store.getSnapshot());
legacy.data.categories.push({ id: "cat_default_5", name: "Food", kind: "expense", hidden: false, createdAt: "2026-09-11" });
await store.restore(legacy);
assert.ok(!(await store.getSnapshot()).categories.some((item) => item.id === "cat_default_5"));
console.log("Backup mode checks passed: password-free export/restore, protected backups, password adoption/removal, deleted-account pruning, transfer references, and retired defaults.");
