/* 員工、權限與操作紀錄（防弊）
   - 沒有設定任何員工時：不用登入，所有功能都能用（跟以前一樣）
   - 設定員工後：打開 POS 要先選人員並輸入 PIN；作廢、打折、刪除寄杯卡、改菜單、設定等要「店長」PIN 授權
   - 操作紀錄存在目前狀態（state.audit），最多保留 3,000 筆、90 天
   - PIN 只是店內防呆用的，不是銀行等級的安全機制 */
(function () {
  'use strict';
  const POS = window.POS;
  const U = POS.util;
  const { esc } = U;
  const SESSION_KEY = 'bistroPos.operator';
  const MAX_AUDIT = 3000;
  const KEEP_DAYS = 90;

  const st = () => POS.store.state;

  /** PIN 不直接存原文（只是避免被一眼看到） */
  function pinHash(pin) {
    let x = 5381;
    const str = 'bistroPos:' + String(pin);
    for (let i = 0; i < str.length; i++) x = ((x << 5) + x + str.charCodeAt(i)) >>> 0;
    return x.toString(36);
  }

  function staff() {
    return (st() && st().staff) || [];
  }
  function enabled() {
    return staff().length > 0;
  }
  function current() {
    if (!enabled()) return null;
    try {
      const id = sessionStorage.getItem(SESSION_KEY);
      return staff().find((p) => p.id === id) || null;
    } catch (e) {
      return null;
    }
  }
  function setCurrent(person) {
    try {
      if (person) sessionStorage.setItem(SESSION_KEY, person.id);
      else sessionStorage.removeItem(SESSION_KEY);
    } catch (e) {
      /* 無痕模式等不能用 sessionStorage 時，只在這次畫面有效 */
    }
    document.dispatchEvent(new CustomEvent('pos:operator'));
  }
  function isManager() {
    const p = current();
    return !enabled() || (p && p.role === 'manager');
  }
  function checkPin(pin, managersOnly) {
    const h = pinHash(pin);
    return staff().find((p) => p.pinHash === h && (!managersOnly || p.role === 'manager')) || null;
  }

  /** 數字鍵盤輸入 PIN 的對話框；回傳 Promise<符合的人員|null> */
  function pinDialog(opts) {
    return new Promise((resolve) => {
      let pin = '';
      let found = null;
      const wrap = document.createElement('div');
      function draw(err) {
        wrap.innerHTML =
          (opts.message ? '<p class="confirm-msg">' + esc(opts.message) + '</p>' : '') +
          (opts.people
            ? '<div class="chip-row" style="margin-bottom:12px">' +
              opts.people.map((p) => '<button type="button" class="chip' + (opts.selected === p.id ? ' on' : '') + '" data-person="' + esc(p.id) + '">' + esc(p.name) + (p.role === 'manager' ? ' <small>店長</small>' : '') + '</button>').join('') +
              '</div>'
            : '') +
          '<div class="pin-dots" aria-label="已輸入 ' + pin.length + ' 碼">' + '●'.repeat(pin.length) + '<span class="muted">' + '○'.repeat(Math.max(0, 4 - pin.length)) + '</span></div>' +
          (err ? '<p class="pin-err">' + esc(err) + '</p>' : '') +
          '<div class="keypad pin-pad">' +
          ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫']
            .map((k) => '<button type="button" class="key" data-k="' + k + '">' + k + '</button>')
            .join('') +
          '</div>';
      }
      draw();
      function attempt() {
        if (opts.people && !opts.selected) return draw('請先選人員');
        const person = checkPin(pin, opts.managersOnly);
        if (person && (!opts.selected || person.id === opts.selected)) {
          found = person;
          m.close(person);
          return undefined;
        }
        pin = '';
        return draw(opts.managersOnly ? 'PIN 不對，或不是店長的 PIN' : 'PIN 不對');
      }
      wrap.addEventListener('click', (e) => {
        const pb = e.target.closest('[data-person]');
        if (pb) {
          opts.selected = pb.dataset.person;
          pin = '';
          draw();
          return;
        }
        const kb = e.target.closest('[data-k]');
        if (!kb) return;
        const k = kb.dataset.k;
        if (k === 'C') pin = '';
        else if (k === '⌫') pin = pin.slice(0, -1);
        else if (pin.length < 6) pin += k;
        draw();
      });
      const onKey = (e) => {
        if (/^[0-9]$/.test(e.key) && pin.length < 6) {
          pin += e.key;
          draw();
        } else if (e.key === 'Backspace') {
          pin = pin.slice(0, -1);
          draw();
        } else if (e.key === 'Enter') attempt();
      };
      document.addEventListener('keydown', onKey);
      const m = POS.ui.modal({
        title: opts.title,
        body: wrap,
        persistent: !!opts.persistent,
        actions: (opts.persistent ? [] : [{ label: '取消', kind: 'ghost' }]).concat([
          { label: '確定', kind: 'primary', onClick: () => { attempt(); return false; } },
        ]),
        onClose: () => {
          document.removeEventListener('keydown', onKey);
          resolve(found);
        },
      });
    });
  }

  /** 選人員並輸入 PIN（開 POS、換人時） */
  async function loginDialog(persistent) {
    const people = staff();
    if (!people.length) return null;
    const person = await pinDialog({
      title: '請選擇人員並輸入 PIN',
      people,
      selected: current() ? current().id : people.length === 1 ? people[0].id : '',
      persistent,
    });
    if (person) {
      setCurrent(person);
      log('登入', person.name + ' 開始操作');
    }
    return person;
  }

  /**
   * 需要店長權限的操作：店長本人直接通過；員工要輸入店長 PIN
   * 回傳 Promise<{ ok, by }>，by 是授權的店長姓名（沒有設定員工時為空字串）
   */
  async function requireManager(actionLabel) {
    if (!enabled()) return { ok: true, by: '' };
    const p = current();
    if (p && p.role === 'manager') return { ok: true, by: p.name };
    const m = await pinDialog({ title: '需要店長授權', message: actionLabel + '：請店長輸入 PIN', managersOnly: true });
    return m ? { ok: true, by: m.name } : { ok: false, by: '' };
  }

  /** 記一筆操作紀錄 */
  function log(action, detail, approvedBy) {
    const s = st();
    if (!s) return;
    const p = current();
    const now = Date.now();
    s.audit = s.audit || [];
    s.audit.push({
      at: now,
      businessDate: U.businessDate(now, s.settings.dayCutoffHour),
      by: p ? p.name : '',
      approvedBy: approvedBy && (!p || approvedBy !== p.name) ? approvedBy : '',
      action,
      detail: detail || '',
    });
    const cutoff = now - KEEP_DAYS * 86400000;
    if (s.audit.length > MAX_AUDIT || (s.audit[0] && s.audit[0].at < cutoff)) {
      s.audit = s.audit.filter((a) => a.at >= cutoff).slice(-MAX_AUDIT);
    }
    POS.store.save();
  }

  /** 上方列的人員按鈕 */
  function updateChip() {
    const chip = document.getElementById('operator');
    if (!chip) return;
    const p = current();
    chip.hidden = !enabled();
    chip.textContent = p ? p.name + (p.role === 'manager' ? '（店長）' : '') : '未登入';
  }

  POS.auth = { pinHash, enabled, current, setCurrent, isManager, loginDialog, requireManager, log, updateChip, staff };
})();
