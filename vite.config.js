import {defineConfig} from "vite";
import {resolve} from "node:path";

export default defineConfig({
  root: ".",
  base: "./",
  publicDir: "public",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {input: resolve(import.meta.dirname, "index.html")},
  },
});
