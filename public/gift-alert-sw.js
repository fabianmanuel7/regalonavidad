// Web Push only: never cache, intercept requests, or expose the assignment.
self.addEventListener('push', (event) => {
  let tag = 'pedido-listo';
  try {
    const payload = event.data?.json();
    if (/^pedido-listo-[0-9a-f]{16}$/.test(payload?.tag ?? '')) tag = payload.tag;
  } catch {}
  event.waitUntil(self.registration.showNotification('Amigo Secreto Familiar', {
    body: 'El pedido de tu amigo secreto ya está listo.',
    tag,
    renotify: false
  }));
});

self.addEventListener('notificationclick', (event) => {
  if (!event.notification.tag.startsWith('pedido-listo')) return;
  event.notification.close();
  event.waitUntil((async () => {
    const home = new URL('/', self.location.origin).href;
    const existing = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
      .find((client) => client.url === home);
    if (existing) {
      existing.postMessage({ type: 'gift-ready' });
      await existing.focus();
    } else {
      await self.clients.openWindow(home);
    }
  })());
});
