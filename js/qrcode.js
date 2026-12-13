/* QR 碼產生器（桌邊掃碼點餐用）：照 QR Code 規格（ISO/IEC 18004）自己算，不用連網、不用外部程式庫。
   只做「位元組模式」（網址用得到的），版本 1～20；錯誤修正至少 M（約可修復 15% 的污損），放得下就自動提高。
   POS.qrcode.svg(文字) 產生可以直接放進網頁、列印的 SVG。 */
(function () {
  'use strict';
  const POS = (window.POS = window.POS || {});
  const MAX_VERSION = 20;
  // 錯誤修正等級：ord 是表格的列，bits 是格式資訊裡的代碼
  const ECL = { L: { ord: 0, bits: 1 }, M: { ord: 1, bits: 0 }, Q: { ord: 2, bits: 3 }, H: { ord: 3, bits: 2 } };
  // 每個區塊的錯誤修正碼字數、區塊數（版本 0 不用）
  const ECC_PER_BLOCK = [
    [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28],
    [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26],
    [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30],
    [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28],
  ];
  const NUM_BLOCKS = [
    [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8],
    [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16],
    [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20],
    [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25],
  ];

  function rawDataModules(ver) {
    let n = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      const align = Math.floor(ver / 7) + 2;
      n -= (25 * align - 10) * align - 55;
      if (ver >= 7) n -= 36;
    }
    return n;
  }
  function dataCodewords(ver, ecl) {
    return Math.floor(rawDataModules(ver) / 8) - ECC_PER_BLOCK[ecl.ord][ver] * NUM_BLOCKS[ecl.ord][ver];
  }

  /* ---------- Reed-Solomon（GF(256)，生成多項式 0x11D） ---------- */
  function gfMul(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((y >>> i) & 1) * x;
    }
    return z;
  }
  function rsDivisor(degree) {
    const out = new Array(degree).fill(0);
    out[degree - 1] = 1;
    let root = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < out.length; j++) {
        out[j] = gfMul(out[j], root);
        if (j + 1 < out.length) out[j] ^= out[j + 1];
      }
      root = gfMul(root, 0x02);
    }
    return out;
  }
  function rsRemainder(data, divisor) {
    const out = divisor.map(() => 0);
    data.forEach((b) => {
      const factor = b ^ out.shift();
      out.push(0);
      divisor.forEach((coef, i) => {
        out[i] ^= gfMul(coef, factor);
      });
    });
    return out;
  }

  /** 分區塊、加上錯誤修正碼、交錯排列 */
  function addEccAndInterleave(data, ver, ecl) {
    const numBlocks = NUM_BLOCKS[ecl.ord][ver];
    const eccLen = ECC_PER_BLOCK[ecl.ord][ver];
    const raw = Math.floor(rawDataModules(ver) / 8);
    const numShort = numBlocks - (raw % numBlocks);
    const shortLen = Math.floor(raw / numBlocks);
    const div = rsDivisor(eccLen);
    const blocks = [];
    for (let i = 0, k = 0; i < numBlocks; i++) {
      const dat = data.slice(k, k + shortLen - eccLen + (i < numShort ? 0 : 1));
      k += dat.length;
      const ecc = rsRemainder(dat, div);
      if (i < numShort) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    const out = [];
    for (let i = 0; i < blocks[0].length; i++) {
      blocks.forEach((b, j) => {
        if (i !== shortLen - eccLen || j >= numShort) out.push(b[i]);
      });
    }
    return out;
  }

  /* ---------- 畫出 QR 碼的格子 ---------- */
  function makeGrid(ver) {
    const size = ver * 4 + 17;
    const modules = [];
    const isFunc = [];
    for (let i = 0; i < size; i++) {
      modules.push(new Array(size).fill(false));
      isFunc.push(new Array(size).fill(false));
    }
    return { ver, size, modules, isFunc };
  }
  function setFunc(q, x, y, dark) {
    q.modules[y][x] = dark;
    q.isFunc[y][x] = true;
  }
  function alignPositions(ver) {
    if (ver === 1) return [];
    const n = Math.floor(ver / 7) + 2;
    const step = Math.floor((ver * 8 + n * 3 + 5) / (n * 4 - 4)) * 2;
    const out = [6];
    for (let pos = ver * 4 + 17 - 7; out.length < n; pos -= step) out.splice(1, 0, pos);
    return out;
  }
  function drawFinder(q, cx, cy) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        const x = cx + dx;
        const y = cy + dy;
        if (x >= 0 && x < q.size && y >= 0 && y < q.size) setFunc(q, x, y, d !== 2 && d !== 4);
      }
    }
  }
  function drawAlign(q, cx, cy) {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) setFunc(q, cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }
  function bit(x, i) {
    return ((x >>> i) & 1) !== 0;
  }
  function drawFormat(q, ecl, mask) {
    const data = (ecl.bits << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;
    const n = q.size;
    for (let i = 0; i <= 5; i++) setFunc(q, 8, i, bit(bits, i));
    setFunc(q, 8, 7, bit(bits, 6));
    setFunc(q, 8, 8, bit(bits, 7));
    setFunc(q, 7, 8, bit(bits, 8));
    for (let i = 9; i < 15; i++) setFunc(q, 14 - i, 8, bit(bits, i));
    for (let i = 0; i < 8; i++) setFunc(q, n - 1 - i, 8, bit(bits, i));
    for (let i = 8; i < 15; i++) setFunc(q, 8, n - 15 + i, bit(bits, i));
    setFunc(q, 8, n - 8, true); // 固定的深色格
  }
  function drawVersion(q) {
    if (q.ver < 7) return;
    let rem = q.ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (q.ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const a = q.size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(q, a, b, bit(bits, i));
      setFunc(q, b, a, bit(bits, i));
    }
  }
  function drawFunctionPatterns(q, ecl) {
    for (let i = 0; i < q.size; i++) {
      setFunc(q, 6, i, i % 2 === 0);
      setFunc(q, i, 6, i % 2 === 0);
    }
    drawFinder(q, 3, 3);
    drawFinder(q, q.size - 4, 3);
    drawFinder(q, 3, q.size - 4);
    const pos = alignPositions(q.ver);
    const n = pos.length;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) continue;
        drawAlign(q, pos[i], pos[j]);
      }
    }
    drawFormat(q, ecl, 0);
    drawVersion(q);
  }
  /** 資料由右下角開始，兩欄一組往上、往下來回填（跳過第 6 欄的計時線） */
  function drawCodewords(q, data) {
    let i = 0;
    const total = data.length * 8;
    for (let right = q.size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < q.size; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? q.size - 1 - vert : vert;
          if (!q.isFunc[y][x] && i < total) {
            q.modules[y][x] = bit(data[i >>> 3], 7 - (i & 7));
            i++;
          }
        }
      }
    }
  }
  function maskHit(mask, x, y) {
    switch (mask) {
      case 0: return (x + y) % 2 === 0;
      case 1: return y % 2 === 0;
      case 2: return x % 3 === 0;
      case 3: return (x + y) % 3 === 0;
      case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
      case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
      case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
      default: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    }
  }
  function applyMask(q, mask) {
    for (let y = 0; y < q.size; y++) {
      for (let x = 0; x < q.size; x++) {
        if (!q.isFunc[y][x] && maskHit(mask, x, y)) q.modules[y][x] = !q.modules[y][x];
      }
    }
  }

  /* ---------- 選遮罩：照規格的扣分規則，選最好掃的那一個 ---------- */
  function penalty(q) {
    const n = q.size;
    const m = q.modules;
    let score = 0;
    const addHistory = (len, hist) => {
      if (hist[0] === 0) len += n; // 邊框外面算淺色
      hist.pop();
      hist.unshift(len);
    };
    const countFinder = (hist) => {
      const k = hist[1];
      const core = k > 0 && hist[2] === k && hist[3] === k * 3 && hist[4] === k && hist[5] === k;
      return (core && hist[0] >= k * 4 && hist[6] >= k ? 1 : 0) + (core && hist[6] >= k * 4 && hist[0] >= k ? 1 : 0);
    };
    const terminate = (color, len, hist) => {
      if (color) {
        addHistory(len, hist);
        len = 0;
      }
      len += n;
      addHistory(len, hist);
      return countFinder(hist);
    };
    for (let pass = 0; pass < 2; pass++) {
      for (let a = 0; a < n; a++) {
        let color = false;
        let run = 0;
        const hist = [0, 0, 0, 0, 0, 0, 0];
        for (let b = 0; b < n; b++) {
          const v = pass === 0 ? m[a][b] : m[b][a];
          if (v === color) {
            run++;
            if (run === 5) score += 3;
            else if (run > 5) score++;
          } else {
            addHistory(run, hist);
            if (!color) score += countFinder(hist) * 40;
            color = v;
            run = 1;
          }
        }
        score += terminate(color, run, hist) * 40;
      }
    }
    for (let y = 0; y < n - 1; y++) {
      for (let x = 0; x < n - 1; x++) {
        const c = m[y][x];
        if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) score += 3;
      }
    }
    let dark = 0;
    m.forEach((row) => row.forEach((v) => (dark += v ? 1 : 0)));
    const total = n * n;
    score += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
    return score;
  }

  /** 文字 → { version, size, ecl, mask, modules: [列][欄] true＝深色 } */
  function encode(text, minEcl) {
    const bytes = Array.from(new TextEncoder().encode(String(text)));
    let ecl = ECL[minEcl] || ECL.M;
    const bitsNeeded = (ver) => 4 + (ver < 10 ? 8 : 16) + bytes.length * 8;
    let ver = 1;
    while (ver <= MAX_VERSION && bitsNeeded(ver) > dataCodewords(ver, ecl) * 8) ver++;
    if (ver > MAX_VERSION) throw new Error('QR 碼的內容太長');
    [ECL.M, ECL.Q, ECL.H].forEach((e) => {
      if (e.ord > ecl.ord && bitsNeeded(ver) <= dataCodewords(ver, e) * 8) ecl = e;
    });
    const bb = [];
    const put = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bb.push((val >>> i) & 1);
    };
    put(0x4, 4); // 位元組模式
    put(bytes.length, ver < 10 ? 8 : 16);
    bytes.forEach((b) => put(b, 8));
    const cap = dataCodewords(ver, ecl) * 8;
    put(0, Math.min(4, cap - bb.length));
    put(0, (8 - (bb.length % 8)) % 8);
    for (let pad = 0xec; bb.length < cap; pad ^= 0xec ^ 0x11) put(pad, 8);
    const data = [];
    for (let i = 0; i < bb.length; i += 8) {
      let v = 0;
      for (let j = 0; j < 8; j++) v = (v << 1) | bb[i + j];
      data.push(v);
    }
    const q = makeGrid(ver);
    drawFunctionPatterns(q, ecl);
    drawCodewords(q, addEccAndInterleave(data, ver, ecl));
    let best = 0;
    let bestScore = Infinity;
    for (let mask = 0; mask < 8; mask++) {
      applyMask(q, mask);
      drawFormat(q, ecl, mask);
      const sc = penalty(q);
      if (sc < bestScore) {
        best = mask;
        bestScore = sc;
      }
      applyMask(q, mask); // 還原
    }
    applyMask(q, best);
    drawFormat(q, ecl, best);
    const name = Object.keys(ECL).find((k) => ECL[k] === ecl);
    return { version: ver, size: q.size, ecl: name, mask: best, modules: q.modules };
  }

  /** 產生 SVG（白底、四周留 4 格空白，印出來比較好掃） */
  function svg(text, opts) {
    opts = opts || {};
    const q = encode(text, opts.ecl);
    const border = 4;
    const n = q.size + border * 2;
    let d = '';
    for (let y = 0; y < q.size; y++) {
      for (let x = 0; x < q.size; x++) {
        if (q.modules[y][x]) d += 'M' + (x + border) + ' ' + (y + border) + 'h1v1h-1z';
      }
    }
    const label = opts.label ? ' role="img" aria-label="' + String(opts.label).replace(/[&<>"']/g, '') + '"' : ' aria-hidden="true"';
    return (
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + n + ' ' + n + '" shape-rendering="crispEdges"' + label +
      (opts.cls ? ' class="' + opts.cls + '"' : '') + '><rect width="' + n + '" height="' + n + '" fill="#fff"/>' +
      '<path d="' + d + '" fill="#000"/></svg>'
    );
  }

  POS.qrcode = { encode, svg, _internal: { dataCodewords, rawDataModules, ECL, ECC_PER_BLOCK, NUM_BLOCKS, alignPositions } };
})();
