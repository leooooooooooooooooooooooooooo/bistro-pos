/* 資料儲存：全部存在這台電腦的瀏覽器（localStorage）。
   - 目前狀態（菜單、桌位、進行中的訂單、出單）存在 bistroPos.v1.state
   - 結帳完成的訂單依「營業日」分開存，報表只讀需要的那一天 */
(function () {
  'use strict';
  const POS = window.POS;
  const PREFIX = 'bistroPos.v1.';
  const STATE_KEY = PREFIX + 'state';
  const DAYS_KEY = PREFIX + 'orderDays';
  const DAY_PREFIX = PREFIX + 'orders.';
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
      if (POS.ui) POS.ui.toast('儲存失敗：瀏覽器空間可能滿了，請到「設定」下載備份後清理舊資料', 'error');
      return false;
    }
  }

  /** 補齊缺少的欄位；之後資料格式改版時，在這裡做升級 */
  function normalize(s) {
    s.schema = SCHEMA;
    s.settings = Object.assign(POS.seed.defaultSettings(), s.settings || {});
    ['categories', 'items', 'optionGroups', 'areas', 'tables', 'tickets'].forEach((k) => {
      if (!Array.isArray(s[k])) s[k] = [];
    });
    if (!s.openOrders || typeof s.openOrders !== 'object') s.openOrders = {};
    if (!s.counters || typeof s.counters !== 'object') s.counters = {};
    s.items.forEach((i) => {
      if (!Array.isArray(i.optionGroupIds)) i.optionGroupIds = [];
      i.station = i.station === 'bar' ? 'bar' : 'kitchen';
      i.price = Math.round(Number(i.price) || 0);
    });
    s.optionGroups.forEach((g) => {
      if (!Array.isArray(g.choices)) g.choices = [];
    });
    const st = s.settings;
    if (!Array.isArray(st.paymentMethods) || !st.paymentMethods.length) {
      st.paymentMethods = POS.seed.defaultSettings().paymentMethods;
    }
    if (!Array.isArray(st.quickNotes)) st.quickNotes = [];
    st.serviceChargeRate = Number(st.serviceChargeRate) || 0;
    st.dayCutoffHour = Number(st.dayCutoffHour) || 0;
    st.diningLimitMinutes = Number(st.diningLimitMinutes) || 0;
    return s;
  }

  function load() {
    const saved = readJSON(STATE_KEY, null);
    if (saved && saved.schema) state = normalize(saved);
    else installDemo();
    pruneTickets();
    return state;
  }

  function installDemo() {
    clearAll();
    const demo = POS.seed.build(Date.now());
    state = normalize(demo.state);
    save();
    Object.keys(demo.history).forEach((d) => writeDay(d, demo.history[d]));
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

  // 同一台電腦開兩個視窗（例如一個點單、一個當出單螢幕）時，互相同步
  window.addEventListener('storage', (e) => {
    if (e.key !== null && e.key.indexOf(PREFIX) !== 0) return;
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

  /* ---------- 結帳紀錄（依營業日） ---------- */
  function listDays() {
    return readJSON(DAYS_KEY, []).filter((d) => DATE_RE.test(d)).sort();
  }
  function readDay(date) {
    return readJSON(DAY_PREFIX + date, []);
  }
  function writeDay(date, orders) {
    if (!DATE_RE.test(date)) return false;
    if (!writeJSON(DAY_PREFIX + date, orders)) return false;
    const days = readJSON(DAYS_KEY, []);
    if (days.indexOf(date) < 0) {
      days.push(date);
      days.sort();
      writeJSON(DAYS_KEY, days);
    }
    return true;
  }
  function appendOrder(order) {
    const list = readDay(order.businessDate);
    list.push(order);
    return writeDay(order.businessDate, list);
  }

  /** 結帳：先寫入當日紀錄，再清桌（萬一中途當機，寧可重複也不會遺失） */
  function finalizeOrder(tableId, data) {
    const closed = POS.orders.buildClosedOrder(state, tableId, data, Date.now());
    if (!appendOrder(closed)) throw new Error('結帳紀錄儲存失敗，請先到「設定」下載備份');
    commit((s) => {
      delete s.openOrders[tableId];
    });
    return closed;
  }

  /** 取消開桌；如果有作廢過的品項，留下一筆「取消」紀錄方便日後查帳 */
  function cancelOrder(tableId) {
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
      appendOrder(rec);
    }
    commit((s) => {
      delete s.openOrders[tableId];
    });
  }

  /** 作廢已結帳的單（例如結錯帳），金額不再列入報表 */
  function voidClosedOrder(date, orderId, reason) {
    const list = readDay(date);
    const o = list.find((x) => x.id === orderId);
    if (!o || o.status !== 'paid') return false;
    o.status = 'void';
    o.voidAt = Date.now();
    o.voidReason = reason || '';
    const ok = writeDay(date, list);
    emit('local');
    return ok;
  }

  /* ---------- 備份、還原、重設 ---------- */
  function clearAll() {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.indexOf(PREFIX) === 0) keys.push(k);
    }
    keys.forEach((k) => localStorage.removeItem(k));
  }

  function exportAll() {
    const days = {};
    listDays().forEach((d) => {
      days[d] = readDay(d);
    });
    return { app: 'bistro-pos', schema: SCHEMA, exportedAt: new Date().toISOString(), state, days };
  }

  function importAll(data) {
    if (!data || data.app !== 'bistro-pos' || !data.state || typeof data.state !== 'object') {
      throw new Error('這不是餐酒館 POS 的備份檔');
    }
    clearAll();
    state = normalize(data.state);
    save();
    Object.keys(data.days || {}).forEach((d) => {
      if (DATE_RE.test(d) && Array.isArray(data.days[d])) writeDay(d, data.days[d]);
    });
    emit('local');
  }

  /** 開始正式營業：清掉所有訂單、出單、報表紀錄，保留菜單、桌位與設定 */
  function startFresh() {
    listDays().forEach((d) => localStorage.removeItem(DAY_PREFIX + d));
    localStorage.removeItem(DAYS_KEY);
    state.openOrders = {};
    state.tickets = [];
    state.counters = {};
    state.settings.demo = false;
    save();
    emit('local');
  }

  function resetDemo() {
    installDemo();
    emit('local');
  }

  function usageBytes() {
    let n = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.indexOf(PREFIX) === 0) n += (k.length + (localStorage.getItem(k) || '').length) * 2;
    }
    return n;
  }

  const api = {
    load, save, commit, subscribe, listDays, readDay, finalizeOrder, cancelOrder, voidClosedOrder,
    exportAll, importAll, startFresh, resetDemo, usageBytes,
  };
  Object.defineProperty(api, 'state', { get: () => state });
  POS.store = api;
})();
