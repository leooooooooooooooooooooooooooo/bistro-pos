/* 結帳畫面：折扣、服務費、多種付款（可分開付）、找零、均分、列印帳單與收據 */
(function () {
  'use strict';
  const POS = window.POS;
  const U = POS.util;
  const O = POS.orders;
  const { esc, money } = U;
  const PRESET_RATES = [95, 90, 85, 80];

  /** 折數輸入：9 → 90、8.5 → 85、85 → 85（實付百分比） */
  function parseRate(v) {
    const n = parseFloat(String(v).replace(/折/g, ''));
    if (!Number.isFinite(n) || n <= 0) return 0;
    const rate = Math.round(n < 10 ? n * 10 : n);
    return rate >= 1 && rate <= 99 ? rate : 0;
  }

  /** 快速現金：剛好、湊整百、湊整五百、湊整千 */
  function quickAmounts(remain) {
    if (remain <= 0) return [];
    const out = [remain];
    [100, 500, 1000].forEach((step) => {
      const v = Math.ceil(remain / step) * step;
      if (v > remain && out.indexOf(v) < 0) out.push(v);
    });
    if (out[out.length - 1] < 2000) out.push(2000);
    return out.slice(0, 4);
  }

  function render(root, params) {
    const tableId = params[0];
    const st = () => POS.store.state;
    const order = () => st().openOrders[tableId];
    const first = order();
    if (!first) {
      location.hash = '#/tables';
      return null;
    }
    if (O.pendingLines(first).length) {
      location.hash = '#/order/' + encodeURIComponent(tableId);
      return null;
    }

    const ui = {
      discount: { type: 'none', value: 0 },
      service: !!st().settings.serviceChargeDefault,
      payments: [],
      method: st().settings.paymentMethods[0],
      entry: '',
      split: 0,
      buyer: { type: 'print' }, // 電子發票：紙本、手機條碼、統編、捐贈
    };
    const totals = () =>
      O.calcTotals(order(), {
        discount: ui.discount,
        serviceCharge: ui.service,
        serviceRate: st().settings.serviceChargeRate,
      });
    const paidSum = () => ui.payments.reduce((n, p) => n + p.amount, 0);
    const isCustom = () =>
      ui.discount.type === 'amount' || (ui.discount.type === 'rate' && PRESET_RATES.indexOf(ui.discount.value) < 0);

    function discChip(type, value, label) {
      const on = ui.discount.type === type && (type === 'none' || ui.discount.value === value);
      return (
        '<button type="button" class="chip' + (on ? ' on' : '') + '" data-action="disc" data-type="' + type + '" data-v="' + value + '">' +
        label + '</button>'
      );
    }

    function lineRow(l) {
      const opt = O.optionText(l);
      return (
        '<div class="line"><div class="l-main"><div class="l-name">' + esc(l.name) + ' × ' + l.qty + '</div>' +
        (opt ? '<div class="l-opt">' + esc(opt) + '</div>' : '') + '</div>' +
        '<div class="l-amt">' + money(l.unitPrice * l.qty) + '</div></div>'
      );
    }

    function draw() {
      const o = order();
      if (!o) {
        location.hash = '#/tables';
        return;
      }
      if (O.pendingLines(o).length) {
        POS.ui.toast('這桌有新加點還沒送出，請先處理', 'error');
        location.hash = '#/order/' + encodeURIComponent(tableId);
        return;
      }
      const set = st().settings;
      if (set.paymentMethods.indexOf(ui.method) < 0) ui.method = set.paymentMethods[0];
      const t = totals();
      const remain = t.total - paidSum();
      const change = ui.payments.reduce((n, p) => n + Math.max(0, p.received - p.amount), 0);
      const voids = o.lines.filter((l) => l.status === 'void');
      let dueLabel = '尚需收款';
      let dueCls = '';
      if (remain === 0) {
        dueLabel = '款項已收齊';
        dueCls = ' is-done';
      } else if (remain < 0) {
        dueLabel = '收款超過應收 ' + money(-remain) + '，請刪除一筆付款';
        dueCls = ' is-over';
      }
      let splitNote = '';
      if (ui.split > 1) {
        const per = Math.floor(t.total / ui.split);
        const extra = t.total - per * ui.split;
        splitNote =
          ui.split + ' 人均分：每人 ' + money(per) +
          (extra ? '（其中 ' + extra + ' 人付 ' + money(per + 1) + '）' : '') +
          '。每收一筆，下一筆金額會自動帶入。';
      }
      const entryAmt = ui.entry ? Number(ui.entry) : Math.max(remain, 0);

      root.innerHTML =
        '<div class="checkout-layout">' +
        '<section class="panel bill-detail" aria-label="帳單明細">' +
        '<header class="bill-head"><div><div class="bill-table">' + esc(o.tableName) + ' 結帳</div>' +
        '<div class="muted small">單號 #' + o.no + ' · ' + o.guests + ' 人 · ' + U.fmtTime(o.openedAt) + ' 開桌（' +
        U.fmtDuration(U.minutesSince(o.openedAt)) + '）</div></div>' +
        '<a class="btn btn-ghost btn-sm" href="#/order/' + encodeURIComponent(tableId) + '">← 回點單</a></header>' +
        '<div class="lines compact">' + O.activeLines(o).map(lineRow).join('') +
        (voids.length ? '<p class="muted small" style="padding:8px 16px">另有 ' + O.qtyOf(voids) + ' 項已作廢，不計費</p>' : '') +
        '</div>' +
        '<div class="totals">' +
        '<div class="sum-row"><span>小計</span><span>' + money(t.subtotal) + '</span></div>' +
        '<div class="disc-row"><span>折扣</span><div class="chip-row">' +
        discChip('none', 0, '不打折') +
        PRESET_RATES.map((r) => discChip('rate', r, O.rateLabel(r))).join('') +
        '<button type="button" class="chip' + (isCustom() ? ' on' : '') + '" data-action="disc-custom">' +
        (isCustom() ? esc(O.discountLabel(ui.discount)) + '（改）' : '自訂…') + '</button></div></div>' +
        (t.discountAmount
          ? '<div class="sum-row discount"><span>折扣（' + esc(O.discountLabel(ui.discount)) + '）</span><span>−' + money(t.discountAmount) + '</span></div>'
          : '') +
        '<div class="sum-row"><label class="switch"><input type="checkbox" data-action="service"' + (ui.service ? ' checked' : '') + '>' +
        '<span>服務費 ' + set.serviceChargeRate + '%' +
        (t.noServiceAmount ? ' <small class="muted">（' + money(t.noServiceAmount) + ' 的禮盒、寄杯卷等不收）</small>' : '') +
        '</span></label><span>' + money(t.serviceAmount) + '</span></div>' +
        '<div class="sum-row grand"><span>應收</span><b>' + money(t.total) + '</b></div>' +
        '</div></section>' +
        '<section class="panel pay-panel" aria-label="收款">' +
        '<div class="due' + dueCls + '"><div class="due-label">' + dueLabel + '</div>' +
        '<div class="due-amt">' + money(Math.max(remain, 0)) + '</div>' +
        (change > 0 ? '<div class="change">找零 <b>' + money(change) + '</b></div>' : '') + '</div>' +
        invRow() +
        (remain === 0 ? '<button type="button" class="btn btn-ok btn-xl" data-action="finish">完成結帳</button>' : '') +
        (remain > 0 ? payInputs(set, remain, entryAmt) : '') +
        payList() +
        '<div class="split-row"><span>均分</span>' +
        [2, 3, 4, 5, 6]
          .map((n) => '<button type="button" class="chip chip-sm' + (ui.split === n ? ' on' : '') + '" data-action="split" data-n="' + n + '">' + n + ' 人</button>')
          .join('') +
        (splitNote ? '<div class="split-note small">' + splitNote + '</div>' : '') + '</div>' +
        '<button type="button" class="btn btn-ghost" data-action="print-bill">列印帳單（給客人確認）</button>' +
        '</section></div>';
    }

    /** 電子發票方式（設定裡開啟後才顯示） */
    function invRow() {
      if (!POS.einv.enabled()) return '';
      const T = POS.einv.TYPES;
      return (
        '<div class="inv-row" role="group" aria-label="發票"><span class="inv-label">發票</span>' +
        Object.keys(T)
          .map((k) => '<button type="button" class="chip chip-sm' + (ui.buyer.type === k ? ' on' : '') + '" data-action="inv" data-t="' + k + '">' + T[k] + '</button>')
          .join('') +
        '<span class="inv-who">' + esc(POS.einv.buyerLabel(ui.buyer)) +
        (POS.qrlink.connected ? '' : '　<b>（還沒連雲端：結帳後再到報表補開）</b>') + '</span></div>'
      );
    }

    async function pickBuyer(type) {
      const b = await POS.einv.chooseBuyer(type, ui.buyer);
      if (b) ui.buyer = b;
      draw();
    }

    /** 付款方式、金額、快速現金、數字鍵盤（還有尚未收的金額時才顯示） */
    function payInputs(set, remain, entryAmt) {
      return (
        '<div class="chip-row" role="group" aria-label="付款方式">' +
        set.paymentMethods
          .map((m) => '<button type="button" class="chip' + (m === ui.method ? ' on' : '') + '" data-action="method" data-m="' + esc(m) + '">' + esc(m) + '</button>')
          .join('') +
        '</div>' +
        '<div class="entry"><span class="entry-label">' + esc(ui.method) + '收款</span><span class="entry-amt">' +
        (ui.entry ? money(Number(ui.entry)) : '<span class="muted">' + (remain > 0 ? money(remain) : '—') + '</span>') +
        '</span></div>' +
        '<div class="quick-row">' +
        quickAmounts(remain)
          .map((v, i) => '<button type="button" class="btn btn-sm" data-action="quick" data-v="' + v + '">' + (i === 0 ? '剛好 ' : '') + U.num(v) + '</button>')
          .join('') +
        '</div>' +
        '<div class="keypad">' +
        ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', '⌫']
          .map((k) => '<button type="button" class="key" data-action="key" data-k="' + k + '"' + (k === '⌫' ? ' aria-label="刪除一位"' : '') + '>' + k + '</button>')
          .join('') +
        '</div>' +
        '<button type="button" class="btn btn-primary btn-lg" data-action="add-pay">收款 ' + money(entryAmt) + '</button>'
      );
    }

    /** 已收款項（可刪除重收） */
    function payList() {
      if (!ui.payments.length) return '';
      return (
        '<ul class="pay-list">' +
        ui.payments
          .map(
            (p, i) =>
              '<li><span>' + esc(p.method) + '</span><span class="amt">' + money(p.amount) +
              (p.received > p.amount ? ' <small class="muted">（收 ' + money(p.received) + '）</small>' : '') +
              '</span><button type="button" class="link-btn danger" data-action="del-pay" data-i="' + i + '">刪除</button></li>'
          )
          .join('') +
        '</ul>'
      );
    }

    function addPayment() {
      const t = totals();
      const remain = t.total - paidSum();
      if (remain <= 0) return;
      let amt = ui.entry ? U.toInt(ui.entry, 0) : remain;
      if (amt <= 0) return;
      if (U.isCash(ui.method)) {
        ui.payments.push({ method: ui.method, amount: Math.min(amt, remain), received: amt });
      } else {
        if (amt > remain) {
          POS.ui.toast(ui.method + '不能超過尚需收款，已改成 ' + money(remain));
          amt = remain;
        }
        ui.payments.push({ method: ui.method, amount: amt, received: amt });
      }
      const left = remain - Math.min(amt, remain);
      ui.entry = ui.split > 1 && left > 0 ? String(Math.min(Math.ceil(t.total / ui.split), left)) : '';
      draw();
    }

    async function customDiscount() {
      const auth = await POS.auth.requireManager('打折');
      if (!auth.ok) return;
      ui.discountBy = auth.by;
      const kind = await POS.ui.choose({
        title: '自訂折扣',
        options: [
          { label: '取消', value: null, kind: 'ghost' },
          { label: '折抵金額', value: 'amount', kind: '' },
          { label: '打折（輸入折數）', value: 'rate', kind: 'primary' },
        ],
      });
      if (kind === 'rate') {
        const v = await POS.ui.prompt({
          title: '輸入折數',
          message: '例如：9 = 9折、85 = 85折、7.5 = 75折',
          inputmode: 'decimal',
          validate: (x) => (parseRate(x) ? '' : '請輸入 1～99 之間的折數'),
        });
        if (v == null) return;
        ui.discount = { type: 'rate', value: parseRate(v) };
      } else if (kind === 'amount') {
        const v = await POS.ui.prompt({
          title: '折抵金額',
          message: '要折抵多少元？',
          type: 'number',
          inputmode: 'numeric',
          validate: (x) => (U.toInt(x, 0) > 0 ? '' : '請輸入大於 0 的金額'),
        });
        if (v == null) return;
        ui.discount = { type: 'amount', value: U.toInt(v, 0) };
      } else {
        return;
      }
      draw();
    }

    let finishing = false;
    async function finish() {
      if (finishing || totals().total !== paidSum()) return;
      finishing = true;
      let closed;
      try {
        closed = await POS.store.finalizeOrder(tableId, {
          discount: ui.discount,
          serviceCharge: ui.service,
          payments: ui.payments,
        });
      } catch (err) {
        finishing = false;
        POS.ui.toast('結帳失敗：' + err.message, 'error');
        return;
      }
      POS.auth.log(
        '結帳',
        closed.tableName + '（#' + closed.no + '）' + money(closed.totals.total) + '｜' +
          closed.payments.map((p) => p.method + ' ' + money(p.amount)).join('、')
      );
      if (closed.totals.discountAmount) {
        POS.auth.log(
          '打折',
          closed.tableName + '（#' + closed.no + '）' + O.discountLabel(closed.discount) + ' −' + money(closed.totals.discountAmount),
          ui.discountBy
        );
      }
      // 電子發票：結帳完成後馬上開（失敗的話紀錄留著，到報表補開）
      let inv = null;
      if (POS.einv.enabled()) {
        POS.ui.toast('發票開立中…');
        inv = await POS.einv.issue(closed, ui.buyer);
      }
      // 這張單有賣寄杯卡（大酒鬼卡、小酒鬼卡）：提醒順便開卡
      const presets = (POS.keeps && POS.keeps.CARD_PRESETS) || [];
      const cardLines = closed.lines.filter((l) => l.status !== 'void' && presets.some((p) => p.itemId === l.itemId));
      const cardCount = O.qtyOf(cardLines);
      const actions = [
        {
          label: '列印收據',
          kind: 'ghost',
          onClick: () => {
            POS.print.receipt(closed);
            return false;
          },
        },
        { label: '回桌位', kind: 'primary' },
      ];
      if (inv && inv.ok && POS.einv.needsPaper(closed.einv.buyer)) {
        actions.unshift({
          label: '印發票證明聯',
          kind: '',
          onClick: () => {
            POS.einv.printProof(closed);
            return false;
          },
        });
      } else if (inv && !inv.ok) {
        actions.unshift({
          label: '重開發票',
          kind: 'warn',
          onClick: (m) => {
            const box = m.body.querySelector('.inv-state');
            if (box) box.textContent = '發票開立中…';
            POS.einv.issue(closed).then((r) => {
              if (box) {
                box.className = 'inv-state ' + (r.ok ? 'ok' : 'bad');
                box.textContent = r.message;
              }
              POS.ui.toast(r.message, r.ok ? 'ok' : 'error');
              if (r.ok && POS.einv.needsPaper(closed.einv.buyer)) POS.einv.printProof(closed);
            });
            return false;
          },
        });
      }
      if (cardCount) {
        actions.splice(1, 0, {
          label: '開寄杯卡',
          kind: '',
          onClick: () => {
            POS.keeps.newCardDialog({ itemId: cardLines[0].itemId, orderNo: closed.no });
            return false;
          },
        });
      }
      POS.ui.modal({
        title: '結帳完成',
        persistent: true,
        body:
          '<div class="done-box"><div class="done-amt">' + money(closed.totals.total) + '</div>' +
          (closed.change ? '<div class="done-change">找零 <b>' + money(closed.change) + '</b></div>' : '') +
          '<p class="muted">單號 #' + closed.no + ' · ' + esc(closed.tableName) + ' 已清桌</p>' +
          (inv ? '<p class="inv-state ' + (inv.ok ? 'ok' : 'bad') + '">' + esc(inv.message) + '<br><small class="muted">' + esc(POS.einv.buyerLabel(closed.einv.buyer)) + '</small></p>' : '') +
          (cardCount ? '<p class="note-box">這張單有 ' + cardCount + ' 張寄杯卡，按「開寄杯卡」登記客人（每張卡按一次）。</p>' : '') +
          '</div>',
        actions,
        onClose: () => {
          location.hash = '#/tables';
        },
      });
    }

    function pressKey(k) {
      if (k === '⌫') ui.entry = ui.entry.slice(0, -1);
      else {
        const next = (ui.entry + k).replace(/^0+/, '');
        if (next.length <= 7) ui.entry = next;
      }
      draw();
    }

    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-action]');
      if (!b || !root.contains(b)) return;
      switch (b.dataset.action) {
        case 'disc':
          if (b.dataset.type === 'none') {
            ui.discount = { type: 'none', value: 0 };
            draw();
          } else {
            const rate = Number(b.dataset.v);
            POS.auth.requireManager('打折').then((auth) => {
              if (!auth.ok) return;
              ui.discountBy = auth.by;
              ui.discount = { type: 'rate', value: rate };
              draw();
            });
          }
          break;
        case 'disc-custom': customDiscount(); break;
        case 'service': ui.service = b.checked; draw(); break;
        case 'method': ui.method = b.dataset.m; draw(); break;
        case 'quick': ui.entry = b.dataset.v; draw(); break;
        case 'key': pressKey(b.dataset.k); break;
        case 'add-pay': addPayment(); break;
        case 'del-pay': ui.payments.splice(Number(b.dataset.i), 1); draw(); break;
        case 'split': {
          const n = Number(b.dataset.n);
          ui.split = ui.split === n ? 0 : n;
          const t = totals();
          const remain = t.total - paidSum();
          ui.entry = ui.split && remain > 0 ? String(Math.min(Math.ceil(t.total / ui.split), remain)) : '';
          draw();
          break;
        }
        case 'finish': finish(); break;
        case 'inv': pickBuyer(b.dataset.t); break;
        case 'print-bill': POS.print.bill(order(), totals(), ui.discount); break;
        default: break;
      }
    });

    // 實體鍵盤也能輸入金額：數字、Backspace、Enter（收款）
    function onKey(e) {
      if (POS.ui.isModalOpen()) return;
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (/^[0-9]$/.test(e.key)) pressKey(e.key);
      else if (e.key === 'Backspace') {
        e.preventDefault();
        pressKey('⌫');
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const left = totals().total - paidSum();
        if (left > 0) addPayment();
        else if (left === 0) finish();
      }
    }
    document.addEventListener('keydown', onKey);

    draw();
    return {
      refresh: draw,
      leave: () => document.removeEventListener('keydown', onKey),
    };
  }

  POS.views.checkout = { render };
})();
