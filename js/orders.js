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

  /** 依選到的選項 id，照群組順序整理成點單用的選項資料 */
  function makeOptions(s, item, choiceIds) {
    const picked = new Set(choiceIds || []);
    const out = [];
    itemGroups(s, item).forEach((g) =>
      g.choices.forEach((c) => {
        if (picked.has(c.id)) {
          out.push({ groupId: g.id, groupName: g.name, choiceId: c.id, name: c.name, price: Number(c.price) || 0 });
        }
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

  /** 加點：同品項、同選項、同備註且還沒送出的，直接加數量 */
  function addLine(s, tableId, item, options, qty, note, ts) {
    const o = requireOrder(s, tableId);
    options = options || [];
    note = String(note || '').trim();
    qty = Math.max(1, Math.floor(qty) || 1);
    const key = lineKey(item.id, options, note);
    const same = o.lines.find((l) => l.status === 'pending' && l.key === key);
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
      station: item.station === 'bar' ? 'bar' : 'kitchen',
      basePrice: item.price,
      unitPrice: unitPriceOf(item.price, options),
      qty,
      options,
      note,
      status: 'pending',
      addedAt: ts || Date.now(),
    };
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

  /** 送單：未送出的品項依「廚房／吧台」分開出單，回傳各區數量 */
  function sendPending(s, tableId, ts) {
    ts = ts || Date.now();
    const o = requireOrder(s, tableId);
    const pend = pendingLines(o);
    if (!pend.length) return null;
    const byStation = {};
    pend.forEach((l) => {
      l.status = 'sent';
      l.sentAt = ts;
      (byStation[l.station] = byStation[l.station] || []).push(l);
    });
    const counts = {};
    Object.keys(byStation).forEach((station) => {
      const lines = byStation[station];
      s.tickets.push({
        id: U.uid('tk'),
        type: 'order',
        orderId: o.id,
        orderNo: o.no,
        tableId,
        tableName: o.tableName,
        station,
        createdAt: ts,
        status: 'new',
        lines: lines.map((l) => ({ name: l.name, qty: l.qty, options: optionText(l), note: l.note })),
      });
      counts[station] = qtyOf(lines);
    });
    return counts;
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
    s.tickets.push({
      id: U.uid('tk'),
      type: 'void',
      orderId: o.id,
      orderNo: o.no,
      tableId,
      tableName: o.tableName,
      station: target.station,
      createdAt: ts,
      status: 'new',
      lines: [
        { name: target.name, qty, options: optionText(target), note: target.voidReason ? '原因：' + target.voidReason : '' },
      ],
    });
    return target;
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

  /** 計價：小計 → 折扣 → 服務費（以折扣後金額計算），全部四捨五入到元 */
  function calcTotals(o, opts) {
    opts = opts || {};
    const subtotal = activeLines(o).reduce((n, l) => n + l.unitPrice * l.qty, 0);
    const d = opts.discount || { type: 'none' };
    let discountAmount = 0;
    if (d.type === 'amount') discountAmount = Math.min(subtotal, Math.max(0, Math.round(Number(d.value) || 0)));
    else if (d.type === 'rate') {
      const rate = Math.min(100, Math.max(0, Number(d.value) || 100));
      discountAmount = Math.round((subtotal * (100 - rate)) / 100);
    }
    const base = subtotal - discountAmount;
    const serviceAmount = opts.serviceCharge ? Math.round((base * (Number(opts.serviceRate) || 0)) / 100) : 0;
    return { subtotal, discountAmount, serviceAmount, total: base + serviceAmount };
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
    getTable, getItem, getGroup, itemGroups, activeLines, pendingLines, sentLines, qtyOf, optionText,
    makeOptions, openTable, addLine, updatePendingLine, changeQty, dropPending, sendPending, voidLine,
    moveTable, mergeTable, calcTotals, rateLabel, discountLabel, buildClosedOrder,
  };
})();
