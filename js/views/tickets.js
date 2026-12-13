/* 出單畫面：廚房／吧台看到要做的品項。
   每一道分開標：做好了按「做好」，端出去按「出餐」（也可以直接按「出餐」）；整張單出完會自動收起來。
   可以開在另一個視窗或螢幕（同一台電腦、同一個瀏覽器），送單後會自動出現並響提示音。 */
(function () {
  'use strict';
  const POS = window.POS;
  const U = POS.util;
  const O = POS.orders;
  const { esc } = U;
  const KEEP_DONE_MS = 60000; // 全部出完的單在原位多留一分鐘，按錯還來得及復原

  function render(root) {
    const ui = { station: 'all', showDone: false };
    let known = new Set(POS.store.state.tickets.map((t) => t.id));
    let lingerTimer = null;

    function btn(action, t, i, label, cls, aria) {
      return (
        '<button type="button" class="tk-btn ' + cls + '" data-action="' + action + '" data-id="' + esc(t.id) + '" data-i="' + i + '"' +
        (aria ? ' aria-label="' + esc(aria) + '"' : '') + '>' + label + '</button>'
      );
    }

    function entryRow(t, e, i) {
      const isOrder = t.type === 'order';
      const st = isOrder ? e.state || 'new' : 'info';
      let stat = '';
      let acts = '';
      if (isOrder) {
        if (st === 'new') {
          acts = btn('ready', t, i, '做好', 'mk', '') + btn('serve', t, i, '出餐', 'go', '');
        } else if (st === 'ready') {
          stat = '✓ 做好 ' + U.fmtTime(e.readyAt) + '，等出餐';
          acts = btn('serve', t, i, '出餐', 'go', '') + btn('undo', t, i, '↩', 'undo', '復原：改回還沒做好');
        } else if (st === 'served') {
          stat = '已出餐 ' + U.fmtTime(e.servedAt);
          acts = btn('undo', t, i, '↩', 'undo', '復原：改回還沒出餐');
        } else if (st === 'void') {
          stat = '已取消';
        }
        if (st !== 'void' && e.voidQty) stat = (stat ? stat + '・' : '') + '<span class="tk-cut">已取消 ' + e.voidQty + '</span>';
      }
      return (
        '<li class="tk-item st-' + st + '"><span class="tk-qty">' + (st === 'void' ? e.voidQty || e.qty : e.qty) + '</span>' +
        '<div class="tk-body"><div class="tk-name">' + esc(e.name) + '</div>' +
        (e.options ? '<div class="tk-opt">' + esc(e.options) + '</div>' : '') +
        (e.note ? '<div class="tk-note">' + esc(e.note) + '</div>' : '') +
        (stat ? '<div class="tk-stat">' + stat + '</div>' : '') +
        '</div>' + (acts ? '<div class="tk-acts">' + acts + '</div>' : '') + '</li>'
      );
    }

    function footer(t) {
      if (t.type !== 'order') {
        return t.status === 'done'
          ? '<button type="button" class="btn btn-ghost btn-sm" data-action="reopen" data-id="' + esc(t.id) + '">復原</button>'
          : '<button type="button" class="btn btn-danger btn-lg" data-action="finish" data-id="' + esc(t.id) + '">知道了</button>';
      }
      const live = t.lines.filter((e) => e.state !== 'void');
      const served = live.filter((e) => e.state === 'served').length;
      if (t.status === 'done') {
        return '<div class="tk-foot done">' + (live.length ? '✓ 全部出完 ' + (t.doneAt ? U.fmtTime(t.doneAt) : '') : '這張單的品項都取消了') + '</div>';
      }
      const left = live.length - served;
      return (
        '<div class="tk-foot"><span>已出 <b>' + served + '</b>／' + live.length + ' 道</span>' +
        (left >= 2
          ? '<button type="button" class="btn btn-primary" data-action="finish" data-id="' + esc(t.id) + '">' +
            (served ? '剩下 ' + left + ' 道全部出餐' : '全部出餐') + '</button>'
          : '') +
        '</div>'
      );
    }

    function card(t) {
      const mins = U.minutesSince(t.createdAt);
      const done = t.status === 'done';
      const level = done ? 'done' : mins >= 20 ? 'late' : mins >= 10 ? 'warn' : 'fresh';
      const isVoid = t.type === 'void';
      return (
        '<article class="ticket lvl-' + level + (isVoid ? ' is-void' : '') + (done ? ' is-done' : '') + '">' +
        '<header><span class="tk-table">' + esc(t.tableName) + '</span><span class="tk-station">' + U.stationName(t.station) + '</span></header>' +
        '<div class="tk-meta">#' + t.orderNo + ' · ' + U.fmtTime(t.createdAt) + ' 送單 · ' +
        (done ? '已完成' : '<span class="' + (level === 'late' ? 'late' : '') + '">' + mins + ' 分鐘前</span>') + '</div>' +
        (isVoid ? '<div class="tk-void">✕ 取消以下品項</div>' : '') +
        '<ul class="tk-lines">' + t.lines.map((e, i) => entryRow(t, e, i)).join('') + '</ul>' +
        footer(t) +
        '</article>'
      );
    }

    function draw() {
      const s = POS.store.state;
      const now = Date.now();
      const match = (t) => ui.station === 'all' || t.station === ui.station;
      const lingering = (t) => t.status === 'done' && t.type === 'order' && now - (t.doneAt || 0) < KEEP_DONE_MS;
      const active = s.tickets.filter((t) => (t.status !== 'done' || lingering(t)) && match(t)).sort((a, b) => a.createdAt - b.createdAt);
      const done = s.tickets
        .filter((t) => t.status === 'done' && !lingering(t) && match(t))
        .sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0))
        .slice(0, 30);
      const count = (k) => s.tickets.filter((t) => t.status !== 'done' && (k === 'all' || t.station === k)).length;
      root.innerHTML =
        '<div class="page-head"><h1>出單</h1><div class="seg" role="group" aria-label="出單區">' +
        [['all', '全部'], ['kitchen', '廚房'], ['bar', '吧台']]
          .map(
            (x) =>
              '<button type="button" class="seg-btn' + (ui.station === x[0] ? ' on' : '') + '" data-action="station" data-k="' + x[0] + '">' +
              x[1] + '<span class="count">' + count(x[0]) + '</span></button>'
          )
          .join('') +
        '</div><label class="switch"><input type="checkbox" data-action="showdone"' + (ui.showDone ? ' checked' : '') + '><span>顯示已完成</span></label></div>' +
        '<p class="muted small">每一道分開標：做好了按「做好」，端出去按「出餐」（不用做好也可以直接按出餐）；按錯點「↩」復原。整張單都出完會自動收起來。' +
        '可以在另一個視窗開這一頁當廚房／吧台螢幕，送單後會自動出現並響提示音（先點一下畫面，瀏覽器才允許播放聲音）。</p>' +
        (active.length ? '<div class="ticket-grid">' + active.map(card).join('') + '</div>' : '<p class="empty big">目前沒有待處理的單</p>') +
        (ui.showDone
          ? '<h2 class="section-title">已完成（最近 30 張）</h2>' +
            (done.length ? '<div class="ticket-grid">' + done.map(card).join('') + '</div>' : '<p class="empty">還沒有完成的單</p>')
          : '');
      // 剛出完的單一分鐘後收起來
      clearTimeout(lingerTimer);
      const next = active.filter(lingering).map((t) => t.doneAt + KEEP_DONE_MS - now);
      if (next.length) {
        lingerTimer = setTimeout(() => {
          if (root.isConnected) draw();
        }, Math.max(500, Math.min.apply(null, next) + 200));
      }
    }

    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-action]');
      if (!b || !root.contains(b)) return;
      const id = b.dataset.id;
      const i = Number(b.dataset.i);
      switch (b.dataset.action) {
        case 'station': ui.station = b.dataset.k; break;
        case 'showdone': ui.showDone = b.checked; break;
        case 'ready': POS.store.commit((s) => O.setEntryState(s, id, i, 'ready')); break;
        case 'serve': POS.store.commit((s) => O.setEntryState(s, id, i, 'served')); break;
        case 'undo': POS.store.commit((s) => O.undoEntry(s, id, i)); break;
        case 'finish': POS.store.commit((s) => O.finishTicket(s, id)); break;
        case 'reopen': POS.store.commit((s) => O.reopenTicket(s, id)); break;
        default: return;
      }
      draw();
    });

    function refresh() {
      const ids = POS.store.state.tickets.map((t) => t.id);
      const fresh = ids.some((id) => !known.has(id));
      known = new Set(ids);
      if (fresh) POS.ui.beep();
      draw();
    }

    draw();
    POS.app.every(30000, draw);
    return {
      refresh,
      leave() {
        clearTimeout(lingerTimer);
      },
    };
  }

  POS.views.tickets = { render };
})();
