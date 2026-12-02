// Offline support and notifications.
// Bump CACHE to ship a new version of the app: phones only pick up changed files then.
const CACHE = 'planner-v26';
const SHELL = [
  '/', '/app.js', '/shared.js', '/styles.css', '/manifest.webmanifest',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png',
  '/fonts/instrument-sans-latin-400-normal.woff2', '/fonts/instrument-sans-latin-500-normal.woff2',
  '/fonts/instrument-sans-latin-600-normal.woff2', '/fonts/jetbrains-mono-latin-400-normal.woff2',
  '/fonts/jetbrains-mono-latin-500-normal.woff2',
];

// A new version downloads every app file into its own cache, all at once, past the browser's
// HTTP cache. Until that's done the old version keeps serving its own complete set.
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// App files come from this version's cache only, so the page and its scripts always match.
// (Refreshing them one by one in the background could pair a new page with an old app.js:
// after the 3.0 update that left the Homework tab doing nothing.) A file missing from the
// cache is fetched and kept. API calls always go to the network; the app handles being
// offline itself.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  const key = e.request.mode === 'navigate' ? '/' : url.pathname;
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const cached = await cache.match(key, { ignoreSearch: true });
    if (cached) return cached;
    const res = await fetch(e.request);
    if (res.ok && !res.redirected && SHELL.includes(key)) cache.put(key, res.clone());
    return res;
  }));
});

self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { data = { title: 'Study planner', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(data.title || 'Study planner', {
    body: data.body || '',
    tag: data.tag || 'planner',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    data: { url: data.url || '/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = e.notification.data?.url || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) if ('focus' in c) return c.focus();
    return self.clients.openWindow(target);
  }));
});
