import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { createServer } from "vite";

const bridge = spawn("cargo", ["test", "--test", "native_bridge"], { cwd: "src-tauri", env: { ...process.env, QIAN_NATIVE_VERIFY: "1" }, stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
const closed = once(bridge, "close");
const pending = new Map();
let sequence = 0;
const fail = (error) => { for (const request of pending.values()) request.reject(error); pending.clear(); };
bridge.on("error", fail);
bridge.stdin.on("error", fail);
bridge.on("exit", (code) => fail(new Error(`Native test bridge stopped (${code})`)));
createInterface({ input: bridge.stdout }).on("line", (line) => {
  if (!line.startsWith("{")) return;
  const response = JSON.parse(line), request = pending.get(response.id);
  if (!request) return;
  pending.delete(response.id);
  if (response.error) request.reject(new Error(response.error)); else request.resolve(response.value);
});
globalThis.isTauri = true;
globalThis.window = { __TAURI_INTERNALS__: { invoke: (cmd, args = {}) => new Promise((resolve, reject) => {
  const id = ++sequence;
  pending.set(id, { resolve, reject });
  bridge.stdin.write(JSON.stringify({ id, cmd, args }) + "\n");
}) } };
const server = await createServer({ configFile: false, optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, hmr: false, watch: null }, appType: "custom" });
try { await server.ssrLoadModule("/src/data/native.verify.ts"); }
finally {
  await server.close();
  bridge.stdin.end();
  await closed;
}
