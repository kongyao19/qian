import { defineConfig } from "vite";

export default defineConfig({
  build: {
    ssr: "src/data/verify.ts",
    target: "esnext",
    outDir: ".verify",
    emptyOutDir: true,
    minify: false,
  },
});
