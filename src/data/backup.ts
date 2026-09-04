import type { QianLaiBackup, Snapshot } from "./types";
import { validateBackup } from "./validation";

export function createBackup(snapshot: Snapshot): QianLaiBackup {
  return {
    format: "qianlai-backup",
    version: 5,
    exportedAt: new Date().toISOString(),
    data: structuredClone(snapshot),
  };
}

export function parseBackup(content: string): QianLaiBackup {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    throw new Error("The selected file is not valid JSON.");
  }
  return validateBackup(value);
}
