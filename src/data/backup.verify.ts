import assert from "node:assert/strict";
import { BrowserStore } from "./store";
import { changePassword, initializeAppLock, requireUnlocked, setupPassword, unlockApp } from "./auth";
import { createBackup, decryptBackup, encryptBackup, parseBackup, parseEncryptedBackup, serializeBackup } from "./backup";

const saved = new Map<string, string>();
let failPasswordRemoval = false;
let failPasswordWrite = false;
Object.defineProperty(globalThis, "localStorage", { value: {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => {
    if (failPasswordWrite && key === "qian-browser-password-v1") throw new Error("Simulated password write failure");
    saved.set(key, value);
  },
  removeItem: (key: string) => {
    if (failPasswordRemoval && key === "qian-browser-password-v1") throw new Error("Simulated password storage failure");
    saved.delete(key);
  },
}, configurable: true });
await setupPassword("export-password");
const store = new BrowserStore(); await store.initialize();
await store.createAccount({ name: "Private savings · 储蓄", type: "liquid", color: "#166534", openingBalance: 12345 });
const original = await store.getSnapshot();
const encrypted = await encryptBackup(original, "export-password");
assert.ok(!encrypted.includes("Private savings") && !encrypted.includes("export-password"));
assert.deepEqual((await decryptBackup(encrypted, "export-password")).data, original);
const second = await encryptBackup(original, "export-password");
assert.notEqual(encrypted, second, "Every export uses fresh salt and IV");
await assert.rejects(() => decryptBackup(encrypted, "wrong"), /Incorrect backup password/);
await assert.rejects(() => decryptBackup(encrypted, ""), /Enter the backup password/);
assert.deepEqual(await store.getSnapshot(), original, "Wrong backup password does not modify data");
const tampered = JSON.parse(encrypted);
tampered.ciphertext = (tampered.ciphertext[0] === "A" ? "B" : "A") + tampered.ciphertext.slice(1);
await assert.rejects(() => decryptBackup(JSON.stringify(tampered), "export-password"), /Incorrect backup password/);
assert.throws(() => parseEncryptedBackup(JSON.stringify({ ...JSON.parse(encrypted), iterations: 1 })), /Unsupported/);
assert.throws(() => parseEncryptedBackup(JSON.stringify({ ...JSON.parse(encrypted), iv: "x" })), /damaged/);
for (const ciphertext of ["=".repeat(24), "a=".repeat(12)]) {
  assert.throws(() => parseEncryptedBackup(JSON.stringify({ ...JSON.parse(encrypted), ciphertext })), /damaged/);
}
assert.throws(() => parseEncryptedBackup("[".repeat(33) + "]".repeat(33)), /too large/);
assert.throws(() => parseEncryptedBackup(" ".repeat(171 * 1024 * 1024 + 1)), /too large/);
assert.throws(() => parseBackup(" ".repeat(128 * 1024 * 1024 + 1)), /too large/);
// Older exporters counted UTF-16 units, while the desktop reader counted bytes.
{
  const multilingual = structuredClone(original);
  multilingual.accounts[0].name = "财".repeat(9 * 1024 * 1024);
  const content = await serializeBackup(multilingual, null);
  assert.ok(content.length < 25 * 1024 * 1024 && new Blob([content]).size > 25 * 1024 * 1024);
  assert.deepEqual(parseBackup(content).data, multilingual);
}
assert.throws(() => parseEncryptedBackup("null"), /password-protected/);
assert.throws(() => parseEncryptedBackup(JSON.stringify(createBackup(original))), /older, unencrypted/);
await changePassword("export-password", "current-password");
assert.deepEqual((await decryptBackup(encrypted, "export-password")).data, original, "Existing backups retain their original password");
await assert.rejects(() => decryptBackup(encrypted, "current-password"), /Incorrect backup password/);
await assert.rejects(() => store.reset("export-password"), /Incorrect password/);
assert.deepEqual(await store.getSnapshot(), original, "Incorrect reset password keeps data");
await store.createCurrency({ code: "ZZZ", name: "Custom currency", symbol: null });
const beforeReset = await store.getSnapshot();
failPasswordRemoval = true;
await assert.rejects(() => store.reset("current-password"), /Simulated/);
failPasswordRemoval = false;
assert.deepEqual(await store.getSnapshot(), beforeReset, "Reset rolls back data if password removal fails");
await store.reset("current-password");
assert.equal(await initializeAppLock(), false, "Reset removes app password");
await assert.rejects(requireUnlocked, /locked/);
await setupPassword("fresh-password");
const fresh = await store.getSnapshot();
assert.equal(fresh.accounts.length, 0);
assert.equal(fresh.transactions.length, 0);
assert.equal(fresh.tngCards.length, 0);
assert.ok(fresh.currencies.every((item) => item.builtIn));
assert.ok(fresh.categories.length > 0);
assert.deepEqual(fresh.settings, { currency: "MYR", lastAccountId: null });
await assert.rejects(() => store.restoreBackupFile(encrypted, "wrong", "fresh-password"), /Incorrect backup password/);
assert.deepEqual(await store.getSnapshot(), fresh);
failPasswordWrite = true;
await assert.rejects(() => store.restoreBackupFile(encrypted, "export-password", "fresh-password"), /Simulated password write failure/);
failPasswordWrite = false;
assert.deepEqual(await store.getSnapshot(), fresh, "Data rolls back when adopting the backup password fails");
await initializeAppLock();
await unlockApp("fresh-password");
await store.restoreBackupFile(encrypted, "export-password", "fresh-password");
assert.deepEqual((await store.getSnapshot()).accounts, original.accounts);
await initializeAppLock();
await assert.rejects(() => unlockApp("fresh-password"), /Incorrect/);
await unlockApp("export-password");
await changePassword("export-password", "changed-after-restore");
await initializeAppLock();
await unlockApp("changed-after-restore");
assert.deepEqual((await decryptBackup(encrypted, "export-password")).data, original);
console.log("Backup/reset checks passed: encryption, tampering, wrong passwords, password changes, reset protection, defaults, and restore.");
