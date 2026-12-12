/* 程式進入點：依網址 # 後面的路徑切換畫面、更新上方列、時鐘、多視窗同步 */
(function () {
  'use strict';
  const POS = window.POS;
  const U = POS.util;
  const viewEl = document.getElementById('view');
  let current = null;
  let timers = [];
  let pendingRemote = false;

  POS.app = {
    /** 只在目前畫面有效的計時器，換畫面會自動停掉 */
    every(ms, fn) {
      const id = setInterval(fn, ms);
      timers.push(id);
      return id;
    },
  };

  function updateChrome() {
    const s = POS.store.state;
    if (!s) return;
    const name = s.settings.storeName || '餐酒館 POS';
    document.getElementById('store-name').textContent = name;
    document.title = name + '｜POS';
    const n = s.tickets.filter((t) => t.status !== 'done').length;
    const badge = document.getElementById('ticket-badge');
    badge.hidden = !n;
    badge.textContent = n ? String(n) : '';
  }

  function route() {
    timers.forEach(clearInterval);
    timers = [];
    if (current && current.handle && current.handle.leave) {
      try {
        current.handle.leave();
      } catch (e) {
        console.error(e);
      }
    }
    const parts = location.hash
      .replace(/^#\/?/, '')
      .split('/')
      .filter(Boolean)
      .map((p) => {
        try {
          return decodeURIComponent(p);
        } catch (e) {
          return p;
        }
      });
    let name = parts[0] || 'tables';
    if (!POS.views[name]) name = 'tables';
    const root = document.createElement('div');
    root.className = 'view view-' + name;
    viewEl.innerHTML = '';
    viewEl.appendChild(root);
    const navName = name === 'order' || name === 'checkout' ? 'tables' : name;
    document.querySelectorAll('[data-nav]').forEach((a) => {
      const on = a.dataset.nav === navName;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    current = { name, handle: null };
    try {
      current.handle = POS.views[name].render(root, parts.slice(1)) || null;
    } catch (err) {
      console.error(err);
      root.innerHTML = '<p class="empty big">畫面發生錯誤：' + U.esc(err.message) + '</p>';
    }
    updateChrome();
  }

  function refreshCurrent() {
    if (!current) return;
    if (current.handle && current.handle.refresh) current.handle.refresh();
    else route();
  }

  function tick() {
    const d = new Date();
    document.getElementById('clock').textContent =
      d.getMonth() + 1 + '/' + d.getDate() + '（' + '日一二三四五六'.charAt(d.getDay()) + '）' + U.fmtTime(d.getTime());
  }

  function boot() {
    try {
      localStorage.setItem('bistroPos.probe', '1');
      localStorage.removeItem('bistroPos.probe');
    } catch (e) {
      viewEl.innerHTML =
        '<p class="empty big">這個瀏覽器不能儲存資料（可能是無痕模式，或封鎖了網站資料）。請用一般視窗的 Chrome 或 Edge 開啟。</p>';
      return;
    }
    POS.store.load();
    POS.store.subscribe((source) => {
      updateChrome();
      if (source !== 'remote') return;
      // 另一個視窗改了資料：有對話框開著就等關掉再更新，避免打斷操作
      if (POS.ui.isModalOpen()) pendingRemote = true;
      else refreshCurrent();
    });
    document.addEventListener('pos:modals-closed', () => {
      if (!pendingRemote) return;
      pendingRemote = false;
      refreshCurrent();
    });
    window.addEventListener('hashchange', route);
    route();
    tick();
    setInterval(tick, 15000);
  }

  boot();
})();
