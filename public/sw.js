// Minimaler Service Worker für PWA-Installierbarkeit (Network-First)
const CACHE_NAME = 'ollama-web-client-v1';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
    ).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Externe Anfragen, Ollama-API-Routen und Vite-Dev-Module niemals abfangen
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.startsWith('/ollama')
    || url.pathname.startsWith('/api/')
    || url.pathname.startsWith('/__')
    || url.pathname.startsWith('/@')
    || url.pathname.startsWith('/node_modules/')
  ) {
    return;
  }

  // Network-First mit Cache-Fallback für statische App-Dateien
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.ok && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
        }
        return response;
      })
      .catch(() => caches.match(request)),
  );
});
