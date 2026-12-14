// Clique's service worker: what makes it installable as an app, plus a little speed.
//
// - Pages (navigations) come from the network first, so a deploy shows at once and sign-in
//   redirects work as usual. The last good copy of the app shell is kept for when the network
//   is down, which at least opens the app and says it can't reach the server.
// - Built files under assets/ have a content hash in their names, so they are served from the
//   cache once fetched and never go stale.
// - Nothing else is touched: /api, attachments and the board's data always go to the server
//   and are never stored on the device.
//
// The scope is the folder this file is served from, so it works at the site root or under an
// IIS virtual directory.

const SHELL = 'clique-shell-v1';
const ASSETS = 'clique-assets-v1';
const ASSETS_MAX = 80;
const scope = new URL(self.registration.scope);
const shellUrl = new URL('./', scope).href;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL, ASSETS]);
      for (const name of await caches.keys()) if (name.startsWith('clique-') && !keep.has(name)) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== scope.origin || !url.href.startsWith(scope.href)) return;
  const path = url.href.slice(scope.href.length);

  if (req.mode === 'navigate') {
    event.respondWith(navigate(req));
  } else if (path.startsWith('assets/')) {
    event.respondWith(asset(req));
  }
});

async function navigate(req) {
  try {
    const res = await fetch(req);
    // Only a real page is kept: never a sign-in redirect, an error, or a "No access" page.
    if (res.ok && res.type === 'basic' && !res.redirected) {
      const cache = await caches.open(SHELL);
      await cache.put(shellUrl, res.clone());
    }
    return res;
  } catch (err) {
    const cached = await caches.match(shellUrl, { cacheName: SHELL });
    if (cached) return cached;
    throw err;
  }
}

async function asset(req) {
  const cache = await caches.open(ASSETS);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && res.type === 'basic') {
    await cache.put(req, res.clone());
    // Old builds' files pile up after each deploy; drop the oldest past the cap.
    const keys = await cache.keys();
    for (const old of keys.slice(0, Math.max(0, keys.length - ASSETS_MAX))) await cache.delete(old);
  }
  return res;
}
