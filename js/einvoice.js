/* 電子發票（準備中：先接綠界的「測試環境」，開出來的是測試發票，不會上傳財政部、不用錢）
   - 結帳時選：紙本（印證明聯）、手機條碼、統一編號（可再加手機條碼）、捐贈
   - 結帳完成後送到自己的雲端（bistro-cloud/worker.js 的 /api/einv/...），雲端再送綠界；同一張單重送只會開一張
   - 發票資料存在結帳紀錄的 einv 欄位：{ status, buyer, no, date, rnd, mode, at, error, voidAt, voidReason }
     status：pending 還沒開、issued 已開、failed 開失敗（可補開）、void 已作廢
   - 證明聯：Code 39 條碼＋左右兩個 QR 碼（照財政部格式；測試模式的加密驗證欄位是假的，不能兌獎） */
(function () {
  'use strict';
  const POS = window.POS;
  const U = POS.util;
  const { esc } = U;

  const CARRIER_RE = /^\/[0-9A-Z+\-.]{7}$/;
  const LOVE_RE = /^\d{3,7}$/;
  const TYPES = { print: '紙本', carrier: '手機條碼', ban: '統一編號', donate: '捐贈' };

  /** 統一編號檢查碼（財政部 2023 年起：加權總和能被 5 整除；第 7 碼是 7 時有兩種算法） */
  function validBan(ban) {
    ban = String(ban || '');
    if (!/^\d{8}$/.test(ban)) return false;
    const w = [1, 2, 1, 2, 1, 2, 4, 1];
    let sum = 0;
    for (let i = 0; i < 8; i++) {
      const p = Number(ban[i]) * w[i];
      sum += Math.floor(p / 10) + (p % 10);
    }
    return sum % 5 === 0 || (ban[6] === '7' && (sum + 1) % 5 === 0);
  }
  function normCarrier(v) {
    return String(v || '').trim().toUpperCase().replace(/\s/g, '');
  }
  function validCarrier(v) {
    return CARRIER_RE.test(normCarrier(v));
  }
  function validLove(v) {
    return LOVE_RE.test(String(v || '').trim());
  }

  function enabled() {
    return !!POS.store.state.settings.einvEnabled;
  }

  /** 買受人的簡短說明：「手機條碼 /ABC+123」「統編 04595257」 */
  function buyerLabel(b) {
    if (!b || !b.type || b.type === 'print') return '紙本證明聯';
    if (b.type === 'carrier') return '手機條碼 ' + b.carrier;
    if (b.type === 'donate') return '捐贈 ' + b.loveCode + (b.loveName ? '（' + b.loveName + '）' : '');
    if (b.type === 'ban') return '統編 ' + b.ban + (b.carrier ? '＋手機條碼 ' + b.carrier : '');
    return '';
  }
  /** 這張發票要不要印證明聯（存載具、捐贈的不印） */
  function needsPaper(b) {
    return !b || b.type === 'print' || (b.type === 'ban' && !b.carrier);
  }

  /** 結帳紀錄 → 發票品項（同名同價合併；服務費一行、折扣用負數一行），加總一定等於應收 */
  function buildItems(o) {
    const O = POS.orders;
    const map = new Map();
    O.activeLines(o).forEach((l) => {
      if (!l.unitPrice) return;
      const opt = O.optionText(l);
      const name = (l.name + (opt ? '（' + opt + '）' : '')).slice(0, 60);
      const key = name + '|' + l.unitPrice;
      const x = map.get(key);
      if (x) x.qty += l.qty;
      else map.set(key, { name, qty: l.qty, price: l.unitPrice });
    });
    const items = Array.from(map.values());
    const t = o.totals;
    if (t.serviceAmount) items.push({ name: '服務費', qty: 1, price: t.serviceAmount });
    if (t.discountAmount) items.push({ name: '折扣', qty: 1, price: -t.discountAmount });
    return items;
  }

  function relOf(o) {
    return ('P' + String(o.id).replace(/[^A-Za-z0-9]/g, '')).slice(0, 40);
  }

  async function save(o) {
    await POS.history.put(o);
    POS.store.commit(() => {}); // 讓報表等畫面重新整理
  }

  /** 開發票（結帳完成後、或在報表「補開」）；回傳 { ok, message } */
  async function issue(o, buyer) {
    if (!o || o.status !== 'paid') return { ok: false, message: '這張單不能開發票' };
    o.einv = Object.assign({ status: 'pending', buyer: buyer || { type: 'print' } }, o.einv || {});
    if (buyer) o.einv.buyer = buyer;
    if (o.einv.status === 'issued') return { ok: true, message: '已經開過了：' + fmtNo(o.einv.no) };
    if (!(o.totals.total > 0)) {
      o.einv.status = 'failed';
      o.einv.error = '金額是 0，不用開發票';
      await save(o);
      return { ok: false, message: o.einv.error };
    }
    if (!POS.qrlink || !POS.qrlink.connected) {
      o.einv.status = 'failed';
      o.einv.error = '還沒連上雲端（掃碼 → 設定），連上後到報表補開';
      await save(o);
      return { ok: false, message: o.einv.error };
    }
    let r;
    try {
      r = await POS.qrlink.call('POST', '/api/einv/issue', {
        rel: relOf(o),
        total: o.totals.total,
        items: buildItems(o),
        buyer: o.einv.buyer,
        remark: o.tableName + ' #' + o.no,
      }, { timeout: 25000 });
    } catch (err) {
      o.einv.status = 'failed';
      o.einv.error = err.message;
      await save(o);
      return { ok: false, message: err.message };
    }
    Object.assign(o.einv, {
      status: 'issued', no: r.invoiceNo, date: r.invoiceDate, rnd: r.randomNumber, mode: r.mode, at: Date.now(), error: '',
    });
    await save(o);
    POS.auth.log('開發票', o.tableName + '（#' + o.no + '）' + fmtNo(r.invoiceNo) + ' ' + U.money(o.totals.total) + '｜' + buyerLabel(o.einv.buyer) + (r.mode === 'test' ? '｜測試' : ''));
    return { ok: true, message: '已開立 ' + fmtNo(r.invoiceNo) + (r.mode === 'test' ? '（測試發票）' : '') };
  }

  /** 作廢發票（作廢已結帳的單時一起做） */
  async function voidInvoice(o, reason) {
    if (!o.einv || o.einv.status !== 'issued') return { ok: true, message: '' };
    if (!POS.qrlink || !POS.qrlink.connected) return { ok: false, message: '還沒連上雲端，發票沒有作廢' };
    try {
      await POS.qrlink.call('POST', '/api/einv/void', { invoiceNo: o.einv.no, reason: String(reason || '作廢').slice(0, 20) }, { timeout: 25000 });
    } catch (err) {
      return { ok: false, message: '發票作廢失敗：' + err.message };
    }
    Object.assign(o.einv, { status: 'void', voidAt: Date.now(), voidReason: reason || '' });
    await save(o);
    POS.auth.log('作廢發票', o.tableName + '（#' + o.no + '）' + fmtNo(o.einv.no) + '｜' + (reason || ''));
    return { ok: true, message: '發票 ' + fmtNo(o.einv.no) + ' 已作廢' };
  }

  /** 線上查手機條碼、捐贈碼存不存在：{ exist: true/false/null, name } ；沒連雲端就回 null */
  async function check(kind, code) {
    if (!POS.qrlink || !POS.qrlink.connected) return { exist: null };
    try {
      const body = kind === 'carrier' ? { carrier: normCarrier(code) } : { loveCode: String(code).trim() };
      return await POS.qrlink.call('POST', '/api/einv/check', body, { timeout: 10000 });
    } catch (err) {
      return { exist: null, message: err.message };
    }
  }

  /** 結帳時選發票方式（回傳新的 buyer；取消回傳 null） */
  async function chooseBuyer(type, current) {
    const ui = POS.ui;
    if (type === 'print') return { type: 'print' };
    if (type === 'carrier') {
      const v = await ui.prompt({
        title: '手機條碼載具',
        message: '請客人出示手機條碼（/ 開頭共 8 碼），用條碼槍掃或手動輸入。',
        value: current && current.carrier ? current.carrier : '/',
        maxlength: 8,
        validate: (x) => (validCarrier(x) ? '' : '格式不對：/ 開頭，後面 7 碼是數字、大寫英文或 + - .'),
      });
      if (v == null) return null;
      const carrier = normCarrier(v);
      const c = await check('carrier', carrier);
      if (c.exist === false && !(await ui.confirm('財政部查不到手機條碼 ' + carrier + '，確定要用嗎？', { okLabel: '還是要用' }))) return null;
      return { type: 'carrier', carrier };
    }
    if (type === 'ban') {
      const ban = await ui.prompt({
        title: '統一編號',
        message: '公司統一編號（8 碼數字）',
        inputmode: 'numeric',
        maxlength: 8,
        value: current && current.ban ? current.ban : '',
        validate: (x) => (validBan(String(x).trim()) ? '' : '統一編號不對（請再核對一次）'),
      });
      if (ban == null) return null;
      const title = await ui.prompt({
        title: '公司名稱（可以不填）',
        message: '要印在證明聯上的公司抬頭，不填就只印統編。',
        maxlength: 60,
        value: current && current.title ? current.title : '',
      });
      if (title == null) return null;
      return { type: 'ban', ban: String(ban).trim(), title: String(title).trim() };
    }
    if (type === 'donate') {
      const v = await ui.prompt({
        title: '捐贈碼',
        message: '受贈機關或團體的捐贈碼（3～7 位數字）',
        inputmode: 'numeric',
        maxlength: 7,
        value: current && current.loveCode ? current.loveCode : '',
        validate: (x) => (validLove(x) ? '' : '捐贈碼是 3～7 位數字'),
      });
      if (v == null) return null;
      const loveCode = String(v).trim();
      const c = await check('love', loveCode);
      if (c.exist === false && !(await ui.confirm('財政部查不到捐贈碼 ' + loveCode + '，確定要用嗎？', { okLabel: '還是要用' }))) return null;
      return { type: 'donate', loveCode, loveName: c.name || '' };
    }
    return null;
  }

  /* ---------- 證明聯 ---------- */
  function fmtNo(no) {
    return no ? String(no).slice(0, 2) + '-' + String(no).slice(2) : '';
  }
  function parseInvDate(s) {
    const m = String(s || '').match(/^(\d{4})[-/](\d{2})[-/](\d{2})(?:\s+(\d{2}):(\d{2}):(\d{2}))?/);
    if (!m) return null;
    return { y: +m[1], mo: +m[2], d: +m[3], time: m[4] ? m[4] + ':' + m[5] + ':' + m[6] : '' };
  }
  /** 期別：2026-12-27 → { label: '115年11-12月', code: '11512' } */
  function period(dateStr) {
    const d = parseInvDate(dateStr);
    if (!d) return { label: '', code: '' };
    const roc = d.y - 1911;
    const end = d.mo % 2 === 0 ? d.mo : d.mo + 1;
    return { label: roc + '年' + U.pad2(end - 1) + '-' + U.pad2(end) + '月', code: String(roc) + U.pad2(end), roc };
  }

  // Code 39：每個字 9 條（黑白相間），n 窄、w 寬，3 條寬
  const C39 = {
    0: 'nnnwwnwnn', 1: 'wnnwnnnnw', 2: 'nnwwnnnnw', 3: 'wnwwnnnnn', 4: 'nnnwwnnnw', 5: 'wnnwwnnnn', 6: 'nnwwwnnnn', 7: 'nnnwnnwnw',
    8: 'wnnwnnwnn', 9: 'nnwwnnwnn', A: 'wnnnnwnnw', B: 'nnwnnwnnw', C: 'wnwnnwnnn', D: 'nnnnwwnnw', E: 'wnnnwwnnn', F: 'nnwnwwnnn',
    G: 'nnnnnwwnw', H: 'wnnnnwwnn', I: 'nnwnnwwnn', J: 'nnnnwwwnn', K: 'wnnnnnnww', L: 'nnwnnnnww', M: 'wnwnnnnwn', N: 'nnnnwnnww',
    O: 'wnnnwnnwn', P: 'nnwnwnnwn', Q: 'nnnnnnwww', R: 'wnnnnnwwn', S: 'nnwnnnwwn', T: 'nnnnwnwwn', U: 'wwnnnnnnw', V: 'nwwnnnnnw',
    W: 'wwwnnnnnn', X: 'nwnnwnnnw', Y: 'wwnnwnnnn', Z: 'nwwnwnnnn', '-': 'nwnnnnwnw', '*': 'nwnnwnwnn',
  };
  function code39Svg(text) {
    const s = '*' + String(text).toUpperCase() + '*';
    const N = 1;
    const W = 2.5;
    let x = 10; // 左右留白
    let d = '';
    for (let i = 0; i < s.length; i++) {
      const p = C39[s[i]];
      if (!p) throw new Error('Code 39 不支援：' + s[i]);
      for (let j = 0; j < 9; j++) {
        const w = p[j] === 'w' ? W : N;
        if (j % 2 === 0) d += 'M' + x + ' 0h' + w + 'v40h-' + w + 'z';
        x += w;
      }
      x += N; // 字和字之間的窄空白
    }
    x += 10 - N;
    return (
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + x + ' 40" preserveAspectRatio="none" class="inv-barcode" role="img" aria-label="' + esc(text) + '">' +
      '<rect width="' + x + '" height="40" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>'
    );
  }

  function hex8(n) {
    return ('00000000' + Math.max(0, Math.round(n)).toString(16).toUpperCase()).slice(-8);
  }
  /** 左右 QR 碼內容（財政部「電子發票證明聯一維及二維條碼規格」） */
  function qrTexts(o, sellerBan) {
    const e = o.einv;
    const d = parseInvDate(e.date);
    const b = e.buyer || {};
    const total = o.totals.total;
    const buyerBan = b.type === 'ban' ? b.ban : '00000000';
    const sales = b.type === 'ban' ? Math.round(total / 1.05) : total;
    const items = buildItems(o);
    // 加密驗證資訊要用財政部給營業人的金鑰；測試模式先放假的 24 碼
    const verify = e.mode === 'test' ? 'TESTONLYTESTONLYTESTONLY' : 'NOKEYYETNOKEYYETNOKEYYET';
    const head =
      e.no + String(d.y - 1911).padStart(3, '0') + U.pad2(d.mo) + U.pad2(d.d) + e.rnd + hex8(sales) + hex8(total) + buyerBan +
      (sellerBan || '00000000') + verify;
    const enc = (it) => it.name.replace(/:/g, '：').slice(0, 20) + ':' + it.qty + ':' + it.price;
    const left = [];
    const right = [];
    let leftLen = 0;
    items.forEach((it) => {
      const t = enc(it);
      if (right.length === 0 && leftLen + t.length < 40) {
        left.push(t);
        leftLen += t.length + 1;
      } else if (right.join(':').length + t.length < 80) right.push(t);
    });
    return {
      left: head + ':**********:' + left.length + ':' + items.length + ':1' + (left.length ? ':' + left.join(':') : ''),
      right: '**' + right.join(':'),
    };
  }

  function proofHTML(o) {
    const e = o.einv;
    const set = POS.store.state.settings;
    const p = period(e.date);
    const b = e.buyer || {};
    const qr = qrTexts(o, set.sellerBan);
    const detail = b.type === 'ban'
      ? '<hr><table>' +
        buildItems(o).map((it) => '<tr><td>' + esc(it.name) + ' ×' + it.qty + '</td><td class="num">' + U.num(it.price * it.qty) + '</td></tr>').join('') +
        '<tr><td>銷售額（未稅）</td><td class="num">' + U.num(Math.round(o.totals.total / 1.05)) + '</td></tr>' +
        '<tr><td>稅額</td><td class="num">' + U.num(o.totals.total - Math.round(o.totals.total / 1.05)) + '</td></tr>' +
        '<tr><td>總計</td><td class="num">' + U.num(o.totals.total) + '</td></tr></table>'
      : '';
    return (
      '<div class="rc inv">' +
      (e.mode === 'test' ? '<p class="inv-test">測試發票・不能兌獎・不是正式發票</p>' : '') +
      '<h1>' + esc(set.storeName) + '</h1>' +
      '<p class="inv-title">電子發票證明聯' + (e.reprint ? '補印' : '') + '</p>' +
      '<p class="inv-period">' + esc(p.label) + '</p>' +
      '<p class="inv-no">' + esc(fmtNo(e.no)) + '</p>' +
      '<p>' + esc(String(e.date).replace(/\//g, '-')) + (b.type === 'ban' ? '　格式 25' : '') + '</p>' +
      '<p>隨機碼 ' + esc(e.rnd) + '　　總計 ' + U.num(o.totals.total) + '</p>' +
      '<p>賣方 ' + esc(set.sellerBan || '（未設定統編）') + (b.type === 'ban' ? '　買方 ' + esc(b.ban) : '') + '</p>' +
      (b.type === 'ban' && b.title ? '<p>' + esc(b.title) + '</p>' : '') +
      code39Svg(p.code + e.no + e.rnd) +
      '<div class="inv-qr">' + POS.qrcode.svg(qr.left, { ecl: 'L' }) + POS.qrcode.svg(qr.right, { ecl: 'L' }) + '</div>' +
      '<p class="rc-sub">單號 #' + o.no + '　' + esc(o.tableName) + '</p>' +
      detail +
      '</div>'
    );
  }

  function printProof(o, reprint) {
    if (!o.einv || o.einv.status !== 'issued') return;
    const copy = JSON.parse(JSON.stringify(o));
    copy.einv.reprint = !!reprint;
    POS.ui.printHTML(proofHTML(copy));
  }

  /** 狀態文字（報表、結帳完成畫面用） */
  function statusText(o) {
    const e = o.einv;
    if (!e) return '';
    const test = e.mode === 'test' ? '（測試）' : '';
    if (e.status === 'issued') return '發票 ' + fmtNo(e.no) + test + '｜' + buyerLabel(e.buyer);
    if (e.status === 'void') return '發票 ' + fmtNo(e.no) + test + ' 已作廢';
    if (e.status === 'failed') return '發票沒開成功：' + (e.error || '') + '｜' + buyerLabel(e.buyer);
    return '發票還沒開｜' + buyerLabel(e.buyer);
  }

  POS.einv = {
    TYPES, enabled, validBan, validCarrier, validLove, normCarrier, buyerLabel, needsPaper, buildItems, issue, voidInvoice, check,
    chooseBuyer, period, code39Svg, qrTexts, proofHTML, printProof, statusText, fmtNo,
  };
})();
