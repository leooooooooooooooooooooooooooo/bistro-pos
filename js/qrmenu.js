/* 掃碼點餐共用規則：客人看到的菜單（snapshot）、檢查客人點的內容、算價錢、桌子的 QR 碼代號。
   - POS（上傳菜單、接單）和客人的點餐頁（order/）都用這個檔案
   - 雲端程式（bistro-cloud/worker.js）有一份同樣規則的 checkOrder，改這裡的規則要一起改那邊
   - 客人點的一行：{ i: 品項 id, q: 數量, c: [選到的選項 id], n: 備註 } */
(function () {
  'use strict';
  const POS = (window.POS = window.POS || {});
  const FORMAT = 1;
  const LIMITS = { lines: 40, qty: 30, note: 60, choices: 20 };
  // 桌子的 QR 碼代號：6 碼，去掉容易看錯的 0、O、1、I、L
  const CODE_CHARS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  const CODE_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;

  function isCode(code) {
    return CODE_RE.test(String(code || ''));
  }
  function newCode(taken) {
    const used = new Set(taken || []);
    for (;;) {
      const a = new Uint32Array(6);
      crypto.getRandomValues(a);
      let code = '';
      for (let i = 0; i < 6; i++) code += CODE_CHARS.charAt(a[i] % CODE_CHARS.length);
      if (!used.has(code)) return code;
    }
  }

  /** 客人看得到的菜單：只放「客人看得到」的品項、用得到的選項群組，照分類和排序排好 */
  function snapshot(s) {
    const set = s.settings || {};
    const cats = (s.categories || []).slice().sort((a, b) => (a.sort || 0) - (b.sort || 0));
    const catOrder = new Map(cats.map((c, i) => [c.id, i]));
    const items = (s.items || [])
      .filter((i) => i && i.qr !== false && catOrder.has(i.categoryId))
      .sort((a, b) => catOrder.get(a.categoryId) - catOrder.get(b.categoryId) || (a.sort || 0) - (b.sort || 0));
    const groupIds = new Set((s.optionGroups || []).map((g) => g.id));
    const used = new Set();
    items.forEach((i) => (i.optionGroupIds || []).forEach((id) => groupIds.has(id) && used.add(id)));
    return {
      v: FORMAT,
      at: Date.now(),
      name: String(set.storeName || ''),
      open: set.qrOpen !== false,
      notice: String(set.qrNotice || ''),
      service: set.serviceChargeDefault ? Number(set.serviceChargeRate) || 0 : 0,
      cats: cats.filter((c) => items.some((i) => i.categoryId === c.id)).map((c) => ({ id: c.id, name: c.name })),
      items: items.map((i) => ({
        id: i.id,
        cat: i.categoryId,
        name: i.name,
        price: Math.round(Number(i.price) || 0),
        photo: i.photo || '',
        soldOut: !!i.soldOut,
        noService: !!i.noService,
        groups: (i.optionGroupIds || []).filter((id) => used.has(id)),
        courses: Array.isArray(i.courses) ? i.courses.slice() : [],
      })),
      groups: (s.optionGroups || [])
        .filter((g) => used.has(g.id))
        .map((g) => ({
          id: g.id,
          name: g.name,
          required: !!g.required,
          multi: !!g.multi,
          def: g.defaultChoiceId || '',
          role: g.role || '',
          choices: (g.choices || []).map((c) => ({ id: c.id, name: c.name, price: Math.round(Number(c.price) || 0) })),
        })),
    };
  }

  /** 比對菜單有沒有變（不算產生時間） */
  function fingerprint(menu) {
    return JSON.stringify(Object.assign({}, menu, { at: 0 }));
  }

  function index(menu) {
    return {
      menu,
      items: new Map((menu.items || []).map((i) => [i.id, i])),
      groups: new Map((menu.groups || []).map((g) => [g.id, g])),
    };
  }

  /** 這道菜要顯示哪些選項：有「附餐飲料」的品項，甜度、冰塊要選了飲料才出現 */
  function groupsFor(idx, item, picked) {
    const gs = (item.groups || []).map((id) => idx.groups.get(id)).filter(Boolean);
    const hasDrink = gs.some((g) => g.role === 'drink');
    const drinkPicked = gs.some((g) => g.role === 'drink' && g.choices.some((c) => picked.has(c.id)));
    return gs.filter((g) => g.role !== 'drinkMod' || !hasDrink || drinkPicked);
  }

  function cleanNote(n) {
    return String(n == null ? '' : n)
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .trim()
      .slice(0, LIMITS.note);
  }

  /** 檢查一行：{ ok, why, item, picks: [{ group, choice }], qty, note, unit } */
  function checkLine(idx, line) {
    const item = line && typeof line === 'object' ? idx.items.get(String(line.i)) : null;
    if (!item) return { ok: false, why: '菜單上沒有這道了', item: null };
    if (item.soldOut) return { ok: false, why: '售完', item };
    const qty = Number(line.q);
    if (!Number.isInteger(qty) || qty < 1 || qty > LIMITS.qty) return { ok: false, why: '數量要在 1～' + LIMITS.qty + ' 之間', item };
    const raw = Array.isArray(line.c) ? line.c.slice(0, LIMITS.choices) : [];
    const picked = new Set(raw.map(String));
    const picks = [];
    const shown = groupsFor(idx, item, picked);
    for (let k = 0; k < shown.length; k++) {
      const g = shown[k];
      const sel = g.choices.filter((c) => picked.has(c.id));
      if (!g.multi && sel.length > 1) return { ok: false, why: g.name + '只能選一個', item };
      if (g.required && g.choices.length && !sel.length) return { ok: false, why: '還沒選' + g.name, item };
      sel.forEach((c) => picks.push({ group: g, choice: c }));
    }
    // 不屬於這道菜、或現在不用選的選項（例如沒點飲料卻選了甜度）一律不算
    const unit = item.price + picks.reduce((n, p) => n + p.choice.price, 0);
    return { ok: true, why: '', item, picks, qty, note: cleanNote(line.n), unit };
  }

  /** 檢查整張單：{ ok（每一行都可以）, lines, total（可以的那些加起來） } */
  function checkOrder(idx, lines) {
    const out = (Array.isArray(lines) ? lines.slice(0, LIMITS.lines) : []).map((l) => checkLine(idx, l));
    const total = out.reduce((n, x) => n + (x.ok ? x.unit * x.qty : 0), 0);
    return { ok: out.length > 0 && out.every((x) => x.ok), lines: out, total };
  }

  /** 選項文字，例如「正常、不辣、加雞腿」 */
  function pickText(picks) {
    return (picks || []).map((p) => p.choice.name).join('、');
  }

  POS.qrmenu = { FORMAT, LIMITS, CODE_RE, isCode, newCode, snapshot, fingerprint, index, groupsFor, cleanNote, checkLine, checkOrder, pickText };
})();
