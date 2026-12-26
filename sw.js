/* 離線功能（Service Worker）：把 POS 的檔案存在平板／手機上，沒有網路也能打開。
   注意：每次修改 POS 的檔案，都要把 VERSION 改成新版號（和 js/util.js 的 POS.VERSION 一樣），
   新增檔案時也要加進 FILES，裝置才會收到更新。
   餐點照片（photos/）另外放在 PHOTO_CACHE，不跟著版號清掉；照片檔不要直接覆蓋，要換就用新檔名。 */
const VERSION = '0.12.0';
const CACHE = 'bistro-pos-' + VERSION;
const PHOTO_CACHE = 'bistro-photos-v1'; // 和 js/photos.js 的 CACHE 一樣
const PHOTO_PATH = new URL('./photos/', self.location).pathname;
const FILES = [
  './',
  './index.html',
  './manifest.json',
  './css/style.css',
  './js/util.js',
  './js/qrmenu.js',
  './js/qrcode.js',
  './js/photos.js',
  './js/ui.js',
  './js/orders.js',
  './js/seed.js',
  './js/history.js',
  './js/store.js',
  './js/qrlink.js',
  './js/einvoice.js',
  './js/auth.js',
  './js/views/tables.js',
  './js/views/order.js',
  './js/views/checkout.js',
  './js/views/tickets.js',
  './js/views/qr.js',
  './js/views/keeps.js',
  './js/views/menu.js',
  './js/views/reports.js',
  './js/views/shift.js',
  './js/views/settings.js',
  './js/app.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  // 客人的掃碼點餐頁（在店裡平板「試用」時也能離線打開）
  './order/index.html',
  './order/order.css',
  './order/order.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.indexOf('bistro-pos-') === 0 && k !== CACHE).map((k) => caches.delete(k))))
  );
});

// 頁面按下「立即更新」時，新版本馬上接手
self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});

function offlineResponse() {
  return new Response('目前沒有網路，而且這個檔案還沒存到這台裝置上。', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

// 餐點照片：有存在裝置上就直接用（不用每張都問網站，菜單照片多也不會慢）；沒有才下載並存起來
function photoResponse(req) {
  return caches.open(PHOTO_CACHE).then((cache) =>
    cache.match(req, { ignoreVary: true }).then((hit) => {
      if (hit) return hit;
      return fetch(req)
        .then((res) => {
          if (res && res.ok && res.type === 'basic') return cache.put(req, res.clone()).then(() => res, () => res);
          return res;
        })
        .catch(() => new Response('', { status: 504, statusText: 'offline' }));
    })
  );
}

// 先拿裝置上存好的檔案（快、斷網也能用），同時在背景向網站確認有沒有新檔案
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf(PHOTO_PATH) === 0) {
    event.respondWith(photoResponse(req));
    return;
  }
  // 打開網址（例如 …/bistro-pos/ 或客人頁 …/bistro-pos/order/?t=桌碼）：對應到那個資料夾的 index.html
  const key = req.mode === 'navigate' && url.pathname.endsWith('/') ? new Request(url.origin + url.pathname + 'index.html') : req;

  const network = fetch(req, { cache: 'no-cache' })
    .then(async (res) => {
      if (res && res.ok && res.type === 'basic') {
        const cache = await caches.open(CACHE);
        await cache.put(key, res.clone());
      }
      return res;
    })
    .catch(() => null);
  event.waitUntil(network.then(() => undefined));

  event.respondWith(
    caches
      .open(CACHE)
      .then((cache) => cache.match(key, { ignoreSearch: true }))
      .then((cached) => cached || network.then((res) => res || offlineResponse()))
  );
});
