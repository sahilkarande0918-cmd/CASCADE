// Offline support for field teams. Pages are network-first (fresh when online,
// last copy when not); city data, app code and map tiles are cache-first once
// seen. Field reports made offline wait on the device and sync later (see the
// mobility page), so this worker never caches API writes.

const VERSION = 'cascade-v1';
const SHELL = ['/mobility', '/dashboard', '/method', '/', '/data/index.json', '/data/pune.json', '/data/chennai.json', '/data/valencia.json', '/maplibre/maplibre-gl-worker.mjs'];
const TILE_LIMIT = 3000;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => Promise.allSettled(SHELL.map((u) => c.add(u)))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

async function networkFirst(req) {
  const cache = await caches.open(VERSION);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch {
    return (await cache.match(req, { ignoreSearch: true })) ?? (await cache.match('/mobility')) ?? Response.error();
  }
}

async function cacheFirst(req, name, limit) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) {
    await cache.put(req, res.clone());
    if (limit) {
      const keys = await cache.keys();
      if (keys.length > limit) await Promise.all(keys.slice(0, keys.length - limit).map((k) => cache.delete(k)));
    }
  }
  return res;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (url.pathname.startsWith('/api/reports')) return e.respondWith(networkFirst(req));
    if (url.pathname.startsWith('/api/')) return;
    if (req.mode === 'navigate') return e.respondWith(networkFirst(req));
    if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/data/') || url.pathname.startsWith('/maplibre/') || url.pathname.startsWith('/icons/')) {
      return e.respondWith(cacheFirst(req, VERSION));
    }
    return;
  }
  // Base map: tiles, styles, fonts and sprites from OpenFreeMap, kept for the areas already viewed.
  if (url.hostname.endsWith('openfreemap.org')) e.respondWith(cacheFirst(req, `${VERSION}-tiles`, TILE_LIMIT));
});
