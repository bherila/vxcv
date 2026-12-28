// settings is generated alongside this worker from the static deployment.
const pages = new Set(settings.pages);
const assets = new Set(settings.assets);

self.addEventListener('install', event => {
  event.waitUntil(saveStaticFiles());
});

async function saveStaticFiles() {
  const cache = await caches.open(settings.cache);
  const pending = [...pages, ...assets];
  // Avoid a burst of hundreds of requests for the optional diagram chunks.
  async function download() {
    while (pending.length) {
      const path = pending.shift();
      const request = new Request(new URL(path, self.location.origin), {
        credentials: 'omit', redirect: 'error', cache: 'no-cache', referrerPolicy: 'no-referrer',
      });
      const response = await fetch(request);
      const type = response.headers.get('content-type') ?? '';
      if (response.status !== 200 || pages.has(path) !== type.includes('text/html')) {
        throw new Error('Unexpected static response');
      }
      await cache.put(request, response);
    }
  }
  try {
    await Promise.all(Array.from({length: 6}, download));
  } catch (error) {
    pending.length = 0;
    await caches.delete(settings.cache);
    throw error;
  }
}

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('vxcv-static-') && key !== settings.cache) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  const path = url.pathname + url.search;
  // Never intercept share links, app traffic, document APIs or arbitrary URLs.
  // Only install writes to the cache, always using anonymous requests.
  if (pages.has(path) && request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(async () => (await caches.match(path, {cacheName: settings.cache})) || Response.error()));
  } else if (assets.has(path)) {
    event.respondWith(caches.match(path, {cacheName: settings.cache}).then(hit => hit || fetch(request)));
  }
});
