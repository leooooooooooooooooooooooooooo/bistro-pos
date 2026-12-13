/* 結帳紀錄（已結帳、作廢、取消的單）存放處
   - 優先存在瀏覽器的 IndexedDB（容量通常有好幾百 MB 以上，不像 localStorage 只有約 5MB）
   - 瀏覽器不支援 IndexedDB 時（例如某些瀏覽器的無痕模式），自動改用 localStorage
   - 舊版（v0.3 以前）存在 localStorage 的紀錄，啟動時自動搬到 IndexedDB，確認無誤後才刪掉舊的
   - 「今天」（目前營業日）的單會快取在記憶體，桌位畫面的今日營業額可以馬上算 */
(function () {
  'use strict';
  const POS = window.POS;
  const DB_NAME = 'bistroPos';
  const DB_VERSION = 1;
  const STORE = 'orders';
  const LS_DAY_PREFIX = 'bistroPos.v1.orders.';
  const LS_DAYS_KEY = 'bistroPos.v1.orderDays';
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  let db = null;
  let mode = 'ls';
  let cache = {};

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
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains(STORE)) {
          const os = d.createObjectStore(STORE, { keyPath: 'id' });
          os.createIndex('businessDate', 'businessDate', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('資料庫被其他視窗占用，請關掉其他 POS 視窗再試'));
    });
  }
  async function idbGetDay(date) {
    const t = db.transaction(STORE, 'readonly');
    return reqP(t.objectStore(STORE).index('businessDate').getAll(IDBKeyRange.only(date)));
  }
  async function idbPutMany(orders) {
    const t = db.transaction(STORE, 'readwrite');
    const os = t.objectStore(STORE);
    orders.forEach((o) => os.put(o));
    await txDone(t);
  }
  function idbListDays() {
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE, 'readonly');
      const req = t.objectStore(STORE).index('businessDate').openKeyCursor(null, 'nextunique');
      const days = [];
      req.onsuccess = () => {
        const c = req.result;
        if (c) {
          days.push(c.key);
          c.continue();
        } else resolve(days);
      };
      req.onerror = () => reject(req.error);
    });
  }
  async function idbGetAll() {
    const t = db.transaction(STORE, 'readonly');
    return reqP(t.objectStore(STORE).getAll());
  }
  async function idbClear() {
    const t = db.transaction(STORE, 'readwrite');
    t.objectStore(STORE).clear();
    await txDone(t);
  }

  /* ---------- localStorage（備用，以及舊版資料） ---------- */
  function lsListDays() {
    try {
      const days = JSON.parse(localStorage.getItem(LS_DAYS_KEY) || '[]');
      return Array.isArray(days) ? days.filter((d) => DATE_RE.test(d)).sort() : [];
    } catch (e) {
      return [];
    }
  }
  function lsReadDay(date) {
    try {
      const list = JSON.parse(localStorage.getItem(LS_DAY_PREFIX + date) || '[]');
      return Array.isArray(list) ? list : [];
    } catch (e) {
      return [];
    }
  }
  function lsWriteDay(date, orders) {
    try {
      localStorage.setItem(LS_DAY_PREFIX + date, JSON.stringify(orders));
      const days = lsListDays();
      if (days.indexOf(date) < 0) {
        days.push(date);
        days.sort();
        localStorage.setItem(LS_DAYS_KEY, JSON.stringify(days));
      }
      return true;
    } catch (e) {
      console.error('localStorage 寫入失敗', e);
      return false;
    }
  }
  function lsClear() {
    lsListDays().forEach((d) => localStorage.removeItem(LS_DAY_PREFIX + d));
    localStorage.removeItem(LS_DAYS_KEY);
  }

  /** 舊版資料搬家：每一天寫進 IndexedDB 後讀回來核對，全部對了才刪 localStorage 的舊資料 */
  async function migrateFromLocalStorage() {
    const days = lsListDays();
    if (!days.length) return 0;
    let moved = 0;
    for (const d of days) {
      const orders = lsReadDay(d).map((o) => Object.assign({}, o, { businessDate: o.businessDate || d }));
      if (!orders.length) continue;
      await idbPutMany(orders);
      const back = await idbGetDay(d);
      const ids = new Set(back.map((o) => o.id));
      if (!orders.every((o) => ids.has(o.id))) throw new Error(d + ' 的資料搬家核對不符，舊資料先保留');
      moved += orders.length;
    }
    lsClear();
    return moved;
  }

  /* ---------- 對外的功能 ---------- */
  function todayKey() {
    const st = POS.store && POS.store.state;
    return POS.util.businessDate(Date.now(), st ? st.settings.dayCutoffHour : 5);
  }

  /** 有些瀏覽器（例如直接雙擊開檔時）打開 IndexedDB 會一直沒有回應，等太久就放棄 */
  function withTimeout(promise, ms, message) {
    return Promise.race([
      promise,
      new Promise((resolve, reject) => setTimeout(() => reject(new Error(message)), ms)),
    ]);
  }

  /** 啟動時呼叫：打開資料庫、搬舊資料 */
  async function open() {
    try {
      db = await withTimeout(openDB(), 4000, 'IndexedDB 沒有回應');
      mode = 'idb';
      const moved = await migrateFromLocalStorage();
      if (moved) console.info('已把 ' + moved + ' 筆舊結帳紀錄搬到 IndexedDB');
    } catch (e) {
      console.warn('IndexedDB 不能用，結帳紀錄改存 localStorage：', e);
      db = null;
      mode = 'ls';
    }
    return mode;
  }

  async function getDay(date) {
    return mode === 'idb' ? idbGetDay(date) : lsReadDay(date);
  }

  /** 一段期間（含頭尾的營業日）的所有單 */
  async function getRange(from, to) {
    if (from > to) return [];
    if (mode === 'idb') {
      const t = db.transaction(STORE, 'readonly');
      return reqP(t.objectStore(STORE).index('businessDate').getAll(IDBKeyRange.bound(from, to)));
    }
    return [].concat(...lsListDays().filter((d) => d >= from && d <= to).map(lsReadDay));
  }

  function updateCache(order) {
    const d = order.businessDate;
    if (!cache[d] && d !== todayKey()) return;
    const list = (cache[d] || []).filter((o) => o.id !== order.id);
    list.push(order);
    cache[d] = list;
  }

  async function putMany(orders) {
    if (!orders.length) return;
    if (mode === 'idb') {
      await idbPutMany(orders);
    } else {
      const byDay = {};
      orders.forEach((o) => {
        (byDay[o.businessDate] = byDay[o.businessDate] || []).push(o);
      });
      Object.keys(byDay).forEach((d) => {
        const ids = new Set(byDay[d].map((o) => o.id));
        const list = lsReadDay(d).filter((o) => !ids.has(o.id)).concat(byDay[d]);
        if (!lsWriteDay(d, list)) throw new Error('儲存空間不足，請到「設定」下載備份後清理舊資料');
      });
    }
    orders.forEach(updateCache);
  }

  function put(order) {
    return putMany([order]);
  }

  async function listDays() {
    const days = mode === 'idb' ? await idbListDays() : lsListDays();
    return days.filter((d) => DATE_RE.test(d)).sort();
  }

  async function clearAll() {
    if (mode === 'idb') await idbClear();
    lsClear();
    cache = {};
  }

  /** 備份用：{ 營業日: [訂單] } */
  async function exportDays() {
    let all;
    if (mode === 'idb') all = await idbGetAll();
    else all = [].concat(...lsListDays().map(lsReadDay));
    const days = {};
    all.forEach((o) => {
      (days[o.businessDate] = days[o.businessDate] || []).push(o);
    });
    Object.keys(days).forEach((d) => days[d].sort((a, b) => a.closedAt - b.closedAt));
    return days;
  }

  /** 重新讀今天的單到快取（換日、或另一個視窗結帳後） */
  async function reloadToday() {
    const d = todayKey();
    const list = await getDay(d);
    cache = {};
    cache[d] = list;
    return list;
  }

  function cachedDay(date) {
    return cache[date] || [];
  }

  /** 儲存空間估計（位元組），瀏覽器不支援時回傳 null */
  async function estimate() {
    if (!navigator.storage || !navigator.storage.estimate) return null;
    try {
      return await navigator.storage.estimate();
    } catch (e) {
      return null;
    }
  }

  POS.history = {
    open, getDay, getRange, put, putMany, listDays, clearAll, exportDays, reloadToday, cachedDay, estimate, todayKey,
    get mode() {
      return mode;
    },
  };
})();
