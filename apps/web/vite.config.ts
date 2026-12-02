import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { createHash } from "node:crypto";

function collectDistFiles(dir: string, root: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectDistFiles(full, root));
    } else if (entry.isFile()) {
      const rel = relative(root, full).replace(/\\/g, "/");
      if (rel === "sw.js" || rel === "sw-precache.json" || rel === "_headers" || rel.endsWith(".map")) continue;
      files.push(rel);
    }
  }
  return files;
}

function vaultTreePwaPlugin(): Plugin {
  return {
    name: "vault-tree-pwa-manifest",
    apply: "build",
    closeBundle() {
      const outDir = join(__dirname, "dist");
      const shellFiles = collectDistFiles(outDir, outDir).sort();
      const hash = createHash("sha256").update(shellFiles.join("\n")).digest("hex").slice(0, 12);
      writeFileSync(join(outDir, "sw-precache.json"), JSON.stringify({ version: hash, files: shellFiles }, null, 2));
      const swPath = join(outDir, "sw.js");
      try {
        const swSource = readFileSync(swPath, "utf8");
        writeFileSync(swPath, swSource.replace("__VAULT_TREE_CACHE_VERSION__", hash));
      } catch {
        // Ignore if sw.js is not present in custom test builds.
      }
    }
  };
}

export default defineConfig({
  plugins: [react(), vaultTreePwaPlugin()],
  base: "./",
  build: { outDir: "dist" }
});
