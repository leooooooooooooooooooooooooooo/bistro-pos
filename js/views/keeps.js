/* 寄杯卡（大酒鬼卡、小酒鬼卡）與寄酒管理
   - 寄杯卡：賣卡時建立（結帳完成畫面也能直接開卡），每次兌換扣杯數，可以直接加到某一桌並出單到吧台
   - 寄酒：客人沒喝完的酒寄放在店裡，記錄剩多少、放在哪、什麼時候到期，取酒後結案
   - 資料存在目前狀態（state.keeps），會跟著備份檔一起備份 */
(function () {
  'use strict';
  const POS = window.POS;
  const U = POS.util;
  const O = POS.orders;
  const { esc, money } = U;

  const CARD_PRESETS = [
    { itemId: 'it_card_big', label: '大酒鬼卡', cups: 30 },
    { itemId: 'it_card_small', label: '小酒鬼卡', cups: 15 },
  ];
  const BEERS = [
    ['it_asahi_l', '朝日生啤酒（大）'],
    ['it_maitian_l', '麥田精釀生啤酒（大）'],
  ];
  const AMOUNTS = ['約 3/4 瓶', '約 1/2 瓶', '約 1/4 瓶', '不到 1/4 瓶', '未開封'];
  const DAY = 86400000;

  const st = () => POS.store.state;
  const findKeep = (s, id) => (s.keeps || []).find((k) => k.id === id) || null;

  function statusOf(k) {
    if (k.type === 'cups') return k.remaining > 0 ? 'active' : 'done';
    if (k.takenAt) return 'done';
    if (k.expiresAt && k.expiresAt < Date.now()) return 'expired';
    return 'active';
  }

  function field(label, html, full) {
    return '<label class="field' + (full ? ' full' : '') + '"><span>' + label + '</span>' + html + '</label>';
  }

  /** 開寄杯卡；prefill：{ itemId, orderNo }（從結帳完成畫面帶過來） */
  function newCardDialog(prefill) {
    prefill = prefill || {};
    const preset = CARD_PRESETS.find((p) => p.itemId === prefill.itemId) || CARD_PRESETS[0];
    const wrap = document.createElement('div');
    wrap.className = 'form-grid';
    wrap.innerHTML =
      field('卡別', '<select class="input k-type">' +
        CARD_PRESETS.map((p) => '<option value="' + p.itemId + '"' + (p === preset ? ' selected' : '') + '>' + p.label + '（' + p.cups + ' 杯）</option>').join('') +
        '<option value="custom">自訂杯數</option></select>') +
      field('杯數', '<input class="input k-cups" type="number" min="1" max="999" inputmode="numeric" value="' + preset.cups + '">') +
      field('客人姓名', '<input class="input k-name" maxlength="20" placeholder="例如：王先生" autofocus>') +
      field('電話（可不填）', '<input class="input k-phone" type="tel" maxlength="20" inputmode="tel" placeholder="方便查詢">') +
      field('備註', '<input class="input k-note" maxlength="60" placeholder="例如：卡號、喜歡的酒">', true) +
      (prefill.orderNo ? '<p class="muted small full">來自結帳單號 #' + prefill.orderNo + '</p>' : '');
    wrap.querySelector('.k-type').addEventListener('change', (e) => {
      const p = CARD_PRESETS.find((x) => x.itemId === e.target.value);
      if (p) wrap.querySelector('.k-cups').value = p.cups;
    });
    POS.ui.modal({
      title: '開寄杯卡',
      body: wrap,
      size: 'md',
      actions: [
        { label: '取消', kind: 'ghost' },
        {
          label: '建立',
          kind: 'primary',
          onClick: () => {
            const typeVal = wrap.querySelector('.k-type').value;
            const p = CARD_PRESETS.find((x) => x.itemId === typeVal);
            const cups = U.toInt(wrap.querySelector('.k-cups').value, 0);
            const name = wrap.querySelector('.k-name').value.trim();
            if (!name) {
              POS.ui.toast('請輸入客人姓名', 'error');
              return false;
            }
            if (cups < 1 || cups > 999) {
              POS.ui.toast('杯數要在 1～999 之間', 'error');
              return false;
            }
            const now = Date.now();
            const title = p ? p.label : '寄杯卡';
            POS.store.commit((s) => {
              s.keeps.push({
                id: U.uid('kp'), type: 'cups', title, total: cups, remaining: cups,
                customerName: name, phone: wrap.querySelector('.k-phone').value.trim(),
                note: wrap.querySelector('.k-note').value.trim(), createdAt: now, orderNo: prefill.orderNo || null,
                history: [{ at: now, change: cups, note: '開卡' + (prefill.orderNo ? '（單號 #' + prefill.orderNo + '）' : '') }],
              });
            });
            POS.auth.log('開寄杯卡', name + '｜' + title + ' ' + cups + ' 杯' + (prefill.orderNo ? '（單號 #' + prefill.orderNo + '）' : ''));
            POS.ui.toast('已建立 ' + name + ' 的' + title + '（' + cups + ' 杯）', 'ok');
            if (prefill.onDone) prefill.onDone();
            return undefined;
          },
        },
      ],
    });
  }

  function newBottleDialog(onDone) {
    const s = st();
    const names = s.items
      .filter((i) => i.categoryId === 'cat_wine' || i.categoryId === 'cat_spirits')
      .map((i) => i.name);
    const wrap = document.createElement('div');
    wrap.className = 'form-grid';
    wrap.innerHTML =
      field('酒名', '<input class="input b-name" maxlength="40" list="keep-wines" placeholder="例如：麥卡倫 12 年" autofocus>' +
        '<datalist id="keep-wines">' + names.map((n) => '<option value="' + esc(n.replace(/（[杯瓶]）$/, '')) + '">').join('') + '</datalist>') +
      field('剩多少', '<select class="input b-amount">' + AMOUNTS.map((a) => '<option>' + a + '</option>').join('') + '</select>') +
      field('客人姓名', '<input class="input b-cust" maxlength="20" placeholder="例如：林小姐">') +
      field('電話（可不填）', '<input class="input b-phone" type="tel" maxlength="20" inputmode="tel">') +
      field('寄存編號／位置', '<input class="input b-tag" maxlength="20" placeholder="例如：A-03、吧台左櫃">') +
      field('保存天數', '<input class="input b-days" type="number" min="1" max="365" inputmode="numeric" value="90">') +
      field('備註', '<input class="input b-note" maxlength="60">', true);
    POS.ui.modal({
      title: '新增寄酒',
      body: wrap,
      size: 'md',
      actions: [
        { label: '取消', kind: 'ghost' },
        {
          label: '建立',
          kind: 'primary',
          onClick: () => {
            const name = wrap.querySelector('.b-name').value.trim();
            const cust = wrap.querySelector('.b-cust').value.trim();
            const days = U.toInt(wrap.querySelector('.b-days').value, 0);
            if (!name || !cust) {
              POS.ui.toast('請輸入酒名和客人姓名', 'error');
              return false;
            }
            if (days < 1 || days > 365) {
              POS.ui.toast('保存天數要在 1～365 天之間', 'error');
              return false;
            }
            const now = Date.now();
            POS.store.commit((s2) => {
              s2.keeps.push({
                id: U.uid('kp'), type: 'bottle', title: name, amount: wrap.querySelector('.b-amount').value,
                customerName: cust, phone: wrap.querySelector('.b-phone').value.trim(), tag: wrap.querySelector('.b-tag').value.trim(),
                note: wrap.querySelector('.b-note').value.trim(), createdAt: now, expiresAt: now + days * DAY,
                history: [{ at: now, change: 0, note: '寄存（' + wrap.querySelector('.b-amount').value + '）' }],
              });
            });
            POS.auth.log('寄酒', cust + '｜' + name + '｜' + wrap.querySelector('.b-amount').value);
            POS.ui.toast('已登記 ' + cust + ' 寄存的 ' + name, 'ok');
            if (onDone) onDone();
            return undefined;
          },
        },
      ],
    });
  }

  /** 兌換寄杯：扣杯數；選了桌就加到那桌並直接出單到吧台（只送這一筆，不影響那桌其他未送的品項） */
  function redeemDialog(keepId, onDone) {
    const s = st();
    const k = findKeep(s, keepId);
    if (!k || k.remaining < 1) return;
    const tables = U.sortBy(s.tables, 'sort').filter((t) => s.openOrders[t.id]);
    const beers = BEERS.filter((b) => O.getItem(s, b[0]));
    const wrap = document.createElement('div');
    wrap.className = 'form-grid';
    wrap.innerHTML =
      '<p class="full"><b>' + esc(k.customerName) + '</b> 的' + esc(k.title) + '，剩 <b>' + k.remaining + '</b> 杯</p>' +
      field('兌換幾杯', '<input class="input r-qty" type="number" min="1" max="' + k.remaining + '" value="1" inputmode="numeric">') +
      field('啤酒', '<select class="input r-beer">' + beers.map((b) => '<option value="' + b[0] + '">' + esc(b[1]) + '</option>').join('') +
        '<option value="">（只扣杯數，不出單）</option></select>') +
      field('加到哪一桌', '<select class="input r-table"><option value="">（不加到桌，只扣杯數）</option>' +
        tables.map((t) => '<option value="' + esc(t.id) + '">' + esc(t.name) + '</option>').join('') + '</select>', true) +
      '<p class="muted small full">選了桌和啤酒，會在那桌加一筆 0 元的「寄杯兌換」並直接出單到吧台。</p>';
    POS.ui.modal({
      title: '兌換寄杯',
      body: wrap,
      size: 'md',
      actions: [
        { label: '取消', kind: 'ghost' },
        {
          label: '確定兌換',
          kind: 'primary',
          onClick: () => {
            const qty = U.toInt(wrap.querySelector('.r-qty').value, 0);
            const beerId = wrap.querySelector('.r-beer').value;
            const tableId = wrap.querySelector('.r-table').value;
            const cur = findKeep(st(), keepId);
            if (!cur || qty < 1 || qty > cur.remaining) {
              POS.ui.toast('兌換杯數要在 1～' + (cur ? cur.remaining : 0) + ' 之間', 'error');
              return false;
            }
            let sentTo = '';
            const left = cur.remaining - qty;
            POS.store.commit((s2) => {
              const kk = findKeep(s2, keepId);
              const now = Date.now();
              let orderNo = null;
              if (tableId && beerId && s2.openOrders[tableId]) {
                const base = O.getItem(s2, beerId);
                const pseudo = Object.assign({}, base, { price: 0, name: base.name + '（寄杯）' });
                const line = O.addLine(s2, tableId, pseudo, [], qty, '寄杯兌換：' + kk.customerName, now);
                O.sendLines(s2, tableId, [line.id], now);
                orderNo = s2.openOrders[tableId].no;
                sentTo = s2.openOrders[tableId].tableName;
              }
              kk.remaining -= qty;
              kk.history.push({ at: now, change: -qty, note: sentTo ? '兌換（' + sentTo + '，單號 #' + orderNo + '）' : '兌換' });
            });
            POS.auth.log('寄杯兌換', cur.customerName + '｜' + cur.title + ' ×' + qty + (sentTo ? '｜' + sentTo : '') + '｜剩 ' + left + ' 杯');
            POS.ui.toast('已兌換 ' + qty + ' 杯' + (sentTo ? '，已出單到吧台（' + sentTo + '）' : '') + '，剩 ' + left + ' 杯', 'ok');
            if (onDone) onDone();
            return undefined;
          },
        },
      ],
    });
  }

  function historyDialog(keepId) {
    const k = findKeep(st(), keepId);
    if (!k) return;
    const rows = k.history
      .slice()
      .reverse()
      .map(
        (h) =>
          '<tr><td>' + U.fmtDateTime(h.at) + '</td><td class="num">' + (h.change > 0 ? '+' + h.change : h.change || '') + '</td><td>' + esc(h.note || '') + '</td></tr>'
      )
      .join('');
    POS.ui.modal({
      title: esc(k.customerName) + '｜' + esc(k.title),
      body:
        '<p class="muted small">' + (k.phone ? '電話 ' + esc(k.phone) + '　' : '') + '建立於 ' + U.fmtDateTime(k.createdAt) + (k.note ? '　備註：' + esc(k.note) : '') + '</p>' +
        '<div class="table-wrap"><table class="table"><thead><tr><th>時間</th><th class="num">杯數</th><th>說明</th></tr></thead><tbody>' + rows + '</tbody></table></div>',
      size: 'md',
      actions: [{ label: '關閉', kind: 'ghost' }],
    });
  }

  function render(root) {
    const ui = { tab: 'cups', filter: 'active', q: '' };

    function cardHTML(k) {
      const status = statusOf(k);
      if (k.type === 'cups') {
        const pct = k.total ? Math.round((k.remaining / k.total) * 100) : 0;
        return (
          '<article class="keep-card' + (status === 'done' ? ' is-done' : '') + '">' +
          '<header><span class="keep-name">' + esc(k.customerName) + '</span><span class="tag">' + esc(k.title) + '</span></header>' +
          (k.phone ? '<div class="muted small">' + esc(k.phone) + '</div>' : '') +
          '<div class="keep-big">剩 <b>' + k.remaining + '</b> / ' + k.total + ' 杯</div>' +
          '<div class="keep-bar"><div style="width:' + pct + '%"></div></div>' +
          '<div class="muted small">開卡 ' + U.fmtDate(k.createdAt) + (k.note ? '・' + esc(k.note) : '') + '</div>' +
          '<div class="btn-wrap">' +
          (status === 'active' ? '<button type="button" class="btn btn-primary" data-action="redeem" data-id="' + esc(k.id) + '">兌換</button>' : '<span class="tag tag-void">已用完</span>') +
          '<button type="button" class="btn btn-ghost btn-sm" data-action="history" data-id="' + esc(k.id) + '">紀錄</button>' +
          '<button type="button" class="icon-btn danger" data-action="delete" data-id="' + esc(k.id) + '" aria-label="刪除">✕</button></div>' +
          '</article>'
        );
      }
      const daysLeft = Math.ceil((k.expiresAt - Date.now()) / DAY);
      const expiry =
        status === 'done'
          ? '已在 ' + U.fmtDate(k.takenAt) + ' 取酒'
          : status === 'expired'
            ? '<span class="t-over">已過期 ' + -daysLeft + ' 天</span>'
            : daysLeft <= 14
              ? '<span class="t-over">還有 ' + daysLeft + ' 天到期</span>'
              : '到期日 ' + U.fmtDate(k.expiresAt);
      return (
        '<article class="keep-card' + (status === 'done' ? ' is-done' : '') + (status === 'expired' ? ' is-expired' : '') + '">' +
        '<header><span class="keep-name">' + esc(k.customerName) + '</span>' + (k.tag ? '<span class="tag">' + esc(k.tag) + '</span>' : '') + '</header>' +
        (k.phone ? '<div class="muted small">' + esc(k.phone) + '</div>' : '') +
        '<div class="keep-big">' + esc(k.title) + '</div>' +
        '<div>' + esc(k.amount || '') + '</div>' +
        '<div class="muted small">寄存 ' + U.fmtDate(k.createdAt) + '・' + expiry + (k.note ? '・' + esc(k.note) : '') + '</div>' +
        '<div class="btn-wrap">' +
        (status !== 'done'
          ? '<button type="button" class="btn btn-primary" data-action="take" data-id="' + esc(k.id) + '">取酒</button>' +
            '<button type="button" class="btn btn-sm" data-action="extend" data-id="' + esc(k.id) + '">延長 30 天</button>'
          : '<span class="tag tag-ok">已取酒</span>') +
        '<button type="button" class="btn btn-ghost btn-sm" data-action="history" data-id="' + esc(k.id) + '">紀錄</button>' +
        '<button type="button" class="icon-btn danger" data-action="delete" data-id="' + esc(k.id) + '" aria-label="刪除">✕</button></div>' +
        '</article>'
      );
    }

    function draw() {
      const s = st();
      const q = ui.q.trim().toLowerCase();
      const all = (s.keeps || []).filter((k) => k.type === ui.tab);
      const list = all
        .filter((k) => ui.filter === 'all' || (ui.filter === 'active' ? statusOf(k) !== 'done' : statusOf(k) === 'done'))
        .filter((k) => !q || [k.customerName, k.phone, k.title, k.tag, k.note].join(' ').toLowerCase().indexOf(q) >= 0)
        .sort((a, b) => b.createdAt - a.createdAt);
      const activeCups = (s.keeps || []).filter((k) => k.type === 'cups' && k.remaining > 0).reduce((n, k) => n + k.remaining, 0);
      const expiring = (s.keeps || []).filter((k) => k.type === 'bottle' && statusOf(k) !== 'done' && k.expiresAt - Date.now() < 14 * DAY).length;
      root.innerHTML =
        '<div class="page-head"><h1>寄杯・寄酒</h1>' +
        '<div class="seg" role="group" aria-label="種類">' +
        '<button type="button" class="seg-btn' + (ui.tab === 'cups' ? ' on' : '') + '" data-action="tab" data-k="cups">寄杯卡</button>' +
        '<button type="button" class="seg-btn' + (ui.tab === 'bottle' ? ' on' : '') + '" data-action="tab" data-k="bottle">寄酒' + (expiring ? '<span class="count">' + expiring + '</span>' : '') + '</button></div>' +
        '<div class="head-stats"><span>流通中的寄杯 <b>' + activeCups + '</b> 杯</span>' + (expiring ? '<span class="t-over">寄酒快到期或已過期：' + expiring + ' 瓶</span>' : '') + '</div>' +
        '<div class="head-actions"><button type="button" class="btn btn-primary" data-action="new">' + (ui.tab === 'cups' ? '＋ 開寄杯卡' : '＋ 新增寄酒') + '</button></div></div>' +
        '<div class="keep-toolbar"><input class="input keep-search" type="search" placeholder="搜尋姓名、電話、酒名、編號…" value="' + esc(ui.q) + '" aria-label="搜尋">' +
        '<div class="seg" role="group" aria-label="篩選">' +
        [['active', ui.tab === 'cups' ? '還有杯數' : '寄存中'], ['done', ui.tab === 'cups' ? '已用完' : '已取酒'], ['all', '全部']]
          .map((f) => '<button type="button" class="seg-btn' + (ui.filter === f[0] ? ' on' : '') + '" data-action="filter" data-k="' + f[0] + '">' + f[1] + '</button>')
          .join('') +
        '</div></div>' +
        (list.length ? '<div class="keep-grid">' + list.map(cardHTML).join('') + '</div>' : '<p class="empty big">' + (all.length ? '沒有符合的資料' : ui.tab === 'cups' ? '還沒有寄杯卡。賣出大酒鬼卡／小酒鬼卡後，結帳完成畫面可以直接開卡。' : '還沒有寄酒') + '</p>');
      const search = root.querySelector('.keep-search');
      search.addEventListener('input', () => {
        ui.q = search.value;
        const pos = search.selectionStart;
        draw();
        const again = root.querySelector('.keep-search');
        again.focus();
        again.setSelectionRange(pos, pos);
      });
    }

    async function onDelete(id) {
      if (!findKeep(st(), id)) return;
      const auth = await POS.auth.requireManager('刪除寄杯卡／寄酒');
      if (!auth.ok) return;
      const k = findKeep(st(), id);
      if (!k) return;
      const ok = await POS.ui.confirm('刪除 ' + k.customerName + ' 的「' + k.title + '」？' + (k.type === 'cups' && k.remaining > 0 ? '\n還有 ' + k.remaining + ' 杯沒兌換！' : '') + '\n刪除後無法復原。', { danger: true, okLabel: '刪除' });
      if (!ok) return;
      POS.store.commit((s) => {
        s.keeps = s.keeps.filter((x) => x.id !== id);
      });
      POS.auth.log('刪除' + (k.type === 'cups' ? '寄杯卡' : '寄酒'), k.customerName + '｜' + k.title + (k.type === 'cups' ? '｜剩 ' + k.remaining + ' 杯' : ''), auth.by);
      draw();
    }

    async function onTake(id) {
      const k = findKeep(st(), id);
      if (!k) return;
      const ok = await POS.ui.confirm(k.customerName + ' 要取走「' + k.title + '」？', { okLabel: '確定取酒' });
      if (!ok) return;
      POS.store.commit((s) => {
        const kk = findKeep(s, id);
        kk.takenAt = Date.now();
        kk.history.push({ at: kk.takenAt, change: 0, note: '取酒' });
      });
      POS.auth.log('寄酒取酒', k.customerName + '｜' + k.title);
      draw();
    }

    function onExtend(id) {
      POS.store.commit((s) => {
        const kk = findKeep(s, id);
        kk.expiresAt = Math.max(kk.expiresAt, Date.now()) + 30 * DAY;
        kk.history.push({ at: Date.now(), change: 0, note: '延長 30 天，到 ' + U.fmtDate(kk.expiresAt) });
      });
      POS.ui.toast('已延長 30 天', 'ok');
      draw();
    }

    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-action]');
      if (!b || !root.contains(b)) return;
      const id = b.dataset.id;
      switch (b.dataset.action) {
        case 'tab': ui.tab = b.dataset.k; ui.filter = 'active'; draw(); break;
        case 'filter': ui.filter = b.dataset.k; draw(); break;
        case 'new': if (ui.tab === 'cups') newCardDialog({ onDone: draw }); else newBottleDialog(draw); break;
        case 'redeem': redeemDialog(id, draw); break;
        case 'history': historyDialog(id); break;
        case 'delete': onDelete(id); break;
        case 'take': onTake(id); break;
        case 'extend': onExtend(id); break;
        default: break;
      }
    });

    draw();
    return { refresh: draw };
  }

  POS.keeps = { CARD_PRESETS, newCardDialog };
  POS.views.keeps = { render };
})();
