/* 點單畫面：選品項、選項與備註、送單到廚房／吧台、作廢、換桌、併桌、取消開桌 */
(function () {
  'use strict';
  const POS = window.POS;
  const U = POS.util;
  const O = POS.orders;
  const { esc, money } = U;

  /**
   * 選項／備註對話框（加點與修改共用）
   * opts: { title, okLabel, basePrice, groups, selected: [choiceId], qty, note, onSave(options, qty, note) }
   */
  function optionDialog(opts) {
    const s = POS.store.state;
    const groups = opts.groups || [];
    const sel = new Set(opts.selected || []);
    groups.forEach((g) => {
      const hasPick = g.choices.some((c) => sel.has(c.id));
      if (!g.multi && g.defaultChoiceId && !hasPick && g.choices.some((c) => c.id === g.defaultChoiceId)) {
        sel.add(g.defaultChoiceId);
      }
    });
    let qty = opts.qty || 1;
    let note = opts.note || '';
    const wrap = document.createElement('div');

    function unit() {
      let p = opts.basePrice;
      groups.forEach((g) => g.choices.forEach((c) => {
        if (sel.has(c.id)) p += Number(c.price) || 0;
      }));
      return p;
    }

    function draw() {
      const noteEl = wrap.querySelector('.note');
      if (noteEl) note = noteEl.value;
      wrap.innerHTML =
        groups
          .map(
            (g) =>
              '<fieldset class="opt-group"><legend>' + esc(g.name) +
              ' <span class="muted small">' + (g.required ? '必選' : '可不選') + (g.multi ? '・可複選' : '') + '</span></legend>' +
              '<div class="chip-row">' +
              g.choices
                .map(
                  (c) =>
                    '<button type="button" class="chip' + (sel.has(c.id) ? ' on' : '') + '" aria-pressed="' + sel.has(c.id) +
                    '" data-g="' + esc(g.id) + '" data-c="' + esc(c.id) + '">' + esc(c.name) +
                    (c.price ? ' <small>+' + c.price + '</small>' : '') + '</button>'
                )
                .join('') +
              '</div></fieldset>'
          )
          .join('') +
        '<div class="opt-group"><div class="legend">數量</div><div class="stepper">' +
        '<button type="button" class="qty-btn" data-q="-1" aria-label="減少">−</button>' +
        '<span class="qty big">' + qty + '</span>' +
        '<button type="button" class="qty-btn" data-q="1" aria-label="增加">＋</button></div></div>' +
        '<label class="field"><span>備註（會印在廚房／吧台的單上）</span>' +
        '<input class="input note" type="text" maxlength="60" placeholder="例如：不要辣" value="' + esc(note) + '"></label>' +
        '<div class="chip-row" style="margin-top:8px">' +
        (s.settings.quickNotes || [])
          .map((n) => '<button type="button" class="chip chip-sm" data-note="' + esc(n) + '">' + esc(n) + '</button>')
          .join('') +
        '</div>' +
        '<div class="opt-total">單價 <b>' + money(unit()) + '</b>　小計 <b>' + money(unit() * qty) + '</b></div>';
    }

    wrap.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-c]');
      if (chip) {
        const g = groups.find((x) => x.id === chip.dataset.g);
        const cid = chip.dataset.c;
        if (!g) return;
        if (g.multi) {
          if (sel.has(cid)) sel.delete(cid);
          else sel.add(cid);
        } else {
          const was = sel.has(cid);
          g.choices.forEach((c) => sel.delete(c.id));
          if (!was || g.required) sel.add(cid);
        }
        draw();
        return;
      }
      const q = e.target.closest('[data-q]');
      if (q) {
        qty = Math.max(1, Math.min(99, qty + Number(q.dataset.q)));
        draw();
        return;
      }
      const n = e.target.closest('[data-note]');
      if (n) {
        const input = wrap.querySelector('.note');
        const add = n.dataset.note;
        const parts = input.value.split('、').map((x) => x.trim()).filter(Boolean);
        if (parts.indexOf(add) < 0) parts.push(add);
        input.value = parts.join('、');
        note = input.value;
      }
    });

    draw();
    POS.ui.modal({
      title: opts.title,
      body: wrap,
      size: 'md',
      actions: [
        { label: '取消', kind: 'ghost' },
        {
          label: opts.okLabel || '加入點單',
          kind: 'primary',
          onClick: () => {
            const missing = groups.filter((g) => g.required && !g.choices.some((c) => sel.has(c.id)));
            if (missing.length) {
              POS.ui.toast('請選擇：' + missing.map((g) => g.name).join('、'), 'error');
              return false;
            }
            const options = [];
            groups.forEach((g) =>
              g.choices.forEach((c) => {
                if (sel.has(c.id)) options.push(O.optionFrom(g, c));
              })
            );
            opts.onSave(options, qty, wrap.querySelector('.note').value.trim());
            return undefined;
          },
        },
      ],
    });
  }

  function render(root, params) {
    const tableId = params[0];
    const ui = { cat: null, search: '' };
    const st = () => POS.store.state;
    const order = () => st().openOrders[tableId];

    if (!order()) {
      location.hash = '#/tables';
      return null;
    }

    root.innerHTML =
      '<div class="order-layout">' +
      '<section class="menu-pane" aria-label="菜單">' +
      '<div class="menu-toolbar"><a class="btn btn-ghost" href="#/tables">← 桌位</a>' +
      '<input class="input search" type="search" placeholder="搜尋品項…" aria-label="搜尋品項" autocomplete="off">' +
      '<label class="check photo-toggle"><input type="checkbox" class="f-photos"' +
      (st().settings.showPhotos !== false ? ' checked' : '') + '> 照片</label></div>' +
      '<nav class="cat-tabs" aria-label="分類"></nav>' +
      '<div class="item-grid"></div></section>' +
      '<aside class="bill-pane" aria-label="這桌的點單"></aside></div>';
    const catEl = root.querySelector('.cat-tabs');
    const gridEl = root.querySelector('.item-grid');
    const billEl = root.querySelector('.bill-pane');
    const searchEl = root.querySelector('.search');

    function drawCats() {
      const cats = U.sortBy(st().categories, 'sort');
      if (!ui.cat || !cats.some((c) => c.id === ui.cat)) ui.cat = cats.length ? cats[0].id : null;
      catEl.innerHTML = cats
        .map(
          (c) =>
            '<button type="button" class="cat-tab' + (c.id === ui.cat && !ui.search ? ' active' : '') +
            '" data-action="cat" data-id="' + esc(c.id) + '">' + esc(c.name) + '</button>'
        )
        .join('');
    }

    function drawItems() {
      const s = st();
      const o = order();
      const q = ui.search.trim().toLowerCase();
      const catOrder = {};
      U.sortBy(s.categories, 'sort').forEach((c, i) => {
        catOrder[c.id] = i;
      });
      const items = (q ? s.items.filter((i) => i.name.toLowerCase().indexOf(q) >= 0) : s.items.filter((i) => i.categoryId === ui.cat))
        .slice()
        .sort((a, b) => (catOrder[a.categoryId] ?? 999) - (catOrder[b.categoryId] ?? 999) || (a.sort || 0) - (b.sort || 0));
      const counts = {};
      if (o) O.activeLines(o).forEach((l) => {
        counts[l.itemId] = (counts[l.itemId] || 0) + l.qty;
      });
      // 這一頁有照片時，每張卡片一樣高、品名價格靠下；照片在上方淡出到卡片底色，沒照片的卡片維持素色
      const photos = s.settings.showPhotos !== false && items.some((i) => i.photo);
      gridEl.classList.toggle('has-photos', photos);
      root.querySelector('.f-photos').checked = s.settings.showPhotos !== false;
      gridEl.innerHTML = items.length
        ? items
            .map(
              (i) =>
                '<button type="button" class="item-btn' + (i.soldOut ? ' is-soldout' : '') + (photos && i.photo ? ' has-photo' : '') +
                '" data-action="add" data-id="' + esc(i.id) + '"' + (i.soldOut ? ' disabled' : '') + '>' +
                (photos && i.photo ? '<span class="i-photo" aria-hidden="true">' + POS.photos.img(i.photo, '', true) + '</span>' : '') +
                '<span class="i-name">' + esc(i.name) + '</span>' +
                '<span class="i-price">' + money(i.price) + (i.optionGroupIds.length ? '<span class="i-opt">選項</span>' : '') + '</span>' +
                (i.soldOut ? '<span class="i-flag">售完</span>' : counts[i.id] ? '<span class="i-count">' + counts[i.id] + '</span>' : '') +
                '</button>'
            )
            .join('')
        : '<p class="empty">' + (q ? '找不到符合「' + esc(ui.search.trim()) + '」的品項' : '這個分類還沒有品項，可以到「菜單」新增。') + '</p>';
    }

    /** 已送出品項的出餐進度，依出單區分開：廚房製作中／做好待出／已出（套餐、附餐飲料也算進去） */
    function progressTags(l, idx) {
      const list = idx.get(l.id);
      if (!list || !list.length) return '';
      const byStation = {};
      list.forEach((e) => (byStation[e.station] = byStation[e.station] || []).push(e));
      return Object.keys(byStation)
        .sort((a, b) => O.STATIONS.indexOf(a) - O.STATIONS.indexOf(b))
        .map((k) => {
          const p = O.progressOf(byStation[k]);
          let cls = 'ps-new';
          let text = '製作中';
          if (p.served >= p.total) {
            cls = 'ps-served';
            text = '已出 ' + U.fmtTime(p.lastServedAt);
          } else if (p.ready && p.served + p.ready >= p.total) {
            cls = 'ps-ready';
            text = '做好待出';
          } else if (p.served || p.ready) {
            cls = p.ready ? 'ps-ready' : 'ps-part';
            text = '已出 ' + p.served + '/' + p.total + (p.ready ? '・做好 ' + p.ready : '');
          }
          return '<span class="ps ' + cls + '">' + U.stationName(k) + ' ' + text + '</span>';
        })
        .join('');
    }

    function lineRow(l, idx) {
      const opt = O.optionText(l);
      // 客人自己掃碼點的，標一下比較好對單
      const src = l.src === 'qr' ? ' <span class="tag tag-qr">掃碼</span>' : '';
      const meta =
        (opt ? '<div class="l-opt">' + esc(opt) + '</div>' : '') +
        (l.note ? '<div class="l-note">備註：' + esc(l.note) + '</div>' : '');
      if (l.status === 'void') {
        return (
          '<div class="line is-void"><div class="l-main"><div class="l-name">' + esc(l.name) + ' × ' + l.qty + src + '</div>' + meta +
          '<div class="l-state">已作廢' + (l.voidReason ? '：' + esc(l.voidReason) : '') + '</div></div>' +
          '<div class="l-side"><div class="l-amt">' + money(l.unitPrice * l.qty) + '</div><span class="tag tag-void">不計費</span></div></div>'
        );
      }
      if (l.status === 'sent') {
        const tags = l.station === 'none' ? '' : progressTags(l, idx);
        return (
          '<div class="line is-sent"><div class="l-main"><div class="l-name">' + esc(l.name) + ' × ' + l.qty + src + '</div>' + meta +
          '<div class="l-state">' +
          (l.station === 'none'
            ? '✓ ' + U.fmtTime(l.sentAt) + ' 已記錄'
            : tags
              ? U.fmtTime(l.sentAt) + ' 送出 ' + tags
              : '✓ ' + U.fmtTime(l.sentAt) + ' 已送' + Array.from(new Set(O.ticketEntries(l).map((e) => U.stationName(e.station)))).join('、')) +
          '</div></div>' +
          '<div class="l-side"><div class="l-amt">' + money(l.unitPrice * l.qty) + '</div>' +
          '<button type="button" class="link-btn danger" data-action="void" data-id="' + esc(l.id) + '">作廢</button></div></div>'
        );
      }
      return (
        '<div class="line is-pending"><div class="l-main"><div class="l-name">' + esc(l.name) + '</div>' + meta +
        '<div class="l-tools">' +
        '<button type="button" class="qty-btn" data-action="dec" data-id="' + esc(l.id) + '" aria-label="減少">−</button>' +
        '<span class="qty">' + l.qty + '</span>' +
        '<button type="button" class="qty-btn" data-action="inc" data-id="' + esc(l.id) + '" aria-label="增加">＋</button>' +
        '<button type="button" class="link-btn" data-action="edit" data-id="' + esc(l.id) + '">選項／備註</button>' +
        '</div></div>' +
        '<div class="l-side"><div class="l-amt">' + money(l.unitPrice * l.qty) + '</div><span class="tag tag-pending">未送出</span></div></div>'
      );
    }

    function drawBill(scrollToEnd) {
      const o = order();
      if (!o) return;
      const oldLines = billEl.querySelector('.lines');
      const oldScroll = oldLines ? oldLines.scrollTop : 0;
      const pendQty = O.qtyOf(O.pendingLines(o));
      const t = O.calcTotals(o);
      const mins = U.minutesSince(o.openedAt);
      const idx = O.entryIndex(st());
      billEl.innerHTML =
        '<header class="bill-head"><div><div class="bill-table">' + esc(o.tableName) + '</div>' +
        '<div class="muted small">單號 #' + o.no + ' · ' + o.guests + ' 人 · ' + U.fmtTime(o.openedAt) + ' 開桌（' + U.fmtDuration(mins) + '）</div></div>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-action="guests">改人數</button></header>' +
        '<div class="lines">' + (o.lines.length ? o.lines.map((l) => lineRow(l, idx)).join('') : '<p class="empty">點左邊的品項加入點單</p>') + '</div>' +
        '<footer class="bill-foot">' +
        '<div class="sum-row"><span>小計</span><b>' + money(t.subtotal) + '</b></div>' +
        '<button type="button" class="btn btn-primary btn-xl" data-action="send"' + (pendQty ? '' : ' disabled') + '>' +
        (pendQty ? '送出 ' + pendQty + ' 項' : '沒有待送出的品項') + '</button>' +
        '<div class="btn-row">' +
        '<button type="button" class="btn btn-ok" data-action="checkout">結帳</button>' +
        '<button type="button" class="btn" data-action="move">換桌</button>' +
        '<button type="button" class="btn" data-action="merge">併桌</button>' +
        '<button type="button" class="btn btn-ghost" data-action="cancel">取消開桌</button>' +
        '</div></footer>';
      const linesEl = billEl.querySelector('.lines');
      linesEl.scrollTop = scrollToEnd ? linesEl.scrollHeight : oldScroll;
    }

    function drawAll() {
      if (!order()) {
        location.hash = '#/tables';
        return;
      }
      drawCats();
      drawItems();
      drawBill();
    }

    function mutate(fn, scrollToEnd) {
      try {
        POS.store.commit(fn);
      } catch (err) {
        POS.ui.toast(err.message, 'error');
      }
      if (!order()) return;
      drawItems();
      drawBill(scrollToEnd);
    }

    function groupsOf(item) {
      return item ? O.itemGroups(st(), item) : [];
    }

    function onAdd(itemId) {
      const item = O.getItem(st(), itemId);
      if (!item || item.soldOut) return;
      const groups = groupsOf(item);
      if (!groups.length) {
        mutate((s) => O.addLine(s, tableId, item, [], 1, ''), true);
        return;
      }
      optionDialog({
        title: item.name,
        basePrice: item.price,
        groups,
        onSave: (options, qty, note) => mutate((s) => O.addLine(s, tableId, item, options, qty, note), true),
      });
    }

    function onEdit(lineId) {
      const o = order();
      const line = o && o.lines.find((l) => l.id === lineId && l.status === 'pending');
      if (!line) return;
      optionDialog({
        title: '修改：' + line.name,
        okLabel: '儲存',
        basePrice: line.basePrice,
        groups: groupsOf(O.getItem(st(), line.itemId)),
        selected: line.options.map((x) => x.choiceId),
        qty: line.qty,
        note: line.note,
        onSave: (options, qty, note) => mutate((s) => O.updatePendingLine(s, tableId, lineId, options, qty, note)),
      });
    }

    async function onVoid(lineId) {
      const o0 = order();
      if (!o0 || !o0.lines.some((l) => l.id === lineId && l.status === 'sent')) return;
      const auth = await POS.auth.requireManager('作廢已送出的品項');
      if (!auth.ok) return;
      const o = order();
      const line = o && o.lines.find((l) => l.id === lineId && l.status === 'sent');
      if (!line) return;
      // 要通知的出單區（附餐飲料會在吧台）
      const where = line.station === 'none'
        ? '不出單'
        : Array.from(new Set(O.ticketEntries(line).map((e) => U.stationName(e.station)))).join('、');
      const wrap = document.createElement('div');
      wrap.innerHTML =
        '<p><b>' + esc(line.name) + ' × ' + line.qty + '</b>（' + U.fmtTime(line.sentAt) + (line.station === 'none' ? ' 已記錄' : ' 已送' + where) + '）</p>' +
        (line.qty > 1
          ? '<label class="field"><span>作廢數量</span><input class="input vq" type="number" min="1" max="' + line.qty + '" value="' + line.qty + '" inputmode="numeric"></label>'
          : '') +
        '<div class="chip-row" style="margin:12px 0 8px">' +
        ['客人取消', '點錯', '出餐太久', '招待'].map((r) => '<button type="button" class="chip chip-sm" data-reason="' + r + '">' + r + '</button>').join('') +
        '</div><label class="field"><span>原因</span><input class="input vr" type="text" maxlength="40" placeholder="例如：客人取消"></label>' +
        '<p class="muted small">' + (line.station === 'none' ? '' : '作廢後會通知' + where + '（還沒出餐的會從出單上扣掉），') +
        '這筆不計入帳單，報表會留下作廢紀錄。</p>';
      wrap.addEventListener('click', (e) => {
        const c = e.target.closest('[data-reason]');
        if (c) wrap.querySelector('.vr').value = c.dataset.reason;
      });
      POS.ui.modal({
        title: '作廢品項',
        body: wrap,
        actions: [
          { label: '返回', kind: 'ghost' },
          {
            label: '確定作廢',
            kind: 'danger',
            onClick: () => {
              const vqEl = wrap.querySelector('.vq');
              const vq = vqEl ? U.toInt(vqEl.value, 0) : line.qty;
              if (vq < 1 || vq > line.qty) {
                POS.ui.toast('作廢數量要在 1～' + line.qty + ' 之間', 'error');
                return false;
              }
              const reason = wrap.querySelector('.vr').value.trim();
              mutate((s) => O.voidLine(s, tableId, lineId, vq, reason));
              POS.auth.log('作廢品項', o.tableName + '（#' + o.no + '）' + line.name + ' ×' + vq + ' ' + money(line.unitPrice * vq) + (reason ? '｜' + reason : ''), auth.by);
              POS.ui.toast(line.station === 'none' ? '已作廢' : '已作廢，並通知' + where);
              return undefined;
            },
          },
        ],
      });
    }

    function onSend() {
      let counts = null;
      mutate((s) => {
        counts = O.sendPending(s, tableId);
      });
      if (counts && Object.keys(counts).length) {
        POS.ui.toast(
          '已送出：' + Object.keys(counts).map((k) => U.stationName(k) + ' ' + counts[k] + ' 項').join('、'),
          'ok'
        );
      } else if (counts) {
        POS.ui.toast('已記錄（這些品項不需要出單）', 'ok');
      }
    }

    async function onCheckout() {
      const o = order();
      if (!o) return;
      if (!O.activeLines(o).length) {
        POS.ui.toast('這桌還沒有點東西；如果客人要離開，請用「取消開桌」', 'error');
        return;
      }
      const pendQty = O.qtyOf(O.pendingLines(o));
      if (pendQty) {
        const choice = await POS.ui.choose({
          title: '還有未送出的品項',
          message: '有 ' + pendQty + ' 項還沒送出，要怎麼處理？',
          options: [
            { label: '返回', value: null, kind: 'ghost' },
            { label: '刪除未送出的', value: 'drop', kind: 'danger' },
            { label: '送出後結帳', value: 'send', kind: 'primary' },
          ],
        });
        if (choice === 'send') onSend();
        else if (choice === 'drop') mutate((s) => O.dropPending(s, tableId));
        else return;
        if (!order() || !O.activeLines(order()).length) {
          POS.ui.toast('這桌沒有要結帳的品項', 'error');
          return;
        }
      }
      location.hash = '#/checkout/' + encodeURIComponent(tableId);
    }

    function tablePicker(title, filter, onPick) {
      const s = st();
      const list = U.sortBy(s.tables, 'sort').filter(filter);
      if (!list.length) {
        POS.ui.toast('目前沒有可以選的桌位', 'error');
        return;
      }
      const areas = U.sortBy(s.areas, 'sort');
      const groups = areas.map((a) => ({ name: a.name, tables: list.filter((t) => t.areaId === a.id) }));
      groups.push({ name: '未分區', tables: list.filter((t) => !areas.some((a) => a.id === t.areaId)) });
      const wrap = document.createElement('div');
      wrap.innerHTML = groups
        .filter((g) => g.tables.length)
        .map(
          (g) =>
            '<h3 class="picker-area">' + esc(g.name) + '</h3><div class="picker-grid">' +
            g.tables.map((t) => '<button type="button" class="btn picker-btn" data-id="' + esc(t.id) + '">' + esc(t.name) + '</button>').join('') +
            '</div>'
        )
        .join('');
      const m = POS.ui.modal({ title, body: wrap, size: 'md', actions: [{ label: '取消', kind: 'ghost' }] });
      wrap.addEventListener('click', (e) => {
        const b = e.target.closest('[data-id]');
        if (!b) return;
        m.close();
        onPick(b.dataset.id);
      });
    }

    function onMove() {
      tablePicker('換到哪一桌？（只列出空桌）', (t) => !st().openOrders[t.id], (toId) => {
        try {
          POS.store.commit((s) => O.moveTable(s, tableId, toId));
        } catch (err) {
          POS.ui.toast(err.message, 'error');
          return;
        }
        POS.ui.toast('已換到 ' + O.getTable(st(), toId).name, 'ok');
        location.hash = '#/order/' + encodeURIComponent(toId);
      });
    }

    function onMerge() {
      tablePicker('把這桌併到哪一桌？（只列出用餐中）', (t) => t.id !== tableId && !!st().openOrders[t.id], async (toId) => {
        const from = order();
        const to = O.getTable(st(), toId);
        if (!from || !to) return;
        const ok = await POS.ui.confirm(
          '把 ' + from.tableName + ' 的所有品項和 ' + from.guests + ' 位客人併到 ' + to.name + '？\n併桌後 ' + from.tableName + ' 會變成空桌，之後一起結帳。',
          { okLabel: '確定併桌' }
        );
        if (!ok) return;
        try {
          POS.store.commit((s) => O.mergeTable(s, tableId, toId));
        } catch (err) {
          POS.ui.toast(err.message, 'error');
          return;
        }
        POS.ui.toast('已併到 ' + to.name, 'ok');
        location.hash = '#/order/' + encodeURIComponent(toId);
      });
    }

    async function onCancel() {
      const o = order();
      if (!o) return;
      if (O.sentLines(o).length) {
        POS.ui.toast('已經有送出的品項：請先把它們「作廢」，或直接結帳', 'error');
        return;
      }
      const ok = await POS.ui.confirm('取消 ' + o.tableName + ' 的開桌？還沒送出的品項會一起刪除。', {
        danger: true,
        okLabel: '取消開桌',
        cancelLabel: '返回',
      });
      if (!ok) return;
      try {
        await POS.store.cancelOrder(tableId);
      } catch (err) {
        POS.ui.toast('取消失敗：' + err.message, 'error');
        return;
      }
      POS.auth.log('取消開桌', o.tableName + '（#' + o.no + '）');
      location.hash = '#/tables';
    }

    async function onGuests() {
      const o = order();
      if (!o) return;
      const v = await POS.ui.prompt({
        title: '修改人數',
        value: o.guests,
        type: 'number',
        inputmode: 'numeric',
        validate: (x) => (U.toInt(x, 0) >= 1 && U.toInt(x, 0) <= 99 ? '' : '請輸入 1～99'),
      });
      if (v == null) return;
      mutate((s) => {
        if (s.openOrders[tableId]) s.openOrders[tableId].guests = U.toInt(v, 1);
      });
    }

    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-action]');
      if (!b || !root.contains(b)) return;
      const id = b.dataset.id;
      switch (b.dataset.action) {
        case 'cat':
          ui.cat = id;
          ui.search = '';
          searchEl.value = '';
          drawCats();
          drawItems();
          gridEl.scrollTop = 0;
          break;
        case 'add': onAdd(id); break;
        case 'inc': mutate((s) => O.changeQty(s, tableId, id, 1)); break;
        case 'dec': mutate((s) => O.changeQty(s, tableId, id, -1)); break;
        case 'edit': onEdit(id); break;
        case 'void': onVoid(id); break;
        case 'send': onSend(); break;
        case 'checkout': onCheckout(); break;
        case 'move': onMove(); break;
        case 'merge': onMerge(); break;
        case 'cancel': onCancel(); break;
        case 'guests': onGuests(); break;
        default: break;
      }
    });
    searchEl.addEventListener('input', () => {
      ui.search = searchEl.value;
      drawCats();
      drawItems();
    });
    // 品項要不要顯示照片（記在這台裝置的設定）
    root.querySelector('.f-photos').addEventListener('change', (e) => {
      const on = e.target.checked;
      POS.store.commit((s) => {
        s.settings.showPhotos = on;
      });
      drawItems();
    });

    drawAll();
    POS.app.every(60000, () => drawBill());
    return { refresh: drawAll };
  }

  POS.views.order = { render };
})();
