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
    /** Android／電腦 Chrome 給的「安裝」機會（設定頁的安裝按鈕會用到） */
    installPrompt: null,
    storagePersisted: false,
    isStandalone() {
      return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    },
    /** 離線功能只能在 https 或 localhost 開啟；雙擊檔案（file://）時不能用 */
    canUseOffline() {
      return 'serviceWorker' in navigator && window.isSecureContext && /^https?:$/.test(location.protocol);
    },
  };

  /* ---------- 安裝成 App（PWA） ---------- */
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    POS.app.installPrompt = e;
    document.dispatchEvent(new CustomEvent('pos:install-ready'));
  });
  window.addEventListener('appinstalled', () => {
    POS.app.installPrompt = null;
    POS.ui.toast('已安裝到這台裝置，之後從主畫面的圖示打開就好', 'ok');
    document.dispatchEvent(new CustomEvent('pos:install-ready'));
  });

  function setupServiceWorker() {
    if (!POS.app.canUseOffline()) return;
    let updateRequested = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (updateRequested) location.reload();
    });
    function offerUpdate(worker) {
      if (document.getElementById('update-bar')) return;
      const bar = document.createElement('div');
      bar.id = 'update-bar';
      bar.className = 'update-bar';
      bar.setAttribute('role', 'status');
      bar.innerHTML =
        '<span>POS 有新版本</span>' +
        '<button type="button" class="btn btn-primary btn-sm" data-act="go">立即更新</button>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-act="later">稍後</button>';
      bar.addEventListener('click', (e) => {
        const b = e.target.closest('[data-act]');
        if (!b) return;
        if (b.dataset.act === 'go') {
          updateRequested = true;
          worker.postMessage('skipWaiting');
        } else {
          bar.remove();
        }
      });
      document.body.appendChild(bar);
    }
    navigator.serviceWorker
      .register('sw.js')
      .then((reg) => {
        if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
        reg.addEventListener('updatefound', () => {
          const w = reg.installing;
          if (!w) return;
          w.addEventListener('statechange', () => {
            if (w.state === 'installed' && navigator.serviceWorker.controller) offerUpdate(w);
          });
        });
        // 店裡的平板可能整天開著，每小時檢查一次有沒有新版本
        setInterval(() => reg.update().catch(() => {}), 3600000);
      })
      .catch((err) => console.warn('離線功能啟用失敗：', err));
  }

  /** 請瀏覽器不要在空間不足時自動清掉 POS 的資料 */
  function requestPersistentStorage() {
    if (!navigator.storage || !navigator.storage.persist) return;
    navigator.storage
      .persisted()
      .then((already) => already || navigator.storage.persist())
      .then((granted) => {
        POS.app.storagePersisted = !!granted;
      })
      .catch(() => {});
  }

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
    // 客人掃碼點的單，等店員確認的張數
    const q = POS.qrlink ? POS.qrlink.pendingCount() : 0;
    const qBadge = document.getElementById('qr-badge');
    if (qBadge) {
      qBadge.hidden = !q;
      qBadge.textContent = q ? String(q) : '';
    }
    if (POS.auth) POS.auth.updateChip();
  }

  // 有設定員工時，「菜單」「設定」要店長才能進（員工可以請店長輸入 PIN 暫時解鎖）
  const LOCKED_VIEWS = { menu: '菜單管理', settings: '設定' };
  let unlocked = new Set();
  document.addEventListener('pos:operator', () => {
    unlocked = new Set();
  });
  function renderLocked(root, name) {
    root.innerHTML =
      '<div class="lock-box"><div class="lock-icon" aria-hidden="true">🔒</div><h1>' + LOCKED_VIEWS[name] + '需要店長權限</h1>' +
      '<p class="muted">目前是 ' + U.esc(POS.auth.current() ? POS.auth.current().name : '未登入') + '。請店長輸入 PIN，或換店長登入。</p>' +
      '<div class="btn-wrap" style="justify-content:center"><button type="button" class="btn btn-primary btn-lg" data-unlock>店長輸入 PIN</button>' +
      '<button type="button" class="btn btn-lg" data-switch>換人登入</button></div></div>';
    root.querySelector('[data-unlock]').addEventListener('click', async () => {
      const r = await POS.auth.requireManager('進入' + LOCKED_VIEWS[name]);
      if (!r.ok) return;
      unlocked.add(name);
      POS.auth.log('進入' + LOCKED_VIEWS[name], '', r.by);
      route();
    });
    root.querySelector('[data-switch]').addEventListener('click', async () => {
      await POS.auth.loginDialog(false);
      route();
    });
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
    const navName = name === 'order' || name === 'checkout' ? 'tables' : name === 'shift' ? 'reports' : name;
    document.querySelectorAll('[data-nav]').forEach((a) => {
      const on = a.dataset.nav === navName;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    current = { name, handle: null };
    try {
      if (LOCKED_VIEWS[name] && POS.auth.enabled() && !POS.auth.isManager() && !unlocked.has(name)) renderLocked(root, name);
      else current.handle = POS.views[name].render(root, parts.slice(1)) || null;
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

  async function boot() {
    try {
      localStorage.setItem('bistroPos.probe', '1');
      localStorage.removeItem('bistroPos.probe');
    } catch (e) {
      viewEl.innerHTML =
        '<p class="empty big">這個瀏覽器不能儲存資料（可能是無痕模式，或封鎖了網站資料）。請用一般視窗的 Chrome 或 Edge 開啟。</p>';
      return;
    }
    viewEl.innerHTML = '<p class="empty big">載入中…</p>';
    await Promise.all([POS.history.open(), POS.photos.open()]);
    await POS.store.load();
    await POS.history.reloadToday();
    POS.store.subscribe((source) => {
      updateChrome();
      if (source !== 'remote') return;
      // 另一個視窗改了資料：先重讀今天的結帳紀錄；有對話框開著就等關掉再更新，避免打斷操作
      POS.history
        .reloadToday()
        .catch(() => {})
        .then(() => {
          if (POS.ui.isModalOpen()) pendingRemote = true;
          else refreshCurrent();
        });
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
    setupServiceWorker();
    requestPersistentStorage();
    // 掃碼點餐：收客人的單（接上雲端才會連網路；試用的單在這台裝置上）
    POS.qrlink.on(updateChrome);
    POS.qrlink.start();
    // 開好之後再慢慢做：把餐點照片存到裝置上（斷網也看得到）、清掉沒在用的自拍照片
    setTimeout(() => {
      POS.photos.warm(POS.store.state.items);
      POS.photos.gc(POS.store.state.items).catch((e) => console.warn('清理照片失敗', e));
    }, 4000);
    // 員工登入：點上方的人員名字可以換人；有設定員工但還沒登入時，先登入
    document.getElementById('operator').addEventListener('click', async () => {
      await POS.auth.loginDialog(false);
      route();
    });
    document.addEventListener('pos:operator', () => POS.auth.updateChip());
    POS.auth.updateChip();
    if (POS.auth.enabled() && !POS.auth.current()) {
      await POS.auth.loginDialog(true);
      route();
    }
  }

  boot().catch((err) => {
    console.error(err);
    viewEl.innerHTML = '<p class="empty big">啟動失敗：' + U.esc(err && err.message ? err.message : String(err)) + '</p>';
  });
})();
