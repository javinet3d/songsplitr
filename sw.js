const APP_VERSION = '1.0.1';
const CACHE_NAME = 'songsplitr-v' + APP_VERSION;

const CORE_ASSETS = [
  './index.html',
  './manifest.json'
];

const OPTIONAL_ASSETS = [
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Imprescindibles: si fallan, falla la instalación para preservar caché anterior
    for (const url of CORE_ASSETS) {
      await cache.add(new Request(url, { cache: 'reload' }));
    }
    // Guardar copia como './' para navegación raíz
    const indexRes = await cache.match('./index.html');
    if (indexRes) {
      await cache.put('./', indexRes.clone());
    }
    // Opcionales: no bloquean la instalación
    for (const url of OPTIONAL_ASSETS) {
      await cache.add(new Request(url, { cache: 'reload' })).catch(() => {});
    }
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const newCache = await caches.open(CACHE_NAME);
    const hasIndex = await newCache.match('./index.html');
    if (hasIndex) {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      );
    }
    await self.clients.claim();
  })());
});

async function cleanRedirectedResponse(res) {
  if (!res || !res.redirected) return res;
  const blob = await res.blob();
  return new Response(blob, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // No interceptar APIs ni bases de datos externas
  if (
    url.hostname.includes('firestore') ||
    url.hostname.includes('firebaseio.com') ||
    url.hostname.includes('firebaseapp.com') ||
    (url.hostname.includes('googleapis.com') && !url.pathname.includes('fonts'))
  ) {
    return;
  }

  // Navegación: offline-first estricto
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached =
        (await cache.match('./index.html', { ignoreSearch: true })) ||
        (await cache.match('./', { ignoreSearch: true })) ||
        (await cache.match('index.html', { ignoreSearch: true }));

      // Actualizar en segundo plano sin bloquear
      event.waitUntil((async () => {
        try {
          const fresh = await fetch('./index.html', { cache: 'reload' });
          if (fresh && fresh.status === 200 && !fresh.redirected) {
            await cache.put('./index.html', fresh.clone());
            await cache.put('./', fresh.clone());
          }
        } catch (_) {}
      })());

      if (cached) {
        return cleanRedirectedResponse(cached);
      }

      try {
        const netRes = await fetch(req);
        if (netRes && netRes.status === 200 && !netRes.redirected && url.origin === self.location.origin) {
          await cache.put('./index.html', netRes.clone());
        }
        return cleanRedirectedResponse(netRes);
      } catch (_) {
        return new Response('Sin conexión y sin copia en caché.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      }
    })());
    return;
  }

  // Estáticos: cache-first con actualización en segundo plano
  if (url.origin === self.location.origin) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(req, { ignoreSearch: true });

      event.waitUntil(
        fetch(req)
          .then(async (fresh) => {
            if (fresh && fresh.status === 200 && !fresh.redirected) {
              await cache.put(req, fresh.clone());
            }
          })
          .catch(() => null)
      );

      if (cached) return cached;

      try {
        const netRes = await fetch(req);
        if (netRes && netRes.status === 200 && !netRes.redirected) {
          await cache.put(req, netRes.clone());
        }
        return netRes;
      } catch (_) {
        return new Response('Recurso no disponible sin conexión.', {
          status: 504,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      }
    })());
  }
});
