import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

const suites = ["verify", "auth.verify", "backup.verify", "backup-modes.verify", "collections.verify", "currency.verify", "tng.verify", "storage.verify"];
const suite = process.argv[2];
if (suite) {
  if (!suites.includes(suite)) throw new Error(`Unknown verification suite: ${suite}`);
  const server = await createServer({ configFile: false, plugins: [react()], optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, hmr: false, watch: null }, appType: "custom" });
  try { await server.ssrLoadModule(`/src/data/${suite}.ts`); }
  finally { await server.close(); }
} else {
  // Separate processes keep each suite's mock storage and app lock isolated.
  for (const name of suites) {
    const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), name], { stdio: "inherit", windowsHide: true });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
}
