/* 出單畫面：廚房／吧台看到要做的品項，做好按「完成出餐」。
   可以開在另一個視窗或螢幕（同一台電腦、同一個瀏覽器），送單後會自動出現並響提示音。 */
(function () {
  'use strict';
  const POS = window.POS;
  const U = POS.util;
  const { esc } = U;

  function render(root) {
    const ui = { station: 'all', showDone: false };
    let known = new Set(POS.store.state.tickets.map((t) => t.id));

    function card(t) {
      const mins = U.minutesSince(t.createdAt);
      const done = t.status === 'done';
      const level = done ? 'done' : mins >= 20 ? 'late' : mins >= 10 ? 'warn' : 'fresh';
      const isVoid = t.type === 'void';
      return (
        '<article class="ticket lvl-' + level + (isVoid ? ' is-void' : '') + (done ? ' is-done' : '') + '">' +
        '<header><span class="tk-table">' + esc(t.tableName) + '</span><span class="tk-station">' + U.stationName(t.station) + '</span></header>' +
        '<div class="tk-meta">#' + t.orderNo + ' · ' + U.fmtTime(t.createdAt) + ' · ' +
        (done ? '已完成' : '<span class="' + (level === 'late' ? 'late' : '') + '">' + mins + ' 分鐘前</span>') + '</div>' +
        (isVoid ? '<div class="tk-void">✕ 取消以下品項</div>' : '') +
        '<ul class="tk-lines">' +
        t.lines
          .map(
            (l) =>
              '<li><span class="tk-qty">' + l.qty + '</span><div><div class="tk-name">' + esc(l.name) + '</div>' +
              (l.options ? '<div class="tk-opt">' + esc(l.options) + '</div>' : '') +
              (l.note ? '<div class="tk-note">' + esc(l.note) + '</div>' : '') +
              '</div></li>'
          )
          .join('') +
        '</ul>' +
        (done
          ? '<button type="button" class="btn btn-ghost btn-sm" data-action="undo" data-id="' + esc(t.id) + '">復原</button>'
          : '<button type="button" class="btn ' + (isVoid ? 'btn-danger' : 'btn-primary') + ' btn-lg" data-action="done" data-id="' + esc(t.id) + '">' +
            (isVoid ? '知道了' : '完成出餐') + '</button>') +
        '</article>'
      );
    }

    function draw() {
      const s = POS.store.state;
      const match = (t) => ui.station === 'all' || t.station === ui.station;
      const active = s.tickets.filter((t) => t.status !== 'done' && match(t)).sort((a, b) => a.createdAt - b.createdAt);
      const done = s.tickets
        .filter((t) => t.status === 'done' && match(t))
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
        '<p class="muted small">小技巧：在另一個視窗或另一台螢幕開這一頁當廚房／吧台螢幕，點單送出後會自動出現並響提示音（先在這頁點一下畫面，瀏覽器才允許播放聲音）。</p>' +
        (active.length ? '<div class="ticket-grid">' + active.map(card).join('') + '</div>' : '<p class="empty big">目前沒有待處理的單</p>') +
        (ui.showDone
          ? '<h2 class="section-title">已完成（最近 30 張）</h2>' +
            (done.length ? '<div class="ticket-grid">' + done.map(card).join('') + '</div>' : '<p class="empty">還沒有完成的單</p>')
          : '');
    }

    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-action]');
      if (!b || !root.contains(b)) return;
      const id = b.dataset.id;
      if (b.dataset.action === 'station') {
        ui.station = b.dataset.k;
      } else if (b.dataset.action === 'showdone') {
        ui.showDone = b.checked;
      } else if (b.dataset.action === 'done' || b.dataset.action === 'undo') {
        const finish = b.dataset.action === 'done';
        POS.store.commit((s) => {
          const t = s.tickets.find((x) => x.id === id);
          if (!t) return;
          t.status = finish ? 'done' : 'new';
          t.doneAt = finish ? Date.now() : null;
        });
      } else {
        return;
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
    return { refresh };
  }

  POS.views.tickets = { render };
})();
