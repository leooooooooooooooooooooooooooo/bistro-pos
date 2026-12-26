/* 掃碼點餐連線（POS 這一端）
   - 雲端（Cloudflare，程式在 bistro-cloud/）：上傳客人看的菜單和桌子、每 5 秒收客人的單、接單／不接單回報雲端
   - 試用（不用雲端）：客人頁開在同一台裝置，單子存在這台裝置的 localStorage（bistroPos.v1.qrDemo.單號）
   - 收到的單只放在記憶體（雲端或 localStorage 才是正本）；按「接單」才寫進 POS 的點單，並直接送到廚房／吧台
   - 雲端設定（網址、金鑰）存在 bistroPos.cloud：不會被「恢復初始資料」清掉，下載備份時會一起帶走 */
(function () {
  'use strict';
  const POS = window.POS;
  const U = POS.util;
  const CFG_KEY = 'bistroPos.cloud';
  const DEMO_PREFIX = 'bistroPos.v1.qrDemo.';
  const KEY_RE = /^[A-Za-z0-9_-]{40,64}$/;
  const KEEP_MS = 24 * 3600000;
  const POLL_MS = 5000;
  const POLL_HIDDEN_MS = 30000;
  const TIMEOUT_MS = 12000;
  // 這個視窗的代號：同一台裝置開兩個 POS 視窗時，兩邊不會把同一張單各接一次
  const PAGE_ID = U.uid('pg');

  const orders = new Map(); // 單號 → 單子
  const listeners = [];
  const net = { lastOk: 0, error: '', errorSince: 0, rev: 0, timer: null, busy: false };
  const push = { hash: '', timer: null, busy: false, again: false, lastAt: 0, error: '' };
  let cfg = readCfg();
  let started = false;

  /* ---------- 設定 ---------- */
  function readCfg() {
    try {
      const c = JSON.parse(localStorage.getItem(CFG_KEY) || 'null');
      if (c && typeof c.api === 'string' && /^https?:\/\//.test(c.api) && KEY_RE.test(c.key || '')) {
        return { api: c.api, key: c.key, at: Number(c.at) || 0 };
      }
    } catch (e) {
      /* 壞掉就當作沒設定 */
    }
    return null;
  }
  function writeCfg(c) {
    if (c) localStorage.setItem(CFG_KEY, JSON.stringify(c));
    else localStorage.removeItem(CFG_KEY);
    cfg = c;
  }
  /** 備份檔用：{ api, key, at } 或 null */
  function exportCfg() {
    return cfg ? Object.assign({}, cfg) : null;
  }
  /** 還原備份：這台還沒連雲端才用備份檔裡的設定（不蓋掉正在用的） */
  function importCfg(c) {
    if (cfg || !c || typeof c !== 'object' || !KEY_RE.test(c.key || '')) return false;
    let api = '';
    try {
      api = normalizeApi(c.api);
    } catch (e) {
      return false;
    }
    writeCfg({ api, key: c.key, at: Number(c.at) || Date.now() });
    restart();
    return true;
  }

  function normalizeApi(input) {
    let s = String(input || '').trim();
    if (!s) throw new Error('請輸入雲端網址');
    if (!/^https?:\/\//i.test(s)) s = (/^(localhost|127\.0\.0\.1)(:|\/|$)/i.test(s) ? 'http://' : 'https://') + s;
    let u;
    try {
      u = new URL(s);
    } catch (e) {
      throw new Error('網址格式不對');
    }
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (u.protocol !== 'https:' && !local) throw new Error('雲端網址要用 https:// 開頭');
    return u.origin;
  }

  function newKey() {
    const a = new Uint8Array(32);
    crypto.getRandomValues(a);
    return btoa(String.fromCharCode.apply(null, a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  /* ---------- 呼叫雲端 ---------- */
  async function call(method, path, body, opts) {
    opts = opts || {};
    const base = opts.api || (cfg && cfg.api);
    if (!base) throw new Error('還沒有連上雲端');
    const headers = {};
    const key = opts.key || (cfg && cfg.key);
    if (key && !opts.noAuth) headers.Authorization = 'Bearer ' + key;
    let payload;
    if (body instanceof Blob) {
      payload = body;
      headers['Content-Type'] = body.type || 'application/octet-stream';
    } else if (body !== undefined) {
      payload = JSON.stringify(body);
      headers['Content-Type'] = 'application/json';
    }
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), opts.timeout || TIMEOUT_MS) : null;
    let res;
    try {
      res = await fetch(base + path, { method, headers, body: payload, cache: 'no-store', signal: ctrl ? ctrl.signal : undefined });
    } catch (e) {
      const err = new Error(navigator.onLine === false ? '這台裝置沒有網路' : '連不上雲端（網路不穩，或網址不對）');
      err.code = 'network';
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
    let data = null;
    try {
      data = await res.json();
    } catch (e) {
      data = null;
    }
    if (!res.ok) {
      const err = new Error((data && data.message) || '雲端回應錯誤（' + res.status + '）');
      err.status = res.status;
      err.code = data && data.error;
      err.data = data;
      throw err;
    }
    // 雲端剛更新程式的那幾秒，可能有舊程式回應（不是 JSON）：當作暫時連不上，等一下自動再試
    if (!data || typeof data !== 'object') {
      const err = new Error('雲端回應格式不對（可能正在更新），等一下會自動再試');
      err.code = 'format';
      throw err;
    }
    return data;
  }

  /** 連上雲端：確認網址對、第一次連線時產生這台 POS 的金鑰，接著上傳菜單、開始收單 */
  async function connect(input) {
    const api = normalizeApi(input);
    let hello = null;
    try {
      hello = await call('GET', '/api/hello', undefined, { api, noAuth: true });
    } catch (e) {
      if (e.code === 'format' || e.status === 404) throw new Error('這個網址不是掃碼點餐的雲端程式（或程式還沒貼上、部署）');
      throw e;
    }
    if (!hello || hello.app !== 'bistro-cloud') throw new Error('這個網址不是掃碼點餐的雲端程式');
    if (!hello.db) throw new Error('雲端程式還沒綁定 D1 資料庫（綁定的變數名稱要叫 DB）');
    // 已經有金鑰就沿用（例如雲端換了網址、子網域，還是同一個雲端）；第一次連線才產生新的
    const key = cfg ? cfg.key : newKey();
    try {
      await call('POST', '/api/claim', { key }, { api, noAuth: true });
    } catch (e) {
      if (e.code === 'claimed') {
        throw new Error('這個雲端已經和另一台 POS 連線過了。要改用這台：在原本那台「下載備份」，到這台「從備份檔還原」；或請 Claude 幫你重設雲端。');
      }
      throw e;
    }
    writeCfg({ api, key, at: Date.now() });
    restart();
    const ok = await pushMenu(true);
    if (!ok && push.error) throw new Error('已連線，但上傳菜單失敗：' + push.error);
    return hello;
  }

  /** 這台不再連雲端（雲端的資料不會刪） */
  function disconnect() {
    writeCfg(null);
    restart();
  }

  function restart() {
    clearTimeout(net.timer);
    clearTimeout(push.timer);
    Object.assign(net, { lastOk: 0, error: '', errorSince: 0, rev: 0, busy: false });
    Object.assign(push, { hash: '', lastAt: 0, error: '', busy: false, again: false });
    orders.forEach((r, id) => {
      if (r.src === 'cloud') orders.delete(id);
    });
    if (cfg && started) schedulePoll(0);
    emit();
  }

  /* ---------- 桌子的 QR 碼代號 ---------- */
  /** 每張桌子都要有代號（第一次用到時產生）；回傳有沒有新產生 */
  function ensureCodes() {
    const s = POS.store.state;
    if (!s || s.tables.every((t) => POS.qrmenu.isCode(t.qr))) return false;
    POS.store.commit((st) => {
      const taken = st.tables.map((t) => t.qr).filter(POS.qrmenu.isCode);
      st.tables.forEach((t) => {
        if (POS.qrmenu.isCode(t.qr)) return;
        t.qr = POS.qrmenu.newCode(taken);
        taken.push(t.qr);
      });
    });
    return true;
  }
  /** 換新 QR 碼：舊的 QR 碼就不能再點餐 */
  function renewCode(tableId) {
    POS.store.commit((st) => {
      const t = st.tables.find((x) => x.id === tableId);
      if (t) t.qr = POS.qrmenu.newCode(st.tables.map((x) => x.qr));
    });
  }
  function tableOf(code) {
    const s = POS.store.state;
    return (code && s.tables.find((t) => t.qr === code)) || null;
  }
  /** 印在桌上的 QR 碼內容（要連上雲端才有） */
  function tableUrl(t) {
    return cfg && t && POS.qrmenu.isCode(t.qr) ? cfg.api + '/t/' + t.qr : '';
  }
  /** 在這台裝置試用客人頁 */
  function demoUrl(t) {
    const u = new URL('order/index.html', location.href);
    u.search = '?demo=1&t=' + encodeURIComponent(t.qr);
    u.hash = '';
    return u.href;
  }
  function pageUrl() {
    const u = new URL('order/', location.href);
    u.search = '';
    u.hash = '';
    return /^https?:$/.test(u.protocol) ? u.href : '';
  }

  /* ---------- 上傳菜單、照片 ---------- */
  function schedulePush(ms) {
    if (!cfg) return;
    clearTimeout(push.timer);
    push.timer = setTimeout(() => pushMenu(false), ms == null ? 1500 : ms);
  }

  async function uploadPhotos(menu) {
    const refs = Array.from(new Set(menu.items.map((i) => i.photo).filter((p) => POS.photos.isLocal(p))));
    if (!refs.length) return;
    const have = new Set((await call('GET', '/api/photos')).ids || []);
    for (const ref of refs) {
      const id = ref.slice(4);
      if (have.has(id)) continue;
      const blob = await POS.photos.getBlob(ref);
      if (blob) await call('PUT', '/api/photos/' + encodeURIComponent(id), blob, { timeout: 30000 });
    }
  }

  /** 菜單、售完、桌子有改就上傳（force：不管有沒有改都上傳） */
  async function pushMenu(force) {
    if (!cfg) return false;
    if (push.busy) {
      push.again = true;
      return false;
    }
    push.busy = true;
    let ok = false;
    try {
      ensureCodes();
      const s = POS.store.state;
      const menu = POS.qrmenu.snapshot(s);
      const tables = s.tables.filter((t) => POS.qrmenu.isCode(t.qr)).map((t) => ({ code: t.qr, name: t.name }));
      const page = pageUrl();
      const hash = POS.qrmenu.fingerprint(menu) + '|' + JSON.stringify(tables) + '|' + page;
      if (force || hash !== push.hash) {
        await uploadPhotos(menu);
        await call('PUT', '/api/menu', { menu, tables, page });
        push.hash = hash;
        push.lastAt = Date.now();
      }
      push.error = '';
      ok = true;
    } catch (e) {
      push.error = e.message;
      schedulePush(30000); // 等一下再試
    } finally {
      push.busy = false;
      emit();
      if (push.again) {
        push.again = false;
        schedulePush(300);
      }
    }
    return ok;
  }

  /* ---------- 收單 ---------- */
  function schedulePoll(ms) {
    clearTimeout(net.timer);
    if (!cfg) return;
    net.timer = setTimeout(poll, ms == null ? (document.hidden ? POLL_HIDDEN_MS : POLL_MS) : ms);
  }

  function fromCloud(o) {
    const body = o.body || {};
    return {
      id: o.id, src: 'cloud', code: o.code, tname: o.table || '', total: Number(o.total) || 0,
      lines: Array.isArray(body.lines) ? body.lines : [], g: Number(body.g) || 0,
      at: Number(o.at) || 0, up: Number(o.up) || 0, status: o.status, reason: o.reason || '', dev: o.dev || '',
    };
  }

  /** 放進收單清單；回傳是不是新進來、等確認的單 */
  function merge(rec) {
    const prev = orders.get(rec.id);
    orders.set(rec.id, Object.assign(prev || {}, rec));
    return !prev && rec.status === 'new';
  }

  async function poll() {
    if (!cfg || net.busy) return;
    net.busy = true;
    const fresh = [];
    try {
      for (let guard = 0; guard < 20; guard++) {
        const data = await call('GET', '/api/inbox?after=' + net.rev);
        const rev = Number(data.rev) || 0;
        if (rev < net.rev) {
          // 雲端的單被清過（例如重設資料庫）：從頭收一次
          net.rev = 0;
          orders.forEach((r, id) => {
            if (r.src === 'cloud') orders.delete(id);
          });
          continue;
        }
        (data.orders || []).forEach((o) => {
          if (merge(fromCloud(o))) fresh.push(o.id);
        });
        net.rev = rev;
        if (!data.more) break;
      }
      net.lastOk = Date.now();
      net.error = '';
      net.errorSince = 0;
    } catch (e) {
      net.error = e.status === 401 ? '雲端不認得這台 POS 的金鑰（雲端可能被重設過），請到「掃碼 → 設定」重新連線' : e.message;
      if (!net.errorSince) net.errorSince = Date.now();
    } finally {
      net.busy = false;
    }
    prune();
    notify(fresh);
    emit();
    schedulePoll();
  }

  /** 試用：讀這台裝置上客人頁存的單 */
  function scanDemo() {
    const fresh = [];
    const now = Date.now();
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.indexOf(DEMO_PREFIX) === 0) keys.push(k);
    }
    const seen = new Set();
    keys.forEach((k) => {
      let o = null;
      try {
        o = JSON.parse(localStorage.getItem(k) || 'null');
      } catch (e) {
        o = null;
      }
      if (!o || !o.id || now - (Number(o.at) || 0) > KEEP_MS) {
        localStorage.removeItem(k);
        return;
      }
      seen.add(o.id);
      const rec = {
        id: o.id, src: 'demo', code: o.t, tname: o.tname || '', total: Number(o.total) || 0,
        lines: Array.isArray(o.lines) ? o.lines : [], g: Number(o.g) || 0, at: Number(o.at) || 0,
        up: Number(o.up) || 0, status: o.status || 'new', reason: o.reason || '', dev: o.dev || '',
      };
      if (merge(rec)) fresh.push(o.id);
    });
    orders.forEach((r, id) => {
      if (r.src === 'demo' && !seen.has(id)) orders.delete(id);
    });
    return fresh;
  }

  function prune() {
    const now = Date.now();
    orders.forEach((r, id) => {
      if (now - (r.at || 0) > KEEP_MS) orders.delete(id);
    });
  }

  function notify(ids) {
    if (!ids.length) return;
    const names = Array.from(new Set(ids.map((id) => {
      const r = orders.get(id);
      const t = r && tableOf(r.code);
      return t ? t.name : r ? r.tname : '';
    }).filter(Boolean)));
    POS.ui.beep();
    POS.ui.toast('📱 ' + (names.join('、') || '客人') + ' 有新的掃碼點餐，請到「掃碼」確認', 'ok');
  }

  /* ---------- 接單、不接單 ---------- */
  /** 用現在的菜單檢查一張單：{ table, lines: [{ ok, why, item, picks, qty, note, unit, raw }], total, ok } */
  function review(rec) {
    const s = POS.store.state;
    const idx = POS.qrmenu.index(POS.qrmenu.snapshot(s));
    const res = POS.qrmenu.checkOrder(idx, rec.lines);
    return {
      table: tableOf(rec.code),
      lines: res.lines.map((x, i) => Object.assign({ raw: rec.lines[i] || {} }, x)),
      total: res.total,
      ok: res.ok,
    };
  }

  async function sendStatus(rec, status, reason) {
    if (rec.src === 'cloud') {
      try {
        await call('POST', '/api/orders/' + encodeURIComponent(rec.id) + '/status', { status, reason, dev: PAGE_ID });
      } catch (e) {
        if (e.code === 'handled') {
          rec.status = (e.data && e.data.status) || 'accepted';
          emit();
          throw new Error('這張單已經在別台裝置（或另一個視窗）處理過了');
        }
        throw e;
      }
      return;
    }
    const k = DEMO_PREFIX + rec.id;
    let o = null;
    try {
      o = JSON.parse(localStorage.getItem(k) || 'null');
    } catch (e) {
      o = null;
    }
    if (!o) throw new Error('找不到這張試用單');
    if (o.status && o.status !== 'new') {
      rec.status = o.status;
      emit();
      throw new Error('這張單已經在另一個視窗處理過了');
    }
    Object.assign(o, { status, reason, up: Date.now(), dev: PAGE_ID });
    localStorage.setItem(k, JSON.stringify(o));
  }

  /** 接單：先告訴雲端（避免兩台各接一次），再加進那一桌並送到廚房／吧台；桌子還沒開就幫忙開桌 */
  async function accept(id, opts) {
    opts = opts || {};
    const rec = orders.get(id);
    if (!rec || rec.status !== 'new') throw new Error('這張單已經處理過了');
    const r = review(rec);
    if (!r.table) throw new Error('找不到這個 QR 碼的桌子（可能換過 QR 碼或刪了桌子），請按「不接」');
    const good = r.lines.filter((x) => x.ok);
    const bad = r.lines.filter((x) => !x.ok);
    if (!good.length) throw new Error('這張單的餐點都不能做了，請按「不接」');
    const reason = bad.length
      ? '以下沒有做：' + bad.map((x) => (x.item ? x.item.name : x.raw.name || '餐點') + '（' + x.why + '）').join('、')
      : '';
    await sendStatus(rec, 'accepted', reason);
    const O = POS.orders;
    const tableId = r.table.id;
    let counts = null;
    POS.store.commit((s) => {
      const now = Date.now();
      if (!s.openOrders[tableId]) O.openTable(s, tableId, opts.guests || rec.g || 1, now);
      const ids = good.map((x) => {
        const item = O.getItem(s, x.item.id);
        const options = O.makeOptions(s, item, x.picks.map((p) => p.choice.id));
        return O.addLine(s, tableId, item, options, x.qty, x.note, now, { merge: false, src: 'qr' }).id;
      });
      counts = O.sendLines(s, tableId, ids, now);
    });
    Object.assign(rec, { status: 'accepted', reason, up: Date.now(), dev: PAGE_ID });
    const qty = good.reduce((n, x) => n + x.qty, 0);
    POS.auth.log('接掃碼點餐', r.table.name + ' ' + qty + ' 項 ' + U.money(good.reduce((n, x) => n + x.unit * x.qty, 0)) + (bad.length ? '｜略過 ' + bad.length + ' 項' : ''));
    emit();
    return { table: r.table, counts: counts || {}, skipped: bad.length };
  }

  async function reject(id, reason) {
    const rec = orders.get(id);
    if (!rec || rec.status !== 'new') throw new Error('這張單已經處理過了');
    reason = String(reason || '').trim().slice(0, 100);
    await sendStatus(rec, 'rejected', reason);
    Object.assign(rec, { status: 'rejected', reason, up: Date.now(), dev: PAGE_ID });
    const t = tableOf(rec.code);
    POS.auth.log('不接掃碼點餐', (t ? t.name : rec.tname) + ' ' + U.money(rec.total) + (reason ? '｜' + reason : ''));
    emit();
  }

  /* ---------- 給畫面用 ---------- */
  function list() {
    return Array.from(orders.values()).sort((a, b) => (a.at || 0) - (b.at || 0));
  }
  function pendingCount() {
    let n = 0;
    orders.forEach((r) => {
      if (r.status === 'new') n++;
    });
    return n;
  }
  function status() {
    return {
      mode: cfg ? 'cloud' : 'demo',
      api: cfg ? cfg.api : '',
      connectedAt: cfg ? cfg.at : 0,
      lastOk: net.lastOk,
      error: net.error,
      errorSince: net.errorSince,
      pushAt: push.lastAt,
      pushError: push.error,
    };
  }
  function on(fn) {
    listeners.push(fn);
    return () => {
      const i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    };
  }
  function emit() {
    listeners.slice().forEach((fn) => {
      try {
        fn();
      } catch (e) {
        console.error(e);
      }
    });
  }

  /** 開機時呼叫一次 */
  function start() {
    if (started) return;
    started = true;
    scanDemo();
    POS.store.subscribe(() => {
      if (cfg) schedulePush();
    });
    window.addEventListener('storage', (e) => {
      if (e.key === CFG_KEY) {
        cfg = readCfg();
        restart();
        if (cfg) pushMenu(true);
        return;
      }
      if (e.key !== null && e.key.indexOf(DEMO_PREFIX) !== 0) return;
      const fresh = scanDemo();
      notify(fresh);
      emit();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && cfg) schedulePoll(0);
    });
    window.addEventListener('online', () => {
      if (cfg) schedulePoll(0);
    });
    if (cfg) {
      pushMenu(true);
      schedulePoll(0);
    }
    emit();
  }

  POS.qrlink = {
    start, connect, disconnect, exportCfg, importCfg, normalizeApi, ensureCodes, renewCode, tableOf, tableUrl, demoUrl,
    pushMenu, review, accept, reject, list, pendingCount, status, on, call,
    get: (id) => orders.get(id) || null,
    get connected() {
      return !!cfg;
    },
  };
})();
