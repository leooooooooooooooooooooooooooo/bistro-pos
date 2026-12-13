/* 餐點照片
   - 內建照片：photos/ 資料夾（照店裡線上點餐頁 iding.tw 的照片），品項的 photo 存「photos/檔名.webp」
     內建照片的檔案不要直接覆蓋，要換就用新檔名：裝置會一直用已經存好的舊檔（見 sw.js 的 PHOTO_CACHE）
   - 自己拍或上傳的照片：縮到最長邊 800px，存在這台裝置的 IndexedDB（bistroPosPhotos），品項的 photo 存「idb:照片 id」
     下載備份時會一起帶走；接上雲端時會上傳給客人的掃碼點餐頁（見 qrlink.js）
   - 品項沒有照片時 photo 是空字串 */
(function () {
  'use strict';
  const POS = window.POS;
  const BUNDLED = /^photos\/[A-Za-z0-9_-]+\.(webp|jpe?g|png)$/;
  const LOCAL = /^idb:[A-Za-z0-9_-]{1,40}$/;
  const TYPES = ['image/webp', 'image/jpeg', 'image/png'];
  const CACHE = 'bistro-photos-v1'; // 和 sw.js 的 PHOTO_CACHE 一樣
  const DB_NAME = 'bistroPosPhotos';
  const STORE = 'photos';
  const MAX_SIDE = 800;
  const GC_GRACE_MS = 10 * 60000;

  let db = null;
  const urls = new Map(); // 'idb:…' → 畫面用的網址
  const loading = new Map();

  /** 只接受內建照片路徑或 idb:…，其他（包括備份檔裡奇怪的值）一律當成沒有照片 */
  function clean(ref) {
    return typeof ref === 'string' && (BUNDLED.test(ref) || LOCAL.test(ref)) ? ref : '';
  }
  function isLocal(ref) {
    return LOCAL.test(ref || '');
  }
  function isBundled(ref) {
    return BUNDLED.test(ref || '');
  }

  /* ---------- IndexedDB ---------- */
  function reqP(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  function txDone(t) {
    return new Promise((resolve, reject) => {
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('寫入被中止'));
    });
  }
  function openDB() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error('這個瀏覽器沒有 IndexedDB'));
        return;
      }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('照片資料庫被其他視窗占用'));
    });
  }

  /** 啟動時呼叫；打不開（例如某些瀏覽器雙擊開檔時）就不能上傳照片，內建照片照常顯示 */
  async function open() {
    try {
      db = await Promise.race([
        openDB(),
        new Promise((resolve, reject) => setTimeout(() => reject(new Error('照片資料庫沒有回應')), 4000)),
      ]);
    } catch (e) {
      console.warn('自己上傳的照片不能用：', e);
      db = null;
    }
    return !!db;
  }

  function getRec(id) {
    return reqP(db.transaction(STORE, 'readonly').objectStore(STORE).get(id));
  }

  function forget(ref) {
    if (urls.has(ref)) URL.revokeObjectURL(urls.get(ref));
    urls.delete(ref);
    loading.delete(ref);
  }
  function forgetAll() {
    Array.from(urls.keys()).forEach(forget);
    loading.clear();
  }

  /** 讀出自己上傳的照片，補到畫面上所有等著它的 <img> */
  function load(ref) {
    if (loading.has(ref)) return loading.get(ref);
    const p = (async () => {
      if (!db) return '';
      let rec = null;
      try {
        rec = await getRec(ref.slice(4));
      } catch (e) {
        rec = null;
      }
      if (!rec || !rec.blob) return '';
      const url = URL.createObjectURL(rec.blob);
      urls.set(ref, url);
      document.querySelectorAll('img[data-ph]').forEach((el) => {
        if (el.getAttribute('data-ph') === ref) el.src = url;
      });
      return url;
    })();
    loading.set(ref, p);
    p.then((url) => {
      if (!url) loading.delete(ref); // 這次讀不到，下次畫面更新再試
    });
    return p;
  }

  /** 圖片網址：內建照片直接用路徑；自己上傳的照片還沒讀出來時先回傳空字串，讀好會自動補上 */
  function src(ref) {
    if (isBundled(ref)) return ref;
    if (!isLocal(ref)) return '';
    if (urls.has(ref)) return urls.get(ref);
    load(ref);
    return '';
  }

  /** <img> 的 HTML。照片只是輔助（品名另外寫），所以 alt 留空 */
  function img(ref, cls, lazy) {
    const U = POS.util;
    const url = src(ref);
    return (
      '<img' + (cls ? ' class="' + cls + '"' : '') + ' alt="" decoding="async"' + (lazy ? ' loading="lazy"' : '') +
      ' data-ph="' + U.esc(ref) + '"' + (url ? ' src="' + U.esc(url) + '"' : '') + '>'
    );
  }

  // 照片讀不到（例如沒網路、裝置上還沒存到）就藏起來，不要出現破圖
  document.addEventListener(
    'error',
    (e) => {
      const t = e.target;
      if (t && t.tagName === 'IMG' && t.hasAttribute('data-ph')) t.classList.add('ph-broken');
    },
    true
  );
  document.addEventListener(
    'load',
    (e) => {
      const t = e.target;
      if (t && t.tagName === 'IMG' && t.hasAttribute('data-ph')) t.classList.remove('ph-broken');
    },
    true
  );

  /* ---------- 拍照、上傳 ---------- */
  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const im = new Image();
      im.onload = () => resolve({ im, url });
      im.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('讀不到這張照片，請換一張（JPG、PNG 都可以）'));
      };
      im.src = url;
    });
  }
  function toBlob(canvas, type, quality) {
    return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  }

  /** 縮小照片（最長邊 800px）給預覽用；按「儲存」才用 store() 真的存進裝置 */
  async function prepare(file) {
    if (!file) throw new Error('沒有選到照片');
    if (file.type && !/^image\//.test(file.type)) throw new Error('這不是照片檔');
    if (file.size > 30 * 1048576) throw new Error('照片太大了（超過 30 MB），請換一張');
    const { im, url } = await loadImage(file);
    try {
      const w0 = im.naturalWidth;
      const h0 = im.naturalHeight;
      if (!w0 || !h0) throw new Error('讀不到這張照片，請換一張');
      const scale = Math.min(1, MAX_SIDE / Math.max(w0, h0));
      const w = Math.max(1, Math.round(w0 * scale));
      const h = Math.max(1, Math.round(h0 * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      // 透明背景（PNG）先墊白底，存成 JPG 才不會變黑
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(im, 0, 0, w, h);
      // WebP 比較小；有些瀏覽器（例如 iPhone 的 Safari）不能存 WebP，就改存 JPG
      let blob = await toBlob(canvas, 'image/webp', 0.82);
      if (!blob || blob.type !== 'image/webp') blob = await toBlob(canvas, 'image/jpeg', 0.85);
      if (!blob) throw new Error('照片處理失敗，請換一張');
      return { blob, url: URL.createObjectURL(blob), w, h, kept: false };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /** 把 prepare() 的照片存進這台裝置，回傳品項要存的 photo（idb:…） */
  async function store(prepared) {
    if (!db) throw new Error('這台裝置不能存照片：請用網址打開 POS（不要雙擊檔案開），或換 Chrome、Safari');
    const id = POS.util.uid('ph');
    const t = db.transaction(STORE, 'readwrite');
    t.objectStore(STORE).put({
      id, blob: prepared.blob, type: prepared.blob.type, w: prepared.w, h: prepared.h, createdAt: Date.now(),
    });
    await txDone(t);
    const ref = 'idb:' + id;
    urls.set(ref, prepared.url); // 預覽用的網址直接沿用
    prepared.kept = true;
    return ref;
  }

  /** 自己上傳的照片原始檔（接上雲端時上傳給客人的點餐頁看）；沒有就回傳 null */
  async function getBlob(ref) {
    if (!db || !isLocal(ref)) return null;
    try {
      const rec = await getRec(ref.slice(4));
      return rec && rec.blob ? rec.blob : null;
    } catch (e) {
      return null;
    }
  }

  /** 選了照片但沒有儲存：釋放預覽用的記憶體 */
  function discard(prepared) {
    if (prepared && !prepared.kept && prepared.url) URL.revokeObjectURL(prepared.url);
  }

  /** 清掉沒有品項在用的照片；剛存不到 10 分鐘的先留著（可能另一個視窗正在存） */
  async function gc(items) {
    if (!db) return 0;
    const used = new Set(items.map((i) => i.photo).filter(isLocal).map((r) => r.slice(4)));
    const all = await reqP(db.transaction(STORE, 'readonly').objectStore(STORE).getAll());
    const now = Date.now();
    const drop = all.filter((r) => !used.has(r.id) && now - (r.createdAt || 0) > GC_GRACE_MS).map((r) => r.id);
    if (!drop.length) return 0;
    const t = db.transaction(STORE, 'readwrite');
    drop.forEach((id) => t.objectStore(STORE).delete(id));
    await txDone(t);
    drop.forEach((id) => forget('idb:' + id));
    return drop.length;
  }

  /** 恢復初始資料時：清掉所有自己上傳的照片 */
  async function clearLocal() {
    if (!db) return;
    const t = db.transaction(STORE, 'readwrite');
    t.objectStore(STORE).clear();
    await txDone(t);
    forgetAll();
  }

  /* ---------- 備份、還原 ---------- */
  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }
  function base64ToBlob(b64, type) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type });
  }

  /** 備份用：品項在用的自己上傳照片 [{ id, type, w, h, data（base64） }] */
  async function exportLocal(items) {
    if (!db) return [];
    const ids = Array.from(new Set(items.map((i) => i.photo).filter(isLocal).map((r) => r.slice(4))));
    const out = [];
    for (const id of ids) {
      const rec = await getRec(id);
      if (rec && rec.blob) {
        out.push({ id, type: rec.type || rec.blob.type, w: rec.w || 0, h: rec.h || 0, data: await blobToBase64(rec.blob) });
      }
    }
    return out;
  }

  /** 還原備份：裝置上自己上傳的照片換成備份檔裡的；回傳還原了幾張 */
  async function importLocal(list) {
    if (!db) return 0;
    const recs = [];
    (Array.isArray(list) ? list : []).forEach((p) => {
      if (!p || !LOCAL.test('idb:' + p.id) || TYPES.indexOf(p.type) < 0 || typeof p.data !== 'string' || p.data.length > 8 * 1048576) return;
      try {
        recs.push({ id: p.id, blob: base64ToBlob(p.data, p.type), type: p.type, w: Number(p.w) || 0, h: Number(p.h) || 0, createdAt: Date.now() });
      } catch (e) {
        console.warn('備份檔裡有一張照片壞掉了', p.id);
      }
    });
    const t = db.transaction(STORE, 'readwrite');
    const os = t.objectStore(STORE);
    os.clear();
    recs.forEach((r) => os.put(r));
    await txDone(t);
    forgetAll();
    return recs.length;
  }

  /* ---------- 離線 ---------- */
  /** 背景把內建照片存到這台裝置（斷網也看得到）；只有網址版（https、localhost）能用 */
  function warm(items) {
    if (!('caches' in window) || !/^https?:$/.test(location.protocol)) return;
    const list = Array.from(new Set(items.map((i) => i.photo).filter(isBundled)));
    if (!list.length) return;
    caches
      .open(CACHE)
      .then(async (cache) => {
        for (const p of list) {
          const url = new URL(p, location.href).href;
          try {
            if (!(await cache.match(url, { ignoreVary: true }))) await cache.add(url);
          } catch (e) {
            // 沒網路或檔案不見了：下次打開再補
          }
        }
      })
      .catch(() => {});
  }

  POS.photos = {
    clean, isLocal, isBundled, open, src, img, prepare, store, discard, getBlob, gc, clearLocal, exportLocal, importLocal, warm,
    get canStore() {
      return !!db;
    },
  };
})();
