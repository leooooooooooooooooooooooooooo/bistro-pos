/* 示範資料：一間餐酒館的菜單、桌位、昨天的營業紀錄、現在幾桌客人 */
(function () {
  'use strict';
  const POS = window.POS;
  const U = POS.util;

  function defaultSettings() {
    return {
      storeName: '示範餐酒館',
      serviceChargeRate: 10,
      serviceChargeDefault: true,
      dayCutoffHour: 5,
      diningLimitMinutes: 120,
      paymentMethods: ['現金', '信用卡', 'LINE Pay', '街口支付'],
      quickNotes: ['不要辣', '不要香菜', '醬另外放', '先上', '晚點上', '分盤'],
      demo: true,
    };
  }

  function buildMenu(s) {
    const group = (id, name, required, multi, choices, defaultChoiceId) =>
      s.optionGroups.push({
        id, name, required, multi, defaultChoiceId: defaultChoiceId || '',
        choices: choices.map((c) => ({ id: c[0], name: c[1], price: c[2] || 0 })),
      });
    group('og_done', '熟度', true, false, [['c_r3', '三分熟'], ['c_r5', '五分熟'], ['c_r7', '七分熟'], ['c_r10', '全熟']]);
    group('og_ice', '冰塊', true, false, [['c_ice_n', '正常冰'], ['c_ice_l', '少冰'], ['c_ice_0', '去冰']], 'c_ice_n');
    group('og_strong', '酒感', false, false, [['c_str_up', '加濃', 50], ['c_str_low', '淡一點']]);
    group('og_dip', '沾醬', false, false, [['c_dip_truf', '松露美乃滋'], ['c_dip_kc', '番茄醬'], ['c_dip_hm', '蜂蜜芥末']]);
    group('og_add', '加點', false, true, [['c_add_cheese', '加起司', 40], ['c_add_egg', '加溫泉蛋', 30], ['c_add_big', '加大份量', 60]]);

    const cat = (id, name) => s.categories.push({ id, name, sort: s.categories.length });
    cat('cat_snack', '下酒小點');
    cat('cat_main', '主餐');
    cat('cat_beer', '啤酒');
    cat('cat_cocktail', '調酒');
    cat('cat_wine', '葡萄酒');
    cat('cat_soft', '無酒精');

    const item = (id, categoryId, name, price, station, groups, soldOut) =>
      s.items.push({
        id, categoryId, name, price, station, optionGroupIds: groups || [], soldOut: !!soldOut,
        sort: s.items.filter((i) => i.categoryId === categoryId).length,
      });
    item('it_fry', 'cat_snack', '綜合炸物拼盤', 280, 'kitchen', ['og_dip']);
    item('it_tfries', 'cat_snack', '松露薯條', 180, 'kitchen', ['og_dip']);
    item('it_cart', 'cat_snack', '椒鹽雞軟骨', 160, 'kitchen');
    item('it_edam', 'cat_snack', '涼拌毛豆', 90, 'kitchen');
    item('it_cheese', 'cat_snack', '起司拼盤', 360, 'kitchen');
    item('it_steak', 'cat_main', '炙燒肋眼牛排', 680, 'kitchen', ['og_done', 'og_add']);
    item('it_clam', 'cat_main', '白酒蛤蜊義大利麵', 320, 'kitchen', ['og_add']);
    item('it_risotto', 'cat_main', '松露野菇燉飯', 340, 'kitchen', ['og_add']);
    item('it_fish', 'cat_main', '炸魚薯條', 320, 'kitchen', ['og_dip']);
    item('it_draft', 'cat_beer', '生啤酒 500ml', 160, 'bar');
    item('it_ipa', 'cat_beer', '精釀 IPA', 220, 'bar');
    item('it_wheat', 'cat_beer', '小麥啤酒', 200, 'bar');
    item('it_stout', 'cat_beer', '黑啤酒', 220, 'bar', [], true);
    item('it_gt', 'cat_cocktail', '琴通寧', 280, 'bar', ['og_ice', 'og_strong']);
    item('it_hb', 'cat_cocktail', '威士忌 Highball', 260, 'bar', ['og_ice', 'og_strong']);
    item('it_mojito', 'cat_cocktail', '莫希托', 300, 'bar', ['og_ice', 'og_strong']);
    item('it_lit', 'cat_cocktail', '長島冰茶', 320, 'bar', ['og_ice', 'og_strong']);
    item('it_red_g', 'cat_wine', '紅酒（杯）', 260, 'bar');
    item('it_white_g', 'cat_wine', '白酒（杯）', 260, 'bar');
    item('it_spark_g', 'cat_wine', '氣泡酒（杯）', 280, 'bar');
    item('it_red_b', 'cat_wine', '紅酒（整瓶）', 1280, 'bar');
    item('it_lemon', 'cat_soft', '檸檬氣泡飲', 150, 'bar', ['og_ice']);
    item('it_cola', 'cat_soft', '可樂', 80, 'bar', ['og_ice']);
    item('it_tea', 'cat_soft', '冰紅茶', 100, 'bar', ['og_ice']);
  }

  function buildTables(s) {
    const area = (id, name) => s.areas.push({ id, name, sort: s.areas.length });
    area('ar_bar', '吧台');
    area('ar_in', '室內');
    area('ar_out', '戶外');
    const table = (id, areaId, name, seats) => s.tables.push({ id, areaId, name, seats, sort: s.tables.length });
    ['B1', 'B2', 'B3', 'B4'].forEach((n) => table('tb_' + n, 'ar_bar', n, 2));
    ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'].forEach((n) => table('tb_' + n, 'ar_in', n, 4));
    table('tb_A7', 'ar_in', 'A7 包廂', 8);
    ['C1', 'C2', 'C3'].forEach((n) => table('tb_' + n, 'ar_out', n, 4));
  }

  /** 固定亂數，讓每次產生的示範資料都一樣 */
  function mulberry32(a) {
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** 模擬某一天的營業紀錄（約 26 桌，傍晚到半夜） */
  function makeHistory(base, dateStr) {
    const O = POS.orders;
    const rnd = mulberry32(20261213);
    const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
    const s = JSON.parse(JSON.stringify(base));
    s.openOrders = {};
    s.tickets = [];
    s.counters = {};
    const day = U.parseDate(dateStr);
    let t = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 17, 20).getTime();
    const drinks = s.items.filter((i) => i.station === 'bar' && !i.soldOut);
    const foods = s.items.filter((i) => i.station === 'kitchen');
    const methods = ['現金', '現金', '現金', '信用卡', '信用卡', '信用卡', 'LINE Pay', 'LINE Pay', '街口支付'];
    const orders = [];

    function addRandom(tableId, item, ts) {
      const choiceIds = [];
      O.itemGroups(s, item).forEach((g) => {
        if (g.required) choiceIds.push(g.defaultChoiceId && rnd() < 0.7 ? g.defaultChoiceId : pick(g.choices).id);
        else if (rnd() < 0.25) choiceIds.push(pick(g.choices).id);
      });
      O.addLine(s, tableId, item, O.makeOptions(s, item, choiceIds), 1, '', ts);
    }

    for (let k = 0; k < 26; k++) {
      t += Math.floor((7 + rnd() * 14) * 60000);
      const table = s.tables[(k * 5) % s.tables.length];
      const guests = 1 + Math.floor(rnd() * Math.min(table.seats, 6));
      O.openTable(s, table.id, guests, t);
      for (let g = 0; g < guests; g++) addRandom(table.id, pick(drinks), t + 2 * 60000);
      for (let f = 0; f < Math.max(1, Math.round(guests * 0.8)); f++) addRandom(table.id, pick(foods), t + 2 * 60000);
      O.sendPending(s, table.id, t + 3 * 60000);
      if (rnd() < 0.6) {
        for (let g = 0; g < Math.ceil(guests / 2); g++) addRandom(table.id, pick(drinks), t + 40 * 60000);
        O.sendPending(s, table.id, t + 41 * 60000);
      }
      if (k === 6) {
        const line = O.sentLines(s.openOrders[table.id]).find((l) => l.station === 'bar');
        if (line) O.voidLine(s, table.id, line.id, 1, '客人取消', t + 20 * 60000);
      }
      const closeAt = t + Math.floor((55 + rnd() * 70) * 60000);
      const discount = rnd() < 0.12 ? { type: 'rate', value: 90 } : { type: 'none', value: 0 };
      const totals = O.calcTotals(s.openOrders[table.id], {
        discount, serviceCharge: true, serviceRate: s.settings.serviceChargeRate,
      });
      const method = pick(methods);
      const received = U.isCash(method) ? Math.ceil(totals.total / 100) * 100 + (rnd() < 0.4 ? 500 : 0) : totals.total;
      const closed = O.buildClosedOrder(
        s, table.id, { discount, serviceCharge: true, payments: [{ method, amount: totals.total, received }] }, closeAt
      );
      delete s.openOrders[table.id];
      orders.push(closed);
    }
    return orders.sort((a, b) => a.closedAt - b.closedAt);
  }

  /** 現在店裡的狀況：A7 包廂坐很久、A2 第二輪剛送單、B1 剛點還沒送 */
  function seedOpenTables(s, now) {
    const O = POS.orders;
    const m = 60000;
    const add = (tableId, itemId, choiceIds, qty, note, ts) => {
      const item = O.getItem(s, itemId);
      O.addLine(s, tableId, item, O.makeOptions(s, item, choiceIds), qty, note, ts);
    };
    const finishTickets = (tableId, ts) =>
      s.tickets.forEach((t) => {
        if (t.tableId === tableId && t.status !== 'done') {
          t.status = 'done';
          t.doneAt = ts;
        }
      });

    O.openTable(s, 'tb_A7', 7, now - 135 * m);
    add('tb_A7', 'it_red_b', [], 1, '', now - 130 * m);
    add('tb_A7', 'it_cheese', [], 1, '', now - 130 * m);
    add('tb_A7', 'it_risotto', ['c_add_cheese'], 2, '', now - 128 * m);
    add('tb_A7', 'it_clam', [], 2, '', now - 128 * m);
    O.sendPending(s, 'tb_A7', now - 127 * m);
    finishTickets('tb_A7', now - 100 * m);

    O.openTable(s, 'tb_A2', 4, now - 52 * m);
    add('tb_A2', 'it_hb', ['c_ice_n'], 2, '', now - 50 * m);
    add('tb_A2', 'it_gt', ['c_ice_l'], 1, '', now - 50 * m);
    add('tb_A2', 'it_cola', ['c_ice_0'], 1, '', now - 50 * m);
    add('tb_A2', 'it_fry', ['c_dip_truf'], 1, '', now - 50 * m);
    add('tb_A2', 'it_steak', ['c_r5'], 1, '', now - 50 * m);
    O.sendPending(s, 'tb_A2', now - 49 * m);
    finishTickets('tb_A2', now - 30 * m);
    add('tb_A2', 'it_draft', [], 2, '', now - 7 * m);
    add('tb_A2', 'it_cart', [], 1, '不要辣', now - 7 * m);
    O.sendPending(s, 'tb_A2', now - 6 * m);

    O.openTable(s, 'tb_B1', 2, now - 4 * m);
    add('tb_B1', 'it_mojito', ['c_ice_n'], 1, '', now - 3 * m);
    add('tb_B1', 'it_ipa', [], 1, '', now - 3 * m);
    add('tb_B1', 'it_tfries', [], 1, '', now - 3 * m);
  }

  /** 產生整套示範資料：{ state, history: { 營業日: [訂單] } } */
  function build(now) {
    now = now || Date.now();
    const s = {
      schema: 1, settings: defaultSettings(), categories: [], items: [], optionGroups: [],
      areas: [], tables: [], openOrders: {}, tickets: [], counters: {},
    };
    buildMenu(s);
    buildTables(s);
    const today = U.businessDate(now, s.settings.dayCutoffHour);
    const history = {};
    history[U.addDays(today, -1)] = makeHistory(s, U.addDays(today, -1));
    seedOpenTables(s, now);
    return { state: s, history };
  }

  POS.seed = { defaultSettings, build };
})();
