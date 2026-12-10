self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

// Keep all requests network-only so authenticated pages and /api/* states never serve stale cache.
self.addEventListener("fetch", () => {});
