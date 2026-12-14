import { BACKUP_VERSION, type QianBackup, type Snapshot } from "./types";
import { validateBackup } from "./validation";

// Match the native snapshot budget in UTF-8 bytes, including old multilingual exports.
// Encrypted files need room for base64, the GCM tag and the versioned JSON envelope.
const MAX_PLAINTEXT = 128 * 1024 * 1024;
export const MAX_BACKUP_SIZE = 171 * 1024 * 1024;
const TOO_LARGE = "The selected backup is too large.";

function checkSize(content: string, limit: number) {
  if (content.length > limit || (content.length > limit / 3 && new Blob([content]).size > limit)) throw new Error(TOO_LARGE);
}

function readJson(content: string, limit: number): unknown {
  checkSize(content, limit);
  // Reject pathologically deep containers before cloning or traversing untrusted JSON.
  let depth = 0, quoted = false, containers = 0, separators = 0;
  for (let i = 0; i < content.length; i++) {
    const c = content[i];
    if (quoted && c === "\\") { i++; continue; }
    if (c === '"') quoted = !quoted;
    if (quoted) continue;
    if (c === "," && ++separators > 8_000_000) throw new Error(TOO_LARGE);
    if (c === "{" || c === "[") {
      if (++depth > 32 || ++containers > 1_000_000) throw new Error(TOO_LARGE);
    } else if (c === "}" || c === "]") depth--;
  }
  try { return JSON.parse(content); } catch { throw new Error("The selected file is not valid JSON."); }
}
const ITERATIONS = 600_000;
const header = { format: "qian-encrypted-backup", version: 1, cipher: "AES-256-GCM", kdf: "PBKDF2-SHA256", iterations: ITERATIONS } as const;
type EncryptedBackup = typeof header & { salt: string; iv: string; ciphertext: string };
const authenticatedHeader = new TextEncoder().encode(JSON.stringify(header));

function encodeBytes(bytes: Uint8Array): string {
  // Whole chunks are a multiple of three, so only the last one needs base64 padding.
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 24576) chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))));
  return chunks.join("");
}

function decodeBytes(value: string): Uint8Array<ArrayBuffer> {
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  const bytes = new Uint8Array(value.length / 4 * 3 - padding);
  for (let offset = 0; offset < value.length; offset += 32768) {
    const chunk = atob(value.slice(offset, offset + 32768));
    for (let i = 0; i < chunk.length; i++) bytes[offset / 4 * 3 + i] = chunk.charCodeAt(i);
  }
  return bytes;
}

export function parseEncryptedBackup(content: string): EncryptedBackup {
  return validateEnvelope(readJson(content, MAX_BACKUP_SIZE) as Partial<EncryptedBackup>);
}

function validateEnvelope(value: Partial<EncryptedBackup>): EncryptedBackup {
  if (!value || typeof value !== "object") throw new Error("Choose a password-protected Qian backup.");
  if ((value.format as string) === "qian-backup" || (value.format as string) === "qianlai-backup") {
    throw new Error("This is an older, unencrypted backup with no backup password. Export a new password-protected backup from the original Qian data.");
  }
  if (Object.entries(header).some(([key, expected]) => value[key as keyof EncryptedBackup] !== expected)) throw new Error("Unsupported encrypted backup format.");
  try {
    if (typeof value.salt !== "string" || typeof value.iv !== "string" || typeof value.ciphertext !== "string"
      || !/^[A-Za-z0-9+/]{22}==$/.test(value.salt) || !/^[A-Za-z0-9+/]{16}$/.test(value.iv)
      || value.ciphertext.length < 24 || value.ciphertext.length % 4 !== 0
      || value.ciphertext.length > Math.ceil((MAX_PLAINTEXT + 16) / 3) * 4 || /[^A-Za-z0-9+/=]/.test(value.ciphertext)
      || value.ciphertext.indexOf("=") !== (value.ciphertext.endsWith("==") ? value.ciphertext.length - 2
        : value.ciphertext.endsWith("=") ? value.ciphertext.length - 1 : -1)) throw new Error();
  } catch { throw new Error("The encrypted backup is damaged or incomplete."); }
  return value as EncryptedBackup;
}

