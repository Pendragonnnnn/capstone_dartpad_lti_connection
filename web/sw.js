const CACHE_NAME = 'dartpad-flutter-sdk-v3';

function shouldCache(request) {
  if (request.method !== 'GET') return false;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return false;
  // exam.js (timer + Submit) must always be the newest version, so never cache it
  if (url.pathname.endsWith('/exam.js')) return false;

  return (
    url.pathname.includes('/flutter_sdk/') ||
    url.pathname.includes('/monaco/') ||
    url.pathname.endsWith('/FontManifest.json') ||
    url.pathname.endsWith('/AssetManifest.bin') ||
    url.pathname.endsWith('/AssetManifest.bin.json') ||
    /\.(woff2?|ttf|otf|wasm|js)$/i.test(url.pathname)
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (!shouldCache(event.request)) return;

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(event.request);
      if (cached) {
        return cached;
      }

      if (!navigator.onLine) {
        return new Response('Offline and asset not cached', {
          status: 503,
          statusText: 'Service Unavailable',
        });
      }

      const response = await fetch(event.request);
      if (response && (response.ok || response.type === 'opaque')) {
        cache.put(event.request, response.clone());
      }
      return response;
    })
  );
});
