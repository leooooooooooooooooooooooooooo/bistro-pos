/* 菜單管理：分類、品項（照片、價格、出單區、加點選項、售完）、加點選項群組 */
(function () {
  'use strict';
  const POS = window.POS;
  const U = POS.util;
  const { esc, money } = U;
  const maxSort = (list) => list.reduce((m, x) => Math.max(m, x.sort || 0), -1);
  // 選項群組送單時怎麼出（對應 POS.orders.ROLES）
  const ROLE_OPTIONS = [
    ['', '跟著品項一起出（例如辣度、熟度、加料）'],
    ['course', '套餐內容：選到的每一道分開出單，不另外列套餐名稱（例如套餐的主餐、沙拉）'],
    ['drink', '附餐飲料：另外出一張吧台單'],
    ['drinkMod', '飲料的甜度、冰塊：跟著附餐飲料走'],
  ];
  const ROLE_SHORT = { course: '套餐內容（分開出單）', drink: '附餐飲料（出到吧台）', drinkMod: '跟著附餐飲料' };

  function render(root) {
    const ui = { tab: 'items', cat: null };
    const st = () => POS.store.state;

    function itemsTab(s) {
      const cats = U.sortBy(s.categories, 'sort');
      if (!ui.cat || !cats.some((c) => c.id === ui.cat)) ui.cat = cats.length ? cats[0].id : null;
      const cat = cats.find((c) => c.id === ui.cat);
      const items = U.sortBy(s.items.filter((i) => i.categoryId === ui.cat), 'sort');
      const groupName = (id) => {
        const g = s.optionGroups.find((x) => x.id === id);
        return g ? g.name : '';
      };
      return (
        '<div class="menu-admin">' +
        '<aside class="panel pad"><div class="panel-head"><h2>分類</h2>' +
        '<button type="button" class="btn btn-sm" data-action="cat-add">＋ 新增</button></div>' +
        (cats.length
          ? '<ul class="cat-list">' +
            cats
              .map(
                (c, i) =>
                  '<li class="' + (c.id === ui.cat ? 'on' : '') + '">' +
                  '<button type="button" class="cat-pick" data-action="cat-pick" data-id="' + esc(c.id) + '">' + esc(c.name) +
                  ' <span class="muted small">' + s.items.filter((x) => x.categoryId === c.id).length + '</span></button>' +
                  '<button type="button" class="icon-btn" data-action="cat-up" data-id="' + esc(c.id) + '"' + (i === 0 ? ' disabled' : '') + ' aria-label="往上移">↑</button>' +
                  '<button type="button" class="icon-btn" data-action="cat-down" data-id="' + esc(c.id) + '"' + (i === cats.length - 1 ? ' disabled' : '') + ' aria-label="往下移">↓</button>' +
                  '<button type="button" class="icon-btn" data-action="cat-edit" data-id="' + esc(c.id) + '" aria-label="改名">✎</button>' +
                  '<button type="button" class="icon-btn danger" data-action="cat-del" data-id="' + esc(c.id) + '" aria-label="刪除分類">✕</button></li>'
              )
              .join('') +
            '</ul>'
          : '<p class="empty">還沒有分類</p>') +
        '</aside>' +
        '<section class="panel pad"><div class="panel-head"><h2>' + (cat ? esc(cat.name) : '請先新增分類') + '</h2>' +
        (cat ? '<button type="button" class="btn btn-primary btn-sm" data-action="item-add">＋ 新增品項</button>' : '') + '</div>' +
        (items.length
          ? '<div class="table-wrap"><table class="table"><thead><tr><th>品項</th><th class="num">價格</th><th>出單到</th><th>加點選項</th><th>售完</th><th></th></tr></thead><tbody>' +
            items
              .map(
                (it, i) =>
                  '<tr class="' + (it.soldOut ? 'is-soldout' : '') + '">' +
                  '<td><div class="m-item">' +
                  (it.photo ? POS.photos.img(it.photo, 'm-thumb', true) : '<span class="m-thumb m-none" aria-hidden="true"></span>') +
                  '<span>' + esc(it.name) + (it.qr === false ? ' <span class="tag tag-muted">客人掃碼看不到</span>' : '') +
                  '</span></div></td><td class="num">' + money(it.price) + '</td>' +
                  '<td>' + U.stationName(it.station) + '</td>' +
                  '<td class="small muted">' + esc(it.optionGroupIds.map(groupName).filter(Boolean).join('、') || '—') + '</td>' +
                  '<td><label class="switch"><input type="checkbox" data-action="soldout" data-id="' + esc(it.id) + '"' + (it.soldOut ? ' checked' : '') + '>' +
                  '<span class="sr-only">' + esc(it.name) + ' 售完</span></label></td>' +
                  '<td class="row-tools">' +
                  '<button type="button" class="icon-btn" data-action="item-up" data-id="' + esc(it.id) + '"' + (i === 0 ? ' disabled' : '') + ' aria-label="往上移">↑</button>' +
                  '<button type="button" class="icon-btn" data-action="item-down" data-id="' + esc(it.id) + '"' + (i === items.length - 1 ? ' disabled' : '') + ' aria-label="往下移">↓</button>' +
                  '<button type="button" class="icon-btn" data-action="item-edit" data-id="' + esc(it.id) + '" aria-label="編輯">✎</button>' +
                  '<button type="button" class="icon-btn danger" data-action="item-del" data-id="' + esc(it.id) + '" aria-label="刪除品項">✕</button></td></tr>'
              )
              .join('') +
            '</tbody></table></div>'
          : '<p class="empty">' + (cat ? '這個分類還沒有品項' : '左邊先新增一個分類，例如「調酒」') + '</p>') +
        '</section></div>'
      );
    }

    function optionsTab(s) {
      return (
        '<section class="panel pad" style="max-width:1000px"><div class="panel-head"><h2>加點選項群組</h2>' +
        '<button type="button" class="btn btn-primary btn-sm" data-action="og-add">＋ 新增群組</button></div>' +
        '<p class="muted small">例如「熟度」「冰塊」「加點」。到品項裡勾選要用哪些群組，點單時就會跳出來讓服務生選。</p>' +
        (s.optionGroups.length
          ? '<div class="table-wrap"><table class="table"><thead><tr><th>群組</th><th>規則</th><th>選項（加價）</th><th class="num">使用品項</th><th></th></tr></thead><tbody>' +
            s.optionGroups
              .map(
                (g) =>
                  '<tr><td>' + esc(g.name) + '</td>' +
                  '<td class="small">' + (g.required ? '必選' : '可不選') + '、' + (g.multi ? '可複選' : '單選') +
                  (ROLE_SHORT[g.role] ? '<br><span class="muted">' + ROLE_SHORT[g.role] + '</span>' : '') + '</td>' +
                  '<td class="small">' + esc(g.choices.map((c) => c.name + (c.price ? ' +' + c.price : '')).join('、')) + '</td>' +
                  '<td class="num">' + s.items.filter((i) => i.optionGroupIds.indexOf(g.id) >= 0).length + '</td>' +
                  '<td class="row-tools"><button type="button" class="icon-btn" data-action="og-edit" data-id="' + esc(g.id) + '" aria-label="編輯">✎</button>' +
                  '<button type="button" class="icon-btn danger" data-action="og-del" data-id="' + esc(g.id) + '" aria-label="刪除群組">✕</button></td></tr>'
              )
              .join('') +
            '</tbody></table></div>'
          : '<p class="empty">還沒有選項群組</p>') +
        '</section>'
      );
    }

    function draw() {
      const s = st();
      root.innerHTML =
        '<div class="page-head"><h1>菜單管理</h1><div class="seg" role="group" aria-label="切換">' +
        '<button type="button" class="seg-btn' + (ui.tab === 'items' ? ' on' : '') + '" data-action="tab" data-k="items">品項</button>' +
        '<button type="button" class="seg-btn' + (ui.tab === 'options' ? ' on' : '') + '" data-action="tab" data-k="options">加點選項</button>' +
        '</div><span class="muted small">改完立刻生效，點單畫面會用最新的菜單</span></div>' +
        (ui.tab === 'items' ? itemsTab(s) : optionsTab(s));
    }

    function reorder(listOf, id, dir) {
      POS.store.commit((s) => {
        const list = U.sortBy(listOf(s), 'sort');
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

    async function addCategory() {
      const name = await POS.ui.prompt({
        title: '新增分類',
        placeholder: '例如：調酒',
        maxlength: 20,
        validate: (v) => (v ? '' : '請輸入分類名稱'),
      });
      if (name == null) return;
      const id = U.uid('cat');
      POS.store.commit((s) => {
        s.categories.push({ id, name, sort: maxSort(s.categories) + 1 });
      });
      ui.cat = id;
      draw();
    }

    async function renameCategory(id) {
      const c = st().categories.find((x) => x.id === id);
      if (!c) return;
      const name = await POS.ui.prompt({
        title: '分類改名',
        value: c.name,
        maxlength: 20,
        validate: (v) => (v ? '' : '請輸入分類名稱'),
      });
      if (name == null) return;
      POS.store.commit((s) => {
        const t = s.categories.find((x) => x.id === id);
        if (t) t.name = name;
      });
      draw();
    }

    async function deleteCategory(id) {
      const s = st();
      const c = s.categories.find((x) => x.id === id);
      if (!c) return;
      const n = s.items.filter((i) => i.categoryId === id).length;
      if (n) {
        POS.ui.toast('「' + c.name + '」裡還有 ' + n + ' 個品項，請先刪除或改到其他分類', 'error');
        return;
      }
      if (!(await POS.ui.confirm('刪除分類「' + c.name + '」？', { danger: true, okLabel: '刪除' }))) return;
      POS.store.commit((s2) => {
        s2.categories = s2.categories.filter((x) => x.id !== id);
      });
      draw();
    }

    function editItem(itemId) {
      const s = st();
      const it = itemId ? s.items.find((i) => i.id === itemId) : null;
      const cats = U.sortBy(s.categories, 'sort');
      if (!cats.length) {
        POS.ui.toast('請先新增分類', 'error');
        return;
      }
      const catId = it ? it.categoryId : ui.cat;
      const same = s.items.filter((i) => i.categoryId === catId);
      const guess = same.length && same.filter((i) => i.station === 'bar').length * 2 > same.length ? 'bar' : 'kitchen';
      // 照片：pending 是剛拍／選好的新照片，按「儲存」才存進裝置；seedPhoto 是線上點餐頁的原本照片
      const seedPhoto = it ? POS.seed.PHOTOS[it.id] || '' : '';
      let photo = it ? it.photo || '' : '';
      let pending = null;
      let busy = false;
      let saving = false;
      const wrap = document.createElement('div');
      wrap.innerHTML =
        '<div class="form-grid">' +
        '<div class="field full"><span>照片（點單畫面會顯示；之後客人掃碼點餐也會用到）</span>' +
        '<div class="photo-edit"><div class="photo-preview"></div><div class="photo-acts"><div class="btn-wrap">' +
        '<button type="button" class="btn btn-sm" data-photo-act="pick"></button>' +
        '<button type="button" class="btn btn-sm btn-ghost" data-photo-act="remove">移除照片</button>' +
        '<button type="button" class="btn btn-sm btn-ghost" data-photo-act="restore">用回原本的照片</button></div>' +
        '<input type="file" accept="image/*" class="f-photo-file" hidden>' +
        '<p class="muted small photo-note"></p></div></div></div>' +
        '<label class="field"><span>品名</span><input class="input f-name" maxlength="30" placeholder="例如：松露薯條" value="' + esc(it ? it.name : '') + '"' + (it ? '' : ' autofocus') + '></label>' +
        '<label class="field"><span>價格（元）</span><input class="input f-price" type="number" min="0" step="1" inputmode="numeric" value="' + (it ? it.price : '') + '"></label>' +
        '<label class="field"><span>分類</span><select class="input f-cat">' +
        cats.map((c) => '<option value="' + esc(c.id) + '"' + (c.id === catId ? ' selected' : '') + '>' + esc(c.name) + '</option>').join('') +
        '</select></label>' +
        '<label class="field"><span>出單到</span><select class="input f-station"><option value="kitchen">廚房</option><option value="bar">吧台</option>' +
        '<option value="none">不出單（禮盒、課程、寄杯卷等）</option></select></label>' +
        '<fieldset class="field full"><legend>加點選項（點單時會跳出來選）</legend><div class="check-list">' +
        (s.optionGroups.length
          ? s.optionGroups
              .map(
                (g) =>
                  '<label class="check"><input type="checkbox" class="f-group" value="' + esc(g.id) + '"' +
                  (it && it.optionGroupIds.indexOf(g.id) >= 0 ? ' checked' : '') + '> ' + esc(g.name) +
                  ' <span class="muted small">' + esc(g.choices.map((c) => c.name).join('、')) + '</span></label>'
              )
              .join('')
          : '<span class="muted">還沒有選項群組，可以到「加點選項」分頁新增</span>') +
        '</div></fieldset>' +
        '<label class="check full"><input type="checkbox" class="f-soldout"' + (it && it.soldOut ? ' checked' : '') + '> 目前售完（點單畫面會變灰、不能點）</label>' +
        '<label class="check full"><input type="checkbox" class="f-noservice"' + (it && it.noService ? ' checked' : '') + '> 不收服務費（禮盒、寄杯卷、課程等）</label>' +
        '<label class="check full"><input type="checkbox" class="f-qr"' + (!it || it.qr !== false ? ' checked' : '') + '> 客人掃碼點餐看得到（不勾：只有店員能點，例如課程、包場）</label>' +
        '<label class="field full"><span>套餐固定內容（每行一道；出單時每一道分開列，廚房做好一道標一道。不是套餐就留白）</span>' +
        '<textarea class="input f-courses" rows="3" placeholder="例如：&#10;海陸炸物拼盤&#10;香料紙包魚">' + esc(it && it.courses ? it.courses.join('\n') : '') + '</textarea></label>' +
        '</div>';
      wrap.querySelector('.f-station').value = it ? it.station : guess;
      // 新增品項時，選「不出單」通常也不收服務費，幫忙勾起來
      wrap.querySelector('.f-station').addEventListener('change', (e) => {
        if (!it && e.target.value === 'none') wrap.querySelector('.f-noservice').checked = true;
      });

      function drawPhoto() {
        const has = !!(pending || photo);
        wrap.querySelector('.photo-preview').innerHTML = pending
          ? '<img alt="" src="' + esc(pending.url) + '">'
          : photo
            ? POS.photos.img(photo, '')
            : '<span class="muted small">還沒有照片</span>';
        wrap.querySelector('[data-photo-act="pick"]').textContent = has ? '換照片' : '拍照／選照片';
        wrap.querySelector('[data-photo-act="remove"]').hidden = !has;
        wrap.querySelector('[data-photo-act="restore"]').hidden = !seedPhoto || (!pending && photo === seedPhoto);
        wrap.querySelector('.photo-note').textContent = pending
          ? '新照片，按「儲存」才會換上。'
          : POS.photos.isLocal(photo)
            ? '這張是自己拍或上傳的，存在這台裝置上（下載備份時會一起帶走）。'
            : photo
              ? '這張是線上點餐頁上的照片。'
              : POS.photos.canStore
                ? '用平板或手機可以直接拍照，也可以選相簿裡的照片。'
                : '現在是雙擊檔案打開的，不能存照片；請用網址打開 POS 再上傳。';
      }
      const fileEl = wrap.querySelector('.f-photo-file');
      wrap.addEventListener('click', (e) => {
        const b = e.target.closest('[data-photo-act]');
        if (!b || busy) return;
        const act = b.dataset.photoAct;
        if (act === 'pick') {
          fileEl.click();
          return;
        }
        POS.photos.discard(pending);
        pending = null;
        photo = act === 'restore' ? seedPhoto : '';
        drawPhoto();
      });
      fileEl.addEventListener('change', async () => {
        const file = fileEl.files && fileEl.files[0];
        fileEl.value = '';
        if (!file) return;
        busy = true;
        wrap.querySelector('.photo-note').textContent = '照片處理中…';
        try {
          const p = await POS.photos.prepare(file);
          POS.photos.discard(pending);
          pending = p;
        } catch (err) {
          POS.ui.toast(err.message, 'error');
        }
        busy = false;
        drawPhoto();
      });
      drawPhoto();

      POS.ui.modal({
        title: it ? '編輯品項' : '新增品項',
        body: wrap,
        size: 'md',
        onClose: () => POS.photos.discard(pending),
        actions: [
          { label: '取消', kind: 'ghost' },
          {
            label: '儲存',
            kind: 'primary',
            onClick: (api) => {
              if (busy || saving) return false;
              const name = wrap.querySelector('.f-name').value.trim();
              const priceRaw = wrap.querySelector('.f-price').value.trim();
              const price = Number(priceRaw);
              if (!name) {
                POS.ui.toast('請輸入品名', 'error');
                return false;
              }
              if (priceRaw === '' || !Number.isInteger(price) || price < 0) {
                POS.ui.toast('價格請輸入 0 以上的整數', 'error');
                return false;
              }
              const data = {
                name,
                price,
                categoryId: wrap.querySelector('.f-cat').value,
                station: POS.orders.STATIONS.indexOf(wrap.querySelector('.f-station').value) >= 0 ? wrap.querySelector('.f-station').value : 'kitchen',
                optionGroupIds: Array.from(wrap.querySelectorAll('.f-group:checked')).map((x) => x.value),
                soldOut: wrap.querySelector('.f-soldout').checked,
                noService: wrap.querySelector('.f-noservice').checked,
                qr: wrap.querySelector('.f-qr').checked,
                courses: wrap.querySelector('.f-courses').value.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 20),
              };
              const finish = (photoRef) => {
                data.photo = photoRef;
                POS.store.commit((s2) => {
                  const target = it ? s2.items.find((i) => i.id === it.id) : null;
                  const nextSort = maxSort(s2.items.filter((i) => i.categoryId === data.categoryId)) + 1;
                  if (target) {
                    if (target.categoryId !== data.categoryId) target.sort = nextSort;
                    Object.assign(target, data);
                  } else {
                    s2.items.push(Object.assign({ id: U.uid('it'), sort: nextSort }, data));
                  }
                });
                ui.cat = data.categoryId;
                POS.ui.toast((it ? '已更新「' : '已新增「') + name + '」', 'ok');
                draw();
              };
              if (!pending) {
                finish(photo);
                return undefined;
              }
              // 有新照片：先存進裝置，存好才更新品項
              saving = true;
              POS.photos.store(pending).then(
                (ref) => {
                  pending = null;
                  finish(ref);
                  api.close();
                },
                (err) => {
                  saving = false;
                  POS.ui.toast('照片存不起來：' + err.message, 'error');
                }
              );
              return false;
            },
          },
        ],
      });
    }

    async function deleteItem(id) {
      const it = st().items.find((i) => i.id === id);
      if (!it) return;
      const ok = await POS.ui.confirm('刪除品項「' + it.name + '」？\n已經點過的單和報表不受影響。', { danger: true, okLabel: '刪除' });
      if (!ok) return;
      POS.store.commit((s) => {
        s.items = s.items.filter((i) => i.id !== id);
      });
      draw();
    }

    function editGroup(groupId) {
      const g = groupId ? st().optionGroups.find((x) => x.id === groupId) : null;
      const choices = g
        ? g.choices.map((c) => Object.assign({}, c))
        : [{ id: U.uid('ch'), name: '', price: 0 }, { id: U.uid('ch'), name: '', price: 0 }];
      let def = g ? g.defaultChoiceId || '' : '';
      const wrap = document.createElement('div');
      wrap.innerHTML =
        '<label class="field"><span>群組名稱</span><input class="input g-name" maxlength="20" placeholder="例如：冰塊" value="' + esc(g ? g.name : '') + '"' + (g ? '' : ' autofocus') + '></label>' +
        '<div class="chip-row" style="margin:12px 0">' +
        '<label class="check"><input type="checkbox" class="g-req"' + (g && g.required ? ' checked' : '') + '> 必選（例如熟度、冰塊）</label>' +
        '<label class="check"><input type="checkbox" class="g-multi"' + (g && g.multi ? ' checked' : '') + '> 可複選（例如加點配料）</label></div>' +
        '<label class="field" style="margin-bottom:12px"><span>送單時怎麼出</span><select class="input g-role">' +
        ROLE_OPTIONS.map((r) => '<option value="' + r[0] + '"' + ((g ? g.role || '' : '') === r[0] ? ' selected' : '') + '>' + r[1] + '</option>').join('') +
        '</select></label>' +
        '<div class="field"><span>選項名稱與加價（元，不加價填 0）</span><div class="choices"></div>' +
        '<div><button type="button" class="btn btn-sm" data-add>＋ 新增選項</button></div></div>' +
        '<label class="field" style="margin-top:12px"><span>預設選項（只對單選有效，點單時先幫你選好）</span><select class="input g-def"></select></label>';
      const box = wrap.querySelector('.choices');

      function sync() {
        box.querySelectorAll('.choice-row').forEach((r) => {
          const c = choices[Number(r.dataset.i)];
          if (!c) return;
          c.name = r.querySelector('.c-name').value.trim();
          c.price = U.toInt(r.querySelector('.c-price').value, 0);
        });
      }
      function drawChoices() {
        box.innerHTML = choices
          .map(
            (c, i) =>
              '<div class="choice-row" data-i="' + i + '">' +
              '<input class="input c-name" maxlength="20" placeholder="選項名稱" aria-label="選項名稱" value="' + esc(c.name) + '">' +
              '<input class="input c-price" type="number" step="1" inputmode="numeric" aria-label="加價" value="' + (c.price || 0) + '">' +
              '<button type="button" class="icon-btn danger" data-del="' + i + '" aria-label="刪除這個選項">✕</button></div>'
          )
          .join('');
      }
      function drawDefault() {
        const sel = wrap.querySelector('.g-def');
        sel.innerHTML =
          '<option value="">（不預設）</option>' +
          choices.filter((c) => c.name).map((c) => '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>').join('');
        sel.value = choices.some((c) => c.id === def && c.name) ? def : '';
      }
      wrap.addEventListener('click', (e) => {
        if (e.target.closest('[data-add]')) {
          sync();
          choices.push({ id: U.uid('ch'), name: '', price: 0 });
          drawChoices();
          drawDefault();
          const last = box.querySelector('.choice-row:last-child .c-name');
          if (last) last.focus();
          return;
        }
        const d = e.target.closest('[data-del]');
        if (d) {
          sync();
          choices.splice(Number(d.dataset.del), 1);
          drawChoices();
          drawDefault();
        }
      });
      wrap.addEventListener('change', (e) => {
        if (e.target.classList.contains('g-def')) def = e.target.value;
        else if (e.target.classList.contains('c-name')) {
          sync();
          drawDefault();
        }
      });
      drawChoices();
      drawDefault();

      POS.ui.modal({
        title: g ? '編輯選項群組' : '新增選項群組',
        body: wrap,
        size: 'md',
        actions: [
          { label: '取消', kind: 'ghost' },
          {
            label: '儲存',
            kind: 'primary',
            onClick: () => {
              sync();
              const name = wrap.querySelector('.g-name').value.trim();
              const list = choices.filter((c) => c.name);
              if (!name) {
                POS.ui.toast('請輸入群組名稱', 'error');
                return false;
              }
              if (!list.length) {
                POS.ui.toast('至少要有一個選項', 'error');
                return false;
              }
              const multi = wrap.querySelector('.g-multi').checked;
              const data = {
                name,
                required: wrap.querySelector('.g-req').checked,
                multi,
                choices: list,
                defaultChoiceId: !multi && list.some((c) => c.id === def) ? def : '',
                role: POS.orders.ROLES.indexOf(wrap.querySelector('.g-role').value) >= 0 ? wrap.querySelector('.g-role').value : '',
              };
              POS.store.commit((s) => {
                const target = g ? s.optionGroups.find((x) => x.id === g.id) : null;
                if (target) Object.assign(target, data);
                else s.optionGroups.push(Object.assign({ id: U.uid('og') }, data));
              });
              POS.ui.toast('已儲存「' + name + '」', 'ok');
              draw();
              return undefined;
            },
          },
        ],
      });
    }

    async function deleteGroup(id) {
      const s = st();
      const g = s.optionGroups.find((x) => x.id === id);
      if (!g) return;
      const used = s.items.filter((i) => i.optionGroupIds.indexOf(id) >= 0).length;
      const ok = await POS.ui.confirm(
        '刪除選項群組「' + g.name + '」？' + (used ? '\n有 ' + used + ' 個品項正在使用，會一併移除。' : ''),
        { danger: true, okLabel: '刪除' }
      );
      if (!ok) return;
      POS.store.commit((s2) => {
        s2.optionGroups = s2.optionGroups.filter((x) => x.id !== id);
        s2.items.forEach((i) => {
          i.optionGroupIds = i.optionGroupIds.filter((x) => x !== id);
        });
      });
      draw();
    }

    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-action]');
      if (!b || !root.contains(b)) return;
      const id = b.dataset.id;
      const itemsOfCat = (s) => s.items.filter((i) => i.categoryId === ui.cat);
      switch (b.dataset.action) {
        case 'tab': ui.tab = b.dataset.k; draw(); break;
        case 'cat-pick': ui.cat = id; draw(); break;
        case 'cat-add': addCategory(); break;
        case 'cat-edit': renameCategory(id); break;
        case 'cat-del': deleteCategory(id); break;
        case 'cat-up': reorder((s) => s.categories, id, -1); break;
        case 'cat-down': reorder((s) => s.categories, id, 1); break;
        case 'item-add': editItem(null); break;
        case 'item-edit': editItem(id); break;
        case 'item-del': deleteItem(id); break;
        case 'item-up': reorder(itemsOfCat, id, -1); break;
        case 'item-down': reorder(itemsOfCat, id, 1); break;
        case 'og-add': editGroup(null); break;
        case 'og-edit': editGroup(id); break;
        case 'og-del': deleteGroup(id); break;
        case 'soldout': {
          const on = b.checked;
          let name = '';
          POS.store.commit((s) => {
            const it = s.items.find((i) => i.id === id);
            if (it) {
              it.soldOut = on;
              name = it.name;
            }
          });
          POS.ui.toast(on ? '「' + name + '」已設為售完' : '「' + name + '」恢復供應', 'ok');
          draw();
          break;
        }
        default: break;
      }
    });

    draw();
    return null;
  }

  POS.views.menu = { render };
})();
