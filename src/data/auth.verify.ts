import assert from "node:assert/strict";
import { authorizeSensitiveAction, continueWithoutPassword, hasAppPassword, initializeAppLock, removeAppPassword, requireUnlocked, setupPassword, unlockApp } from "./auth";
import { BrowserStore } from "./store";
import { encryptBackup } from "./backup";

const saved = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { value: {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => saved.set(key, value),
  removeItem: (key: string) => saved.delete(key),
}, configurable: true });
assert.equal(await initializeAppLock(), false);
await assert.rejects(() => requireUnlocked());
await assert.rejects(() => authorizeSensitiveAction(""));
await continueWithoutPassword();
await requireUnlocked();
assert.equal(await hasAppPassword(), false);
const store = new BrowserStore(); await store.initialize();
const account = await store.createAccount({ name: "Cash", type: "liquid", color: "#166534", openingBalance: 1000 });
assert.equal(await initializeAppLock(), false, "every password-free launch must offer the choice again");
await assert.rejects(() => store.getSnapshot());
await continueWithoutPassword();
assert.equal((await store.getSnapshot()).accounts[0].id, account.id);
await setupPassword("app password");
assert.equal(await hasAppPassword(), true);
assert.equal(await initializeAppLock(), true);
await assert.rejects(() => continueWithoutPassword(), /password/);
await assert.rejects(() => unlockApp("wrong"), /Incorrect/);
await unlockApp("app password");
await assert.rejects(() => removeAppPassword("wrong"), /Incorrect/);
assert.equal(await hasAppPassword(), true);
await removeAppPassword("app password");
assert.equal(await hasAppPassword(), false);
await continueWithoutPassword();
assert.equal((await store.getSnapshot()).accounts[0].id, account.id, "removing protection must not remove data");
await authorizeSensitiveAction("backup-only");
const backup = await encryptBackup(await store.getSnapshot(), "backup-only");
assert.equal(await hasAppPassword(), false, "exporting a password-protected backup must not add an app password");
await store.restoreBackupFile(backup, "backup-only");
assert.equal(await hasAppPassword(), true, "restoring adopts the chosen backup password");
await initializeAppLock();
await assert.rejects(() => continueWithoutPassword());
await unlockApp("backup-only");
await removeAppPassword("backup-only");
await continueWithoutPassword();
await store.reset("");
assert.equal(await initializeAppLock(), false);
await assert.rejects(() => requireUnlocked());
await continueWithoutPassword();
assert.equal((await store.getSnapshot()).accounts.length, 0);
console.log("Optional password checks passed: per-launch choice, no login bypass, add/remove, data preservation, encrypted backup, restore password adoption, and reset.");
