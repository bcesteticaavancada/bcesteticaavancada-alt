/* Service worker público da BC Estética Avançada (preparação TWA/PWA).
 *
 * Regras de segurança (não afrouxar sem revisão):
 * - Cache SOMENTE de conteúdo público estático: páginas públicas da lista
 *   abaixo, CSS/JS/imagens/ícones/fontes da própria origem.
 * - NUNCA cacheia agenda, agendamento/pré-anamnese, BC Gestão, admin,
 *   autenticação, backup, APIs (Supabase ou outras), tokens ou sessões.
 *   Esses caminhos nem são interceptados: vão direto para a rede.
 * - Navegação pública: network-first (conteúdo sempre fresco quando há
 *   rede), com fallback para a cópia em cache e, por último, /offline.html.
 * - Assets com versão na URL (?v=...): cache-first.
 *   Demais assets estáticos públicos: stale-while-revalidate.
 */
'use strict';

const CACHE_NAME = 'bc-public-v1-20261225';
const OFFLINE_URL = '/offline.html';

/* Páginas públicas que podem ser guardadas para leitura offline.
   Qualquer rota fora desta lista NÃO entra em cache. */
const PUBLIC_PAGES = new Set([
  '/',
  '/index.html',
  '/ambiente/',
  '/campanhas/',
  '/campanhas/aniversario-1-ano/',
  '/clinica/',
  '/contato/',
  '/diamond/',
  '/equipe/',
  '/instalar/',
  '/mel/',
  '/procedimentos/',
  '/protocolos/',
  '/resultados/',
  '/valores/',
  OFFLINE_URL,
]);

/* Prefixos que jamais são interceptados nem cacheados. */
const NEVER_CACHE_PREFIXES = [
  '/admin/',
  '/agenda/',
  '/agendamento/',
  '/backup/',
  '/gestao/',
  '/supabase/',
  '/api/',
  '/auth/',
  '/.well-known/',
];

/* Trechos que indicam dado pessoal/sessão em qualquer caminho. */
const NEVER_CACHE_MARKERS = [
  'anamnese',
  'login',
  'senha',
  'token',
  'session',
  'sessao',
  'supabase',
  'auth',
];

const STATIC_EXTENSIONS = /\.(?:css|js|mjs|png|jpe?g|webp|gif|svg|ico|avif|woff2?|ttf|otf)$/i;

/* Pré-cache mínimo e verificado: página inicial, offline, manifesto e ícones. */
const PRECACHE_URLS = [
  '/',
  OFFLINE_URL,
  '/manifest.webmanifest',
  '/assets/app/icon-192.png',
  '/assets/app/icon-512.png',
  '/assets/app/icon-maskable-512.png',
  '/assets/app/apple-touch-icon.png',
];

function isSensitive(url) {
  const path = url.pathname.toLowerCase();
  if (NEVER_CACHE_PREFIXES.some((prefix) => path.startsWith(prefix))) return true;
  if (NEVER_CACHE_MARKERS.some((marker) => path.includes(marker))) return true;
  for (const key of url.searchParams.keys()) {
    const name = key.toLowerCase();
    if (NEVER_CACHE_MARKERS.some((marker) => name.includes(marker)) || name === 'code') {
      return true;
    }
  }
  return false;
}

function isCacheableResponse(response) {
  return Boolean(
    response &&
    response.ok &&
    response.type === 'basic' &&
    !response.headers.has('set-cookie'),
  );
}

async function putInCache(request, response) {
  if (!isCacheableResponse(response)) return;
  const cache = await caches.open(CACHE_NAME);
  await cache.put(request, response.clone());
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS)),
  );
  /* Sem skipWaiting: a versão nova assume na próxima abertura, sem trocar
     arquivos no meio de uma visita em andamento. */
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith('bc-public-') && name !== CACHE_NAME)
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  /* Só GET da própria origem. POST (formulários, APIs) nunca é tocado. */
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  /* Agenda, gestão, autenticação, pré-anamnese, APIs e afins: rede direta,
     sem interceptação e sem cache. */
  if (isSensitive(url)) return;

  if (request.mode === 'navigate') {
    if (!PUBLIC_PAGES.has(url.pathname)) return;
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          await putInCache(request, response);
          return response;
        } catch {
          const cache = await caches.open(CACHE_NAME);
          return (
            (await cache.match(request, { ignoreSearch: true })) ||
            (await cache.match(OFFLINE_URL)) ||
            Response.error()
          );
        }
      })(),
    );
    return;
  }

  const isStaticAsset =
    STATIC_EXTENSIONS.test(url.pathname) ||
    ['style', 'script', 'image', 'font'].includes(request.destination);
  if (!isStaticAsset) return;

  const isVersioned = url.searchParams.has('v');
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request);
      if (cached && isVersioned) return cached;

      const network = fetch(request)
        .then(async (response) => {
          await putInCache(request, response);
          return response;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(network);
        return cached;
      }
      return (await network) || Response.error();
    })(),
  );
});
