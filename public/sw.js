const CACHE_NAME = "nertracker-offline-cache-v1";
const ASSETS_TO_CACHE = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/robots.txt",
  "/icon-512.png"
];

// Install Event - Precache key static shells
self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS_TO_CACHE).catch((err) => {
        console.warn("[sw] Pre-caching warning during install:", err);
      });
    })
  );
});

// Activate Event - Clean up old caches
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    })
  );
  self.clients.claim();
});

// Fetch Event - Cache-First or Stale While Revalidate
self.addEventListener("fetch", (event) => {
  const { request } = event;
  
  // Skip non-GET requests (e.g. POST api queries, database writes)
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // Skip browser extensions, chrome-extension:// protocols, or other foreign endpoints
  if (!url.protocol.startsWith("http")) return;

  // Let local files or CDN assets run through cache strategy
  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      if (cachedResponse) {
        // Fetch fresh copy in the background to update the cache
        fetch(request)
          .then((networkResponse) => {
            if (networkResponse.status === 200) {
              caches.open(CACHE_NAME).then((cache) => {
                cache.put(request, networkResponse);
              });
            }
          })
          .catch(() => { /* ignore offline errors for background updates */ });
        return cachedResponse;
      }

      return fetch(request)
        .then((networkResponse) => {
          // Cache fresh static assets
          if (networkResponse.status === 200) {
            if (
              url.origin === self.location.origin || 
              url.pathname.endsWith(".png") || 
              url.pathname.endsWith(".js") ||
              url.pathname.endsWith(".css") ||
              url.pathname.includes("/assets-v1/")
            ) {
              caches.open(CACHE_NAME).then((cache) => {
                cache.put(request, networkResponse.clone());
              });
            }
          }
          return networkResponse;
        })
        .catch(() => {
          // If offline and request is document/page navigation, serve the root index shell
          if (request.mode === "navigate") {
            return caches.match("/");
          }
        });
    })
  );
});
