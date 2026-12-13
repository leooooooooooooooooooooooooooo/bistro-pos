/* 資料儲存：
   - 目前狀態（菜單、桌位、設定、進行中的訂單、出單）存在 localStorage 的 bistroPos.v1.state，資料量小、讀寫最快
   - 結帳完成的訂單交給 POS.history（IndexedDB，容量大），依「營業日」查詢 */
(function () {
  'use strict';
  const POS = window.POS;
  const PREFIX = 'bistroPos.v1.';
  const STATE_KEY = PREFIX + 'state';
  const SCHEMA = 1;
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  let state = null;
  const listeners = [];

  function readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      console.error('讀取資料失敗', key, e);
      return fallback;
    }
  }
  function writeJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      console.error('儲存資料失敗', key, e);
      if (POS.ui) POS.ui.toast('儲存失敗：瀏覽器空間可能滿了，請到「設定」下載備份', 'error');
      return false;
    }
  }

  /** 補齊缺少的欄位；之後資料格式改版時，在這裡做升級 */
  function normalize(s) {
    s.schema = SCHEMA;
    s.settings = Object.assign(POS.seed.defaultSettings(), s.settings || {});
    ['categories', 'items', 'optionGroups', 'areas', 'tables', 'tickets', 'keeps', 'staff', 'audit', 'shifts'].forEach((k) => {
      if (!Array.isArray(s[k])) s[k] = [];
    });
    if (!s.openOrders || typeof s.openOrders !== 'object') s.openOrders = {};
    if (!s.counters || typeof s.counters !== 'object') s.counters = {};
    // 餐點照片：v0.10 以前的資料（包括已經開始正式營業的裝置）補上內建照片；店長自己移除的照片（空字串）不會再補回來
    if ((Number(s.photoSeed) || 0) < POS.seed.PHOTO_SEED) {
      s.items.forEach((i) => {
        if (i && i.photo === undefined && POS.seed.PHOTOS[i.id]) i.photo = POS.seed.PHOTOS[i.id];
      });
      s.photoSeed = POS.seed.PHOTO_SEED;
    }
    // 掃碼點餐：v0.11 以前的資料，課程、包場這類品項預設不給客人點；其他品項都給客人點
    if ((Number(s.qrSeed) || 0) < POS.seed.QR_SEED) {
      s.items.forEach((i) => {
        if (i && i.qr === undefined && POS.seed.QR_HIDDEN_CATS.indexOf(i.categoryId) >= 0) i.qr = false;
      });
      s.qrSeed = POS.seed.QR_SEED;
    }
    s.items.forEach((i) => {
      i.photo = POS.photos.clean(i.photo);
      i.qr = i.qr !== false;
      if (!Array.isArray(i.optionGroupIds)) i.optionGroupIds = [];
      i.station = ['kitchen', 'bar', 'none'].indexOf(i.station) >= 0 ? i.station : 'kitchen';
      i.price = Math.round(Number(i.price) || 0);
      i.noService = !!i.noService;
      // 套餐固定內容（每一道分開出單）
      i.courses = Array.isArray(i.courses) ? i.courses.map((x) => String(x).trim()).filter(Boolean) : [];
    });
    s.optionGroups.forEach((g) => {
      if (!Array.isArray(g.choices)) g.choices = [];
      if (POS.orders.ROLES.indexOf(g.role || '') < 0) g.role = '';
    });
    // 桌子的掃碼點餐代號：格式不對或重複的清掉（用到時會重新產生）
    const codes = new Set();
    s.tables.forEach((t) => {
      if (!POS.qrmenu.isCode(t.qr) || codes.has(t.qr)) t.qr = '';
      else codes.add(t.qr);
    });
    // 出單上的每一道都要有狀態（v0.9 之前的單：整張完成的算已出餐，其他算待做）
    s.tickets.forEach((t) => {
      if (!Array.isArray(t.lines)) t.lines = [];
      if (t.type !== 'order') return;
      t.lines.forEach((e) => {
        if (['new', 'ready', 'served', 'void'].indexOf(e.state) >= 0) return;
        e.state = t.status === 'done' ? 'served' : 'new';
        if (e.state === 'served' && !e.servedAt) e.servedAt = t.doneAt || t.createdAt;
      });
    });
    const st = s.settings;
    if (!Array.isArray(st.paymentMethods) || !st.paymentMethods.length) {
      st.paymentMethods = POS.seed.defaultSettings().paymentMethods;
    }
    if (!Array.isArray(st.quickNotes)) st.quickNotes = [];
    st.serviceChargeRate = Number(st.serviceChargeRate) || 0;
    st.dayCutoffHour = Number(st.dayCutoffHour) || 0;
    st.diningLimitMinutes = Number(st.diningLimitMinutes) || 0;
    st.lastBackupAt = Number(st.lastBackupAt) || 0;
    st.lastFloat = Number(st.lastFloat) || 0;
    st.qrOpen = st.qrOpen !== false;
    st.qrNotice = String(st.qrNotice || '').slice(0, 80);
    return s;
  }

  /** 啟動：讀取狀態；第一次使用時放入初始資料（需先呼叫 POS.history.open） */
  async function load() {
    const saved = readJSON(STATE_KEY, null);
    if (saved && saved.schema) {
      state = normalize(saved);
      // 還在示範模式（還沒按「開始正式營業」）而且初始菜單有新版：只換菜單，
      // 設定、桌位、員工、寄杯卡、訂單都保留
      if (state.settings.demo && (state.menuVersion || 1) < POS.seed.MENU_VERSION) {
        const fresh = POS.seed.build(Date.now()).state;
        if ((state.menuVersion || 1) < 3) state.settings.serviceChargeDefault = true; // 2026-12-13 店長確認收 10% 服務費
        state.categories = fresh.categories;
        state.items = fresh.items;
        state.optionGroups = fresh.optionGroups;
        state.menuVersion = POS.seed.MENU_VERSION;
        save();
      }
    } else {
      await installDemo();
    }
    pruneTickets();
    return state;
  }

  async function installDemo() {
    clearStateKeys();
    await POS.history.clearAll();
    // 菜單換回初始的，自己上傳的照片也就沒人用了
    await POS.photos.clearLocal().catch((e) => console.warn('清除照片失敗', e));
    const demo = POS.seed.build(Date.now());
    state = normalize(demo.state);
    save();
    const orders = [];
    Object.keys(demo.history).forEach((d) => {
      demo.history[d].forEach((o) => orders.push(Object.assign({}, o, { businessDate: o.businessDate || d })));
    });
    await POS.history.putMany(orders);
  }

  function save() {
    return writeJSON(STATE_KEY, state);
  }

  /** 修改資料的唯一入口：fn(state) 改完後立刻存檔 */
  function commit(fn) {
    const result = fn(state);
    save();
    emit('local');
    return result;
  }

  function subscribe(fn) {
    listeners.push(fn);
  }
  function emit(source) {
    listeners.forEach((fn) => {
      try {
        fn(source);
      } catch (e) {
        console.error(e);
      }
    });
  }

  // 同一台裝置開兩個視窗（例如一個點單、一個當出單螢幕）時，互相同步
  window.addEventListener('storage', (e) => {
    if (e.key !== null && e.key !== STATE_KEY) return;
    const saved = readJSON(STATE_KEY, null);
    if (saved && saved.schema) state = normalize(saved);
    emit('remote');
  });

  /** 出單：完成超過 12 小時、或放了 24 小時沒處理的單自動清掉 */
  function pruneTickets() {
    const now = Date.now();
    const before = state.tickets.length;
    state.tickets = state.tickets.filter((t) =>
      t.status === 'done' ? now - (t.doneAt || t.createdAt) < 12 * 3600000 : now - t.createdAt < 24 * 3600000
    );
    if (state.tickets.length !== before) save();
  }

  /** 結帳：先寫入結帳紀錄，再清桌（萬一中途當機，寧可重複也不會遺失） */
  async function finalizeOrder(tableId, data) {
    const closed = POS.orders.buildClosedOrder(state, tableId, data, Date.now());
    await POS.history.put(closed);
    commit((s) => {
      delete s.openOrders[tableId];
    });
    return closed;
  }

  /** 取消開桌；如果有作廢過的品項，留下一筆「取消」紀錄方便日後查帳 */
  async function cancelOrder(tableId) {
    const o = state.openOrders[tableId];
    if (!o) return;
    if (o.lines.some((l) => l.status === 'void')) {
      const now = Date.now();
      const rec = JSON.parse(JSON.stringify(o));
      rec.lines = rec.lines.filter((l) => l.status === 'void');
      rec.status = 'cancelled';
      rec.closedAt = now;
      rec.businessDate = POS.util.businessDate(now, state.settings.dayCutoffHour);
      rec.totals = { subtotal: 0, discountAmount: 0, serviceAmount: 0, total: 0 };
      rec.payments = [];
      rec.change = 0;
      await POS.history.put(rec);
    }
    commit((s) => {
      delete s.openOrders[tableId];
    });
  }

  /** 作廢已結帳的單（例如結錯帳），金額不再列入報表 */
  async function voidClosedOrder(date, orderId, reason) {
    const list = await POS.history.getDay(date);
    const o = list.find((x) => x.id === orderId);
    if (!o || o.status !== 'paid') return false;
    o.status = 'void';
    o.voidAt = Date.now();
    o.voidReason = reason || '';
    await POS.history.put(o);
    emit('local');
    return true;
  }

  /* ---------- 備份、還原、重設 ---------- */
  function clearStateKeys() {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.indexOf(PREFIX) === 0 && k.indexOf(PREFIX + 'orders') !== 0 && k !== PREFIX + 'orderDays') keys.push(k);
    }
    keys.forEach((k) => localStorage.removeItem(k));
  }

  async function exportAll() {
    return {
      app: 'bistro-pos', schema: SCHEMA, exportedAt: new Date().toISOString(), state, days: await POS.history.exportDays(),
      photos: await POS.photos.exportLocal(state.items), // 自己拍／上傳的照片（內建照片不用備份）
      cloud: POS.qrlink ? POS.qrlink.exportCfg() : null, // 掃碼點餐雲端的網址和金鑰（換裝置時還原就能接著用）
    };
  }

  async function importAll(data) {
    if (!data || data.app !== 'bistro-pos' || !data.state || typeof data.state !== 'object') {
      throw new Error('這不是餐酒館 POS 的備份檔');
    }
    const orders = [];
    Object.keys(data.days || {}).forEach((d) => {
      if (!DATE_RE.test(d) || !Array.isArray(data.days[d])) return;
      data.days[d].forEach((o) => {
        if (o && o.id) orders.push(Object.assign({}, o, { businessDate: o.businessDate || d }));
      });
    });
    clearStateKeys();
    await POS.history.clearAll();
    state = normalize(data.state);
    save();
    await POS.history.putMany(orders);
    await POS.history.reloadToday();
    try {
      await POS.photos.importLocal(data.photos);
    } catch (e) {
      console.warn('備份檔的照片還原失敗', e);
    }
    // 這台還沒連雲端時，用備份檔裡的掃碼點餐雲端設定
    if (POS.qrlink && data.cloud) POS.qrlink.importCfg(data.cloud);
    emit('local');
  }

  /** 開始正式營業：清掉所有訂單、出單、報表紀錄，保留菜單、桌位與設定 */
  async function startFresh() {
    await POS.history.clearAll();
    state.openOrders = {};
    state.tickets = [];
    state.counters = {};
    state.settings.demo = false;
    save();
    await POS.history.reloadToday();
    emit('local');
  }

  async function resetDemo() {
    await installDemo();
    await POS.history.reloadToday();
    emit('local');
  }

  /** localStorage 用了多少（位元組，只算目前狀態） */
  function usageBytes() {
    let n = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.indexOf(PREFIX) === 0) n += (k.length + (localStorage.getItem(k) || '').length) * 2;
    }
    return n;
  }

  const api = {
    load, save, commit, subscribe, finalizeOrder, cancelOrder, voidClosedOrder,
    exportAll, importAll, startFresh, resetDemo, usageBytes,
  };
  Object.defineProperty(api, 'state', { get: () => state });
  POS.store = api;
})();
