const CACHE_NAME = "vault-tree-shell-v1";

self.addEventListener("install", (event) => {
  const scope = self.registration.scope;
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll([
        scope,
        new URL("manifest.webmanifest", scope).toString(),
        new URL("pwa-icon-192.svg", scope).toString(),
        new URL("pwa-icon-512.svg", scope).toString()
      ]))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("vault-tree-shell-") && key !== CACHE_NAME)
        .map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  const scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match(self.registration.scope)));
    return;
  }

  const isAppAsset = url.pathname.includes("/assets/")
    || /\/(manifest\.webmanifest|pwa-icon-(192|512)\.svg)$/.test(url.pathname);
  if (!isAppAsset) return;
  event.respondWith(caches.match(request).then((cached) => cached || fetch(request).then(async (response) => {
    if (response.ok) await (await caches.open(CACHE_NAME)).put(request, response.clone());
    return response;
  })));
});
