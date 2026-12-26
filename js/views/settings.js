/* 設定：店家與帳務、區域與桌位、備份還原、開始正式營業 */
(function () {
  'use strict';
  const POS = window.POS;
  const U = POS.util;
  const { esc } = U;
  const uniqueLines = (text) =>
    Array.from(new Set(String(text).split(/\r?\n/).map((x) => x.trim()).filter(Boolean))).slice(0, 12);

  function render(root) {
    const st = () => POS.store.state;
    const toast = POS.ui.toast;

    function draw() {
      const s = st();
      const set = s.settings;
      const areas = U.sortBy(s.areas, 'sort');
      const tables = U.sortBy(s.tables, 'sort');

      root.innerHTML =
        '<div class="page-head"><h1>設定</h1></div><div class="settings-grid">' +
        // 店家與帳務
        '<section class="panel pad"><h2>店家與帳務</h2><form class="form-grid" data-form="settings" novalidate>' +
        '<label class="field"><span>店名（會印在帳單和收據上）</span><input class="input" name="storeName" maxlength="30" value="' + esc(set.storeName) + '"></label>' +
        '<label class="field"><span>服務費（%）</span><input class="input" name="serviceChargeRate" type="number" min="0" max="30" step="1" inputmode="numeric" value="' + set.serviceChargeRate + '"></label>' +
        '<label class="field"><span>營業日換日時間</span><select class="input" name="dayCutoffHour">' +
        [0, 1, 2, 3, 4, 5, 6, 7, 8]
          .map((h) => '<option value="' + h + '"' + (h === set.dayCutoffHour ? ' selected' : '') + '>凌晨 ' + h + ' 點（之前結帳算前一天）</option>')
          .join('') +
        '</select></label>' +
        '<label class="field"><span>用餐時間提醒（分鐘，0 = 不提醒）</span><input class="input" name="diningLimitMinutes" type="number" min="0" max="600" step="10" inputmode="numeric" value="' + set.diningLimitMinutes + '"></label>' +
        '<label class="check full"><input type="checkbox" name="serviceChargeDefault"' + (set.serviceChargeDefault ? ' checked' : '') + '> 結帳時預設加收服務費（結帳時仍可個別取消）</label>' +
        '<label class="field full"><span>付款方式（一行一個；名稱有「現金」的才能找零）</span><textarea class="input" name="paymentMethods" rows="4">' + esc(set.paymentMethods.join('\n')) + '</textarea></label>' +
        '<label class="field full"><span>常用備註（一行一個，點單時可以一鍵加入）</span><textarea class="input" name="quickNotes" rows="4">' + esc(set.quickNotes.join('\n')) + '</textarea></label>' +
        '<div class="full"><button type="submit" class="btn btn-primary">儲存設定</button></div>' +
        '</form></section>' +
        // 區域與桌位
        '<section class="panel pad"><h2>區域與桌位</h2>' +
        '<div class="area-chips"><span class="muted small">區域：</span>' +
        areas
          .map(
            (a) =>
              '<span class="area-chip">' + esc(a.name) +
              '<button type="button" class="icon-btn" data-action="area-rename" data-id="' + esc(a.id) + '" aria-label="區域改名">✎</button>' +
              '<button type="button" class="icon-btn danger" data-action="area-del" data-id="' + esc(a.id) + '" aria-label="刪除區域">✕</button></span>'
          )
          .join('') +
        '<button type="button" class="btn btn-sm" data-action="area-add">＋ 新增區域</button></div>' +
        (tables.length
          ? '<div class="table-wrap"><table class="table"><thead><tr><th>桌名</th><th>區域</th><th>座位數</th><th>狀態</th><th></th></tr></thead><tbody>' +
            tables
              .map(
                (t, i) =>
                  '<tr><td><input class="input input-sm" data-field="name" data-id="' + esc(t.id) + '" maxlength="12" value="' + esc(t.name) + '" aria-label="桌名"></td>' +
                  '<td><select class="input input-sm" data-field="areaId" data-id="' + esc(t.id) + '" aria-label="區域">' +
                  areas.map((a) => '<option value="' + esc(a.id) + '"' + (a.id === t.areaId ? ' selected' : '') + '>' + esc(a.name) + '</option>').join('') +
                  (areas.some((a) => a.id === t.areaId) ? '' : '<option value="" selected>未分區</option>') +
                  '</select></td>' +
                  '<td><input class="input input-sm" style="width:90px" type="number" min="1" max="50" inputmode="numeric" data-field="seats" data-id="' + esc(t.id) + '" value="' + t.seats + '" aria-label="座位數"></td>' +
                  '<td>' + (s.openOrders[t.id] ? '<span class="tag tag-pending">用餐中</span>' : '<span class="muted small">空桌</span>') + '</td>' +
                  '<td class="row-tools">' +
                  '<button type="button" class="icon-btn" data-action="tb-up" data-id="' + esc(t.id) + '"' + (i === 0 ? ' disabled' : '') + ' aria-label="往前移">↑</button>' +
                  '<button type="button" class="icon-btn" data-action="tb-down" data-id="' + esc(t.id) + '"' + (i === tables.length - 1 ? ' disabled' : '') + ' aria-label="往後移">↓</button>' +
                  '<button type="button" class="icon-btn danger" data-action="tb-del" data-id="' + esc(t.id) + '" aria-label="刪除桌位">✕</button></td></tr>'
              )
              .join('') +
            '</tbody></table></div>'
          : '<p class="empty">還沒有桌位</p>') +
        '<div style="margin-top:12px"><button type="button" class="btn btn-sm" data-action="tb-add">＋ 新增桌位</button>' +
        ' <span class="muted small">桌名、區域、座位數改完會自動儲存</span></div></section>' +
        staffSection(s) +
        einvSection(set) +
        installSection() +
        // 資料與備份
        '<section class="panel pad"><h2>資料與備份</h2>' +
        '<p class="muted">所有資料只存在<b>這台裝置的這個瀏覽器</b>裡。清除瀏覽器資料、重灌或換裝置之前，一定要先下載備份。' +
        (set.lastBackupAt ? '上次下載備份：' + U.fmtDateTime(set.lastBackupAt) + '。' : '還沒有下載過備份。') + '</p>' +
        '<p class="muted small" data-fill="usage">正在計算使用空間…</p>' +
        '<div class="btn-wrap"><button type="button" class="btn btn-primary" data-action="backup">下載備份檔</button>' +
        '<label class="btn file-btn">從備份檔還原<input type="file" accept=".json,application/json" data-action="restore"></label></div>' +
        '<div class="danger-zone">' +
        '<div><b>開始正式營業</b><p class="muted small">清掉所有訂單、出單和報表紀錄（包含示範資料），保留菜單、桌位和設定。</p>' +
        '<button type="button" class="btn btn-warn" data-action="fresh">開始正式營業</button></div>' +
        '<div><b>恢復初始資料</b><p class="muted small">菜單、桌位、設定恢復成一開始的內容，並放回示範訂單；你自己改過的內容會不見。</p>' +
        '<button type="button" class="btn btn-danger" data-action="demo">恢復初始資料</button></div>' +
        '</div></section></div>';
      fillUsage();
    }

    /* ---------- 電子發票（準備中：綠界測試環境） ---------- */
    function einvSection(set) {
      const linked = POS.qrlink.connected;
      return (
        '<section class="panel pad"><h2>電子發票（測試中）</h2>' +
        '<p class="muted small">目前接的是綠界的<b>測試環境</b>：開出來的是測試發票，不會上傳財政部、不用錢，' +
        '用來在正式切換前把流程試順。微碧照常開正式發票。發票要經過雲端（和掃碼點餐同一個），' +
        (linked ? '這台已經連上雲端。' : '<b>這台還沒連上雲端</b>（掃碼 → 設定）。') + '</p>' +
        '<form class="form-grid" data-form="einv" novalidate>' +
        '<label class="check full"><input type="checkbox" name="einvEnabled"' + (set.einvEnabled ? ' checked' : '') + '> 結帳時開電子發票（可選紙本、手機條碼、統編、捐贈）</label>' +
        '<label class="field"><span>店家統一編號（印在證明聯上）</span><input class="input" name="sellerBan" maxlength="8" inputmode="numeric" value="' + esc(set.sellerBan || '') + '" placeholder="8 碼數字"></label>' +
        '<div class="full btn-wrap"><button type="submit" class="btn btn-primary">儲存</button>' +
        (linked ? '<button type="button" class="btn btn-ghost" data-action="einv-status">檢查雲端發票設定</button>' : '') +
        '</div></form></section>'
      );
    }

    function saveEinv(form) {
      const ban = form.elements.sellerBan.value.trim();
      if (ban && !POS.einv.validBan(ban)) return toast('店家統一編號不對，請再核對一次', 'error');
      const on = form.elements.einvEnabled.checked;
      POS.store.commit((s) => Object.assign(s.settings, { einvEnabled: on, sellerBan: ban }));
      POS.auth.log('發票設定', (on ? '開啟' : '關閉') + '結帳開發票' + (ban ? '｜統編 ' + ban : ''));
      toast('發票設定已儲存', 'ok');
      draw();
      return undefined;
    }

    async function einvStatus() {
      try {
        const r = await POS.qrlink.call('GET', '/api/einv');
        POS.ui.modal({
          title: '雲端發票設定',
          body: r.mode === 'test'
            ? '<p>雲端現在用<b>綠界測試環境</b>（測試商店代號 ' + esc(r.merchantId) + '）。開出來的是測試發票，不能兌獎。</p>' +
              '<p class="muted small">正式使用時，要在 Cloudflare 的 Worker 設定裡加上綠界正式帳號的金鑰（見 bistro-cloud/README.md），這台 POS 不用改。</p>'
            : '<p>雲端已設定<b>綠界正式帳號</b>（商店代號 ' + esc(r.merchantId) + '），開出來的是正式發票。</p>',
          actions: [{ label: '知道了', kind: 'primary' }],
        });
      } catch (err) {
        toast('查不到：' + err.message + (err.status === 404 ? '（雲端程式要更新成新版）' : ''), 'error');
      }
    }

    /* ---------- 員工與權限 ---------- */
    function staffSection(s) {
      const staff = s.staff || [];
      return (
        '<section class="panel pad"><h2>員工與權限</h2>' +
        '<p class="muted small">設定員工後，打開 POS 要先選人員並輸入 PIN；作廢品項、打折、作廢已結帳的單、刪除寄杯卡、進入菜單和設定，都需要店長 PIN。' +
        '誰做了什麼會記在「報表」的操作紀錄。沒有設定員工時不用登入。</p>' +
        (staff.length
          ? '<div class="table-wrap"><table class="table"><thead><tr><th>姓名</th><th>身分</th><th></th></tr></thead><tbody>' +
            staff
              .map(
                (p) =>
                  '<tr><td>' + esc(p.name) + '</td><td>' + (p.role === 'manager' ? '店長' : '員工') + '</td>' +
                  '<td class="row-tools"><button type="button" class="btn btn-ghost btn-sm" data-action="staff-pin" data-id="' + esc(p.id) + '">改 PIN</button>' +
                  '<button type="button" class="icon-btn danger" data-action="staff-del" data-id="' + esc(p.id) + '" aria-label="刪除員工">✕</button></td></tr>'
              )
              .join('') +
            '</tbody></table></div>'
          : '<p class="empty">還沒有設定員工（目前不用登入）</p>') +
        '<div style="margin-top:12px"><button type="button" class="btn btn-sm" data-action="staff-add">＋ 新增' + (staff.length ? '員工' : '店長（第一位一定是店長）') + '</button></div></section>'
      );
    }

    /** 輸入兩次 PIN；回傳 Promise<PIN 字串|null> */
    function askPin(title, existing) {
      return new Promise((resolve) => {
        const wrap = document.createElement('div');
        wrap.className = 'form-grid';
        wrap.innerHTML =
          '<label class="field"><span>PIN（4～6 位數字）</span><input class="input p1" type="password" inputmode="numeric" maxlength="6" autocomplete="off" autofocus></label>' +
          '<label class="field"><span>再輸入一次</span><input class="input p2" type="password" inputmode="numeric" maxlength="6" autocomplete="off"></label>';
        let result = null;
        POS.ui.modal({
          title,
          body: wrap,
          actions: [
            { label: '取消', kind: 'ghost' },
            {
              label: '儲存',
              kind: 'primary',
              onClick: () => {
                const p1 = wrap.querySelector('.p1').value.trim();
                const p2 = wrap.querySelector('.p2').value.trim();
                if (!/^\d{4,6}$/.test(p1)) {
                  toast('PIN 要是 4～6 位數字', 'error');
                  return false;
                }
                if (p1 !== p2) {
                  toast('兩次輸入的 PIN 不一樣', 'error');
                  return false;
                }
                const h = POS.auth.pinHash(p1);
                if ((st().staff || []).some((x) => x.pinHash === h && x.id !== existing)) {
                  toast('這個 PIN 已經有人用了，請換一個', 'error');
                  return false;
                }
                result = p1;
                return undefined;
              },
            },
          ],
          onClose: () => resolve(result),
        });
      });
    }

    async function addStaff() {
      const first = !(st().staff || []).length;
      const wrap = document.createElement('div');
      wrap.className = 'form-grid';
      wrap.innerHTML =
        '<label class="field"><span>姓名</span><input class="input s-name" maxlength="12" autofocus placeholder="例如：小美"></label>' +
        '<label class="field"><span>身分</span><select class="input s-role"' + (first ? ' disabled' : '') + '>' +
        '<option value="staff">員工</option><option value="manager"' + (first ? ' selected' : '') + '>店長</option></select></label>' +
        (first ? '<p class="muted small full">第一位一定是店長。設定好之後，這台裝置會先用店長身分登入。</p>' : '');
      let data = null;
      await new Promise((resolve) => {
        POS.ui.modal({
          title: first ? '新增店長' : '新增員工',
          body: wrap,
          actions: [
            { label: '取消', kind: 'ghost' },
            {
              label: '下一步：設定 PIN',
              kind: 'primary',
              onClick: () => {
                const name = wrap.querySelector('.s-name').value.trim();
                if (!name) {
                  toast('請輸入姓名', 'error');
                  return false;
                }
                data = { name, role: first ? 'manager' : wrap.querySelector('.s-role').value };
                return undefined;
              },
            },
          ],
          onClose: resolve,
        });
      });
      if (!data) return;
      const pin = await askPin('設定 ' + data.name + ' 的 PIN');
      if (!pin) return;
      const person = { id: U.uid('st'), name: data.name, role: data.role, pinHash: POS.auth.pinHash(pin) };
      POS.store.commit((s) => {
        s.staff.push(person);
      });
      if (first) POS.auth.setCurrent(person);
      POS.auth.log('新增' + (data.role === 'manager' ? '店長' : '員工'), data.name);
      toast('已新增 ' + data.name + (first ? '，之後打開 POS 要先登入' : ''), 'ok');
      draw();
    }

    async function changePin(id) {
      const p = (st().staff || []).find((x) => x.id === id);
      if (!p) return;
      const pin = await askPin('修改 ' + p.name + ' 的 PIN', id);
      if (!pin) return;
      POS.store.commit((s) => {
        const t = s.staff.find((x) => x.id === id);
        if (t) t.pinHash = POS.auth.pinHash(pin);
      });
      POS.auth.log('修改 PIN', p.name);
      toast('已修改 ' + p.name + ' 的 PIN', 'ok');
    }

    async function deleteStaff(id) {
      const staff = st().staff || [];
      const p = staff.find((x) => x.id === id);
      if (!p) return;
      const managers = staff.filter((x) => x.role === 'manager');
      if (p.role === 'manager' && managers.length === 1 && staff.length > 1) {
        toast('還有其他員工時，至少要留一位店長', 'error');
        return;
      }
      const last = staff.length === 1;
      const ok = await POS.ui.confirm(
        '刪除「' + p.name + '」？' + (last ? '\n刪除後就沒有員工了，POS 會變回不用登入。' : ''),
        { danger: true, okLabel: '刪除' }
      );
      if (!ok) return;
      POS.auth.log('刪除員工', p.name);
      POS.store.commit((s) => {
        s.staff = s.staff.filter((x) => x.id !== id);
      });
      if (POS.auth.current() === null) POS.auth.setCurrent(null);
      draw();
      if (POS.auth.enabled() && !POS.auth.current()) {
        await POS.auth.loginDialog(true);
        draw();
      }
    }

    /** 非同步填入：結帳紀錄天數、使用空間 */
    async function fillUsage() {
      const el = root.querySelector('[data-fill="usage"]');
      if (!el) return;
      try {
        const days = await POS.history.listDays();
        const kb = Math.round(POS.store.usageBytes() / 1024);
        let text = '結帳紀錄：' + days.length + ' 天';
        if (POS.history.mode === 'idb') {
          const est = await POS.history.estimate();
          text += '，存在 IndexedDB（容量大）';
          if (est && est.quota) text += '；這個網站已用約 ' + U.num(est.usage / 1048576) + ' MB，可用約 ' + U.num(est.quota / 1048576) + ' MB';
        } else {
          text += '，存在 localStorage（這個瀏覽器不能用 IndexedDB，上限約 5 MB，請常備份）';
        }
        text += '。目前狀態（菜單、桌位、進行中的單）約 ' + U.num(kb) + ' KB。';
        el.textContent = text;
      } catch (e) {
        el.textContent = '無法計算使用空間';
      }
    }

    /** 安裝成 App：依照目前的裝置和開啟方式，顯示可以怎麼安裝 */
    function installSection() {
      const ua = navigator.userAgent;
      const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      let body;
      if (POS.app.isStandalone()) {
        body = '<p>✓ 現在就是用 App 模式打開的。</p>';
      } else if (location.protocol === 'file:') {
        body =
          '<p class="muted">現在是直接打開電腦裡的檔案，這種開法沒辦法安裝成 App。' +
          '等 POS 放到網路上（有網址）之後，平板和手機打開網址就能安裝。</p>';
      } else if (POS.app.installPrompt) {
        body = '<p>這台裝置可以直接安裝：</p><button type="button" class="btn btn-primary" data-action="install">安裝到這台裝置</button>';
      } else if (isIOS) {
        body = '<p>iPad／iPhone：用 <b>Safari</b> 打開這個網址，點「分享」按鈕，選「<b>加入主畫面</b>」。</p>';
      } else {
        body =
          '<p>Android：用 <b>Chrome</b> 打開這個網址，點右上角「⋮」，選「<b>安裝應用程式</b>」或「加到主畫面」。<br>' +
          '電腦：點網址列右邊的「安裝」圖示。</p>';
      }
      const offline = POS.app.canUseOffline();
      return (
        '<section class="panel pad"><h2>安裝成 App</h2>' + body +
        '<p class="muted small">離線使用：' + (offline ? '已啟用（沒有網路也能打開）' : '目前的開法無法啟用') +
        '　·　版本 ' + esc(POS.VERSION) +
        (POS.app.storagePersisted ? '　·　已請瀏覽器保留資料、不要自動清除' : '') + '</p></section>'
      );
    }

    async function install() {
      const prompt = POS.app.installPrompt;
      if (!prompt) return;
      POS.app.installPrompt = null;
      prompt.prompt();
      try {
        const choice = await prompt.userChoice;
        if (choice && choice.outcome !== 'accepted') toast('沒有安裝，之後可以再按一次');
      } catch (e) {
        /* 有些瀏覽器沒有 userChoice */
      }
      draw();
    }

    function saveSettings(form) {
      const f = (n) => form.elements[n];
      const storeName = f('storeName').value.trim();
      const rate = Number(f('serviceChargeRate').value);
      const limit = Number(f('diningLimitMinutes').value);
      const methods = uniqueLines(f('paymentMethods').value);
      const notes = uniqueLines(f('quickNotes').value);
      if (!storeName) return toast('請輸入店名', 'error');
      if (!Number.isInteger(rate) || rate < 0 || rate > 30) return toast('服務費請輸入 0～30 的整數', 'error');
      if (!Number.isInteger(limit) || limit < 0 || limit > 600) return toast('用餐時間提醒請輸入 0～600 分鐘', 'error');
      if (!methods.length) return toast('至少要有一種付款方式', 'error');
      POS.store.commit((s) =>
        Object.assign(s.settings, {
          storeName,
          serviceChargeRate: rate,
          serviceChargeDefault: f('serviceChargeDefault').checked,
          dayCutoffHour: Number(f('dayCutoffHour').value),
          diningLimitMinutes: limit,
          paymentMethods: methods,
          quickNotes: notes,
        })
      );
      toast('設定已儲存', 'ok');
      draw();
      return undefined;
    }

    function updateTable(el) {
      const id = el.dataset.id;
      const field = el.dataset.field;
      const s = st();
      const t = s.tables.find((x) => x.id === id);
      if (!t) return;
      if (field === 'name') {
        const name = el.value.trim();
        if (!name) {
          el.value = t.name;
          return toast('桌名不能空白', 'error');
        }
        if (s.tables.some((x) => x.id !== id && x.name === name)) {
          el.value = t.name;
          return toast('已經有叫「' + name + '」的桌位', 'error');
        }
        POS.store.commit((s2) => {
          const tt = s2.tables.find((x) => x.id === id);
          if (tt) tt.name = name;
          const o = s2.openOrders[id];
          if (o) {
            o.tableName = name;
            s2.tickets.forEach((k) => {
              if (k.orderId === o.id) k.tableName = name;
            });
          }
        });
      } else if (field === 'seats') {
        const n = U.toInt(el.value, 0);
        if (n < 1 || n > 50) {
          el.value = t.seats;
          return toast('座位數請輸入 1～50', 'error');
        }
        POS.store.commit((s2) => {
          s2.tables.find((x) => x.id === id).seats = n;
        });
      } else if (field === 'areaId') {
        POS.store.commit((s2) => {
          s2.tables.find((x) => x.id === id).areaId = el.value;
        });
      }
      toast('已儲存', 'ok');
      return undefined;
    }

    async function addArea() {
      const name = await POS.ui.prompt({
        title: '新增區域', placeholder: '例如：二樓', maxlength: 12,
        validate: (v) => (v ? '' : '請輸入區域名稱'),
      });
      if (name == null) return;
      POS.store.commit((s) => {
        s.areas.push({ id: U.uid('ar'), name, sort: s.areas.reduce((m, a) => Math.max(m, a.sort || 0), -1) + 1 });
      });
      draw();
    }

    async function renameArea(id) {
      const a = st().areas.find((x) => x.id === id);
      if (!a) return;
      const name = await POS.ui.prompt({
        title: '區域改名', value: a.name, maxlength: 12,
        validate: (v) => (v ? '' : '請輸入區域名稱'),
      });
      if (name == null) return;
      POS.store.commit((s) => {
        const t = s.areas.find((x) => x.id === id);
        if (t) t.name = name;
      });
      draw();
    }

    async function deleteArea(id) {
      const s = st();
      const a = s.areas.find((x) => x.id === id);
      if (!a) return;
      const n = s.tables.filter((t) => t.areaId === id).length;
      if (n) return toast('「' + a.name + '」還有 ' + n + ' 張桌子，請先刪除或改到其他區域', 'error');
      if (!(await POS.ui.confirm('刪除區域「' + a.name + '」？', { danger: true, okLabel: '刪除' }))) return undefined;
      POS.store.commit((s2) => {
        s2.areas = s2.areas.filter((x) => x.id !== id);
      });
      draw();
      return undefined;
    }

    async function addTable() {
      const s = st();
      const areas = U.sortBy(s.areas, 'sort');
      if (!areas.length) return toast('請先新增一個區域', 'error');
      let n = s.tables.length + 1;
      while (s.tables.some((t) => t.name === 'T' + n)) n++;
      const name = await POS.ui.prompt({
        title: '新增桌位',
        message: '桌名（例如 A8、包廂 2）。新增後可以在列表裡改區域和座位數。',
        value: 'T' + n,
        maxlength: 12,
        validate: (v) => (!v ? '請輸入桌名' : st().tables.some((t) => t.name === v) ? '已經有這個桌名' : ''),
      });
      if (name == null) return undefined;
      POS.store.commit((s2) => {
        s2.tables.push({
          id: U.uid('tb'), areaId: areas[0].id, name, seats: 4,
          sort: s2.tables.reduce((m, t) => Math.max(m, t.sort || 0), -1) + 1,
        });
      });
      draw();
      return undefined;
    }

    async function deleteTable(id) {
      const s = st();
      const t = s.tables.find((x) => x.id === id);
      if (!t) return undefined;
      if (s.openOrders[id]) return toast(t.name + ' 正在用餐，結帳後才能刪除', 'error');
      if (!(await POS.ui.confirm('刪除桌位「' + t.name + '」？', { danger: true, okLabel: '刪除' }))) return undefined;
      POS.store.commit((s2) => {
        s2.tables = s2.tables.filter((x) => x.id !== id);
      });
      draw();
      return undefined;
    }

    function moveTable(id, dir) {
      POS.store.commit((s) => {
        const list = U.sortBy(s.tables, 'sort');
        const i = list.findIndex((x) => x.id === id);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= list.length) return;
        const tmp = list[i];
        list[i] = list[j];
        list[j] = tmp;
        list.forEach((x, k) => {
          x.sort = k;
        });
      });
      draw();
    }

    async function backup() {
      let data;
      try {
        data = await POS.store.exportAll();
      } catch (err) {
        toast('備份失敗：' + err.message, 'error');
        return;
      }
      const d = new Date();
      const stamp = U.fmtDate(d) + '-' + U.pad2(d.getHours()) + U.pad2(d.getMinutes());
      U.download('POS備份-' + stamp + '.json', JSON.stringify(data), 'application/json');
      POS.store.commit((s) => {
        s.settings.lastBackupAt = Date.now();
      });
      toast('已下載備份檔，請存到隨身碟或雲端硬碟', 'ok');
      draw();
    }

    function restore(input) {
      const file = input.files && input.files[0];
      input.value = '';
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        let data;
        try {
          data = JSON.parse(String(reader.result));
        } catch (e) {
          toast('檔案格式不對，無法讀取', 'error');
          return;
        }
        const ok = await POS.ui.confirm(
          '用「' + file.name + '」還原？\n目前這台電腦上的所有資料會被備份檔的內容取代。',
          { danger: true, okLabel: '確定還原' }
        );
        if (!ok) return;
        try {
          await POS.store.importAll(data);
        } catch (err) {
          toast(err.message, 'error');
          return;
        }
        POS.auth.log('還原備份', file.name);
        toast('還原完成', 'ok');
        location.hash = '#/tables';
      };
      reader.readAsText(file);
    }

    async function startFresh() {
      const days = (await POS.history.listDays()).length;
      const pick = await POS.ui.choose({
        title: '開始正式營業',
        message:
          '會刪除所有訂單、出單和 ' + days + ' 天的報表紀錄（包含示範資料），而且無法復原。\n菜單、桌位和設定會保留。\n建議先下載一份備份。',
        options: [
          { label: '返回', value: null, kind: 'ghost' },
          { label: '先下載備份', value: 'backup', kind: '' },
          { label: '清除並開始營業', value: 'go', kind: 'danger' },
        ],
      });
      if (pick === 'backup') await backup();
      if (pick !== 'go') return;
      try {
        await POS.store.startFresh();
      } catch (err) {
        toast('清除失敗：' + err.message, 'error');
        return;
      }
      POS.auth.log('開始正式營業', '清除示範訂單與報表紀錄');
      toast('已清除，可以開始營業了', 'ok');
      location.hash = '#/tables';
    }

    async function resetDemo() {
      const ok = await POS.ui.confirm('所有資料（菜單、桌位、訂單、報表、設定）都會恢復成一開始的內容，你自己改過的會不見，而且無法復原。桌邊的掃碼點餐 QR 碼也要重印。確定嗎？', {
        danger: true,
        okLabel: '恢復',
      });
      if (!ok) return;
      try {
        await POS.store.resetDemo();
      } catch (err) {
        toast('恢復失敗：' + err.message, 'error');
        return;
      }
      toast('已恢復初始資料', 'ok');
      location.hash = '#/tables';
    }

    root.addEventListener('submit', (e) => {
      e.preventDefault();
      if (e.target.dataset.form === 'einv') saveEinv(e.target);
      else saveSettings(e.target);
    });
    root.addEventListener('change', (e) => {
      const el = e.target;
      if (el.dataset.field) updateTable(el);
      else if (el.dataset.action === 'restore') restore(el);
    });
    root.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-action]');
      if (!b || !root.contains(b)) return;
      const id = b.dataset.id;
      switch (b.dataset.action) {
        case 'area-add': addArea(); break;
        case 'area-rename': renameArea(id); break;
        case 'area-del': deleteArea(id); break;
        case 'tb-add': addTable(); break;
        case 'tb-del': deleteTable(id); break;
        case 'tb-up': moveTable(id, -1); break;
        case 'tb-down': moveTable(id, 1); break;
        case 'backup': backup(); break;
        case 'fresh': startFresh(); break;
        case 'demo': resetDemo(); break;
        case 'install': install(); break;
        case 'staff-add': addStaff(); break;
        case 'staff-pin': changePin(id); break;
        case 'staff-del': deleteStaff(id); break;
        case 'einv-status': einvStatus(); break;
        default: break;
      }
    });

    // 瀏覽器晚一點才告訴我們「可以安裝」時，重畫安裝區塊
    const onInstallReady = () => draw();
    document.addEventListener('pos:install-ready', onInstallReady);

    draw();
    return { leave: () => document.removeEventListener('pos:install-ready', onInstallReady) };
  }

  POS.views.settings = { render };
})();