export function inspectBackup(content: string): EncryptedBackup | QianBackup {
  const value = readJson(content, MAX_BACKUP_SIZE);
  if ((value as { format?: string } | null)?.format === "qian-encrypted-backup") {
    return validateEnvelope(value as Partial<EncryptedBackup>);
  }
  checkSize(content, MAX_PLAINTEXT);
  return validateBackup(value, { allowLegacyCollections: true });
}

export function backupRequiresPassword(content: string): boolean {
  return inspectBackup(content).format === "qian-encrypted-backup";
}

function exportContent(snapshot: Snapshot): string {
  const content = JSON.stringify(createBackup(snapshot));
  // Exercise the same upgrade, bounds and record checks that will run on import.
  parseBackup(content);
  return content;
}

export async function serializeBackup(snapshot: Snapshot, password: string | null): Promise<string> {
  return password === null ? exportContent(snapshot) : encryptBackup(snapshot, password);
}

async function backupKey(password: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  if (!password) throw new Error("Enter the backup password.");
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS }, material,
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function encryptBackup(snapshot: Snapshot, password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await backupKey(password, salt);
  const plaintext = new TextEncoder().encode(exportContent(snapshot));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: authenticatedHeader }, key, plaintext);
  const content = JSON.stringify({ ...header, salt: encodeBytes(salt), iv: encodeBytes(iv), ciphertext: encodeBytes(new Uint8Array(ciphertext)) });
  checkSize(content, MAX_BACKUP_SIZE);
  return content;
}

export async function decryptBackup(content: string, password: string): Promise<QianBackup> {
  return decryptEnvelope(parseEncryptedBackup(content), password);
}

export async function openBackup(content: string, password: string | null) {
  const value = inspectBackup(content);
  return value.format === "qian-encrypted-backup"
    ? { backup: await decryptEnvelope(value, password || ""), password }
    : { backup: value, password: null };
}

async function decryptEnvelope(envelope: EncryptedBackup, password: string): Promise<QianBackup> {
  const key = await backupKey(password, decodeBytes(envelope.salt));
  let plaintext: ArrayBuffer;
  try {
    plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decodeBytes(envelope.iv), additionalData: authenticatedHeader },
      key, decodeBytes(envelope.ciphertext));
  } catch { throw new Error("Incorrect backup password, or the file has been damaged. Your current data is unchanged."); }
  return parseBackup(new TextDecoder("utf-8", { fatal: true }).decode(plaintext));
}

// Only encrypted file contents are staged across a restart; never passwords or decrypted data.
async function pendingBackupStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("qian-pending-restore", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("backup");
    request.onerror = () => reject(new Error("Could not prepare the backup for restart."));
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction("backup", mode);
      const operation = work(transaction.objectStore("backup"));
      transaction.oncomplete = () => { db.close(); resolve(operation.result); };
      transaction.onabort = transaction.onerror = () => { db.close(); reject(new Error("Could not save or read the pending restore. Your current data is unchanged.")); };
    };
  });
}

export async function stageBackupRestore(content: string): Promise<void> {
  parseEncryptedBackup(content);
  await pendingBackupStore("readwrite", (store) => store.put(content, "selected"));
}

export async function readPendingRestore(): Promise<string | null> {
  return (await pendingBackupStore<string | undefined>("readonly", (store) => store.get("selected"))) ?? null;
}

export async function clearPendingRestore(): Promise<void> {
  await pendingBackupStore("readwrite", (store) => store.delete("selected"));
}

export function createBackup(snapshot: Snapshot): QianBackup {
  const data = structuredClone(snapshot);
  const referenced = new Set([
    ...data.transactions.flatMap((item) => [item.accountId, item.destinationAccountId]),
    ...data.expenseCollections.map((item) => item.receivingAccountId),
    ...data.valuations.map((item) => item.accountId),
    ...data.tngCards.map((item) => item.accountId),
  ]);
  // Keep deleted accounts only when needed to preserve historical references (e.g. transfers).
  data.accounts = data.accounts.filter((account) => !account.deletedAt || referenced.has(account.id));
  if (!data.accounts.some((account) => account.id === data.settings.lastAccountId && !account.deletedAt)) data.settings.lastAccountId = null;
  return {
    format: "qian-backup",
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    data,
  };
}

export function parseBackup(content: string): QianBackup {
  // Restore historical receipts under the same rules as reopening an existing vault.
  // New and edited receipts still pass the stricter current-currency rules in the store.
  return validateBackup(readJson(content, MAX_PLAINTEXT), { allowLegacyCollections: true });
}
