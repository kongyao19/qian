import { invoke, isTauri } from "@tauri-apps/api/core";

const previewKey = "qian-browser-password-v1";
const legacyPreviewKey = "qianlai-browser-password-v1";
let previewUnlocked = false;

async function previewHash(password: string, salt: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 310_000 }, key, 256);
  return btoa(String.fromCharCode(...new Uint8Array(bits)));
}

function bytes(value: string): Uint8Array { return Uint8Array.from(atob(value), (char) => char.charCodeAt(0)); }
function encode(value: Uint8Array): string { return btoa(String.fromCharCode(...value)); }

export async function initializeAppLock(): Promise<boolean> {
  if (isTauri()) { await invoke("lock_app"); return invoke<boolean>("password_status"); }
  previewUnlocked = false;
  const saved = localStorage.getItem(previewKey) ?? localStorage.getItem(legacyPreviewKey);
  if (saved && !localStorage.getItem(previewKey)) {
    localStorage.setItem(previewKey, saved);
    localStorage.removeItem(legacyPreviewKey);
  }
  return Boolean(saved);
}

export async function setupPassword(password: string): Promise<void> {
  if (isTauri()) return invoke("setup_password", { password });
  if (localStorage.getItem(previewKey)) throw new Error("A password is already configured.");
  if (!password.length) throw new Error("Password cannot be empty.");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  localStorage.setItem(previewKey, JSON.stringify({ salt: encode(salt), hash: await previewHash(password, salt) }));
  previewUnlocked = true;
}

export async function unlockApp(password: string): Promise<void> {
  if (isTauri()) return invoke("unlock_app", { password });
  const raw = localStorage.getItem(previewKey); if (!raw) throw new Error("Create a password first.");
  const config = JSON.parse(raw) as { salt: string; hash: string };
  if (await previewHash(password, bytes(config.salt)) !== config.hash) throw new Error("Incorrect password.");
  previewUnlocked = true;
}

export async function requireUnlocked(): Promise<void> {
  if (isTauri()) return invoke("require_unlocked");
  if (!previewUnlocked) throw new Error("Qian is locked.");
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  if (isTauri()) return invoke("change_password", { currentPassword, newPassword });
  await unlockApp(currentPassword); if (!newPassword.length) throw new Error("Password cannot be empty.");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  localStorage.setItem(previewKey, JSON.stringify({ salt: encode(salt), hash: await previewHash(newPassword, salt) }));
}
