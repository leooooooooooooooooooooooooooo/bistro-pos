/* 桌位總覽：看每桌狀態、開桌 */
(function () {
  'use strict';
  const POS = window.POS;
  const U = POS.util;
  const O = POS.orders;
  const { esc, money } = U;

  function render(root) {
    // 客人掃碼點的單還沒確認的桌子：卡片上提醒店員
    const qrPending = () => {
      const n = {};
      POS.qrlink.list().forEach((r) => {
        if (r.status === 'new') n[r.code] = (n[r.code] || 0) + 1;
      });
      return n;
    };
    let qrSig = '';
    const qrTag = (t, q) => (t.qr && q[t.qr] ? '<span class="t-qr">📱 ' + q[t.qr] + ' 張掃碼待確認</span>' : '');

    function card(s, t, idx, q) {
      const o = s.openOrders[t.id];
      if (!o) {
        return (
          '<button type="button" class="table-card is-free" data-action="open" data-id="' + esc(t.id) + '">' +
          '<span class="t-name">' + esc(t.name) + '</span>' +
          '<span class="t-sub">' + t.seats + ' 人座 · 空桌</span>' + qrTag(t, q) + '</button>'
        );
      }
      const mins = U.minutesSince(o.openedAt);
      const limit = s.settings.diningLimitMinutes;
      const over = limit > 0 && mins >= limit;
      const pending = O.qtyOf(O.pendingLines(o));
      const amount = O.calcTotals(o).subtotal;
      const p = O.orderProgress(o, idx);
      return (
        '<button type="button" class="table-card is-busy' + (over ? ' is-over' : '') + '" data-action="go" data-id="' + esc(t.id) + '">' +
        '<span class="t-name">' + esc(t.name) + '</span>' +
        '<span class="t-sub">' + o.guests + ' 人 · <span class="' + (over ? 't-over' : '') + '">' + U.fmtDuration(mins) + (over ? '（超時）' : '') + '</span></span>' +
        (p.total
          ? '<span class="t-prog">' + (p.served >= p.total ? '✓ 餐都出齊了' : '已出 ' + p.served + '／' + p.total) + '</span>' +
            (p.ready ? '<span class="t-ready">' + p.ready + ' 份做好待出</span>' : '')
          : '') +
        qrTag(t, q) +
        '<span class="t-amt">' + money(amount) + '</span>' +
        (pending ? '<span class="t-badge">' + pending + ' 項未送</span>' : '') +
        '</button>'
      );
    }

    function draw() {
      const s = POS.store.state;
      const q = qrPending();
      qrSig = JSON.stringify(q);
      const set = s.settings;
      const areas = U.sortBy(s.areas, 'sort');
      const tables = U.sortBy(s.tables, 'sort');
      const busy = tables.filter((t) => s.openOrders[t.id]).length;
      const idx = O.entryIndex(s);
      const readyTotal = Object.keys(s.openOrders).reduce((n, id) => n + O.orderProgress(s.openOrders[id], idx).ready, 0);
      const today = U.businessDate(Date.now(), set.dayCutoffHour);
      const todayOrders = POS.history.cachedDay(today);
      const revenue = todayOrders.filter((o) => o.status === 'paid').reduce((n, o) => n + o.totals.total, 0);
      const backupDays = set.lastBackupAt ? Math.floor((Date.now() - set.lastBackupAt) / 86400000) : null;
      const needBackup = !set.demo && todayOrders.length > 0 && (backupDays === null || backupDays >= 7);
      const groups = areas.map((a) => ({ name: a.name, tables: tables.filter((t) => t.areaId === a.id) }));
      const orphan = tables.filter((t) => !areas.some((a) => a.id === t.areaId));
      if (orphan.length) groups.push({ name: '未分區', tables: orphan });

      root.innerHTML =
        (set.demo
          ? '<div class="banner">菜單已經是店裡的真實菜單；桌上的客人和前一天的營業紀錄是<b>示範訂單</b>，可以隨意點點看。' +
            '正式使用前，到「設定」→「資料與備份」按「開始正式營業」清掉示範訂單（菜單和桌位會保留）。桌位是暫定的，記得到「設定」改成店裡實際的桌子。</div>'
          : '') +
        (needBackup
          ? '<div class="banner">' + (backupDays === null ? '還沒有下載過備份。' : '已經 ' + backupDays + ' 天沒有下載備份了。') +
            '資料只存在這台裝置裡，建議打烊後到「設定」按「下載備份檔」。 <a class="link-btn" href="#/settings">去備份</a></div>'
          : '') +
        '<div class="page-head"><h1>桌位</h1><div class="head-stats">' +
        '<span>用餐中 <b>' + busy + '</b> 桌</span>' +
        '<span>空桌 <b>' + (tables.length - busy) + '</b> 桌</span>' +
        (readyTotal ? '<a class="head-ready" href="#/tickets">做好待出 <b>' + readyTotal + '</b> 份</a>' : '') +
        '<span>今日營業額 <b>' + money(revenue) + '</b></span></div></div>' +
        (tables.length
          ? groups
              .filter((g) => g.tables.length)
              .map(
                (g) =>
                  '<h2 class="area-title">' + esc(g.name) + '</h2>' +
                  '<div class="table-grid">' + g.tables.map((t) => card(s, t, idx, q)).join('') + '</div>'
              )
              .join('')
          : '<p class="empty big">還沒有桌位，請到「設定」新增。</p>');
    }

    function openDialog(tableId) {
      const t = O.getTable(POS.store.state, tableId);
      if (!t) return;
      const wrap = document.createElement('div');
      wrap.innerHTML =
        '<p class="muted">' + esc(t.name) + '（' + t.seats + ' 人座），幾位客人？</p>' +
        '<div class="guest-grid">' +
        [1, 2, 3, 4, 5, 6, 7, 8].map((n) => '<button type="button" class="btn guest-btn" data-n="' + n + '">' + n + '</button>').join('') +
        '</div>' +
        '<label class="field"><span>其他人數</span><input class="input other" type="number" min="1" max="99" inputmode="numeric" placeholder="例如 12"></label>';
      const m = POS.ui.modal({
        title: '開桌 ' + t.name,
        body: wrap,
        actions: [
          { label: '取消', kind: 'ghost' },
          {
            label: '開桌',
            kind: 'primary',
            onClick: () => {
              const n = U.toInt(wrap.querySelector('.other').value, 0);
              if (n < 1 || n > 99) {
                POS.ui.toast('請輸入 1～99 位', 'error');
                return false;
              }
              doOpen(tableId, n);
              return undefined;
            },
          },
        ],
      });
      wrap.addEventListener('click', (e) => {
        const b = e.target.closest('.guest-btn');
        if (!b) return;
        m.close();
        doOpen(tableId, Number(b.dataset.n));
      });
    }

    function doOpen(tableId, guests) {
      try {
        POS.store.commit((s) => O.openTable(s, tableId, guests));
      } catch (err) {
        POS.ui.toast(err.message, 'error');
        return;
      }
      location.hash = '#/order/' + encodeURIComponent(tableId);
    }

    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-action]');
      if (!b || !root.contains(b)) return;
      const id = b.dataset.id;
      if (b.dataset.action === 'open') {
        if (POS.store.state.openOrders[id]) location.hash = '#/order/' + encodeURIComponent(id);
        else openDialog(id);
      } else if (b.dataset.action === 'go') {
        location.hash = '#/order/' + encodeURIComponent(id);
      }
    });

    draw();
    POS.app.every(30000, draw);
    // 掃碼的單有變（新進來、接了）才重畫
    const off = POS.qrlink.on(() => {
      if (JSON.stringify(qrPending()) !== qrSig && !POS.ui.isModalOpen()) draw();
    });
    return { refresh: draw, leave: off };
  }

  POS.views.tables = { render };
})();
