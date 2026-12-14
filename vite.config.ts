import { defineConfig, normalizePath } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const privateFolders = ["data", "backups", "private", "exports", "screenshots", ".verify", "src-tauri"]
  .map((dir) => normalizePath(fileURLToPath(new URL(`./${dir}`, import.meta.url))) + "/**");

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    fs: {
      // Setting deny replaces Vite's defaults. Keep them and block local data outside src/data.
      deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", ...privateFolders,
        "**/*.{vault,db,sqlite,sqlite3,qian,bak,tmp,migration,key,pfx,p12,keystore,jks,log}",
        "**/*.{db,sqlite,sqlite3}-*", "**/qian{,lai}-backup-*.json", "**/notes.txt", "**/auth.json"],
    },
    watch: {
      ignored: ["**/src-tauri/target/**"],
    },
  },
  build: {
    target: process.env.TAURI_ENV_PLATFORM === "windows" ? "chrome105" : "safari13",
    minify: process.env.TAURI_ENV_DEBUG ? false : "esbuild",
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
  },
});
