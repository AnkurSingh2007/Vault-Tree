const CACHE_VERSION = "__VAULT_TREE_CACHE_VERSION__";
const CACHE_NAME = `vault-tree-shell-${CACHE_VERSION}`;

const FALLBACK_SHELL_FILES = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "pwa-icon-192.png",
  "pwa-icon-512.png",
  "pwa-icon-maskable-512.png",
  "apple-touch-icon.png",
  "pwa-icon-192.svg",
  "pwa-icon-512.svg"
];

async function getPrecacheUrls(scope) {
  try {
    const response = await fetch(new URL("sw-precache.json", scope).toString(), { cache: "no-store" });
    if (response.ok) {
      const data = await response.json();
      if (Array.isArray(data?.files) && data.files.length > 0) {
        const urls = new Set([scope, ...data.files.map((file) => new URL(file, scope).toString())]);
        return [...urls];
      }
    }
  } catch {
    // Fallback to static base shell list if manifest fetch fails.
  }
  return [...new Set(FALLBACK_SHELL_FILES.map((file) => new URL(file, scope).toString()))];
}

self.addEventListener("install", (event) => {
  const scope = self.registration.scope;
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const urls = await getPrecacheUrls(scope);
    await Promise.allSettled(
      urls.map((url) => cache.add(new Request(url, { cache: "reload" })))
    );
    // Activate immediately only on initial install when no previous worker controls clients.
    if (!self.registration.active) {
      await self.skipWaiting();
    }
  })());
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") {
    void self.skipWaiting();
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith("vault-tree-shell-") && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

function isStaticShellAsset(pathname) {
  return /^assets\/[A-Za-z0-9._-]+$/.test(pathname)
    || /^(index\.html|manifest\.webmanifest|apple-touch-icon\.png|pwa-icon-(192|512|maskable-512)\.(png|svg))$/.test(pathname);
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  const scope = new URL(self.registration.scope);
  // Strict security boundary: never intercept or cache cross-origin/Supabase/API requests.
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;

  const relativePath = url.pathname.slice(scope.pathname.length);
  if (url.search || request.headers.has("Authorization")) return;
  if (request.mode === "navigate" && (relativePath === "" || relativePath === "index.html")) {
    event.respondWith((async () => {
      try {
        const networkResponse = await fetch(request);
        if (networkResponse.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(new URL("index.html", scope).toString(), networkResponse.clone());
        }
        return networkResponse;
      } catch {
        const cache = await caches.open(CACHE_NAME);
        return (
          (await cache.match(new URL("index.html", scope).toString(), { ignoreSearch: true }))
          || (await cache.match(scope.toString(), { ignoreSearch: true }))
          || new Response("Offline — Vault Tree requires an internet connection to sync vault data.", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" }
          })
        );
      }
    })());
    return;
  }

  if (!isStaticShellAsset(relativePath)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request, { ignoreSearch: false });
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok) {
      await cache.put(request, response.clone());
    }
    return response;
  })());
});
