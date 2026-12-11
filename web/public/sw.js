// Service worker mínimo: guarda la interfaz para que abra rápido.
// La API nunca se cachea (siempre datos reales de la Mac).
const CACHE = 'panel-v4';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/'])));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  // Páginas: red primero, caché si la Mac no responde.
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('/', copy));
          return res;
        })
        .catch(() => caches.match('/')),
    );
    return;
  }

  // Archivos con hash de Vite: caché primero.
  if (url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname.startsWith('/avatar/')) {
    event.respondWith(
      caches.match(event.request).then(
        (hit) =>
          hit ||
          fetch(event.request).then((res) => {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(event.request, copy));
            return res;
          }),
      ),
    );
  }
});

// ---------- Notificaciones de la Mac ----------
self.addEventListener('push', (event) => {
  let n = {};
  try {
    n = event.data ? event.data.json() : {};
  } catch {
    n = { title: 'Panel', body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(
    self.registration.showNotification(n.title || 'Panel', {
      body: n.body || '',
      tag: n.tag,
      renotify: Boolean(n.tag),
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      requireInteraction: Boolean(n.sticky),
      actions: Array.isArray(n.actions) ? n.actions.slice(0, 2) : [],
      data: { url: n.url || '/', nonce: n.nonce },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  const n = event.notification;
  const { url, nonce } = n.data || {};
  n.close();
  if (event.action && nonce) {
    // Botón: lo resuelve la Mac sin abrir el panel; el resultado sale en otra notificación.
    event.waitUntil(
      fetch('/api/push/act', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nonce, action: event.action }),
      })
        .then((r) => r.json().catch(() => ({})).then((j) => ({ ok: r.ok, j })))
        .then(({ ok, j }) =>
          self.registration.showNotification(ok ? 'Listo' : 'Ya no se puede', {
            body: ok ? j.message || 'Hecho' : 'Ese aviso ya caducó o se resolvió.',
            tag: 'act-result',
            icon: '/icons/icon-192.png',
            badge: '/icons/badge-96.png',
          }),
        )
        .catch(() => {}),
    );
    return;
  }
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const target = new URL(url || '/', location.origin).href;
      for (const c of list) {
        if ('focus' in c) {
          c.postMessage({ type: 'open', url: target });
          return c.focus();
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
