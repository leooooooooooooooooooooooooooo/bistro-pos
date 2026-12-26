/* 日結報表：營業額、客數、付款方式、結帳時段、熱賣品項、分類、作廢紀錄、訂單明細、CSV 匯出、列印 */
(function () {
  'use strict';
  const POS = window.POS;
  const U = POS.util;
  const O = POS.orders;
  const { esc, money } = U;
  const STATUS = { paid: '已結帳', void: '已作廢', cancelled: '取消開桌' };

  function summarize(orders) {
    const r = {
      revenue: 0, count: 0, guests: 0, subtotal: 0, discount: 0, service: 0,
      methods: {}, items: {}, cats: {}, hours: {},
      voidQty: 0, voidAmount: 0, voidOrders: 0, cancelled: 0,
    };
    orders.forEach((o) => {
      if (o.status === 'void') {
        r.voidOrders += 1;
        return;
      }
      o.lines.forEach((l) => {
        if (l.status === 'void') {
          r.voidQty += l.qty;
          r.voidAmount += l.unitPrice * l.qty;
        }
      });
      if (o.status === 'cancelled') {
        r.cancelled += 1;
        return;
      }
      if (o.status !== 'paid') return;
      r.count += 1;
      r.revenue += o.totals.total;
      r.guests += o.guests;
      r.subtotal += o.totals.subtotal;
      r.discount += o.totals.discountAmount;
      r.service += o.totals.serviceAmount;
      (o.payments || []).forEach((p) => {
        const m = r.methods[p.method] || (r.methods[p.method] = { count: 0, amount: 0 });
        m.count += 1;
        m.amount += p.amount;
      });
      const h = new Date(o.closedAt).getHours();
      r.hours[h] = (r.hours[h] || 0) + o.totals.total;
      O.activeLines(o).forEach((l) => {
        const it = r.items[l.name] || (r.items[l.name] = { name: l.name, categoryId: l.categoryId, qty: 0, amount: 0 });
        it.qty += l.qty;
        it.amount += l.unitPrice * l.qty;
        const key = l.categoryId || '_';
        const c = r.cats[key] || (r.cats[key] = { qty: 0, amount: 0 });
        c.qty += l.qty;
        c.amount += l.unitPrice * l.qty;
      });
    });
    return r;
  }

  /** 單一數列橫條圖：同一個顏色、數值寫在旁邊，滑過顯示明細 */
  function bars(rows) {
    if (!rows.length) return '<p class="empty">沒有資料</p>';
    const max = Math.max(0, ...rows.map((x) => x.value));
    return (
      '<div class="bar-list">' +
      rows
        .map(
          (x) =>
            '<div class="bar-row" title="' + esc(x.title || x.label + '：' + money(x.value)) + '">' +
            '<span class="bar-label">' + esc(x.label) + '</span>' +
            '<div class="bar-track"><div class="bar-fill" style="width:' + (max ? ((x.value / max) * 100).toFixed(1) : 0) + '%"></div></div>' +
            '<span class="bar-value">' + money(x.value) + '</span></div>'
        )
        .join('') +
      '</div>'
    );
  }

  function stat(label, value, sub) {
    return '<div class="stat"><div class="stat-label">' + label + '</div><div class="stat-value">' + value + '</div>' +
      (sub ? '<div class="stat-sub">' + sub + '</div>' : '') + '</div>';
  }

  function statusTag(o) {
    const cls = o.status === 'paid' ? 'tag-ok' : 'tag-void';
    const inv = o.einv && o.status === 'paid' && (o.einv.status === 'failed' || o.einv.status === 'pending')
      ? ' <span class="tag tag-void">發票未開</span>'
      : '';
    return '<span class="tag ' + cls + '">' + (STATUS[o.status] || o.status) + '</span>' + inv;
  }

  function render(root) {
    const st = () => POS.store.state;
    const cutoff = () => st().settings.dayCutoffHour;
    const today = () => U.businessDate(Date.now(), cutoff());
    // autoPick：第一次打開時，今天沒有資料就跳到最近有資料的那天
    const ui = { mode: 'day', date: today(), allItems: false, autoPick: true, from: '', to: '' };
    let loadToken = 0;

    function monthRange(offset) {
      const d = U.parseDate(today());
      const first = new Date(d.getFullYear(), d.getMonth() + offset, 1);
      const last = new Date(d.getFullYear(), d.getMonth() + offset + 1, 0);
      return [U.fmtDate(first), offset === 0 ? today() : U.fmtDate(last)];
    }
    [ui.from, ui.to] = monthRange(0);

    function modeSeg() {
      return (
        '<div class="seg" role="group" aria-label="報表種類">' +
        '<button type="button" class="seg-btn' + (ui.mode === 'day' ? ' on' : '') + '" data-action="mode" data-k="day">日結</button>' +
        '<button type="button" class="seg-btn' + (ui.mode === 'range' ? ' on' : '') + '" data-action="mode" data-k="range">區間</button>' +
        '<a class="seg-btn" href="#/shift" style="display:inline-flex;align-items:center;text-decoration:none">交班</a></div>'
      );
    }

    /** 區間報表：本月、上月、最近 7／30 天或自訂起訖 */
    async function drawRange() {
      const my = ++loadToken;
      let orders;
      try {
        orders = await POS.history.getRange(ui.from, ui.to);
      } catch (err) {
        root.innerHTML = '<p class="empty big">讀取結帳紀錄失敗：' + esc(err.message) + '</p>';
        return;
      }
      if (my !== loadToken) return;
      const r = summarize(orders);
      const byDay = {};
      orders.forEach((o) => {
        if (o.status === 'paid') byDay[o.businessDate] = (byDay[o.businessDate] || 0) + o.totals.total;
      });
      const days = [];
      for (let d = ui.from; d <= ui.to && days.length < 370; d = U.addDays(d, 1)) days.push(d);
      const openDays = days.filter((d) => byDay[d]).length;
      const methods = Object.keys(r.methods).map((k) => ({ name: k, count: r.methods[k].count, amount: r.methods[k].amount })).sort((a, b) => b.amount - a.amount);
      const items = Object.keys(r.items).map((k) => r.items[k]).sort((a, b) => b.amount - a.amount);
      const cats = Object.keys(r.cats).map((id) => ({ name: catName(id), qty: r.cats[id].qty, amount: r.cats[id].amount })).sort((a, b) => b.amount - a.amount);
      const presets = [['this', '本月'], ['last', '上月'], ['7', '最近 7 天'], ['30', '最近 30 天']];
      root.innerHTML =
        '<div class="page-head"><h1>報表</h1>' + modeSeg() +
        '<div class="date-nav"><input type="date" class="input input-sm range-from" value="' + ui.from + '" aria-label="開始日期"> ～ ' +
        '<input type="date" class="input input-sm range-to" value="' + ui.to + '" aria-label="結束日期"></div>' +
        '<div class="chip-row">' + presets.map((p) => '<button type="button" class="chip chip-sm" data-action="preset" data-k="' + p[0] + '">' + p[1] + '</button>').join('') + '</div>' +
        '<div class="head-actions">' +
        '<button type="button" class="btn btn-sm" data-action="csv-orders"' + (orders.length ? '' : ' disabled') + '>匯出訂單 CSV</button>' +
        '<button type="button" class="btn btn-sm" data-action="csv-items"' + (r.count ? '' : ' disabled') + '>匯出品項 CSV</button></div></div>' +
        '<p class="muted small">' + ui.from + ' ～ ' + ui.to + '（' + days.length + ' 天，有營業 ' + openDays + ' 天）</p>' +
        (r.count
          ? '<div class="stat-grid">' +
            stat('營業額', money(r.revenue), '含服務費 ' + money(r.service)) +
            stat('日平均', money(openDays ? Math.round(r.revenue / openDays) : 0), '以有營業的天數計算') +
            stat('結帳桌數', r.count + ' 桌', '平均每桌 ' + money(Math.round(r.revenue / r.count))) +
            stat('來客數', r.guests + ' 人', '客單價 ' + money(r.guests ? Math.round(r.revenue / r.guests) : 0)) +
            stat('折扣', money(r.discount), '品項原價合計 ' + money(r.subtotal)) +
            stat('作廢', r.voidQty + ' 項', money(r.voidAmount) + (r.voidOrders ? '・整單作廢 ' + r.voidOrders + ' 筆' : '')) +
            '</div>' +
            '<div class="report-grid">' +
            '<section class="panel pad"><h2>每日營業額</h2>' +
            bars(days.map((d) => ({ label: d.slice(5) + '（' + U.weekday(d) + '）', value: byDay[d] || 0, title: d + '：' + money(byDay[d] || 0) }))) + '</section>' +
            '<section class="panel pad"><h2>付款方式</h2><table class="table"><thead><tr><th>方式</th><th class="num">筆數</th><th class="num">金額</th><th class="num">占比</th></tr></thead><tbody>' +
            methods.map((m) => '<tr><td>' + esc(m.name) + '</td><td class="num">' + m.count + '</td><td class="num">' + money(m.amount) + '</td><td class="num">' + Math.round((m.amount / r.revenue) * 100) + '%</td></tr>').join('') +
            '</tbody></table></section></div>' +
            '<div class="report-grid">' +
            '<section class="panel pad"><h2>熱賣品項（前 20 名，依金額）</h2><div class="table-wrap"><table class="table"><thead><tr><th>#</th><th>品項</th><th class="num">數量</th><th class="num">金額</th></tr></thead><tbody>' +
            items.slice(0, 20).map((it, i) => '<tr><td class="muted">' + (i + 1) + '</td><td>' + esc(it.name) + '</td><td class="num">' + it.qty + '</td><td class="num">' + money(it.amount) + '</td></tr>').join('') +
            '</tbody></table></div></section>' +
            '<section class="panel pad"><h2>分類營業額</h2>' +
            bars(cats.map((c) => ({ label: c.name, value: c.amount, title: c.name + '：' + c.qty + ' 項，' + money(c.amount) }))) + '</section></div>'
          : '<p class="empty big">這段期間沒有結帳紀錄</p>');
    }

    const catName = (id) => {
      const c = st().categories.find((x) => x.id === id);
      return c ? c.name : '（已刪除的分類）';
    };

    function hourRows(r) {
      const hours = Object.keys(r.hours).map(Number);
      if (!hours.length) return [];
      const seq = [];
      for (let i = 0; i < 24; i++) seq.push((cutoff() + i) % 24);
      const idx = hours.map((h) => seq.indexOf(h));
      const rows = [];
      for (let i = Math.min(...idx); i <= Math.max(...idx); i++) {
        const h = seq[i];
        const v = r.hours[h] || 0;
        rows.push({ label: U.pad2(h) + ':00', value: v, title: U.pad2(h) + ':00～' + U.pad2(h) + ':59 結帳：' + money(v) });
      }
      return rows;
    }

    function body(r, orders) {
      const avgGuest = r.guests ? Math.round(r.revenue / r.guests) : 0;
      const avgOrder = r.count ? Math.round(r.revenue / r.count) : 0;
      const methods = Object.keys(r.methods)
        .map((k) => ({ name: k, count: r.methods[k].count, amount: r.methods[k].amount }))
        .sort((a, b) => b.amount - a.amount);
      const cash = methods.filter((m) => U.isCash(m.name)).reduce((n, m) => n + m.amount, 0);
      const items = Object.keys(r.items).map((k) => r.items[k]).sort((a, b) => b.amount - a.amount);
      const shown = ui.allItems ? items : items.slice(0, 15);
      const cats = Object.keys(r.cats)
        .map((id) => ({ name: catName(id), qty: r.cats[id].qty, amount: r.cats[id].amount }))
        .sort((a, b) => b.amount - a.amount);
      const list = orders.slice().sort((a, b) => b.closedAt - a.closedAt);

      return (
        '<div class="stat-grid">' +
        stat('營業額', money(r.revenue), '含服務費 ' + money(r.service)) +
        stat('結帳桌數', r.count + ' 桌', '平均每桌 ' + money(avgOrder)) +
        stat('來客數', r.guests + ' 人', '客單價 ' + money(avgGuest)) +
        stat('折扣', money(r.discount), '品項原價合計 ' + money(r.subtotal)) +
        stat('收銀機應有現金', money(cash), '不含開店零用金') +
        stat('作廢', r.voidQty + ' 項', money(r.voidAmount) + (r.voidOrders ? '・整單作廢 ' + r.voidOrders + ' 筆' : '')) +
        '</div>' +
        '<div class="report-grid">' +
        '<section class="panel pad"><h2>付款方式</h2>' +
        (methods.length
          ? '<table class="table"><thead><tr><th>方式</th><th class="num">筆數</th><th class="num">金額</th><th class="num">占比</th></tr></thead><tbody>' +
            methods
              .map(
                (m) =>
                  '<tr><td>' + esc(m.name) + '</td><td class="num">' + m.count + '</td><td class="num">' + money(m.amount) +
                  '</td><td class="num">' + (r.revenue ? Math.round((m.amount / r.revenue) * 100) : 0) + '%</td></tr>'
              )
              .join('') +
            '</tbody></table>'
          : '<p class="empty">沒有資料</p>') +
        '</section>' +
        '<section class="panel pad"><h2>結帳時段營業額</h2>' + bars(hourRows(r)) + '</section></div>' +
        '<div class="report-grid">' +
        '<section class="panel pad"><div class="panel-head"><h2>熱賣品項（依金額）</h2>' +
        (items.length > 15
          ? '<button type="button" class="btn btn-ghost btn-sm" data-action="all-items">' + (ui.allItems ? '只看前 15 名' : '顯示全部 ' + items.length + ' 項') + '</button>'
          : '') +
        '</div>' +
        (items.length
          ? '<div class="table-wrap"><table class="table"><thead><tr><th>#</th><th>品項</th><th class="num">數量</th><th class="num">金額</th></tr></thead><tbody>' +
            shown
              .map(
                (it, i) =>
                  '<tr><td class="muted">' + (i + 1) + '</td><td>' + esc(it.name) + '<div class="muted small">' + esc(catName(it.categoryId)) + '</div></td>' +
                  '<td class="num">' + it.qty + '</td><td class="num">' + money(it.amount) + '</td></tr>'
              )
              .join('') +
            '</tbody></table></div>'
          : '<p class="empty">沒有資料</p>') +
        '</section>' +
        '<section class="panel pad"><h2>分類營業額</h2>' +
        bars(cats.map((c) => ({ label: c.name, value: c.amount, title: c.name + '：' + c.qty + ' 項，' + money(c.amount) }))) +
        '<p class="muted small" style="margin-top:12px">金額是品項原價（折扣前、不含服務費）。</p></section></div>' +
        '<section class="panel pad"><h2>訂單明細（' + orders.length + ' 筆）</h2><div class="table-wrap"><table class="table"><thead><tr>' +
        '<th>單號</th><th>桌</th><th class="num">人數</th><th>開桌</th><th>結帳</th><th class="num">金額</th><th>付款</th><th>狀態</th><th></th></tr></thead><tbody>' +
        list
          .map(
            (o) =>
              '<tr class="' + (o.status !== 'paid' ? 'is-void' : '') + '"><td>#' + o.no + '</td><td>' + esc(o.tableName) + '</td>' +
              '<td class="num">' + o.guests + '</td><td>' + U.fmtTime(o.openedAt) + '</td><td>' + U.fmtTime(o.closedAt) + '</td>' +
              '<td class="num">' + money(o.totals.total) + '</td>' +
              '<td class="small">' + esc((o.payments || []).map((p) => p.method).join('、') || '—') + '</td>' +
              '<td>' + statusTag(o) + '</td>' +
              '<td class="row-tools"><button type="button" class="link-btn" data-action="detail" data-id="' + esc(o.id) + '">明細</button></td></tr>'
          )
          .join('') +
        '</tbody></table></div></section>'
      );
    }

    async function draw() {
      if (ui.mode === 'range') return drawRange();
      const my = ++loadToken;
      let orders;
      let days;
      try {
        days = await POS.history.listDays();
        if (ui.autoPick) {
          ui.autoPick = false;
          if (days.indexOf(ui.date) < 0 && days.length) ui.date = days[days.length - 1];
        }
        orders = await POS.history.getDay(ui.date);
      } catch (err) {
        root.innerHTML = '<p class="empty big">讀取結帳紀錄失敗：' + esc(err.message) + '</p>';
        return;
      }
      if (my !== loadToken) return; // 使用者已經切到別天了
      const s = st();
      const r = summarize(orders);
      const isToday = ui.date === today();
      root.innerHTML =
        '<div class="page-head"><h1>報表</h1>' + modeSeg() +
        '<div class="date-nav"><button type="button" class="btn btn-sm" data-action="prev" aria-label="前一天">‹</button>' +
        '<input type="date" class="input input-sm date-input" value="' + ui.date + '" aria-label="營業日">' +
        '<button type="button" class="btn btn-sm" data-action="next" aria-label="後一天">›</button>' +
        (isToday ? '' : '<button type="button" class="btn btn-ghost btn-sm" data-action="today">今天</button>') + '</div>' +
        '<div class="head-actions">' +
        '<button type="button" class="btn btn-sm" data-action="csv-orders"' + (orders.length ? '' : ' disabled') + '>匯出訂單 CSV</button>' +
        '<button type="button" class="btn btn-sm" data-action="csv-items"' + (r.count ? '' : ' disabled') + '>匯出品項 CSV</button>' +
        '<button type="button" class="btn btn-sm" data-action="print"' + (r.count ? '' : ' disabled') + '>列印日結</button></div></div>' +
        '<p class="muted small">營業日 ' + ui.date + '（星期' + U.weekday(ui.date) + '）' + (isToday ? '・今天' : '') +
        '。凌晨 ' + s.settings.dayCutoffHour + ' 點前結帳的單算前一天。' +
        (s.settings.demo ? '<b>目前是示範資料。</b>' : '') + '</p>' +
        (orders.length
          ? body(r, orders)
          : '<p class="empty big">這天沒有結帳紀錄</p>' +
            (days.length
              ? '<p class="muted" style="text-align:center">有紀錄的日期：' +
                days.slice(-7).reverse().map((d) => '<button type="button" class="link-btn" data-action="goto" data-d="' + d + '">' + d + '</button>').join('　') +
                '</p>'
              : '')) +
        auditSection();
    }

    /** 操作紀錄（防弊）：這個營業日誰做了什麼 */
    function auditSection() {
      const list = (st().audit || []).filter((a) => a.businessDate === ui.date).slice().reverse();
      if (!list.length) return POS.auth.enabled() ? '<section class="panel pad" style="margin-top:16px"><h2>操作紀錄</h2><p class="empty">這天沒有操作紀錄</p></section>' : '';
      return (
        '<section class="panel pad" style="margin-top:16px"><h2>操作紀錄（' + list.length + ' 筆）</h2>' +
        '<div class="table-wrap"><table class="table"><thead><tr><th>時間</th><th>人員</th><th>動作</th><th>內容</th><th>店長授權</th></tr></thead><tbody>' +
        list
          .map(
            (a) =>
              '<tr' + (/作廢|打折|取消/.test(a.action) ? ' class="audit-warn"' : '') + '><td>' + U.fmtTime(a.at) + '</td><td>' + esc(a.by || '—') + '</td>' +
              '<td>' + esc(a.action) + '</td><td class="small">' + esc(a.detail) + '</td><td>' + esc(a.approvedBy || '') + '</td></tr>'
          )
          .join('') +
        '</tbody></table></div></section>'
      );
    }

    async function showDetail(orderId) {
      const o = (await POS.history.getDay(ui.date)).find((x) => x.id === orderId);
      if (!o) return;
      const t = o.totals;
      const lines = o.lines
        .map((l) => {
          const opt = O.optionText(l);
          return (
            '<div class="line' + (l.status === 'void' ? ' is-void' : '') + '"><div class="l-main"><div class="l-name">' + esc(l.name) + ' × ' + l.qty + '</div>' +
            (opt ? '<div class="l-opt">' + esc(opt) + '</div>' : '') +
            (l.note ? '<div class="l-note">備註：' + esc(l.note) + '</div>' : '') +
            (l.status === 'void' ? '<div class="l-state">作廢' + (l.voidReason ? '：' + esc(l.voidReason) : '') + '</div>' : '') +
            '</div><div class="l-amt">' + money(l.unitPrice * l.qty) + '</div></div>'
          );
        })
        .join('');
      const html =
        '<p class="muted small">單號 #' + o.no + ' · ' + esc(o.tableName) + ' · ' + o.guests + ' 人 · ' + U.fmtDateTime(o.openedAt) + ' 開桌 · ' +
        U.fmtTime(o.closedAt) + (o.status === 'cancelled' ? ' 取消' : ' 結帳') + '</p>' +
        (o.mergedFrom && o.mergedFrom.length
          ? '<p class="muted small">併桌：' + o.mergedFrom.map((m) => esc(m.tableName) + '（#' + m.no + '）').join('、') + '</p>'
          : '') +
        '<div class="lines compact" style="max-height:40vh">' + lines + '</div>' +
        '<div class="totals">' +
        '<div class="sum-row"><span>小計</span><span>' + money(t.subtotal) + '</span></div>' +
        (t.discountAmount ? '<div class="sum-row discount"><span>折扣（' + esc(O.discountLabel(o.discount)) + '）</span><span>−' + money(t.discountAmount) + '</span></div>' : '') +
        (t.serviceAmount ? '<div class="sum-row"><span>服務費</span><span>' + money(t.serviceAmount) + '</span></div>' : '') +
        '<div class="sum-row grand"><span>總計</span><b>' + money(t.total) + '</b></div>' +
        (o.payments || [])
          .map(
            (p) =>
              '<div class="sum-row sub"><span>' + esc(p.method) + '</span><span>' + money(p.amount) +
              (p.received > p.amount ? '（收 ' + money(p.received) + '，找 ' + money(p.received - p.amount) + '）' : '') + '</span></div>'
          )
          .join('') +
        '</div>' +
        (o.status === 'void'
          ? '<p class="note-box">此單已在 ' + U.fmtDateTime(o.voidAt) + ' 作廢' + (o.voidReason ? '，原因：' + esc(o.voidReason) : '') + '</p>'
          : '') +
        (o.einv ? '<p class="inv-state ' + (o.einv.status === 'failed' ? 'bad' : '') + '">' + esc(POS.einv.statusText(o)) + '</p>' : '');
      const actions = [{ label: '關閉', kind: 'ghost' }];
      const inv = o.einv;
      if (inv && inv.status === 'issued' && o.status === 'paid' && POS.einv.needsPaper(inv.buyer)) {
        actions.unshift({ label: '補印證明聯', kind: '', onClick: () => { POS.einv.printProof(o, true); return false; } });
      }
      if (inv && inv.status === 'issued' && o.status === 'void') {
        actions.unshift({ label: '作廢發票', kind: 'danger', onClick: () => { voidInvoiceOnly(o); } });
      }
      if (o.status === 'paid' && (POS.einv.enabled() || inv) && (!inv || inv.status === 'failed' || inv.status === 'pending')) {
        actions.unshift({ label: inv ? '補開發票' : '開發票', kind: 'warn', onClick: () => { issueLater(o); } });
      }
      if (o.status === 'paid') {
        actions.unshift({
          label: '列印收據',
          kind: '',
          onClick: () => {
            POS.print.receipt(o);
            return false;
          },
        });
        actions.unshift({ label: '作廢此單', kind: 'danger', onClick: () => { voidOrder(o); } });
      }
      POS.ui.modal({ title: '訂單明細', body: html, size: 'md', actions });
    }

    /** 報表補開發票（結帳時沒連雲端、或開失敗） */
    async function issueLater(o) {
      const T = POS.einv.TYPES;
      const cur = (o.einv && o.einv.buyer) || { type: 'print' };
      const type = await POS.ui.choose({
        title: '補開發票：單號 #' + o.no + ' ' + money(o.totals.total),
        message: '目前：' + POS.einv.buyerLabel(cur),
        options: [{ label: '取消', value: null, kind: 'ghost' }].concat(
          Object.keys(T).map((k) => ({ label: T[k], value: k, kind: k === cur.type ? 'primary' : '' }))
        ),
      });
      if (!type) return;
      const buyer = type === cur.type && type !== 'print' ? cur : await POS.einv.chooseBuyer(type, cur);
      if (!buyer) return;
      POS.ui.toast('發票開立中…');
      const fresh = (await POS.history.getDay(ui.date)).find((x) => x.id === o.id) || o;
      const r = await POS.einv.issue(fresh, buyer);
      POS.ui.toast(r.message, r.ok ? 'ok' : 'error');
      if (r.ok && POS.einv.needsPaper(fresh.einv.buyer) && (await POS.ui.confirm(r.message + '，要印證明聯嗎？', { okLabel: '列印' }))) {
        POS.einv.printProof(fresh);
      }
      draw();
    }

    async function voidInvoiceOnly(o) {
      const auth = await POS.auth.requireManager('作廢發票');
      if (!auth.ok) return;
      const fresh = (await POS.history.getDay(ui.date)).find((x) => x.id === o.id) || o;
      const r = await POS.einv.voidInvoice(fresh, fresh.voidReason || '作廢');
      POS.ui.toast(r.message, r.ok ? 'ok' : 'error');
      draw();
    }

    async function voidOrder(o) {
      const auth = await POS.auth.requireManager('作廢已結帳的單');
      if (!auth.ok) return;
      const reason = await POS.ui.prompt({
        title: '作廢單號 #' + o.no,
        message: '作廢後這筆 ' + money(o.totals.total) + ' 不再算進營業額（紀錄會保留）。如果已經收款，記得退款給客人。請輸入原因：',
        placeholder: '例如：結錯帳',
        maxlength: 40,
        okLabel: '確定作廢',
        validate: (v) => (v ? '' : '請輸入原因'),
      });
      if (reason == null) return;
      try {
        await POS.store.voidClosedOrder(ui.date, o.id, reason);
      } catch (err) {
        POS.ui.toast('作廢失敗：' + err.message, 'error');
        return;
      }
      POS.auth.log('作廢已結帳的單', o.tableName + '（#' + o.no + '）' + money(o.totals.total) + '｜' + reason, auth.by);
      POS.ui.toast('已作廢單號 #' + o.no, 'ok');
      if (o.einv && o.einv.status === 'issued') {
        const fresh = (await POS.history.getDay(ui.date)).find((x) => x.id === o.id);
        const r = fresh ? await POS.einv.voidInvoice(fresh, reason) : { ok: false, message: '找不到這張單' };
        POS.ui.toast(r.ok ? r.message : r.message + '（之後可以在訂單明細按「作廢發票」）', r.ok ? 'ok' : 'error');
      }
      draw();
    }

    /** 目前畫面（日結或區間）的單與檔名用的標籤 */
    async function currentOrders() {
      if (ui.mode === 'range') return { orders: await POS.history.getRange(ui.from, ui.to), label: ui.from + '_' + ui.to, kind: '區間' };
      return { orders: await POS.history.getDay(ui.date), label: ui.date, kind: '日結' };
    }

    async function exportOrders() {
      const cur = await currentOrders();
      const orders = cur.orders.slice().sort((a, b) => a.closedAt - b.closedAt);
      const rows = [['單號', '營業日', '桌號', '人數', '開桌時間', '結帳時間', '品項小計', '折扣', '服務費', '總計', '付款明細', '找零', '狀態', '作廢原因']];
      orders.forEach((o) =>
        rows.push([
          o.no, o.businessDate, o.tableName, o.guests, U.fmtDateTime(o.openedAt), U.fmtDateTime(o.closedAt),
          o.totals.subtotal, o.totals.discountAmount, o.totals.serviceAmount, o.totals.total,
          (o.payments || []).map((p) => p.method + ' ' + p.amount).join('；'), o.change || 0,
          STATUS[o.status] || o.status, o.voidReason || '',
        ])
      );
      U.download(cur.kind + '-訂單-' + cur.label + '.csv', U.toCSV(rows), 'text/csv;charset=utf-8');
    }

    async function exportItems() {
      const cur = await currentOrders();
      const r = summarize(cur.orders);
      const rows = [['品項', '分類', '數量', '金額（原價）']];
      Object.keys(r.items)
        .map((k) => r.items[k])
        .sort((a, b) => b.amount - a.amount)
        .forEach((it) => rows.push([it.name, catName(it.categoryId), it.qty, it.amount]));
      U.download(cur.kind + '-品項-' + cur.label + '.csv', U.toCSV(rows), 'text/csv;charset=utf-8');
    }

    async function printDaily() {
      const r = summarize(await POS.history.getDay(ui.date));
      const row = (a, b) => '<tr><td>' + a + '</td><td class="num">' + b + '</td></tr>';
      const methods = Object.keys(r.methods).map((k) => ({ name: k, count: r.methods[k].count, amount: r.methods[k].amount }));
      const items = Object.keys(r.items).map((k) => r.items[k]).sort((a, b) => b.qty - a.qty);
      POS.ui.printHTML(
        '<div class="rc"><h1>' + esc(st().settings.storeName) + '</h1>' +
        '<p class="center">日結報表　' + ui.date + '（' + U.weekday(ui.date) + '）</p><hr><table>' +
        row('營業額', U.num(r.revenue)) + row('結帳桌數', r.count) + row('來客數', r.guests) +
        row('客單價', U.num(r.guests ? Math.round(r.revenue / r.guests) : 0)) +
        row('品項小計', U.num(r.subtotal)) + row('折扣', '-' + U.num(r.discount)) + row('服務費', U.num(r.service)) +
        row('作廢品項', r.voidQty + ' 項 / ' + U.num(r.voidAmount)) +
        '</table><hr><h2>付款方式</h2><table>' +
        methods.map((m) => row(esc(m.name) + ' ×' + m.count, U.num(m.amount))).join('') +
        '</table><hr><h2>品項銷量</h2><table>' +
        items.map((i) => row(esc(i.name) + ' ×' + i.qty, U.num(i.amount))).join('') +
        '</table><hr><p class="center rc-sub">列印時間 ' + U.fmtDateTime(Date.now()) + '</p></div>'
      );
    }

    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-action]');
      if (!b || !root.contains(b)) return;
      switch (b.dataset.action) {
        case 'prev': ui.date = U.addDays(ui.date, -1); draw(); break;
        case 'next': ui.date = U.addDays(ui.date, 1); draw(); break;
        case 'today': ui.date = today(); draw(); break;
        case 'goto': ui.date = b.dataset.d; draw(); break;
        case 'all-items': ui.allItems = !ui.allItems; draw(); break;
        case 'detail': showDetail(b.dataset.id); break;
        case 'csv-orders': exportOrders(); break;
        case 'csv-items': exportItems(); break;
        case 'print': printDaily(); break;
        case 'mode': ui.mode = b.dataset.k; draw(); break;
        case 'preset': {
          const k = b.dataset.k;
          if (k === 'this') [ui.from, ui.to] = monthRange(0);
          else if (k === 'last') [ui.from, ui.to] = monthRange(-1);
          else [ui.from, ui.to] = [U.addDays(today(), -(Number(k) - 1)), today()];
          draw();
          break;
        }
        default: break;
      }
    });
    root.addEventListener('change', (e) => {
      const v = e.target.value;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return;
      if (e.target.classList.contains('date-input')) ui.date = v;
      else if (e.target.classList.contains('range-from')) ui.from = v;
      else if (e.target.classList.contains('range-to')) ui.to = v;
      else return;
      if (ui.from > ui.to) [ui.from, ui.to] = [ui.to, ui.from];
      draw();
    });

    draw();
    return { refresh: draw };
  }

  POS.views.reports = { render };
})();
