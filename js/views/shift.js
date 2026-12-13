/* 交班對帳：開班登記零用金 → 營業中登記支出／存入 → 交班時點鈔，算出應有現金與短溢
   - 現金收入 = 這個班別期間結帳完成（未作廢）的單裡，現金實收（已扣找零）的合計
   - 支出要店長授權（有設定員工時）；開班、交班、收支都會記在操作紀錄
   - 資料存在目前狀態（state.shifts），保留最近 200 班 */
(function () {
  'use strict';
  const POS = window.POS;
  const U = POS.util;
  const { esc, money } = U;
  const DENOMS = [1000, 500, 200, 100, 50, 10, 5, 1];
  const st = () => POS.store.state;
  const openShift = () => (st().shifts || []).find((x) => !x.closedAt) || null;
  const operatorName = () => (POS.auth.current() ? POS.auth.current().name : '');

  /** 這個班別期間的現金收入 */
  async function cashSales(shift, until) {
    const end = until || Date.now();
    const cut = st().settings.dayCutoffHour;
    const orders = await POS.history.getRange(U.businessDate(shift.openedAt, cut), U.businessDate(end, cut));
    const inShift = orders.filter((o) => o.status === 'paid' && o.closedAt >= shift.openedAt && o.closedAt <= end);
    let amount = 0;
    let count = 0;
    inShift.forEach((o) =>
      (o.payments || []).forEach((p) => {
        if (U.isCash(p.method)) {
          amount += p.amount;
          count += 1;
        }
      })
    );
    return { amount, count, orders: inShift.length };
  }

  function movesTotal(shift, type) {
    return (shift.moves || []).filter((m) => m.type === type).reduce((n, m) => n + m.amount, 0);
  }

  function printSlip(sh) {
    const row = (a, b) => '<tr><td>' + a + '</td><td class="num">' + b + '</td></tr>';
    POS.ui.printHTML(
      '<div class="rc"><h1>' + esc(st().settings.storeName) + '</h1><p class="center">交班單</p><hr><table>' +
      row('開班', U.fmtDateTime(sh.openedAt) + ' ' + esc(sh.openedBy || '')) +
      row('交班', U.fmtDateTime(sh.closedAt) + ' ' + esc(sh.closedBy || '')) +
      '</table><hr><table>' +
      row('零用金', U.num(sh.float)) + row('現金收入', U.num(sh.cashSales)) +
      row('存入', U.num(movesTotal(sh, 'in'))) + row('支出', '-' + U.num(movesTotal(sh, 'out'))) +
      '<tr class="rc-total"><td>應有現金</td><td class="num">' + U.num(sh.expected) + '</td></tr>' +
      row('實點現金', U.num(sh.counted)) + row(sh.diff >= 0 ? '溢' : '短', U.num(Math.abs(sh.diff))) +
      '</table>' +
      ((sh.moves || []).length
        ? '<hr><h2>收支明細</h2><table>' + sh.moves.map((m) => row((m.type === 'out' ? '支出 ' : '存入 ') + esc(m.reason), (m.type === 'out' ? '-' : '') + U.num(m.amount))).join('') + '</table>'
        : '') +
      (sh.note ? '<hr><p>備註：' + esc(sh.note) + '</p>' : '') +
      '<hr><p class="center rc-sub">列印時間 ' + U.fmtDateTime(Date.now()) + '</p></div>'
    );
  }

  function render(root) {
    let token = 0;

    async function draw() {
      const my = ++token;
      const s = st();
      const sh = openShift();
      let sales = null;
      if (sh) {
        try {
          sales = await cashSales(sh);
        } catch (e) {
          sales = { amount: 0, count: 0, orders: 0 };
        }
      }
      if (my !== token) return;
      const done = (s.shifts || []).filter((x) => x.closedAt).sort((a, b) => b.closedAt - a.closedAt).slice(0, 20);
      const seg =
        '<div class="seg" role="group" aria-label="報表種類">' +
        '<a class="seg-btn" href="#/reports" style="display:inline-flex;align-items:center;text-decoration:none">日結／區間</a>' +
        '<button type="button" class="seg-btn on">交班</button></div>';
      let current;
      if (sh) {
        const expected = sh.float + sales.amount + movesTotal(sh, 'in') - movesTotal(sh, 'out');
        current =
          '<section class="panel pad"><div class="panel-head"><h2>目前班別</h2><span class="muted small">' +
          U.fmtDateTime(sh.openedAt) + ' 開班' + (sh.openedBy ? '・' + esc(sh.openedBy) : '') + '</span></div>' +
          '<div class="stat-grid">' +
          '<div class="stat"><div class="stat-label">零用金</div><div class="stat-value">' + money(sh.float) + '</div></div>' +
          '<div class="stat"><div class="stat-label">現金收入</div><div class="stat-value">' + money(sales.amount) + '</div><div class="stat-sub">' + sales.count + ' 筆現金付款（已扣找零）</div></div>' +
          '<div class="stat"><div class="stat-label">存入／支出</div><div class="stat-value">' + money(movesTotal(sh, 'in') - movesTotal(sh, 'out')) + '</div>' +
          '<div class="stat-sub">存入 ' + money(movesTotal(sh, 'in')) + '・支出 ' + money(movesTotal(sh, 'out')) + '</div></div>' +
          '<div class="stat"><div class="stat-label">收銀機應有現金</div><div class="stat-value">' + money(expected) + '</div></div>' +
          '</div>' +
          '<div class="btn-wrap"><button type="button" class="btn" data-action="out">登記支出</button>' +
          '<button type="button" class="btn" data-action="in">登記存入</button>' +
          '<button type="button" class="btn btn-primary btn-lg" data-action="close">交班點錢</button></div>' +
          ((sh.moves || []).length
            ? '<div class="table-wrap" style="margin-top:14px"><table class="table"><thead><tr><th>時間</th><th>類型</th><th>原因</th><th class="num">金額</th><th>人員</th></tr></thead><tbody>' +
              sh.moves
                .slice()
                .reverse()
                .map(
                  (m) =>
                    '<tr><td>' + U.fmtTime(m.at) + '</td><td>' + (m.type === 'out' ? '支出' : '存入') + '</td><td>' + esc(m.reason) + '</td>' +
                    '<td class="num">' + (m.type === 'out' ? '−' : '') + money(m.amount) + '</td><td>' + esc(m.by || '') + (m.approvedBy && m.approvedBy !== m.by ? '（' + esc(m.approvedBy) + ' 授權）' : '') + '</td></tr>'
                )
                .join('') +
              '</tbody></table></div>'
            : '') +
          '</section>';
      } else {
        current =
          '<section class="panel pad"><h2>目前沒有開班</h2><p class="muted">開始營業前按「開班」，登記收銀機裡的零用金；打烊時按「交班點錢」對帳。</p>' +
          '<button type="button" class="btn btn-primary btn-lg" data-action="open">開班</button></section>';
      }
      root.innerHTML =
        '<div class="page-head"><h1>交班對帳</h1>' + seg + '</div>' + current +
        '<section class="panel pad" style="margin-top:16px"><h2>最近的交班紀錄</h2>' +
        (done.length
          ? '<div class="table-wrap"><table class="table"><thead><tr><th>開班</th><th>交班</th><th>人員</th><th class="num">零用金</th><th class="num">現金收入</th><th class="num">應有</th><th class="num">實點</th><th class="num">短溢</th><th></th></tr></thead><tbody>' +
            done
              .map(
                (x) =>
                  '<tr><td>' + U.fmtDateTime(x.openedAt) + '</td><td>' + U.fmtDateTime(x.closedAt) + '</td><td>' + esc(x.closedBy || x.openedBy || '') + '</td>' +
                  '<td class="num">' + money(x.float) + '</td><td class="num">' + money(x.cashSales) + '</td><td class="num">' + money(x.expected) + '</td>' +
                  '<td class="num">' + money(x.counted) + '</td><td class="num ' + (x.diff === 0 ? '' : 't-over') + '">' + (x.diff > 0 ? '溢 ' : x.diff < 0 ? '短 ' : '') + money(Math.abs(x.diff)) + '</td>' +
                  '<td class="row-tools"><button type="button" class="link-btn" data-action="print" data-id="' + esc(x.id) + '">列印</button></td></tr>'
              )
              .join('') +
            '</tbody></table></div>'
          : '<p class="empty">還沒有交班紀錄</p>') +
        '</section>';
    }

    async function onOpen() {
      const last = st().settings.lastFloat || 0;
      const v = await POS.ui.prompt({
        title: '開班',
        message: '收銀機裡現在有多少零用金？',
        type: 'number',
        inputmode: 'numeric',
        value: last || '',
        validate: (x) => (x !== '' && U.toInt(x, -1) >= 0 ? '' : '請輸入 0 以上的金額'),
      });
      if (v == null) return;
      const amount = U.toInt(v, 0);
      POS.store.commit((s) => {
        s.shifts.push({ id: U.uid('sh'), openedAt: Date.now(), openedBy: operatorName(), float: amount, moves: [] });
        s.settings.lastFloat = amount;
      });
      POS.auth.log('開班', '零用金 ' + money(amount));
      POS.ui.toast('已開班，零用金 ' + money(amount), 'ok');
      draw();
    }

    async function onMove(type) {
      let auth = { ok: true, by: '' };
      if (type === 'out') {
        auth = await POS.auth.requireManager('登記支出');
        if (!auth.ok) return;
      }
      const wrap = document.createElement('div');
      wrap.className = 'form-grid';
      wrap.innerHTML =
        '<label class="field"><span>金額</span><input class="input m-amount" type="number" min="1" inputmode="numeric" autofocus></label>' +
        '<label class="field"><span>原因</span><input class="input m-reason" maxlength="30" placeholder="' + (type === 'out' ? '例如：買冰塊、找零換錢' : '例如：補零錢') + '"></label>';
      POS.ui.modal({
        title: type === 'out' ? '登記支出（從收銀機拿錢）' : '登記存入（放錢進收銀機）',
        body: wrap,
        actions: [
          { label: '取消', kind: 'ghost' },
          {
            label: '登記',
            kind: 'primary',
            onClick: () => {
              const amount = U.toInt(wrap.querySelector('.m-amount').value, 0);
              const reason = wrap.querySelector('.m-reason').value.trim();
              if (amount <= 0) {
                POS.ui.toast('請輸入大於 0 的金額', 'error');
                return false;
              }
              if (!reason) {
                POS.ui.toast('請輸入原因', 'error');
                return false;
              }
              POS.store.commit((s) => {
                const sh = (s.shifts || []).find((x) => !x.closedAt);
                if (sh) sh.moves.push({ at: Date.now(), type, amount, reason, by: operatorName(), approvedBy: auth.by });
              });
              POS.auth.log(type === 'out' ? '登記支出' : '登記存入', money(amount) + '｜' + reason, auth.by);
              draw();
              return undefined;
            },
          },
        ],
      });
    }

    async function onClose() {
      const sh = openShift();
      if (!sh) return;
      const sales = await cashSales(sh);
      const expected = sh.float + sales.amount + movesTotal(sh, 'in') - movesTotal(sh, 'out');
      const wrap = document.createElement('div');
      wrap.innerHTML =
        '<p class="muted small">依面額輸入張數／枚數，或直接在「合計」輸入總額。</p>' +
        '<div class="denom-grid">' +
        DENOMS.map((d) => '<label class="field"><span>' + d + ' 元</span><input class="input d-count" data-d="' + d + '" type="number" min="0" inputmode="numeric" placeholder="0"></label>').join('') +
        '</div>' +
        '<label class="field" style="margin-top:10px"><span>實點現金合計</span><input class="input d-total" type="number" min="0" inputmode="numeric"></label>' +
        '<div class="note-box" style="margin-top:10px" data-diff></div>' +
        '<label class="field" style="margin-top:10px"><span>備註</span><input class="input d-note" maxlength="60" placeholder="短溢原因等"></label>';
      const totalEl = wrap.querySelector('.d-total');
      const diffEl = wrap.querySelector('[data-diff]');
      let manual = false;
      function update() {
        if (!manual) {
          let sum = 0;
          wrap.querySelectorAll('.d-count').forEach((el) => {
            sum += U.toInt(el.value, 0) * Number(el.dataset.d);
          });
          totalEl.value = sum || '';
        }
        const counted = U.toInt(totalEl.value, 0);
        const diff = counted - expected;
        diffEl.innerHTML = '應有現金 <b>' + money(expected) + '</b>（零用金 ' + money(sh.float) + '＋現金收入 ' + money(sales.amount) +
          '＋存入 ' + money(movesTotal(sh, 'in')) + '－支出 ' + money(movesTotal(sh, 'out')) + '）<br>' +
          (totalEl.value === '' ? '請輸入實點金額' : diff === 0 ? '<b>剛好</b>' : '<b class="t-over">' + (diff > 0 ? '溢 ' : '短 ') + money(Math.abs(diff)) + '</b>');
      }
      wrap.addEventListener('input', (e) => {
        if (e.target === totalEl) manual = true;
        else if (e.target.classList.contains('d-count')) manual = false;
        update();
      });
      update();
      POS.ui.modal({
        title: '交班點錢',
        body: wrap,
        size: 'md',
        actions: [
          { label: '取消', kind: 'ghost' },
          {
            label: '確定交班',
            kind: 'primary',
            onClick: () => {
              if (totalEl.value === '') {
                POS.ui.toast('請輸入實點金額', 'error');
                return false;
              }
              const counted = U.toInt(totalEl.value, 0);
              const denominations = {};
              wrap.querySelectorAll('.d-count').forEach((el) => {
                if (U.toInt(el.value, 0)) denominations[el.dataset.d] = U.toInt(el.value, 0);
              });
              const now = Date.now();
              let closed = null;
              POS.store.commit((s) => {
                const cur = (s.shifts || []).find((x) => x.id === sh.id);
                if (!cur) return;
                Object.assign(cur, {
                  closedAt: now, closedBy: operatorName(), cashSales: sales.amount, expected, counted,
                  diff: counted - expected, denominations, note: wrap.querySelector('.d-note').value.trim(),
                });
                closed = cur;
                if (s.shifts.length > 200) s.shifts = s.shifts.slice(-200);
              });
              POS.auth.log('交班', '應有 ' + money(expected) + '・實點 ' + money(counted) + '・' + (counted - expected === 0 ? '剛好' : (counted > expected ? '溢 ' : '短 ') + money(Math.abs(counted - expected))));
              draw();
              if (closed) {
                POS.ui.confirm('交班完成。要列印交班單嗎？', { title: '交班完成', okLabel: '列印', cancelLabel: '不用' }).then((ok) => {
                  if (ok) printSlip(closed);
                });
              }
              return undefined;
            },
          },
        ],
      });
    }

    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-action]');
      if (!b || !root.contains(b)) return;
      switch (b.dataset.action) {
        case 'open': onOpen(); break;
        case 'out': onMove('out'); break;
        case 'in': onMove('in'); break;
        case 'close': onClose(); break;
        case 'print': {
          const x = (st().shifts || []).find((y) => y.id === b.dataset.id);
          if (x) printSlip(x);
          break;
        }
        default: break;
      }
    });

    draw();
    POS.app.every(60000, draw);
    return { refresh: draw };
  }

  POS.views.shift = { render };
})();
