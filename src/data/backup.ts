import type { QianBackup, Snapshot } from "./types";
import { validateBackup } from "./validation";

export function createBackup(snapshot: Snapshot): QianBackup {
  return {
    format: "qian-backup",
    version: 6,
    exportedAt: new Date().toISOString(),
    data: structuredClone(snapshot),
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
