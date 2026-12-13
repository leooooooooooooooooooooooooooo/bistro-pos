/* 掃碼點餐（POS 的「掃碼」頁）
   - 待確認：客人用手機點的單；按「接單並出單」就加進那一桌、直接送到廚房／吧台（桌子還沒開會先問人數）；
     不能做就按「不接」，客人的手機會看到原因
   - 桌邊 QR 碼：每桌一個（接上雲端才有），印出來放桌上；也可以「在這台試用」客人的點餐頁
   - 設定：連上雲端（Cloudflare）、客人點餐頁最上面的提醒；上方開關可以暫停客人點餐 */
(function () {
  'use strict';
  const POS = window.POS;
  const U = POS.util;
  const { esc, money } = U;
  const TABS = [['orders', '待確認'], ['codes', '桌邊 QR 碼'], ['setup', '設定']];
  const REJECT_REASONS = ['有餐點賣完了', '目前暫停掃碼點餐', '請找店員點餐', '重複點了'];

  function render(root, params) {
    const L = POS.qrlink;
    const st = () => POS.store.state;
    const ui = { tab: TABS.some((t) => t[0] === params[0]) ? params[0] : 'orders', busy: new Set(), sig: '', connecting: false };

    root.innerHTML = '<div class="page-head qr-head"></div><div class="qr-body"></div>';
    const headEl = root.querySelector('.qr-head');
    const bodyEl = root.querySelector('.qr-body');

    /* ---------- 上方：分頁、雲端狀態、開放／暫停 ---------- */
    function connInfo() {
      const c = L.status();
      if (c.mode !== 'cloud') return { cls: 'off', text: '還沒接上雲端（可以先在這台試用）' };
      if (c.error) return { cls: 'bad', text: '連不上雲端：' + c.error };
      if (c.pushError) return { cls: 'warn', text: '菜單上傳失敗：' + c.pushError };
      if (!c.lastOk) return { cls: 'warn', text: '正在連線雲端…' };
      return { cls: 'ok', text: '雲端已連線・' + U.fmtTime(c.lastOk) + ' 更新' };
    }
    function drawHead() {
      const n = L.pendingCount();
      const c = connInfo();
      const open = st().settings.qrOpen !== false;
      headEl.innerHTML =
        '<h1>掃碼點餐</h1><div class="seg" role="group" aria-label="切換">' +
        TABS.map(
          (t) =>
            '<button type="button" class="seg-btn' + (ui.tab === t[0] ? ' on' : '') + '" data-action="tab" data-k="' + t[0] + '">' + t[1] +
            (t[0] === 'orders' && n ? '<span class="count qr-count">' + n + '</span>' : '') + '</button>'
        ).join('') +
        '</div><span class="qr-conn qr-conn-' + c.cls + '" role="status">' + esc(c.text) + '</span>' +
        '<label class="switch qr-open"><input type="checkbox" data-action="open"' + (open ? ' checked' : '') + '>' +
        '<span>' + (open ? '開放客人點餐' : '暫停客人點餐') + '</span></label>';
    }

    /* ---------- 待確認 ---------- */
    function lineRow(x) {
      const name = x.item ? x.item.name : x.raw.name || '（菜單上沒有這道了）';
      const opts = x.ok ? POS.qrmenu.pickText(x.picks) : x.raw.opts || '';
      const qty = x.ok ? x.qty : Number(x.raw.q) || 0;
      const note = x.ok ? x.note : x.raw.n || '';
      return (
        '<li class="' + (x.ok ? '' : 'is-bad') + '"><span class="qr-qty">' + qty + '</span><div class="qr-l">' +
        '<div class="qr-name">' + esc(name) + '</div>' +
        (opts ? '<div class="qr-opt">' + esc(opts) + '</div>' : '') +
        (note ? '<div class="qr-note">備註：' + esc(note) + '</div>' : '') +
        (x.ok ? '' : '<div class="qr-bad">不能做：' + esc(x.why) + '</div>') +
        '</div><span class="qr-amt">' + (x.ok ? money(x.unit * x.qty) : '—') + '</span></li>'
      );
    }
    function card(rec) {
      const r = L.review(rec);
      const t = r.table;
      const mins = U.minutesSince(rec.at);
      const busy = ui.busy.has(rec.id);
      const open = !!(t && st().openOrders[t.id]);
      const canAccept = !!t && r.lines.some((x) => x.ok);
      return (
        '<article class="qr-card' + (mins >= 3 ? ' is-late' : '') + '">' +
        '<header><span class="qr-table">' + esc(t ? t.name : rec.tname || '？') + '</span>' +
        (rec.src === 'demo' ? '<span class="tag tag-pending">試用</span>' : '') +
        '<span class="qr-time">' + U.fmtTime(rec.at) + '・' + (mins ? mins + ' 分鐘前' : '剛剛') + '</span></header>' +
        '<div class="qr-meta">' +
        (t ? (open ? '用餐中' : '還沒開桌') : '<b class="qr-warn">找不到這個 QR 碼的桌子（可能換過 QR 碼）</b>') +
        (rec.g ? '・客人說 ' + rec.g + ' 位' : '') + '</div>' +
        '<ul class="qr-lines">' + r.lines.map(lineRow).join('') + '</ul>' +
        '<div class="qr-sum"><span>合計</span><b>' + money(r.total) + '</b></div>' +
        '<footer><button type="button" class="btn btn-ghost" data-action="reject" data-id="' + esc(rec.id) + '"' + (busy ? ' disabled' : '') + '>不接</button>' +
        '<button type="button" class="btn btn-ok btn-lg" data-action="accept" data-id="' + esc(rec.id) + '"' + (busy || !canAccept ? ' disabled' : '') + '>' +
        (busy ? '處理中…' : '接單並出單') + '</button></footer></article>'
      );
    }
    function doneRow(rec) {
      const t = L.tableOf(rec.code);
      return (
        '<tr><td>' + U.fmtTime(rec.at) + '</td><td>' + esc(t ? t.name : rec.tname) + '</td><td class="num">' + money(rec.total) + '</td><td>' +
        (rec.status === 'accepted' ? '<span class="tag tag-ok">已接單</span>' : '<span class="tag tag-void">沒有接</span>') +
        (rec.src === 'demo' ? ' <span class="tag tag-pending">試用</span>' : '') +
        (rec.reason ? ' <span class="muted small">' + esc(rec.reason) + '</span>' : '') + '</td></tr>'
      );
    }
    function ordersTab() {
      const s = st();
      const all = L.list();
      const pending = all.filter((r) => r.status === 'new');
      const today = U.businessDate(Date.now(), s.settings.dayCutoffHour);
      const done = all.filter((r) => r.status !== 'new' && U.businessDate(r.at, s.settings.dayCutoffHour) === today).reverse();
      return (
        (L.connected
          ? ''
          : '<div class="banner">還沒接上雲端，客人的手機還不能點。可以先到「桌邊 QR 碼」按「在這台試用」，用這台裝置扮演客人點點看。</div>') +
        (s.settings.qrOpen === false ? '<div class="banner">現在「暫停客人點餐」：客人看得到菜單，但不能送單。</div>' : '') +
        (pending.length
          ? '<p class="muted small">先點的在前面。接單後會直接送到廚房／吧台，客人的手機會顯示「店員已確認」。</p><div class="qr-grid">' + pending.map(card).join('') + '</div>'
          : '<p class="empty big">目前沒有等確認的掃碼點餐</p>') +
        (done.length
          ? '<h2 class="section-title">今天處理過的（' + done.length + '）</h2><div class="table-wrap"><table class="table">' + done.map(doneRow).join('') + '</table></div>'
          : '')
      );
    }

    /* ---------- 桌邊 QR 碼 ---------- */
    function codeCard(t) {
      const url = L.tableUrl(t);
      return (
        '<div class="qr-code-card"><div class="qr-code-name">' + esc(t.name) + '</div>' +
        (url
          ? '<div class="qr-code-img">' + POS.qrcode.svg(url, { label: t.name + ' 的點餐 QR 碼' }) + '</div><div class="qr-code-url">' + esc(url) + '</div>'
          : '') +
        '<div class="btn-wrap"><a class="btn btn-sm" href="' + esc(L.demoUrl(t)) + '" target="_blank" rel="noopener">在這台試用</a>' +
        (url ? '<button type="button" class="btn btn-sm btn-ghost" data-action="renew" data-id="' + esc(t.id) + '">換新 QR 碼</button>' : '') +
        '</div></div>'
      );
    }
    function codesTab() {
      const tables = U.sortBy(st().tables, 'sort');
      return (
        '<div class="panel pad qr-codes-intro">' +
        (L.connected
          ? '<p>把 QR 碼印出來放在每張桌上，客人用手機相機掃描就能看照片點餐。</p>' +
            '<div class="btn-wrap"><button type="button" class="btn btn-primary" data-action="print">列印全部 QR 碼（A4）</button>' +
            '<span class="muted small">桌子改名不用重印；按「換新 QR 碼」或新增桌子才要印那一張。</span></div>'
          : '<p>接上雲端（「設定」分頁）之後，這裡會出現每張桌子的 QR 碼，印出來放桌上就好。</p>' +
            '<p class="muted small">現在可以先按「在這台試用」：會開一個新分頁，就是客人手機上會看到的畫面；送出的單會出現在「待確認」。</p>') +
        '</div>' +
        (tables.length ? '<div class="qr-code-grid">' + tables.map(codeCard).join('') + '</div>' : '<p class="empty">還沒有桌位，請到「設定」新增。</p>')
      );
    }
    function printCodes() {
      const s = st();
      const cards = U.sortBy(s.tables, 'sort')
        .map((t) => {
          const url = L.tableUrl(t);
          if (!url) return '';
          return (
            '<div class="qp-card"><div class="qp-store">' + esc(s.settings.storeName || '') + '</div>' +
            '<div class="qp-table">' + esc(t.name) + '</div>' + POS.qrcode.svg(url, { cls: 'qp-qr' }) +
            '<div class="qp-cta">手機相機掃一下，看照片點餐</div>' +
            '<div class="qp-sub">送出後請稍候，店員確認就開始製作</div></div>'
          );
        })
        .join('');
      if (!cards) {
        POS.ui.toast('還沒有可以印的 QR 碼', 'error');
        return;
      }
      POS.ui.printHTML('<div class="qp-sheet">' + cards + '</div>', { page: 'a4' });
    }

    /* ---------- 設定 ---------- */
    function setupTab() {
      const c = L.status();
      const set = st().settings;
      return (
        '<div class="settings-grid">' +
        '<section class="panel pad"><h2>雲端（讓客人的手機能把單送到這台 POS）</h2>' +
        (c.mode === 'cloud'
          ? '<p>✓ 已連線：<b>' + esc(c.api) + '</b></p>' +
            '<p class="muted small">連線時間 ' + U.fmtDateTime(c.connectedAt) +
            (c.pushAt ? '・菜單最後上傳 ' + U.fmtTime(c.pushAt) : '') + (c.lastOk ? '・最後收單 ' + U.fmtTime(c.lastOk) : '') + '</p>' +
            (c.error ? '<p class="qr-warn">' + esc(c.error) + '</p>' : '') +
            (c.pushError ? '<p class="qr-warn">菜單上傳失敗：' + esc(c.pushError) + '</p>' : '') +
            '<div class="btn-wrap"><button type="button" class="btn" data-action="push">立刻上傳菜單</button>' +
            '<button type="button" class="btn btn-ghost" data-action="disconnect">這台不再連雲端</button></div>' +
            '<p class="muted small">菜單、售完、照片、桌子改了都會自動上傳，客人重新整理就看得到。</p>'
          : '<p>客人的手機和店裡的平板是不同裝置，中間要有一個「雲端」幫忙傳單。用 Cloudflare 的免費方案就夠了，不用綁信用卡。</p>' +
            '<ol class="qr-steps"><li>你自己到 Cloudflare 註冊免費帳號（要用你的 Email 和密碼，所以要你自己來）。</li>' +
            '<li>請 Claude 幫你建立雲端程式和資料庫（大約 10 分鐘，要在電腦上做）。</li>' +
            '<li>把雲端網址貼到下面，按「連線」；再到「桌邊 QR 碼」印出來放桌上。</li></ol>') +
        '<form class="qr-connect" data-form="connect" novalidate><label class="field"><span>雲端網址</span>' +
        '<input class="input" name="api" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" ' +
        'placeholder="https://bistro-1491.你的帳號.workers.dev" value="' + esc(c.api) + '"></label>' +
        '<button type="submit" class="btn btn-primary"' + (ui.connecting ? ' disabled' : '') + '>' +
        (ui.connecting ? '連線中…' : c.mode === 'cloud' ? '重新連線' : '連線') + '</button></form></section>' +
        '<section class="panel pad"><h2>客人的點餐頁</h2><form class="form-grid" data-form="notice" novalidate>' +
        '<label class="field full"><span>最上面的提醒（可以不填，最多 80 字）</span>' +
        '<input class="input" name="notice" maxlength="80" placeholder="例如：主餐現點約需 1 小時，趕時間請先點義大利麵" value="' + esc(set.qrNotice) + '"></label>' +
        '<div class="full"><button type="submit" class="btn btn-primary">儲存</button></div></form>' +
        '<p class="muted small">到「菜單」編輯品項，可以設定客人看不看得到（課程、包場預設看不到）；設成售完的品項，客人會看到「售完」不能點。</p></section>' +
        '</div>'
      );
    }

    /* ---------- 畫面更新 ---------- */
    // 內容沒變就不重畫，避免店員正要按按鈕時畫面跳動
    function bodySig() {
      const c = L.status();
      if (ui.tab === 'orders') {
        return 'o|' + L.list().map((r) => r.id + ':' + r.status).join(',') + '|' + Array.from(ui.busy).join(',') + '|' + c.mode + '|' + st().settings.qrOpen;
      }
      if (ui.tab === 'codes') return 'c|' + c.mode + '|' + c.api;
      return 's|' + c.mode + '|' + c.api + '|' + !!c.error + '|' + !!c.pushError + '|' + ui.connecting;
    }
    function drawBody() {
      ui.sig = bodySig();
      if (ui.tab === 'codes') L.ensureCodes();
      const typed = bodyEl.querySelector('input[name="api"]');
      const keep = typed && typed.value;
      bodyEl.innerHTML = ui.tab === 'codes' ? codesTab() : ui.tab === 'setup' ? setupTab() : ordersTab();
      const again = bodyEl.querySelector('input[name="api"]');
      if (again && keep) again.value = keep;
    }
    function drawAll() {
      drawHead();
      drawBody();
    }
    function onLinkChange() {
      drawHead();
      if (bodySig() !== ui.sig) drawBody();
    }
    function setTab(k) {
      ui.tab = k;
      try {
        history.replaceState(null, '', '#/qr/' + k);
      } catch (e) {
        /* file:// 有些瀏覽器不准改網址 */
      }
      drawAll();
    }

    /* ---------- 接單、不接 ---------- */
    async function run(id, fn, okMsg) {
      ui.busy.add(id);
      drawBody();
      try {
        const out = await fn();
        POS.ui.toast(typeof okMsg === 'function' ? okMsg(out) : okMsg, 'ok');
      } catch (e) {
        POS.ui.toast(e.message, 'error');
      }
      ui.busy.delete(id);
      drawAll();
    }
    function sentText(counts) {
      const keys = Object.keys(counts || {});
      return keys.length ? '已送' + keys.map((k) => U.stationName(k) + ' ' + counts[k] + ' 項').join('、') : '已記錄';
    }
    /** 桌子還沒開：問人數；有不能做的餐點：先說會略過哪些。回傳 { guests } 或 null（取消） */
    function acceptDialog(rec, r) {
      return new Promise((resolve) => {
        const open = !!st().openOrders[r.table.id];
        const bad = r.lines.filter((x) => !x.ok);
        let guests = rec.g >= 1 && rec.g <= 8 ? rec.g : 0;
        const wrap = document.createElement('div');
        function draw() {
          const other = wrap.querySelector('.other');
          const otherVal = other ? other.value : rec.g > 8 ? String(rec.g) : '';
          wrap.innerHTML =
            (bad.length
              ? '<p class="qr-warn">以下餐點不能做，會略過，並告訴客人：</p><ul class="qr-badlist">' +
                bad.map((x) => '<li>' + esc(x.item ? x.item.name : x.raw.name || '餐點') + '（' + esc(x.why) + '）</li>').join('') + '</ul>'
              : '') +
            (open
              ? ''
              : '<p>' + esc(r.table.name) + ' 還沒開桌，幾位客人？' + (rec.g ? '（客人說 ' + rec.g + ' 位）' : '') + '</p>' +
                '<div class="guest-grid">' +
                [1, 2, 3, 4, 5, 6, 7, 8].map((n) => '<button type="button" class="btn guest-btn' + (n === guests ? ' btn-primary' : '') + '" data-n="' + n + '">' + n + '</button>').join('') +
                '</div><label class="field"><span>其他人數</span><input class="input other" type="number" min="1" max="99" inputmode="numeric" placeholder="例如 12"></label>');
          const o = wrap.querySelector('.other');
          if (o) o.value = otherVal;
        }
        draw();
        wrap.addEventListener('click', (e) => {
          const b = e.target.closest('[data-n]');
          if (!b) return;
          guests = Number(b.dataset.n);
          const o = wrap.querySelector('.other');
          if (o) o.value = '';
          draw();
        });
        let result = null;
        POS.ui.modal({
          title: '接單：' + r.table.name,
          body: wrap,
          actions: [
            { label: '取消', kind: 'ghost' },
            {
              label: '接單並出單',
              kind: 'ok',
              onClick: () => {
                if (open) {
                  result = { guests: 0 };
                  return undefined;
                }
                const o = wrap.querySelector('.other');
                const n = U.toInt(o && o.value, 0) || guests;
                if (n < 1 || n > 99) {
                  POS.ui.toast('請選客人數（1～99 位）', 'error');
                  return false;
                }
                result = { guests: n };
                return undefined;
              },
            },
          ],
          onClose: () => resolve(result),
        });
      });
    }
    async function onAccept(id) {
      const rec = L.get(id);
      if (!rec || rec.status !== 'new' || ui.busy.has(id)) return;
      const r = L.review(rec);
      if (!r.table) {
        POS.ui.toast('找不到這個 QR 碼的桌子，請按「不接」並請客人找店員', 'error');
        return;
      }
      if (!r.lines.some((x) => x.ok)) {
        POS.ui.toast('這張單的餐點都不能做了，請按「不接」', 'error');
        return;
      }
      let guests = 0;
      if (!st().openOrders[r.table.id] || r.lines.some((x) => !x.ok)) {
        const res = await acceptDialog(rec, r);
        if (!res) return;
        guests = res.guests;
      }
      run(id, () => L.accept(id, { guests }), (out) =>
        '已接單：' + out.table.name + '，' + sentText(out.counts) + (out.skipped ? '（略過 ' + out.skipped + ' 項）' : '')
      );
    }
    function onReject(id) {
      const rec = L.get(id);
      if (!rec || rec.status !== 'new' || ui.busy.has(id)) return;
      const t = L.tableOf(rec.code);
      const wrap = document.createElement('div');
      wrap.innerHTML =
        '<p>' + esc(t ? t.name : rec.tname || '這桌') + ' 的這張單不接？客人的手機會看到原因。</p>' +
        '<div class="chip-row" style="margin:12px 0 8px">' +
        REJECT_REASONS.map((x) => '<button type="button" class="chip chip-sm" data-reason="' + esc(x) + '">' + esc(x) + '</button>').join('') +
        '</div><label class="field"><span>原因（客人會看到）</span>' +
        '<input class="input rr" type="text" maxlength="60" placeholder="例如：炸牡蠣賣完了，其他的請重新點"></label>';
      wrap.addEventListener('click', (e) => {
        const c = e.target.closest('[data-reason]');
        if (c) wrap.querySelector('.rr').value = c.dataset.reason;
      });
      POS.ui.modal({
        title: '不接這張單',
        body: wrap,
        actions: [
          { label: '返回', kind: 'ghost' },
          {
            label: '不接',
            kind: 'danger',
            onClick: () => {
              const reason = wrap.querySelector('.rr').value.trim();
              if (!reason) {
                POS.ui.toast('請選或寫一個原因，客人才知道怎麼辦', 'error');
                return false;
              }
              run(id, () => L.reject(id, reason), '已告訴客人：這張單沒有接');
              return undefined;
            },
          },
        ],
      });
    }

    /* ---------- 其他按鈕 ---------- */
    async function onRenew(tableId) {
      const t = st().tables.find((x) => x.id === tableId);
      if (!t) return;
      const ok = await POS.ui.confirm('換新「' + t.name + '」的 QR 碼？\n舊的 QR 碼會不能點餐，這一桌要重新印。', { okLabel: '換新', danger: true });
      if (!ok) return;
      L.renewCode(tableId);
      POS.ui.toast('已換新，記得重新印「' + t.name + '」的 QR 碼', 'ok');
      drawBody();
    }
    async function onConnect(form) {
      if (ui.connecting) return;
      if (POS.auth.enabled()) {
        const r = await POS.auth.requireManager('設定掃碼點餐的雲端');
        if (!r.ok) return;
      }
      const input = form.elements.api.value;
      ui.connecting = true;
      drawBody();
      try {
        await L.connect(input);
        POS.auth.log('連線掃碼點餐雲端', L.status().api);
        POS.ui.toast('已連上雲端、菜單也上傳了。接著到「桌邊 QR 碼」印出來放桌上', 'ok');
        ui.connecting = false;
        setTab('codes');
        return;
      } catch (e) {
        POS.ui.toast(e.message, 'error');
      }
      ui.connecting = false;
      drawBody();
    }
    async function onDisconnect() {
      const ok = await POS.ui.confirm('這台不再連雲端？\n客人送的單這台會收不到（雲端上的資料不會刪），之後可以再連線。', { okLabel: '不再連線', danger: true });
      if (!ok) return;
      if (POS.auth.enabled()) {
        const r = await POS.auth.requireManager('中斷掃碼點餐雲端');
        if (!r.ok) return;
      }
      POS.auth.log('中斷掃碼點餐雲端', L.status().api);
      L.disconnect();
      drawAll();
    }
    async function onPush() {
      const ok = await L.pushMenu(true);
      POS.ui.toast(ok ? '菜單已上傳' : '上傳失敗：' + (L.status().pushError || '請稍後再試'), ok ? 'ok' : 'error');
      drawAll();
    }
    function toggleOpen(on) {
      POS.store.commit((s) => {
        s.settings.qrOpen = on;
      });
      POS.auth.log(on ? '開放掃碼點餐' : '暫停掃碼點餐', '');
      POS.ui.toast(on ? '已開放客人掃碼點餐' : '已暫停：客人看得到菜單，但不能送單', 'ok');
      drawAll();
    }
    function saveNotice(form) {
      const notice = String(form.elements.notice.value || '').trim().slice(0, 80);
      POS.store.commit((s) => {
        s.settings.qrNotice = notice;
      });
      POS.ui.toast(notice ? '已儲存提醒' : '已清掉提醒', 'ok');
    }

    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-action]');
      if (!b || !root.contains(b)) return;
      const id = b.dataset.id;
      switch (b.dataset.action) {
        case 'tab': setTab(b.dataset.k); break;
        case 'accept': onAccept(id); break;
        case 'reject': onReject(id); break;
        case 'print': printCodes(); break;
        case 'renew': onRenew(id); break;
        case 'push': onPush(); break;
        case 'disconnect': onDisconnect(); break;
        default: break;
      }
    });
    root.addEventListener('change', (e) => {
      if (e.target.dataset.action === 'open') toggleOpen(e.target.checked);
    });
    root.addEventListener('submit', (e) => {
      e.preventDefault();
      if (e.target.dataset.form === 'connect') onConnect(e.target);
      else if (e.target.dataset.form === 'notice') saveNotice(e.target);
    });

    drawAll();
    const off = L.on(onLinkChange);
    // 「幾分鐘前」要跟著時間更新
    POS.app.every(30000, () => {
      if (ui.tab === 'orders' && !POS.ui.isModalOpen()) drawBody();
    });
    return { refresh: drawAll, leave: off };
  }

  POS.views.qr = { render };
})();
