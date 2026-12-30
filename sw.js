/* Lets Iron Log open with no internet (at the gym).
   It keeps one copy of the page on the phone. With internet, the newest page always wins.
   It never touches script.google.com: those links hold your secret, and that data must be fresh. */
const CACHE = 'ironlog-1';
const PAGE = './';
const WAIT = 3000; // slow gym internet: after 3 seconds, open the saved copy
const FONTS = ['https://fonts.googleapis.com', 'https://fonts.gstatic.com'];

async function freshPage() {
  const res = await fetch(PAGE, { cache: 'no-cache' });
  // A gym or hotel sign-in page is a redirect. Do not save it as the app.
  if (!res.ok || res.redirected) throw new Error('page not available');
  await (await caches.open(CACHE)).put(PAGE, res.clone());
  return res;
}

async function openPage(fresh) {
  const saved = await caches.match(PAGE, { cacheName: CACHE });
  if (!saved) return fresh;
  const slow = new Promise(done => setTimeout(done, WAIT, saved));
  return Promise.race([fresh.catch(() => saved), slow]);
}

async function font(req) {
  const saved = await caches.match(req, { cacheName: CACHE });
  if (saved) return saved;
  const res = await fetch(req);
  if (res.ok) await (await caches.open(CACHE)).put(req, res.clone());
  return res;
}

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(freshPage());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('ironlog-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  const home = new URL(PAGE, self.registration.scope).pathname;
  if (req.mode === 'navigate' && (url.pathname === home || url.pathname === home + 'index.html')) {
    const fresh = freshPage();
    e.waitUntil(fresh.catch(() => {})); // finish saving, even when the saved copy was shown
    e.respondWith(openPage(fresh));
  } else if (FONTS.includes(url.origin)) {
    e.respondWith(font(req));
  }
});
