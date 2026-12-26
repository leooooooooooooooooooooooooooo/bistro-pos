/* 共用介面元件：對話框、確認、選擇、輸入、提示訊息、提示音、列印 */
(function () {
  'use strict';
  const POS = window.POS;
  const U = POS.util;
  const esc = U.esc;

  /* ---------- 提示訊息 ---------- */
  let toastTimer = null;
  function toast(message, kind) {
    let el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.className = 'toast show' + (kind ? ' toast-' + kind : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.className = 'toast';
    }, kind === 'error' ? 4200 : 2600);
  }

  /* ---------- 對話框 ---------- */
  const stack = [];

  /**
   * opts: { title, body: HTML 字串或節點, size: 'md'|'lg', persistent,
   *         actions: [{ label, kind, value, onClick(api) 回傳 false 可不關閉 }], onClose(value) }
   */
  function modal(opts) {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    const box = document.createElement('div');
    box.className = 'modal' + (opts.size ? ' modal-' + opts.size : '');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.tabIndex = -1;
    box.innerHTML =
      '<div class="modal-head"><h2 class="modal-title"></h2>' +
      '<button type="button" class="icon-btn modal-x" aria-label="關閉">✕</button></div>' +
      '<div class="modal-body"></div><div class="modal-actions"></div>';
    box.querySelector('.modal-title').textContent = opts.title || '';
    const body = box.querySelector('.modal-body');
    if (typeof opts.body === 'string') body.innerHTML = opts.body;
    else if (opts.body) body.appendChild(opts.body);
    const actionsEl = box.querySelector('.modal-actions');
    const prevFocus = document.activeElement;
    let closed = false;
    const api = { el: box, body, close };

    function close(result) {
      if (closed) return;
      closed = true;
      backdrop.remove();
      const i = stack.indexOf(api);
      if (i >= 0) stack.splice(i, 1);
      document.removeEventListener('keydown', onKey, true);
      if (prevFocus && prevFocus.focus && document.contains(prevFocus)) prevFocus.focus();
      if (opts.onClose) opts.onClose(result);
      if (!stack.length) document.dispatchEvent(new CustomEvent('pos:modals-closed'));
    }
    function onKey(e) {
      if (stack[stack.length - 1] !== api) return;
      if (e.key === 'Escape' && !opts.persistent) {
        e.preventDefault();
        close(undefined);
      } else if (e.key === 'Enter' && e.target && e.target.tagName === 'INPUT' && box.contains(e.target)) {
        const primary = actionsEl.querySelector('.btn-primary, .btn-ok, .btn-danger');
        if (primary && !primary.disabled) {
          e.preventDefault();
          primary.click();
        }
      }
    }

    (opts.actions || []).forEach((a) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn' + (a.kind ? ' btn-' + a.kind : '');
      b.textContent = a.label;
      b.addEventListener('click', () => {
        if (a.onClick && a.onClick(api) === false) return;
        close(a.value);
      });
      actionsEl.appendChild(b);
    });
    if (!actionsEl.children.length) actionsEl.remove();
    const x = box.querySelector('.modal-x');
    if (opts.persistent) x.remove();
    else x.addEventListener('click', () => close(undefined));
    backdrop.addEventListener('mousedown', (e) => {
      if (e.target === backdrop && !opts.persistent) close(undefined);
    });
    document.addEventListener('keydown', onKey, true);
    backdrop.appendChild(box);
    document.body.appendChild(backdrop);
    stack.push(api);
    // 平板上自動聚焦輸入框會一直跳出鍵盤，所以只聚焦有標 autofocus 的欄位
    const auto = box.querySelector('[autofocus]');
    setTimeout(() => (auto || box).focus(), 30);
    return api;
  }

  function messageHTML(message) {
    return message ? '<p class="confirm-msg">' + esc(message).replace(/\n/g, '<br>') + '</p>' : '';
  }

  /** 確認框：回傳 Promise<boolean> */
  function confirmBox(message, opts) {
    opts = opts || {};
    return new Promise((resolve) => {
      modal({
        title: opts.title || '請確認',
        body: messageHTML(message),
        actions: [
          { label: opts.cancelLabel || '取消', kind: 'ghost', value: false },
          { label: opts.okLabel || '確定', kind: opts.danger ? 'danger' : 'primary', value: true },
        ],
        onClose: (v) => resolve(v === true),
      });
    });
  }

  /** 多選一：options [{label, value, kind}]，回傳 Promise<value|null> */
  function choose(opts) {
    return new Promise((resolve) => {
      let picked = null;
      modal({
        title: opts.title || '',
        body: messageHTML(opts.message),
        actions: opts.options.map((o) => ({
          label: o.label,
          kind: o.kind,
          onClick: () => {
            picked = o.value;
          },
        })),
        onClose: () => resolve(picked),
      });
    });
  }

  /** 輸入框：回傳 Promise<字串|null> */
  function promptBox(opts) {
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.innerHTML =
        messageHTML(opts.message) +
        '<input class="input" autofocus type="' + esc(opts.type || 'text') + '"' +
        (opts.inputmode ? ' inputmode="' + esc(opts.inputmode) + '"' : '') +
        (opts.maxlength ? ' maxlength="' + Number(opts.maxlength) + '"' : '') + '>';
      const input = wrap.querySelector('input');
      input.value = opts.value == null ? '' : String(opts.value);
      if (opts.placeholder) input.placeholder = opts.placeholder;
      let result = null;
      modal({
        title: opts.title || '',
        body: wrap,
        actions: [
          { label: '取消', kind: 'ghost' },
          {
            label: opts.okLabel || '確定',
            kind: 'primary',
            onClick: () => {
              const v = input.value.trim();
              const err = opts.validate ? opts.validate(v) : '';
              if (err) {
                toast(err, 'error');
                return false;
              }
              result = v;
              return undefined;
            },
          },
        ],
        onClose: () => resolve(result),
      });
    });
  }

  /* ---------- 提示音（出單畫面收到新單、客人掃碼點餐） ---------- */
  let audioCtx = null;
  // 瀏覽器要使用者點過畫面才准放聲音：第一次點畫面時先把聲音準備好，之後收到新單才響得出來
  function unlockAudio() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      audioCtx = audioCtx || new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch (e) {
      /* 不能放聲音就算了 */
    }
  }
  document.addEventListener('pointerdown', unlockAudio, { once: true, capture: true });
  document.addEventListener('keydown', unlockAudio, { once: true, capture: true });
  function beep() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      audioCtx = audioCtx || new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      [0, 0.22].forEach((delay) => {
        const t0 = audioCtx.currentTime + delay;
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.value = 880;
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.exponentialRampToValueAtTime(0.25, t0 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(t0);
        osc.stop(t0 + 0.2);
      });
    } catch (e) {
      /* 瀏覽器還不允許播放聲音時就略過 */
    }
  }

  /* ---------- 列印（帳單、收據、日結用感熱紙寬度；桌邊 QR 碼用 A4：opts.page = 'a4'） ---------- */
  function printHTML(html, opts) {
    const area = document.getElementById('print-area');
    if (!area) return;
    area.innerHTML = html;
    area.className = opts && opts.page === 'a4' ? 'print-a4' : '';
    const clear = () => {
      area.innerHTML = '';
      area.className = '';
      window.removeEventListener('afterprint', clear);
    };
    window.addEventListener('afterprint', clear);
    window.print();
  }

  function receiptHTML(o, t, info) {
    const O = POS.orders;
    const set = POS.store.state.settings;
    const lines = o.lines.filter((l) => l.status !== 'void');
    const rows = lines
      .map((l) => {
        const opt = O.optionText(l);
        return (
          '<tr><td>' + esc(l.name) + ' ×' + l.qty +
          (opt ? '<div class="rc-sub">' + esc(opt) + '</div>' : '') +
          '</td><td class="num">' + U.num(l.unitPrice * l.qty) + '</td></tr>'
        );
      })
      .join('');
    const pays = (info.payments || [])
      .map((p) => '<tr><td>' + esc(p.method) + '</td><td class="num">' + U.num(p.received || p.amount) + '</td></tr>')
      .join('');
    return (
      '<div class="rc">' +
      '<h1>' + esc(set.storeName) + '</h1>' +
      '<p class="center">' + esc(info.title) + '</p>' +
      '<p>單號 #' + o.no + '　桌號 ' + esc(o.tableName) + '　' + o.guests + ' 人</p>' +
      '<p>' + U.fmtDateTime(info.time || Date.now()) + '</p><hr>' +
      '<table>' + rows + '</table><hr><table>' +
      '<tr><td>小計</td><td class="num">' + U.num(t.subtotal) + '</td></tr>' +
      (t.discountAmount
        ? '<tr><td>折扣 ' + esc(O.discountLabel(info.discount)) + '</td><td class="num">-' + U.num(t.discountAmount) + '</td></tr>'
        : '') +
      (t.serviceAmount ? '<tr><td>服務費</td><td class="num">' + U.num(t.serviceAmount) + '</td></tr>' : '') +
      '<tr class="rc-total"><td>總計</td><td class="num">' + U.money(t.total) + '</td></tr>' +
      pays +
      (info.change ? '<tr><td>找零</td><td class="num">' + U.num(info.change) + '</td></tr>' : '') +
      '</table><hr>' +
      (o.einv && o.einv.status === 'issued'
        ? '<p class="center rc-sub">電子發票 ' + esc(POS.einv.fmtNo(o.einv.no)) + (o.einv.mode === 'test' ? '（測試）' : '') + '<br>' + esc(POS.einv.buyerLabel(o.einv.buyer)) + '</p>'
        : '') +
      '<p class="center rc-sub">此為消費明細，非統一發票</p>' +
      '<p class="center">謝謝光臨，歡迎再來</p></div>'
    );
  }

  POS.print = {
    bill(order, totals, discount) {
      printHTML(receiptHTML(order, totals, { title: '帳單（結帳前確認用）', discount, time: Date.now() }));
    },
    receipt(closed) {
      printHTML(
        receiptHTML(closed, closed.totals, {
          title: '收據',
          discount: closed.discount,
          payments: closed.payments,
          change: closed.change,
          time: closed.closedAt,
        })
      );
    },
  };

  POS.ui = {
    toast, modal, confirm: confirmBox, choose, prompt: promptBox, beep, printHTML,
    isModalOpen: () => stack.length > 0,
  };
})();
