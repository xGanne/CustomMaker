import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

/** Grava sw.js com a lista de arquivos do build e uma versão que muda com o conteúdo deles. */
function serviceWorker(): Plugin {
  return {
    name: "service-worker",
    apply: "build",
    writeBundle(options) {
      const dir = options.dir as string;
      const files = readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name !== "sw.js")
        .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1).replaceAll("\\", "/"))
        .sort();
      const source = readFileSync(new URL("./src/sw.js", import.meta.url), "utf-8");
      const hash = createHash("sha256").update(source);
      for (const file of files) hash.update(file).update(readFileSync(join(dir, file)));
      writeFileSync(join(dir, "sw.js"), source
        .replace("__VERSION__", hash.digest("hex").slice(0, 12))
        .replace('["__FILES__"]', JSON.stringify(files)));
    },
  };
}

export default defineConfig({
  // caminhos relativos: o mesmo build serve no GitHub Pages (/CustomMaker/) e
  // dentro do app Android (Capacitor serve na raiz)
  base: "./",
  build: { outDir: "dist", target: "es2022" },
  plugins: [serviceWorker()],
  test: { environment: "node", include: ["tests/**/*.test.ts"] },
});
