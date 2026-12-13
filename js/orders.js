/* 點單邏輯：開桌、加點、送單、作廢、換桌、併桌、計價、結帳單（只處理資料，不碰畫面） */
(function () {
  'use strict';
  const POS = window.POS;
  const U = POS.util;

  const getTable = (s, id) => s.tables.find((t) => t.id === id) || null;
  const getItem = (s, id) => s.items.find((i) => i.id === id) || null;
  const getGroup = (s, id) => s.optionGroups.find((g) => g.id === id) || null;
  const activeLines = (o) => o.lines.filter((l) => l.status !== 'void');
  const pendingLines = (o) => o.lines.filter((l) => l.status === 'pending');
  const sentLines = (o) => o.lines.filter((l) => l.status === 'sent');
  const qtyOf = (lines) => lines.reduce((n, l) => n + l.qty, 0);
  const optionText = (l) => (l.options || []).map((o) => o.name).join('、');
  const itemGroups = (s, item) => (item.optionGroupIds || []).map((id) => getGroup(s, id)).filter(Boolean);

  const STATIONS = ['kitchen', 'bar', 'none'];
  // 選項的角色：
  //   course＝套餐內容（選到的每一道分開出單，例如套餐的沙拉、主餐，做好一道標一道）
  //   drink＝附餐飲料（送單時另外出到吧台）、drinkMod＝飲料的甜度冰塊（跟著飲料走）
  const ROLES = ['', 'course', 'drink', 'drinkMod'];
  const DRINK_ROLES = ['drink', 'drinkMod'];

  function optionFrom(g, c) {
    return { groupId: g.id, groupName: g.name, choiceId: c.id, name: c.name, price: Number(c.price) || 0, role: g.role || '' };
  }

  /** 依選到的選項 id，照群組順序整理成點單用的選項資料 */
  function makeOptions(s, item, choiceIds) {
    const picked = new Set(choiceIds || []);
    const out = [];
    itemGroups(s, item).forEach((g) =>
      g.choices.forEach((c) => {
        if (picked.has(c.id)) out.push(optionFrom(g, c));
      })
    );
    return out;
  }

  function lineKey(itemId, options, note) {
    return itemId + '#' + options.map((o) => o.choiceId).sort().join('|') + '#' + (note || '');
  }
  function unitPriceOf(base, options) {
    return base + options.reduce((n, o) => n + (Number(o.price) || 0), 0);
  }

  function nextOrderNo(s, ts) {
    const date = U.businessDate(ts, s.settings.dayCutoffHour);
    const c = s.counters.orderSeq;
    if (!c || c.date !== date) s.counters.orderSeq = { date, n: 0 };
    s.counters.orderSeq.n += 1;
    return s.counters.orderSeq.n;
  }

  function requireOrder(s, tableId) {
    const o = s.openOrders[tableId];
    if (!o) throw new Error('這桌目前沒有開桌');
    return o;
  }

  function openTable(s, tableId, guests, ts) {
    ts = ts || Date.now();
    if (s.openOrders[tableId]) return s.openOrders[tableId];
    const table = getTable(s, tableId);
    if (!table) throw new Error('找不到這個桌位');
    const order = {
      id: U.uid('ord'),
      no: nextOrderNo(s, ts),
      tableId,
      tableName: table.name,
      guests: Math.max(1, Math.floor(guests) || 1),
      openedAt: ts,
      lines: [],
    };
    s.openOrders[tableId] = order;
    return order;
  }

  /** 加點：同品項、同選項、同備註且還沒送出的，直接加數量
   *  extra：{ merge: false（不要併到別行，例如客人掃碼點的單要自己一行）, src: 'qr'（客人掃碼點的） } */
  function addLine(s, tableId, item, options, qty, note, ts, extra) {
    const o = requireOrder(s, tableId);
    extra = extra || {};
    options = options || [];
    note = String(note || '').trim();
    qty = Math.max(1, Math.floor(qty) || 1);
    const key = lineKey(item.id, options, note);
    const same = extra.merge === false ? null : o.lines.find((l) => l.status === 'pending' && l.key === key);
    if (same) {
      same.qty += qty;
      return same;
    }
    const line = {
      id: U.uid('ln'),
      key,
      itemId: item.id,
      name: item.name,
      categoryId: item.categoryId,
      station: STATIONS.indexOf(item.station) >= 0 ? item.station : 'kitchen',
      basePrice: item.price,
      noService: !!item.noService,
      fixedCourses: Array.isArray(item.courses) ? item.courses.slice() : [],
      unitPrice: unitPriceOf(item.price, options),
      qty,
      options,
      note,
      status: 'pending',
      addedAt: ts || Date.now(),
    };
    if (extra.src === 'qr') line.src = 'qr';
    o.lines.push(line);
    return line;
  }

  function updatePendingLine(s, tableId, lineId, options, qty, note) {
    const o = requireOrder(s, tableId);
    const l = o.lines.find((x) => x.id === lineId && x.status === 'pending');
    if (!l) return null;
    l.options = options || [];
    l.note = String(note || '').trim();
    l.qty = Math.max(1, Math.floor(qty) || 1);
    l.unitPrice = unitPriceOf(l.basePrice, l.options);
    l.key = lineKey(l.itemId, l.options, l.note);
    return l;
  }

  function changeQty(s, tableId, lineId, delta) {
    const o = requireOrder(s, tableId);
    const l = o.lines.find((x) => x.id === lineId && x.status === 'pending');
    if (!l) return;
    l.qty += delta;
    if (l.qty <= 0) o.lines = o.lines.filter((x) => x !== l);
  }

  function dropPending(s, tableId) {
    const o = requireOrder(s, tableId);
    o.lines = o.lines.filter((l) => l.status !== 'pending');
  }

  /** 把一行點單拆成各出單區要做的「每一道」（之後可以一道一道標做好、出餐）：
   *  一般品項給自己的出單區；套餐（有「套餐內容」選項或固定內容）每一道分開列，不另外列套餐名稱；
   *  附餐飲料另外給吧台 */
  function ticketEntries(l) {
    if (l.station === 'none') return [];
    const opts = l.options || [];
    const base = { lineId: l.id, qty: l.qty };
    const make = (station, kind, name, options, note) => Object.assign({ station, kind, name, options, note }, base);
    if (l.station === 'bar') return [make('bar', 'main', l.name, optionText(l), l.note)];
    const own = opts.filter((x) => x.role !== 'course' && DRINK_ROLES.indexOf(x.role) < 0).map((x) => x.name).join('、');
    const courses = opts.filter((x) => x.role === 'course').map((x) => x.name).concat(l.fixedCourses || []);
    const mods = opts.filter((x) => x.role === 'drinkMod').map((x) => x.name).join('、');
    const out = [];
    if (!courses.length) out.push(make(l.station, 'main', l.name, own, l.note));
    courses.forEach((name) => out.push(make(l.station, 'course', name, l.name + (own ? '・' + own : ''), l.note)));
    opts
      .filter((x) => x.role === 'drink')
      .forEach((d) => out.push(make('bar', 'addon', d.name, mods, '附餐：' + l.name + (l.note ? '　' + l.note : ''))));
    return out;
  }

  function pushTickets(s, o, type, ts, entries) {
    const byStation = {};
    entries.forEach((e) => {
      const it = { lineId: e.lineId || '', kind: e.kind || 'main', name: e.name, qty: e.qty, options: e.options, note: e.note };
      if (type === 'order') it.state = 'new'; // 每一道：new 待做 → ready 做好 → served 已出餐
      (byStation[e.station] = byStation[e.station] || []).push(it);
    });
    const counts = {};
    Object.keys(byStation).forEach((station) => {
      s.tickets.push({
        id: U.uid('tk'), type, orderId: o.id, orderNo: o.no, tableId: o.tableId, tableName: o.tableName,
        station, createdAt: ts, status: 'new', lines: byStation[station],
      });
      counts[station] = byStation[station].reduce((n, x) => n + x.qty, 0);
    });
    return counts;
  }

  /** 只送出指定的幾行（例如寄杯兌換），回傳各區數量 */
  function sendLines(s, tableId, lineIds, ts) {
    ts = ts || Date.now();
    const o = requireOrder(s, tableId);
    const ids = new Set(lineIds);
    const lines = o.lines.filter((l) => l.status === 'pending' && ids.has(l.id));
    if (!lines.length) return null;
    const entries = [];
    lines.forEach((l) => {
      l.status = 'sent';
      l.sentAt = ts;
      ticketEntries(l).forEach((e) => entries.push(e));
    });
    return pushTickets(s, o, 'order', ts, entries);
  }

  /** 送單：依「廚房／吧台」分開出單（附餐飲料自動出到吧台，「不出單」的品項只記錄），回傳各區數量 */
  function sendPending(s, tableId, ts) {
    const o = requireOrder(s, tableId);
    return sendLines(s, tableId, pendingLines(o).map((l) => l.id), ts);
  }

  /** 作廢已送出的品項（可只作廢部分數量），並通知廚房／吧台 */
  function voidLine(s, tableId, lineId, qty, reason, ts) {
    ts = ts || Date.now();
    const o = requireOrder(s, tableId);
    const l = o.lines.find((x) => x.id === lineId && x.status === 'sent');
    if (!l) return null;
    qty = Math.min(l.qty, Math.max(1, Math.floor(qty) || l.qty));
    let target = l;
    if (qty < l.qty) {
      l.qty -= qty;
      target = Object.assign({}, l, { id: U.uid('ln'), qty, options: l.options.slice() });
      o.lines.splice(o.lines.indexOf(l) + 1, 0, target);
    }
    target.status = 'void';
    target.voidAt = ts;
    target.voidReason = String(reason || '').trim();
    // 原本的出單上，還沒出餐的對應品項一起扣掉數量，廚房／吧台才不會多做
    s.tickets.forEach((t) => {
      if (t.type !== 'order') return;
      let hit = false;
      t.lines.forEach((e) => {
        if (e.lineId !== l.id || !isOpenEntry(e)) return;
        hit = true;
        const cut = Math.min(qty, e.qty);
        e.voidQty = (e.voidQty || 0) + cut;
        if (cut >= e.qty) {
          e.state = 'void';
          e.voidAt = ts;
        } else {
          e.qty -= cut;
        }
      });
      if (hit) syncTicket(t, ts);
    });
    // 通知做這道菜（和附餐飲料）的出單區
    const why = target.voidReason ? '原因：' + target.voidReason : '';
    const entries = ticketEntries(Object.assign({}, target, { qty, note: '' })).map((e) =>
      Object.assign(e, { note: [e.note, why].filter(Boolean).join('　') })
    );
    pushTickets(s, o, 'void', ts, entries);
    return target;
  }

  /* ---------- 出單上的每一道：new 待做 → ready 做好 → served 已出餐；void＝作廢取消 ---------- */
  const ENTRY_STATES = ['new', 'ready', 'served'];
  const isOpenEntry = (e) => e.state !== 'served' && e.state !== 'void';

  /** 整張單跟著每一道走：全部出完（或取消）就自動完成；有一道復原就重新打開 */
  function syncTicket(t, ts) {
    if (t.type !== 'order') return;
    if (t.lines.some(isOpenEntry)) {
      t.status = 'new';
      t.doneAt = null;
    } else if (t.status !== 'done') {
      t.status = 'done';
      t.doneAt = ts || Date.now();
    }
  }

  function findEntry(s, ticketId, index) {
    const t = s.tickets.find((x) => x.id === ticketId);
    const e = t && t.type === 'order' ? t.lines[index] : null;
    return e && e.state !== 'void' ? { t, e } : null;
  }

  /** 把出單上的一道改成 new／ready／served */
  function setEntryState(s, ticketId, index, state, ts) {
    ts = ts || Date.now();
    const f = findEntry(s, ticketId, index);
    if (!f || ENTRY_STATES.indexOf(state) < 0) return null;
    const e = f.e;
    if (state === 'new') {
      e.readyAt = null;
      e.servedAt = null;
    } else if (state === 'ready') {
      if (e.state === 'new' || !e.readyAt) e.readyAt = ts;
      e.servedAt = null;
    } else {
      e.servedAt = ts;
    }
    e.state = state;
    syncTicket(f.t, ts);
    return e;
  }

  /** 復原一步：已出餐 → 做好（沒按過做好就回到待做）；做好 → 待做 */
  function undoEntry(s, ticketId, index, ts) {
    const f = findEntry(s, ticketId, index);
    if (!f) return null;
    if (f.e.state === 'served') return setEntryState(s, ticketId, index, f.e.readyAt ? 'ready' : 'new', ts);
    if (f.e.state === 'ready') return setEntryState(s, ticketId, index, 'new', ts);
    return null;
  }

  /** 整張單剩下的一次出完（例如吧台一次倒好幾杯）；作廢通知單則是「知道了」 */
  function finishTicket(s, ticketId, ts) {
    ts = ts || Date.now();
    const t = s.tickets.find((x) => x.id === ticketId);
    if (!t) return null;
    if (t.type === 'order') {
      t.lines.forEach((e) => {
        if (!isOpenEntry(e)) return;
        e.state = 'served';
        e.servedAt = ts;
      });
      syncTicket(t, ts);
    } else {
      t.status = 'done';
      t.doneAt = ts;
    }
    return t;
  }

  /** 作廢通知單誤按「知道了」時復原 */
  function reopenTicket(s, ticketId) {
    const t = s.tickets.find((x) => x.id === ticketId);
    if (!t || t.type === 'order') return null;
    t.status = 'new';
    t.doneAt = null;
    return t;
  }

  /** 出單上的每一道依點單行整理：Map(lineId → [{ station, kind, name, qty, state, readyAt, servedAt }]) */
  function entryIndex(s) {
    const map = new Map();
    s.tickets.forEach((t) => {
      if (t.type !== 'order') return;
      t.lines.forEach((e) => {
        if (!e.lineId || e.state === 'void') return;
        const x = {
          station: t.station, kind: e.kind || 'main', name: e.name, qty: e.qty, state: e.state || 'new',
          readyAt: e.readyAt || 0, servedAt: e.servedAt || 0,
        };
        if (map.has(e.lineId)) map.get(e.lineId).push(x);
        else map.set(e.lineId, [x]);
      });
    });
    return map;
  }

  /** 出餐進度（依數量）：{ total, ready, served, lastServedAt } */
  function progressOf(list) {
    return list.reduce(
      (p, e) => {
        p.total += e.qty;
        if (e.state === 'ready') p.ready += e.qty;
        if (e.state === 'served') {
          p.served += e.qty;
          p.lastServedAt = Math.max(p.lastServedAt, e.servedAt || 0);
        }
        return p;
      },
      { total: 0, ready: 0, served: 0, lastServedAt: 0 }
    );
  }

  /** 整桌的出餐進度（只算已送出、沒作廢的品項） */
  function orderProgress(o, index) {
    const list = [];
    o.lines.forEach((l) => {
      if (l.status === 'sent') (index.get(l.id) || []).forEach((x) => list.push(x));
    });
    return progressOf(list);
  }

  function relabelTickets(s, orderId, patch) {
    s.tickets.forEach((t) => {
      if (t.orderId === orderId) Object.assign(t, patch);
    });
  }

  function moveTable(s, fromId, toId) {
    const o = requireOrder(s, fromId);
    if (s.openOrders[toId]) throw new Error('目標桌已有客人，請改用「併桌」');
    const to = getTable(s, toId);
    if (!to) throw new Error('找不到目標桌');
    delete s.openOrders[fromId];
    o.tableId = toId;
    o.tableName = to.name;
    s.openOrders[toId] = o;
    relabelTickets(s, o.id, { tableId: toId, tableName: to.name });
    return o;
  }

  /** 併桌：把 fromId 的品項與人數併到 toId，fromId 變空桌 */
  function mergeTable(s, fromId, toId) {
    if (fromId === toId) throw new Error('不能併到同一桌');
    const src = requireOrder(s, fromId);
    const dst = s.openOrders[toId];
    if (!dst) throw new Error('目標桌沒有客人，請改用「換桌」');
    src.lines.forEach((l) => dst.lines.push(l));
    dst.guests += src.guests;
    dst.openedAt = Math.min(dst.openedAt, src.openedAt);
    dst.mergedFrom = (dst.mergedFrom || []).concat([{ no: src.no, tableName: src.tableName, at: Date.now() }]);
    delete s.openOrders[fromId];
    relabelTickets(s, src.id, { orderId: dst.id, orderNo: dst.no, tableId: toId, tableName: dst.tableName });
    return dst;
  }

  /** 計價：小計 → 折扣 → 服務費（以折扣後金額計算；「不收服務費」的品項不算），全部四捨五入到元 */
  function calcTotals(o, opts) {
    opts = opts || {};
    const lines = activeLines(o);
    const subtotal = lines.reduce((n, l) => n + l.unitPrice * l.qty, 0);
    const eligible = lines.filter((l) => !l.noService).reduce((n, l) => n + l.unitPrice * l.qty, 0);
    const d = opts.discount || { type: 'none' };
    let discountAmount = 0;
    if (d.type === 'amount') discountAmount = Math.min(subtotal, Math.max(0, Math.round(Number(d.value) || 0)));
    else if (d.type === 'rate') {
      const rate = Math.min(100, Math.max(0, Number(d.value) || 100));
      discountAmount = Math.round((subtotal * (100 - rate)) / 100);
    }
    const base = subtotal - discountAmount;
    // 折扣依比例分攤後，只對要收服務費的品項計算服務費
    const serviceBase = subtotal ? eligible - (discountAmount * eligible) / subtotal : 0;
    const serviceAmount = opts.serviceCharge ? Math.round((serviceBase * (Number(opts.serviceRate) || 0)) / 100) : 0;
    return { subtotal, discountAmount, serviceAmount, total: base + serviceAmount, noServiceAmount: subtotal - eligible };
  }

  /** 折數顯示：90 → 9折、85 → 85折 */
  function rateLabel(rate) {
    return rate % 10 === 0 ? rate / 10 + '折' : rate + '折';
  }
  function discountLabel(d) {
    if (!d || d.type === 'none') return '';
    if (d.type === 'amount') return '折抵 ' + U.money(d.value);
    if (d.type === 'rate') return rateLabel(d.value);
    return '';
  }

  /** 產生結帳完成的訂單資料（不改動原本狀態，由 store 負責存檔） */
  function buildClosedOrder(s, tableId, data, ts) {
    ts = ts || Date.now();
    const o = requireOrder(s, tableId);
    if (pendingLines(o).length) throw new Error('還有未送出的品項，請先送出或刪除');
    const discount = data.discount && data.discount.type !== 'none' ? data.discount : { type: 'none', value: 0 };
    const totals = calcTotals(o, {
      discount,
      serviceCharge: !!data.serviceCharge,
      serviceRate: s.settings.serviceChargeRate,
    });
    const payments = (data.payments || []).map((p) => ({
      method: p.method,
      amount: Math.round(p.amount),
      received: Math.round(p.received || p.amount),
    }));
    const paid = payments.reduce((n, p) => n + p.amount, 0);
    if (paid !== totals.total) throw new Error('收款金額和應收金額不一致');
    const closed = JSON.parse(JSON.stringify(o));
    closed.status = 'paid';
    closed.closedAt = ts;
    closed.businessDate = U.businessDate(ts, s.settings.dayCutoffHour);
    closed.discount = discount;
    closed.serviceCharge = !!data.serviceCharge;
    closed.serviceRate = s.settings.serviceChargeRate;
    closed.payments = payments;
    closed.change = payments.reduce((n, p) => n + Math.max(0, p.received - p.amount), 0);
    closed.totals = totals;
    return closed;
  }

  POS.orders = {
    STATIONS, ROLES, getTable, getItem, getGroup, itemGroups, activeLines, pendingLines, sentLines, qtyOf, optionText,
    optionFrom, makeOptions, ticketEntries, sendLines, openTable, addLine, updatePendingLine, changeQty, dropPending, sendPending, voidLine,
    setEntryState, undoEntry, finishTicket, reopenTicket, entryIndex, progressOf, orderProgress,
    moveTable, mergeTable, calcTotals, rateLabel, discountLabel, buildClosedOrder,
  };
})();
