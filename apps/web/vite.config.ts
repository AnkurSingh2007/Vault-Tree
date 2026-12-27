import { defineConfig, loadEnv, type Plugin } from "vite";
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

// A production HTML meta policy is enforced even on static hosts that ignore _headers.
function vaultCspPlugin(mode: string): Plugin {
  const configured = process.env.VITE_SUPABASE_URL || loadEnv(mode, __dirname, "VITE_").VITE_SUPABASE_URL;
  const api = configured ? new URL(configured) : null;
  if (api && api.protocol !== "https:" && !(api.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(api.hostname)))
    throw new Error("Vault API must use HTTPS outside local QA");
  const connect = api ? `${api.origin} ${api.origin.replace(/^http/,"ws")}` : "https://*.supabase.co wss://*.supabase.co";
  const policy = `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' ${connect} https://gmail.googleapis.com https://api.github.com/repos/AnkurSingh2007/Vault-Tree/releases; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; manifest-src 'self'; frame-src 'none'`;
  return { name:"vault-production-csp",apply:"build",transformIndexHtml:()=>[{tag:"meta",attrs:{"http-equiv":"Content-Security-Policy",content:policy},injectTo:"head-prepend"},{tag:"meta",attrs:{name:"referrer",content:"no-referrer"},injectTo:"head-prepend"}] };
}
export default defineConfig(({mode})=>({
  plugins: [react(), vaultCspPlugin(mode), vaultTreePwaPlugin()],
  base: "./",
  build: { outDir: "dist" }
}));
