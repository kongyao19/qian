import { BACKUP_VERSION, type QianBackup, type Snapshot } from "./types";
import { validateBackup } from "./validation";

const MAX_BACKUP_SIZE = 25 * 1024 * 1024;
const ITERATIONS = 600_000;
const header = { format: "qian-encrypted-backup", version: 1, cipher: "AES-256-GCM", kdf: "PBKDF2-SHA256", iterations: ITERATIONS } as const;
type EncryptedBackup = typeof header & { salt: string; iv: string; ciphertext: string };
const authenticatedHeader = new TextEncoder().encode(JSON.stringify(header));

function encodeBytes(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

function decodeBytes(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

export function parseEncryptedBackup(content: string): EncryptedBackup {
  if (content.length > MAX_BACKUP_SIZE) throw new Error("The selected backup is too large.");
  let value: Partial<EncryptedBackup>;
  try { value = JSON.parse(content); } catch { throw new Error("The selected file is not valid JSON."); }
  if (!value || typeof value !== "object") throw new Error("Choose a password-protected Qian backup.");
  if ((value.format as string) === "qian-backup" || (value.format as string) === "qianlai-backup") {
    throw new Error("This is an older, unencrypted backup with no backup password. Export a new password-protected backup from the original Qian data.");
  }
  if (Object.entries(header).some(([key, expected]) => value[key as keyof EncryptedBackup] !== expected)) throw new Error("Unsupported encrypted backup format.");
  try {
    if (typeof value.salt !== "string" || typeof value.iv !== "string" || typeof value.ciphertext !== "string"
      || decodeBytes(value.salt).length !== 16 || decodeBytes(value.iv).length !== 12 || decodeBytes(value.ciphertext).length < 16) throw new Error();
  } catch { throw new Error("The encrypted backup is damaged or incomplete."); }
  return value as EncryptedBackup;
}

export function backupRequiresPassword(content: string): boolean {
  if (content.length > MAX_BACKUP_SIZE) throw new Error("The selected backup is too large.");
  let value: unknown;
  try { value = JSON.parse(content); } catch { throw new Error("The selected file is not valid JSON."); }
  if ((value as { format?: string } | null)?.format === "qian-encrypted-backup") {
    parseEncryptedBackup(content);
    return true;
  }
  parseBackup(content);
  return false;
}

export async function serializeBackup(snapshot: Snapshot, password: string | null): Promise<string> {
  if (password !== null) return encryptBackup(snapshot, password);
  const content = JSON.stringify(createBackup(snapshot));
  if (content.length > MAX_BACKUP_SIZE) throw new Error("This backup exceeds the 25 MB limit.");
  return content;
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
  const plaintext = new TextEncoder().encode(JSON.stringify(createBackup(snapshot)));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: authenticatedHeader }, key, plaintext);
  const content = JSON.stringify({ ...header, salt: encodeBytes(salt), iv: encodeBytes(iv), ciphertext: encodeBytes(new Uint8Array(ciphertext)) });
  if (content.length > MAX_BACKUP_SIZE) throw new Error("This encrypted backup exceeds the 25 MB limit.");
  return content;
}

export async function decryptBackup(content: string, password: string): Promise<QianBackup> {
  const envelope = parseEncryptedBackup(content);
  const key = await backupKey(password, decodeBytes(envelope.salt));
  let plaintext: ArrayBuffer;
  try {
    plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decodeBytes(envelope.iv), additionalData: authenticatedHeader },
      key, decodeBytes(envelope.ciphertext));
  } catch { throw new Error("Incorrect backup password, or the file has been damaged. Your current data is unchanged."); }
  return parseBackup(new TextDecoder().decode(plaintext));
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
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    throw new Error("The selected file is not valid JSON.");
  }
  return validateBackup(value);
}
