/* 客人的掃碼點餐頁
   - 網址：order/?t=桌碼&api=雲端網址（掃桌上的 QR 碼，雲端會自動轉到這裡）
   - 試用：order/index.html?demo=1&t=桌碼（在店裡的平板試：菜單讀這台 POS 的、送出的單也存在這台，不用雲端）
   - 菜單格式、檢查規則和 POS 共用 ../js/qrmenu.js；雲端（bistro-cloud/worker.js）收單時會再檢查一次
   - 購物車、送出的單存在這支手機：同一桌 4 小時內重新整理還在 */
(function () {
  'use strict';
  const POS = window.POS;
  const U = POS.util;
  const Q = POS.qrmenu;
  const esc = U.esc;
  const money = U.money;
  const DEMO_PREFIX = 'bistroPos.v1.qrDemo.';
  const CART_TTL = 4 * 3600000;
  const SENT_TTL = 6 * 3600000;
  const MENU_STALE_MS = 60000;

  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const code = String(params.get('t') || '').trim().toUpperCase();
  const demo = params.get('demo') === '1';
  const api = demo ? '' : cleanApi(params.get('api'));

  const S = {
    menu: null,
    idx: null,
    table: null,
    loadedAt: 0,
    cart: [], // [{ i, q, c: [選項 id], n }]
    sent: [], // [{ id, token, at, total, count, text, status, reason }]
    guests: 0,
    pendingId: '', // 送出失敗重送時沿用同一個單號，雲端才不會收兩次
    submitting: false,
    sheet: null,
    skipPop: 0,
    trackTimer: null,
  };

  /* ---------- 小工具 ---------- */
  function cleanApi(v) {
    try {
      const u = new URL(String(v || ''));
      const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
      if (u.protocol === 'https:' || (u.protocol === 'http:' && local)) return u.origin;
    } catch (e) {
      /* 網址不對 */
    }
    return '';
  }
  function store(key, value) {
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      /* 無痕模式存不了就算了 */
    }
  }
  function read(key) {
    try {
      return JSON.parse(localStorage.getItem(key) || 'null');
    } catch (e) {
      return null;
    }
  }
  function randomId(prefix) {
    const a = new Uint8Array(12);
    crypto.getRandomValues(a);
    return prefix + Array.from(a, (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'.charAt(b % 36)).join('');
  }
  function clientId() {
    let id = read('bistroQr.cid');
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{8,48}$/.test(id)) {
      id = randomId('c_');
      store('bistroQr.cid', id);
    }
    return id;
  }
  let toastTimer = null;
  function toast(text, kind) {
    const el = $('toast');
    el.textContent = text;
    el.className = 'toast show' + (kind ? ' toast-' + kind : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.className = 'toast';
    }, kind === 'error' ? 4500 : 2400);
  }
  async function fetchJson(url, opts) {
    opts = opts || {};
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 15000) : null;
    let res;
    try {
      res = await fetch(url, {
        method: opts.method || 'GET',
        headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
        body: opts.body ? JSON.stringify(opts.body) : undefined,
        cache: 'no-store',
        signal: ctrl ? ctrl.signal : undefined,
      });
    } catch (e) {
      const err = new Error(navigator.onLine === false ? '手機沒有網路，連上網路後再試一次' : '網路不穩，請再試一次');
      err.code = 'network';
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
    let data = null;
    try {
      data = await res.json();
    } catch (e) {
      data = null;
    }
    if (!res.ok) {
      const err = new Error((data && data.message) || '發生錯誤（' + res.status + '），請稍後再試');
      err.code = data && data.error;
      err.status = res.status;
      err.data = data;
      throw err;
    }
    if (!data || typeof data !== 'object') {
      // 雲端剛好在更新程式：請客人再試一次（送單有單號，重送不會變兩張）
      const err = new Error('網路不穩，請再試一次');
      err.code = 'network';
      throw err;
    }
    return data;
  }

  /* ---------- 照片 ---------- */
  const demoUrls = new Map();
  function readDemoPhoto(id) {
    return new Promise((resolve) => {
      if (!window.indexedDB) return resolve(null);
      let req;
      try {
        req = indexedDB.open('bistroPosPhotos', 1);
      } catch (e) {
        return resolve(null);
      }
      // 這台不是 POS（沒有照片資料庫）：不要幫它建一個
      req.onupgradeneeded = () => req.transaction.abort();
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
      req.onsuccess = () => {
        const db = req.result;
        try {
          const g = db.transaction('photos', 'readonly').objectStore('photos').get(id);
          g.onsuccess = () => {
            resolve(g.result && g.result.blob ? g.result.blob : null);
            db.close();
          };
          g.onerror = () => {
            resolve(null);
            db.close();
          };
        } catch (e) {
          resolve(null);
          db.close();
        }
      };
      return undefined;
    });
  }
  function photoUrl(ref) {
    if (!ref) return '';
    if (/^photos\/[A-Za-z0-9_-]+\.(webp|jpe?g|png)$/.test(ref)) return '../' + ref;
    if (!/^idb:[A-Za-z0-9_-]{1,40}$/.test(ref)) return '';
    if (api) return api + '/api/photos/' + encodeURIComponent(ref.slice(4));
    if (!demo) return '';
    if (demoUrls.has(ref)) return demoUrls.get(ref);
    demoUrls.set(ref, '');
    readDemoPhoto(ref.slice(4)).then((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      demoUrls.set(ref, url);
      document.querySelectorAll('img[data-ph]').forEach((el) => {
        if (el.getAttribute('data-ph') === ref) el.src = url;
      });
    });
    return '';
  }
  function img(ref, cls, eager) {
    const url = photoUrl(ref);
    return (
      '<img class="' + cls + '" alt=""' + (eager ? '' : ' loading="lazy"') + ' decoding="async" data-ph="' + esc(ref) + '"' +
      (url ? ' src="' + esc(url) + '"' : '') + '>'
    );
  }
  document.addEventListener(
    'error',
    (e) => {
      const t = e.target;
      if (t && t.tagName === 'IMG' && t.hasAttribute('data-ph')) t.classList.add('ph-broken');
    },
    true
  );

  /* ---------- 菜單 ---------- */
  async function fetchMenu() {
    if (demo) {
      const s = read('bistroPos.v1.state');
      if (!s || !Array.isArray(s.items)) {
        const err = new Error('這台裝置沒有 POS 的資料，試用模式要在店裡的 POS 裝置上開');
        err.code = 'nodemo';
        throw err;
      }
      const t = (s.tables || []).find((x) => x && x.qr === code);
      return { menu: Q.snapshot(s), table: t ? { code, name: t.name } : null };
    }
    if (!api) {
      const err = new Error('這個網址不完整，請重新掃桌上的 QR 碼');
      err.code = 'nolink';
      throw err;
    }
    return fetchJson(api + '/api/menu?t=' + encodeURIComponent(code));
  }

  async function loadMenu(quiet) {
    try {
      const res = await fetchMenu();
      if (!res.menu || !Array.isArray(res.menu.items)) throw new Error('菜單格式不對，請洽服務人員');
      S.menu = res.menu;
      S.idx = Q.index(res.menu);
      S.table = res.table || null;
      S.loadedAt = Date.now();
      renderAll();
    } catch (e) {
      if (quiet && S.menu) return; // 背景更新失敗：先用原本的菜單
      renderError(e);
    }
  }

  function canOrder() {
    if (!S.menu) return { ok: false, why: '菜單還沒載入' };
    if (!code) return { ok: false, why: '請掃桌上的 QR 碼點餐' };
    if (!S.table) return { ok: false, why: '這個 QR 碼已經不能用了，請洽服務人員' };
    if (S.menu.open === false) return { ok: false, why: '目前暫停掃碼點餐，請洽服務人員' };
    return { ok: true, why: '' };
  }

  function renderError(e) {
    $('cats').hidden = true;
    $('cartbar').hidden = true;
    const text =
      e.code === 'nomenu' ? '店家還沒準備好掃碼點餐，請洽服務人員。' : e.message || '菜單載入失敗';
    $('menu').innerHTML =
      '<div class="state"><p>' + esc(text) + '</p>' +
      (e.code === 'nolink' || e.code === 'nodemo' ? '' : '<button type="button" class="btn" data-act="reload">重新載入</button>') + '</div>';
  }

  function renderBanners() {
    const can = canOrder();
    const m = S.menu;
    let html = '';
    if (demo) html += '<div class="banner banner-demo">試用模式：送出的單只會出現在這台裝置的 POS「掃碼」頁。</div>';
    if (m && m.notice) html += '<div class="banner">' + esc(m.notice) + '</div>';
    if (m && !can.ok) html += '<div class="banner banner-warn">' + esc(can.why) + '</div>';
    $('banners').innerHTML = html;
  }

  function itemRow(it, counts) {
    const n = counts[it.id] || 0;
    const desc = it.courses && it.courses.length ? '內容：' + it.courses.join('、') : '';
    return (
      '<li><button type="button" class="item' + (it.soldOut ? ' is-out' : '') + (it.photo ? ' has-pic' : '') + '" data-item="' + esc(it.id) + '"' +
      (it.soldOut ? ' aria-disabled="true"' : '') + '>' +
      '<span class="i-text"><span class="i-name">' + esc(it.name) + '</span>' +
      (desc ? '<span class="i-desc">' + esc(desc) + '</span>' : '') +
      '<span class="i-price">' + money(it.price) + (it.groups.length ? '<span class="i-more">可選</span>' : '') +
      (it.soldOut ? '<span class="i-out">售完</span>' : '') + '</span></span>' +
      (it.photo ? '<span class="i-pic">' + img(it.photo, '') + '</span>' : '') +
      (n ? '<span class="i-badge" aria-label="購物車裡有 ' + n + ' 份">' + n + '</span>' : '') +
      '</button></li>'
    );
  }

  function cartCounts() {
    const counts = {};
    S.cart.forEach((l) => {
      counts[l.i] = (counts[l.i] || 0) + l.q;
    });
    return counts;
  }

  function renderMenu() {
    const m = S.menu;
    const counts = cartCounts();
    const byCat = new Map(m.cats.map((c) => [c.id, []]));
    m.items.forEach((it) => {
      if (byCat.has(it.cat)) byCat.get(it.cat).push(it);
    });
    $('cats').innerHTML = m.cats
      .map((c, i) => '<a href="#c-' + esc(c.id) + '" class="cat' + (i === 0 ? ' on' : '') + '" data-cat="' + esc(c.id) + '">' + esc(c.name) + '</a>')
      .join('');
    $('cats').hidden = !m.cats.length;
    $('menu').innerHTML = m.cats.length
      ? m.cats
          .map(
            (c) =>
              '<section class="sec" id="c-' + esc(c.id) + '" data-cat="' + esc(c.id) + '"><h2>' + esc(c.name) + '</h2>' +
              '<ul class="items">' + byCat.get(c.id).map((it) => itemRow(it, counts)).join('') + '</ul></section>'
          )
          .join('') + '<p class="foot-note">照片僅供參考，以實際餐點為準' + (m.service ? '・另收 ' + m.service + '% 服務費' : '') + '</p>'
      : '<div class="state"><p>店家還沒有放菜單，請洽服務人員。</p></div>';
  }

  function renderHeader() {
    const m = S.menu;
    $('store').textContent = m.name || '掃碼點餐';
    document.title = (m.name ? m.name + '｜' : '') + '掃碼點餐';
    const chip = $('table');
    chip.hidden = !S.table;
    chip.textContent = S.table ? '桌號 ' + S.table.name : '';
    renderMine();
  }

  function renderAll() {
    renderHeader();
    renderBanners();
    renderMenu();
    renderCartBar();
    spy();
  }

  /* ---------- 分類列：捲到哪個分類就亮哪個 ---------- */
  let spyQueued = false;
  function spy() {
    spyQueued = false;
    const cats = $('cats');
    if (cats.hidden) return;
    const top = cats.getBoundingClientRect().bottom + 8;
    let current = null;
    document.querySelectorAll('.sec').forEach((sec) => {
      if (sec.getBoundingClientRect().top <= top) current = sec.dataset.cat;
    });
    if (!current) {
      const first = document.querySelector('.sec');
      current = first ? first.dataset.cat : null;
    }
    cats.querySelectorAll('.cat').forEach((a) => {
      const on = a.dataset.cat === current;
      if (on && !a.classList.contains('on')) {
        cats.scrollTo({ left: a.offsetLeft - cats.clientWidth / 2 + a.clientWidth / 2, behavior: 'smooth' });
      }
      a.classList.toggle('on', on);
    });
  }
  window.addEventListener(
    'scroll',
    () => {
      if (spyQueued) return;
      spyQueued = true;
      requestAnimationFrame(spy);
    },
    { passive: true }
  );
  function goCat(id) {
    const sec = document.getElementById('c-' + id);
    if (!sec) return;
    const offset = $('cats').getBoundingClientRect().height;
    window.scrollTo({ top: sec.getBoundingClientRect().top + window.scrollY - offset + 1, behavior: 'smooth' });
  }

  /* ---------- 底部的購物車列 ---------- */
  function cartTotals() {
    let count = 0;
    let total = 0;
    let bad = 0;
    S.cart.forEach((l) => {
      const x = S.idx ? Q.checkLine(S.idx, l) : { ok: false };
      count += l.q;
      if (x.ok) total += x.unit * x.qty;
      else bad++;
    });
    return { count, total, bad };
  }
  function renderCartBar() {
    const bar = $('cartbar');
    const t = cartTotals();
    const waiting = S.sent.filter((o) => o.status === 'new').length;
    if (t.count) {
      bar.innerHTML =
        '<button type="button" class="cartbar-btn" data-act="cart"><span class="cb-count">' + t.count + '</span>' +
        '<span class="cb-text">' + (t.bad ? '購物車裡有 ' + t.bad + ' 項不能點' : '查看購物車') + '</span>' +
        '<span class="cb-total">' + money(t.total) + '</span></button>';
    } else if (S.sent.length) {
      bar.innerHTML =
        '<button type="button" class="cartbar-btn cartbar-mine" data-act="mine"><span class="cb-text">' +
        (waiting ? '我的點餐：' + waiting + ' 張等店員確認' : '我的點餐（' + S.sent.length + ' 張）') + '</span><span class="cb-go">看狀態 ›</span></button>';
    } else {
      bar.innerHTML = '';
    }
    bar.hidden = !bar.innerHTML;
    document.body.classList.toggle('has-bar', !bar.hidden);
  }
  function renderMine() {
    const btn = $('mine');
    const waiting = S.sent.filter((o) => o.status === 'new').length;
    btn.hidden = !S.sent.length;
    btn.textContent = waiting ? '我的點餐（' + waiting + ' 張等確認）' : '我的點餐';
    btn.classList.toggle('is-waiting', !!waiting);
  }

  /* ---------- 底部彈出的面板（餐點、購物車、我的點餐）：手機的「返回」可以關掉 ---------- */
  function openSheet(opts) {
    const reuse = !!S.sheet;
    if (S.sheet) closeSheet({ keepHistory: true });
    const back = document.createElement('div');
    back.className = 'sheet-back';
    const sheet = document.createElement('div');
    sheet.className = 'sheet' + (opts.cls ? ' ' + opts.cls : '');
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-label', opts.label || '');
    sheet.tabIndex = -1;
    sheet.innerHTML = '<button type="button" class="sheet-x" aria-label="關閉" data-act="close">✕</button><div class="sheet-body"></div><div class="sheet-foot"></div>';
    back.appendChild(sheet);
    back.addEventListener('click', (e) => {
      if (e.target === back) closeSheet();
    });
    document.body.appendChild(back);
    document.body.classList.add('no-scroll');
    const prevFocus = reuse && S.prevFocus ? S.prevFocus : document.activeElement;
    S.sheet = { back, sheet, body: sheet.querySelector('.sheet-body'), foot: sheet.querySelector('.sheet-foot'), onClose: opts.onClose, prevFocus };
    S.prevFocus = prevFocus;
    if (!reuse) {
      try {
        history.pushState({ sheet: 1 }, '');
        S.sheet.pushed = true;
      } catch (e) {
        S.sheet.pushed = false;
      }
    } else {
      S.sheet.pushed = S.lastPushed;
    }
    setTimeout(() => sheet.focus(), 30);
    return S.sheet;
  }
  function closeSheet(opts) {
    opts = opts || {};
    const sh = S.sheet;
    if (!sh) return;
    S.sheet = null;
    S.lastPushed = sh.pushed;
    sh.back.remove();
    document.body.classList.remove('no-scroll');
    if (sh.onClose) sh.onClose();
    if (opts.keepHistory) return;
    if (sh.pushed && !opts.fromPop) {
      S.skipPop++;
      history.back();
    }
    const pf = sh.prevFocus;
    S.prevFocus = null;
    if (pf && pf.focus && document.contains(pf)) pf.focus();
  }
  window.addEventListener('popstate', () => {
    if (S.skipPop > 0) {
      S.skipPop--;
      return;
    }
    if (S.sheet) closeSheet({ fromPop: true });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && S.sheet) closeSheet();
  });

  /* ---------- 餐點：選項、數量、備註 ---------- */
  function sameLine(a, b) {
    return a.i === b.i && a.n === b.n && a.c.slice().sort().join('|') === b.c.slice().sort().join('|');
  }

  function openItem(id, editIndex) {
    const it = S.idx && S.idx.items.get(id);
    if (!it || it.soldOut) return;
    const editing = editIndex != null ? S.cart[editIndex] : null;
    const picked = new Set(editing ? editing.c : []);
    if (!editing) {
      it.groups.forEach((gid) => {
        const g = S.idx.groups.get(gid);
        if (g && !g.multi && g.def && g.choices.some((c) => c.id === g.def)) picked.add(g.def);
      });
    }
    let qty = editing ? editing.q : 1;
    let note = editing ? editing.n : '';
    let flash = '';
    const sh = openSheet({ cls: 'sheet-item', label: it.name });

    function shown() {
      const gs = Q.groupsFor(S.idx, it, picked);
      // 不用再選的群組（例如取消了飲料，甜度冰塊就不用選）裡選過的拿掉
      const keep = new Set();
      gs.forEach((g) => g.choices.forEach((c) => keep.add(c.id)));
      Array.from(picked).forEach((cid) => {
        if (!keep.has(cid)) picked.delete(cid);
      });
      return gs;
    }
    function missing(gs) {
      return gs.filter((g) => g.required && g.choices.length && !g.choices.some((c) => picked.has(c.id)));
    }
    function unit(gs) {
      let p = it.price;
      gs.forEach((g) => g.choices.forEach((c) => {
        if (picked.has(c.id)) p += c.price;
      }));
      return p;
    }
    function groupHtml(g) {
      const rule = g.required ? (g.multi ? '必選，可複選' : '必選') : g.multi ? '可複選' : '可不選';
      const compact = g.choices.length <= 6 && g.choices.every((c) => c.name.length <= 4 && !c.price);
      return (
        '<fieldset class="og' + (flash === g.id ? ' og-flash' : '') + '" id="og-' + esc(g.id) + '">' +
        '<legend><span>' + esc(g.name) + '</span><span class="og-rule' + (g.required ? ' req' : '') + '">' + rule + '</span></legend>' +
        '<div class="' + (compact ? 'chips' : 'choices') + '">' +
        g.choices
          .map((c) => {
            const on = picked.has(c.id);
            return (
              '<button type="button" class="ch' + (on ? ' on' : '') + (g.multi ? ' multi' : '') + '" role="' + (g.multi ? 'checkbox' : 'radio') + '" aria-checked="' + on + '" ' +
              'data-g="' + esc(g.id) + '" data-c="' + esc(c.id) + '"><span class="ch-mark" aria-hidden="true"></span>' +
              '<span class="ch-name">' + esc(c.name) + '</span>' + (c.price ? '<span class="ch-price">+' + U.num(c.price) + '</span>' : '') + '</button>'
            );
          })
          .join('') +
        '</div></fieldset>'
      );
    }
    function draw() {
      const gs = shown();
      const noteEl = sh.body.querySelector('.note');
      if (noteEl) note = noteEl.value;
      const scroll = sh.body.scrollTop;
      sh.body.innerHTML =
        (it.photo ? '<div class="hero">' + img(it.photo, '', true) + '</div>' : '') +
        '<div class="item-head"><h2>' + esc(it.name) + '</h2><div class="item-price">' + money(it.price) + '</div>' +
        (it.courses && it.courses.length ? '<p class="item-desc">內容：' + esc(it.courses.join('、')) + '</p>' : '') + '</div>' +
        gs.map(groupHtml).join('') +
        '<div class="og og-qty"><div class="og-title">數量</div><div class="stepper">' +
        '<button type="button" class="step" data-q="-1" aria-label="減少"' + (qty <= 1 ? ' disabled' : '') + '>−</button>' +
        '<span class="step-n" aria-live="polite">' + qty + '</span>' +
        '<button type="button" class="step" data-q="1" aria-label="增加"' + (qty >= Q.LIMITS.qty ? ' disabled' : '') + '>＋</button></div></div>' +
        '<label class="og og-note"><span class="og-title">備註<span class="og-rule">可不填</span></span>' +
        '<input class="note" type="text" maxlength="' + Q.LIMITS.note + '" placeholder="例如：不要香菜、醬另外放" value="' + esc(note) + '"></label>';
      sh.body.scrollTop = scroll;
      drawFoot(gs);
    }
    function drawFoot(gs) {
      const miss = missing(gs);
      const can = canOrder();
      sh.foot.innerHTML =
        '<button type="button" class="btn btn-main" data-act="add">' +
        (miss.length ? '請選擇：' + esc(miss.map((g) => g.name).join('、')) : (editing ? '更新・' : '加入購物車・') + money(unit(gs) * qty)) +
        '</button>' + (can.ok ? '' : '<p class="foot-warn">' + esc(can.why) + '（可以先看、先放購物車）</p>');
    }
    function add() {
      const gs = shown();
      const miss = missing(gs);
      if (miss.length) {
        flash = miss[0].id;
        draw();
        const el = document.getElementById('og-' + miss[0].id);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(() => {
          flash = '';
        }, 1200);
        return;
      }
      const noteEl = sh.body.querySelector('.note');
      const line = { i: it.id, q: qty, c: Array.from(picked), n: Q.cleanNote(noteEl ? noteEl.value : note) };
      if (editing) {
        S.cart.splice(editIndex, 1);
      }
      const same = S.cart.find((l) => sameLine(l, line));
      if (same) same.q = Math.min(Q.LIMITS.qty, same.q + line.q);
      else S.cart.push(line);
      cartChanged();
      if (editing) {
        openCart();
        return;
      }
      closeSheet();
      toast('已加入購物車：' + it.name + (qty > 1 ? ' × ' + qty : ''), 'ok');
    }

    sh.sheet.addEventListener('click', (e) => {
      const ch = e.target.closest('[data-c]');
      if (ch) {
        const g = S.idx.groups.get(ch.dataset.g);
        const cid = ch.dataset.c;
        if (!g) return;
        if (g.multi) {
          if (picked.has(cid)) picked.delete(cid);
          else picked.add(cid);
        } else {
          const was = picked.has(cid);
          g.choices.forEach((c) => picked.delete(c.id));
          if (!was || g.required) picked.add(cid);
        }
        draw();
        return;
      }
      const step = e.target.closest('[data-q]');
      if (step) {
        qty = Math.max(1, Math.min(Q.LIMITS.qty, qty + Number(step.dataset.q)));
        draw();
        return;
      }
      const act = e.target.closest('[data-act]');
      if (!act) return;
      if (act.dataset.act === 'add') add();
      else if (act.dataset.act === 'close') closeSheet();
    });
    sh.sheet.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.classList.contains('note')) {
        e.preventDefault();
        e.target.blur();
      }
    });
    draw();
  }

  /* ---------- 購物車 ---------- */
  function cartChanged() {
    S.pendingId = '';
    store('bistroQr.cart.' + code, S.cart.length ? { at: Date.now(), lines: S.cart } : null);
    renderMenu();
    renderCartBar();
    spy();
  }
  function firstVisit() {
    return !S.sent.some((o) => o.status !== 'rejected');
  }

  function openCart() {
    if (!S.cart.length) {
      if (S.sheet) closeSheet();
      return;
    }
    const sh = openSheet({ cls: 'sheet-cart', label: '購物車' });
    function draw() {
      if (!S.cart.length) {
        closeSheet();
        return;
      }
      const checked = S.cart.map((l) => Q.checkLine(S.idx, l));
      const total = checked.reduce((n, x) => n + (x.ok ? x.unit * x.qty : 0), 0);
      const bad = checked.filter((x) => !x.ok).length;
      const can = canOrder();
      sh.body.innerHTML =
        '<h2 class="sheet-title">購物車' + (S.table ? '<span class="muted">・桌號 ' + esc(S.table.name) + '</span>' : '') + '</h2>' +
        '<ul class="cart">' +
        S.cart
          .map((l, i) => {
            const x = checked[i];
            const item = S.idx.items.get(l.i);
            const name = item ? item.name : '（菜單上沒有這道了）';
            const opts = x.ok ? Q.pickText(x.picks) : '';
            return (
              '<li class="' + (x.ok ? '' : 'is-bad') + '"><div class="c-main">' +
              '<div class="c-name">' + esc(name) + '</div>' +
              (opts ? '<div class="c-opt">' + esc(opts) + '</div>' : '') +
              (l.n ? '<div class="c-note">備註：' + esc(l.n) + '</div>' : '') +
              (x.ok ? '' : '<div class="c-bad">' + esc(x.why) + '，請移除</div>') +
              '<div class="c-tools">' +
              '<button type="button" class="step step-sm" data-line="' + i + '" data-d="-1" aria-label="減少">−</button>' +
              '<span class="step-n">' + l.q + '</span>' +
              '<button type="button" class="step step-sm" data-line="' + i + '" data-d="1" aria-label="增加"' + (l.q >= Q.LIMITS.qty ? ' disabled' : '') + '>＋</button>' +
              (x.ok && item && item.groups.length ? '<button type="button" class="link" data-edit="' + i + '">改選項</button>' : '') +
              '<button type="button" class="link link-danger" data-del="' + i + '">移除</button></div></div>' +
              '<div class="c-amt">' + (x.ok ? money(x.unit * x.qty) : '—') + '</div></li>'
            );
          })
          .join('') +
        '</ul>' +
        '<div class="sum"><span>小計</span><b>' + money(total) + '</b></div>' +
        (S.menu.service ? '<p class="muted small">另收 ' + S.menu.service + '% 服務費，結帳時一起算。</p>' : '') +
        (firstVisit()
          ? '<div class="og"><div class="og-title">幾位用餐？<span class="og-rule">可不選，方便我們準備餐具</span></div><div class="chips">' +
            [1, 2, 3, 4, 5, 6, 7, 8]
              .map((n) => '<button type="button" class="ch' + (S.guests === n ? ' on' : '') + '" role="radio" aria-checked="' + (S.guests === n) + '" data-g="' + n + '"><span class="ch-mark" aria-hidden="true"></span><span class="ch-name">' + n + (n === 8 ? '+' : '') + ' 位</span></button>')
              .join('') +
            '</div></div>'
          : '');
      sh.foot.innerHTML =
        '<button type="button" class="btn btn-main" data-act="submit"' + (S.submitting || bad || !can.ok ? ' disabled' : '') + '>' +
        (S.submitting ? '送出中…' : '送出點餐・' + money(total)) + '</button>' +
        (bad ? '<p class="foot-warn">有 ' + bad + ' 項不能點，請先移除</p>' : can.ok ? '<p class="foot-tip">送出後請稍候，店員確認就會開始製作</p>' : '<p class="foot-warn">' + esc(can.why) + '</p>');
    }
    sh.sheet.addEventListener('click', (e) => {
      const d = e.target.closest('[data-d]');
      if (d) {
        const l = S.cart[Number(d.dataset.line)];
        if (!l) return;
        l.q = Math.min(Q.LIMITS.qty, l.q + Number(d.dataset.d));
        if (l.q <= 0) S.cart.splice(Number(d.dataset.line), 1);
        cartChanged();
        draw();
        return;
      }
      const del = e.target.closest('[data-del]');
      if (del) {
        S.cart.splice(Number(del.dataset.del), 1);
        cartChanged();
        draw();
        return;
      }
      const ed = e.target.closest('[data-edit]');
      if (ed) {
        const l = S.cart[Number(ed.dataset.edit)];
        if (l) openItem(l.i, Number(ed.dataset.edit));
        return;
      }
      const g = e.target.closest('[data-g]');
      if (g) {
        const n = Number(g.dataset.g);
        S.guests = S.guests === n ? 0 : n;
        draw();
        return;
      }
      const act = e.target.closest('[data-act]');
      if (!act) return;
      if (act.dataset.act === 'submit') submit(draw);
      else if (act.dataset.act === 'close') closeSheet();
    });
    draw();
  }

  /* ---------- 送出 ---------- */
  function submitDemo(order, checked) {
    const now = Date.now();
    const rec = {
      id: order.id, t: code, tname: S.table ? S.table.name : '', g: order.g, cid: order.cid,
      lines: checked.lines.map((x) => ({
        i: x.item.id, q: x.qty, c: x.picks.map((p) => p.choice.id), n: x.note, name: x.item.name, opts: Q.pickText(x.picks), unit: x.unit,
      })),
      total: checked.total, at: now, up: now, status: 'new', reason: '', token: 'demo',
    };
    try {
      localStorage.setItem(DEMO_PREFIX + order.id, JSON.stringify(rec));
    } catch (e) {
      throw new Error('這台裝置存不了資料，試用模式不能送單');
    }
    return { ok: true, id: order.id, token: 'demo', total: checked.total, status: 'new' };
  }

  async function submit(redraw) {
    if (S.submitting) return;
    const can = canOrder();
    if (!can.ok) {
      toast(can.why, 'error');
      return;
    }
    const lines = S.cart.map((l) => ({ i: l.i, q: l.q, c: l.c.slice(), n: l.n }));
    const checked = Q.checkOrder(S.idx, lines);
    if (!checked.ok) {
      redraw();
      return;
    }
    S.pendingId = S.pendingId || randomId('o_');
    const order = { id: S.pendingId, cid: clientId(), t: code, lines, g: S.guests || 0 };
    S.submitting = true;
    redraw();
    try {
      const res = demo ? submitDemo(order, checked) : await fetchJson(api + '/api/orders', { method: 'POST', body: order });
      const count = lines.reduce((n, l) => n + l.q, 0);
      const names = checked.lines.map((x) => x.item.name + (x.qty > 1 ? '×' + x.qty : '')).join('、');
      if (!S.sent.some((o) => o.id === order.id)) {
        S.sent.push({ id: order.id, token: res.token, at: Date.now(), total: res.total != null ? res.total : checked.total, count, text: names, status: res.status || 'new', reason: '' });
      }
      saveSent();
      S.cart = [];
      S.guests = 0;
      S.submitting = false;
      cartChanged();
      openMine(true);
      track(1500);
    } catch (e) {
      S.submitting = false;
      if (e.code === 'invalid' || e.code === 'closed' || e.code === 'table') {
        await loadMenu(true); // 可能剛好售完或暫停：更新菜單，讓購物車標出不能點的
        S.pendingId = '';
      }
      toast(e.code === 'network' ? '送不出去：' + e.message + '（單子還在購物車）' : e.message, 'error');
      if (S.sheet) redraw();
    }
  }

  /* ---------- 我的點餐：送出的單、店員有沒有確認 ---------- */
  function saveSent() {
    store('bistroQr.sent.' + code, S.sent.length ? { at: Date.now(), list: S.sent } : null);
    renderMine();
    renderCartBar();
  }
  function statusHtml(o) {
    if (o.status === 'accepted') {
      return '<span class="st st-ok">✓ 店員已確認，開始準備</span>' + (o.reason ? '<div class="st-why">' + esc(o.reason) + '</div>' : '');
    }
    if (o.status === 'rejected') {
      return '<span class="st st-no">✕ 店員沒有接這張單</span>' + (o.reason ? '<div class="st-why">原因：' + esc(o.reason) + '</div>' : '');
    }
    if (o.status === 'lost') return '<span class="st st-no">查不到這張單，請洽服務人員</span>';
    return '<span class="st st-wait"><span class="dot" aria-hidden="true"></span>已送出，等店員確認…</span>';
  }
  function openMine(justSent) {
    if (!S.sent.length) return;
    const sh = openSheet({ cls: 'sheet-mine', label: '我的點餐' });
    function draw() {
      sh.body.innerHTML =
        (justSent ? '<div class="sent-hero"><div class="sent-icon" aria-hidden="true">✓</div><h2>已送出！</h2><p>店員確認後就會開始製作，這個畫面會自動更新。</p></div>' : '<h2 class="sheet-title">我的點餐</h2>') +
        '<ul class="mine-list">' +
        S.sent
          .slice()
          .reverse()
          .map(
            (o) =>
              '<li><div class="m-top"><span class="m-time">' + U.fmtTime(o.at) + '</span><span class="m-total">' + money(o.total) + '</span></div>' +
              '<div class="m-text">' + esc(o.text || o.count + ' 項') + '</div>' + statusHtml(o) + '</li>'
          )
          .join('') +
        '</ul><p class="muted small">要加點、改單或有問題，也可以直接找店員。</p>';
      sh.foot.innerHTML = '<button type="button" class="btn btn-main" data-act="close">繼續看菜單</button>';
    }
    S.redrawMine = draw;
    sh.onClose = () => {
      S.redrawMine = null;
    };
    sh.sheet.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]');
      if (act && act.dataset.act === 'close') closeSheet();
    });
    draw();
  }

  function readDemoStatus(id) {
    const o = read(DEMO_PREFIX + id);
    return o ? { status: o.status || 'new', reason: o.reason || '' } : { status: 'lost', reason: '' };
  }
  async function checkStatuses() {
    let changed = false;
    for (const o of S.sent.filter((x) => x.status === 'new')) {
      let r = null;
      try {
        r = demo ? readDemoStatus(o.id) : await fetchJson(api + '/api/orders/' + encodeURIComponent(o.id) + '?k=' + encodeURIComponent(o.token));
      } catch (e) {
        if (e.status === 404) r = { status: 'lost', reason: '' };
      }
      if (r && r.status && r.status !== o.status) {
        o.status = r.status;
        o.reason = r.reason || '';
        changed = true;
        if (r.status === 'accepted') {
          toast('店員已確認你的點餐，開始準備囉！', 'ok');
          // 手機震一下（要客人點過畫面，瀏覽器才准震動）
          if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(120);
        } else if (r.status === 'rejected') {
          toast('店員沒有接這張單' + (r.reason ? '：' + r.reason : ''), 'error');
        }
      }
    }
    if (changed) {
      saveSent();
      if (S.redrawMine) S.redrawMine();
    }
  }
  function track(ms) {
    clearTimeout(S.trackTimer);
    if (!S.sent.some((o) => o.status === 'new')) return;
    S.trackTimer = setTimeout(async () => {
      await checkStatuses();
      track();
    }, ms != null ? ms : document.hidden ? 15000 : 4000);
  }

  /* ---------- 開始 ---------- */
  function restore() {
    const cart = read('bistroQr.cart.' + code);
    if (cart && Date.now() - (Number(cart.at) || 0) < CART_TTL && Array.isArray(cart.lines)) {
      S.cart = cart.lines
        .filter((l) => l && typeof l.i === 'string' && Number.isInteger(l.q) && l.q > 0)
        .map((l) => ({ i: l.i, q: Math.min(Q.LIMITS.qty, l.q), c: Array.isArray(l.c) ? l.c.map(String) : [], n: Q.cleanNote(l.n) }))
        .slice(0, Q.LIMITS.lines);
    }
    const sent = read('bistroQr.sent.' + code);
    if (sent && Array.isArray(sent.list)) {
      S.sent = sent.list.filter((o) => o && o.id && Date.now() - (Number(o.at) || 0) < SENT_TTL);
    }
  }

  document.addEventListener('click', (e) => {
    const cat = e.target.closest('.cat[data-cat]');
    if (cat) {
      e.preventDefault();
      goCat(cat.dataset.cat);
      return;
    }
    const item = e.target.closest('.item[data-item]');
    if (item && !S.sheet) {
      if (item.classList.contains('is-out')) {
        toast('這道今天賣完了', 'error');
        return;
      }
      openItem(item.dataset.item);
      return;
    }
    const act = e.target.closest('[data-act]');
    if (!act || (S.sheet && S.sheet.back.contains(act))) return;
    if (act.dataset.act === 'cart') openCart();
    else if (act.dataset.act === 'mine') openMine(false);
    else if (act.dataset.act === 'reload') location.reload();
  });
  $('mine').addEventListener('click', () => openMine(false));

  // 回到這個畫面時：更新菜單（售完、暫停）和點餐狀態
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (S.menu && Date.now() - S.loadedAt > MENU_STALE_MS) loadMenu(true);
    if (S.sent.some((o) => o.status === 'new')) track(0);
  });
  // 試用模式：POS 在同一台裝置的另一個分頁，接單時馬上更新
  window.addEventListener('storage', (e) => {
    if (demo && e.key && e.key.indexOf(DEMO_PREFIX) === 0) checkStatuses();
    if (demo && e.key === 'bistroPos.v1.state' && !S.sheet) loadMenu(true);
  });

  restore();
  renderMine();
  loadMenu(false).then(() => {
    if (S.sent.some((o) => o.status === 'new')) track(500);
  });
  setInterval(() => {
    if (!document.hidden && S.menu && !S.sheet && Date.now() - S.loadedAt > MENU_STALE_MS) loadMenu(true);
  }, 30000);
})();
