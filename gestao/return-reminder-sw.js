// Service worker de push da BC Gestão (lembretes de retorno + chat).
// Payload sempre genérico: nada de conteúdo de mensagem ou dado clínico
// na tela bloqueada. Sem payload legível, cai no aviso de retorno.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

const FALLBACK = {
  title: 'BC Gestão — retorno',
  body: 'Você tem um lembrete de retorno. Abra a gestão para conferir.',
  tag: 'bc-retorno',
  url: '/gestao/login/#lembretes',
};

function pushPayload(event) {
  try {
    const data = event.data?.json();
    if (!data || typeof data !== 'object') return FALLBACK;
    const url = typeof data.url === 'string' && data.url.startsWith('/gestao/')
      ? data.url
      : FALLBACK.url;
    return {
      title: String(data.title || FALLBACK.title).slice(0, 80),
      body: String(data.body || FALLBACK.body).slice(0, 160),
      tag: String(data.tag || FALLBACK.tag).slice(0, 80),
      url,
    };
  } catch {
    return FALLBACK;
  }
}

self.addEventListener('push', (event) => {
  const payload = pushPayload(event);
  event.waitUntil(self.registration.showNotification(payload.title, {
    body: payload.body,
    icon: '/assets/app/icon-192.png',
    badge: '/assets/app/icon-192.png',
    // Mesma conversa substitui o aviso anterior em vez de empilhar.
    tag: payload.tag,
    renotify: false,
    data: { url: payload.url },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = event.notification.data?.url || FALLBACK.url;
  event.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = tabs.find((tab) => new URL(tab.url).pathname.startsWith('/gestao/'));
    if (existing) {
      const current = new URL(existing.url);
      if (/\/gestao\/(admin|colaborador|login)\//.test(current.pathname)) {
        const destination = new URL(target, current.origin);
        // Mantém a área onde a pessoa já está logada (admin/colaborador);
        // só troca a conversa e a seção.
        if (!current.pathname.includes('/login/')) {
          destination.pathname = current.pathname;
        }
        await existing.navigate(destination.href);
      }
      await existing.focus();
      return;
    }
    await self.clients.openWindow(target);
  })());
});
