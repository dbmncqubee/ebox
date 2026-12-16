/*
 * Service worker EBox — ЛИШЕ сповіщення (server/push.js, src/lib/push.js). Нічого не кешує й не перехоплює запитів: без інтернету
 * EBox не працює, а оновлення сайту приходять одразу. Реєструється, коли людина вмикає сповіщення.
 */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let message = {}
  try {
    message = event.data?.json() ?? {}
  } catch {
    // зіпсоване повідомлення — покажемо хоча б назву (браузер вимагає показати кожне)
  }
  event.waitUntil(
    self.registration.showNotification(message.title || 'EBox', {
      body: message.body || '',
      icon: '/app-icon-192.png',
      badge: '/badge-96.png',
      lang: 'uk',
      tag: message.tag,
      renotify: Boolean(message.tag),
      data: { url: message.url || '/' },
    })
  )
})

// натиснули — відкрита вкладка EBox переходить туди сама (src/lib/push.js), немає — нова
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = new URL(event.notification.data?.url || '/', self.location.origin)
  if (url.origin !== self.location.origin) return
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windows) => {
      const open = windows[0]
      if (!open) return self.clients.openWindow(url.href)
      open.postMessage({ type: 'ebox-open', hash: url.hash })
      return open.focus()
    })
  )
})
