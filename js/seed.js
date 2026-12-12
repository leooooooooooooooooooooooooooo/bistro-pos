/* 初始資料：1491 茶酒餐館的菜單（2026-11 菜單本）、暫定桌位，加上示範用的訂單
   - 菜單、價格照店裡的「1491_菜單本_A4_中英」整理
   - 桌位還不知道實際配置，先依菜單上「1F 最多 28 人、2F 包廂最多 16 人」暫定，請到「設定」改
   - 飲料價目表還沒有，所以沒有飲料品項；套餐的飲料先放不加價的「茶飲、鮮奶茶、汽水」
   - 示範訂單只是讓你試用，按「設定 → 開始正式營業」就會清掉（菜單和桌位會留著） */
(function () {
  'use strict';
  const POS = window.POS;
  const U = POS.util;

  function defaultSettings() {
    return {
      storeName: '1491 茶酒餐館',
      serviceChargeRate: 10,
      serviceChargeDefault: false, // 菜單上沒有寫服務費，先預設不收；要收可以到設定打開
      dayCutoffHour: 5,
      diningLimitMinutes: 120,
      paymentMethods: ['現金', '信用卡', 'LINE Pay', '街口支付'],
      quickNotes: ['不要辣', '不要香菜', '醬另外放', '先上', '晚點上', '飲料先上', '飲料餐後上', '分盤'],
      demo: true,
    };
  }

  function buildMenu(s) {
    const group = (id, name, required, multi, choices, defaultChoiceId) =>
      s.optionGroups.push({
        id, name, required, multi, defaultChoiceId: defaultChoiceId || '',
        choices: choices.map((c) => ({ id: c[0], name: c[1], price: c[2] || 0 })),
      });
    // 同一個品項用到的選項，id 不能重複，所以「主餐①」「主餐②」各自加前綴
    const withPrefix = (prefix, list) => list.map((c) => [prefix + c[0], c[1], c[2] || 0]);

    const SET_MAINS = [
      ['duck', '燻鴨胸巴薩米克醋細扁麵'],
      ['clam', '蒜香蛤蜊墨魚麵'],
      ['chicken', '香料墨西哥雞腿燉飯'],
      ['truffle', '松露牛肝菌燉飯（蛋奶素）'],
      ['aop', 'A.O.P 清炒義大利麵'],
      ['salmon', '冷燻鮭魚奶醬麵'],
      ['veg', '清炒蔬食細扁麵（全素）'],
      ['pesto', '羅勒青醬鳥巢麵'],
      ['bolo', '蕃茄肉醬鳥巢麵'],
      ['miso', '松阪豬辣麻味噌細扁麵', 10],
      ['shrimp', '蕃茄蝦醬細扁麵', 30],
      ['scallop', '黑金北海道干貝燉飯', 90],
      ['wagyu', '日本和牛蒜辣奶油麵', 90],
      ['lamb', '奶油青醬小羔羊燉飯', 170],
      ['seafood', '豪華海鮮橘醬燉飯', 300],
    ];
    const SIDES = [['oyster', '廣島炸牡蠣'], ['wing', '雪花雞翅'], ['toast', '法式吐司'], ['tiramisu', '提拉米蘇']];
    const SALADS = [['caesar', '凱薩'], ['honey', '蜂蜜檸檬油醋（全素）'], ['salmon', '冷燻鮭魚酸奶'], ['ham', '生火腿油醋']];
    const SET_DRINKS = [['tea', '茶飲'], ['milktea', '鮮奶茶'], ['soda', '汽水']];

    group('og_set_main1', '主餐①', true, false, withPrefix('c_m1_', SET_MAINS));
    group('og_set_main2', '主餐②', true, false, withPrefix('c_m2_', SET_MAINS));
    group('og_set_side', '副餐', true, false, withPrefix('c_side_', SIDES));
    group('og_set_salad', '沙拉', true, false, withPrefix('c_salad_', SALADS));
    ['①', '②', '③', '④'].forEach((mark, i) =>
      group('og_set_drink' + (i + 1), '飲料' + mark, true, false, withPrefix('c_d' + (i + 1) + '_', SET_DRINKS))
    );
    group('og_spicy', '辣度', true, false, [['c_spicy_mid', '中辣'], ['c_spicy_hot', '大辣']], 'c_spicy_mid');
    group('og_done_steak', '熟度', true, false, [['c_ds_3', '三分熟'], ['c_ds_5', '五分熟'], ['c_ds_7', '七分熟'], ['c_ds_10', '全熟']]);
    group('og_done_duck', '熟度（鴨胸）', true, false, [['c_dd_5', '五分熟'], ['c_dd_7', '七分熟'], ['c_dd_10', '全熟']], 'c_dd_7');

    const cat = (id, name) => s.categories.push({ id, name, sort: s.categories.length });
    cat('cat_set', '套餐');
    cat('cat_veg', '素食套餐');
    cat('cat_pasta', '義大利麵');
    cat('cat_risotto', '燉飯');
    cat('cat_salad', '沙拉');
    cat('cat_alacarte', '單點');
    cat('cat_main', '主菜（需預約）');
    cat('cat_fried', '炸物');
    cat('cat_bites', '下酒菜');
    cat('cat_dessert', '甜點');
    cat('cat_gift', '茶葉・禮盒');

    const item = (id, categoryId, name, price, station, groups) =>
      s.items.push({
        id, categoryId, name, price, station: station || 'kitchen', optionGroupIds: groups || [], soldOut: false,
        sort: s.items.filter((i) => i.categoryId === categoryId).length,
      });

    // 套餐
    item('it_set2', 'cat_set', '1491 雙人套餐', 1349, 'kitchen',
      ['og_set_main1', 'og_set_main2', 'og_set_side', 'og_set_salad', 'og_set_drink1', 'og_set_drink2']);
    item('it_set4', 'cat_set', '1491 四人套餐', 2790, 'kitchen',
      ['og_set_salad', 'og_set_drink1', 'og_set_drink2', 'og_set_drink3', 'og_set_drink4']);
    // 素食套餐（每份附蔬食湯）
    item('it_veg_sichuan', 'cat_veg', '中式素椒麻細扁麵套餐（全素）', 329);
    item('it_veg_linguine', 'cat_veg', '清炒蔬食細扁麵套餐（全素）', 329);
    item('it_veg_xo', 'cat_veg', '野菇素 XO 醬細扁麵套餐（全素）', 329);
    item('it_veg_mala', 'cat_veg', '麻辣奶醬細扁麵套餐（蛋奶素）', 359);
    item('it_veg_orange', 'cat_veg', '時蔬橘醬燉飯套餐（蛋奶素）', 359);
    item('it_veg_truffle', 'cat_veg', '松露牛肝菌燉飯套餐（蛋奶素）', 379);
    // 義大利麵
    item('it_pesto', 'cat_pasta', '羅勒青醬鳥巢麵', 289);
    item('it_bolo', 'cat_pasta', '蕃茄肉醬鳥巢麵', 299);
    item('it_aop', 'cat_pasta', 'A.O.P 清炒義大利麵', 299);
    item('it_vegpasta', 'cat_pasta', '清炒蔬食細扁麵（全素）', 299);
    item('it_duck_pasta', 'cat_pasta', '燻鴨胸巴薩米克醋細扁麵', 329);
    item('it_salmon_pasta', 'cat_pasta', '冷燻鮭魚奶醬麵', 329);
    item('it_clam_pasta', 'cat_pasta', '蒜香蛤蜊墨魚麵', 359);
    item('it_miso_pasta', 'cat_pasta', '松阪豬辣麻味噌細扁麵', 369, 'kitchen', ['og_spicy']);
    item('it_shrimp_pasta', 'cat_pasta', '蕃茄蝦醬細扁麵', 399);
    item('it_wagyu_pasta', 'cat_pasta', '日本和牛蒜辣奶油麵', 459);
    item('it_shrimp_pasta_2xl', 'cat_pasta', '蕃茄蝦醬細扁麵 2XL', 688);
    // 燉飯
    item('it_truffle_risotto', 'cat_risotto', '松露牛肝菌燉飯（蛋奶素）', 349);
    item('it_chicken_risotto', 'cat_risotto', '香料墨西哥雞腿燉飯', 359);
    item('it_scallop_risotto', 'cat_risotto', '黑金北海道干貝燉飯', 459);
    item('it_lamb_risotto', 'cat_risotto', '奶油青醬小羔羊燉飯', 539);
    item('it_truffle_risotto_2xl', 'cat_risotto', '松露牛肝菌燉飯 2XL（蛋奶素）', 619);
    item('it_seafood_risotto', 'cat_risotto', '豪華海鮮橘醬燉飯', 699);
    // 沙拉
    item('it_caesar', 'cat_salad', '凱薩沙拉', 219);
    item('it_honey_salad', 'cat_salad', '蜂蜜檸檬油醋沙拉（全素）', 239);
    item('it_salmon_salad', 'cat_salad', '冷燻鮭魚酸奶沙拉', 309);
    item('it_ham_salad', 'cat_salad', '生火腿油醋沙拉', 309);
    // 單點
    item('it_fiery_prawn', 'cat_alacarte', '1491 香煎赤焰香蝦', 180);
    item('it_fiery_chicken', 'cat_alacarte', '1491 赤焰香煎雞腿排', 180);
    // 主菜（現點約需 1 小時，建議前一天預約）
    item('it_fish', 'cat_main', '爐烤香料紙包魚', 458);
    item('it_miso_prawn', 'cat_main', '味噌奶油蝦', 549);
    item('it_duck', 'cat_main', '法式鴨胸', 629, 'kitchen', ['og_done_duck']);
    item('it_shortrib', 'cat_main', '6oz 牛小排', 789, 'kitchen', ['og_done_steak']);
    item('it_ribeye', 'cat_main', '14oz 肋眼牛排', 1450, 'kitchen', ['og_done_steak']);
    item('it_scallop_raw', 'cat_main', '生食級干貝', 300);
    item('it_lamb_chop', 'cat_main', '迷迭香嫩煎小羔羊（2 隻）', 359);
    // 炸物
    item('it_onion', 'cat_fried', '洋蔥圈', 140);
    item('it_nugget', 'cat_fried', '香酥雞塊', 160);
    item('it_popcorn', 'cat_fried', '鹹酥雞', 160);
    item('it_fries', 'cat_fried', '原味薯條', 160);
    item('it_truffle_fries', 'cat_fried', '特製松露薯條', 180);
    item('it_kids', 'cat_fried', '1491 開心兒童餐', 200);
    item('it_wings', 'cat_fried', '雪花雞翅', 250);
    item('it_mozz', 'cat_fried', '莫札瑞拉乳酪條', 250);
    item('it_oyster', 'cat_fried', '廣島炸牡蠣', 260);
    item('it_chicken_platter', 'cat_fried', '綜合雙雞炸物拼盤', 380);
    item('it_surf_platter', 'cat_fried', '綜合海陸炸物拼盤', 480);
    // 經典下酒菜
    item('it_edamame', 'cat_bites', '經典鹽味毛豆', 80);
    item('it_seeds', 'cat_bites', '茶香白瓜子', 80);
    item('it_tripe', 'cat_bites', '蒜香滷牛肚', 250);
    // 甜點
    item('it_crepe', 'cat_dessert', '巧克力千層蛋糕', 179);
    item('it_strawberry_cake', 'cat_dessert', '甘王草莓起司蛋糕', 179);
    item('it_orange_cake', 'cat_dessert', '血橙風味起司蛋糕', 179);
    item('it_toast', 'cat_dessert', '法式吐司', 219);
    item('it_tiramisu', 'cat_dessert', '提拉米蘇', 219);
    // 茶葉・禮盒（櫃台直接拿貨，出單到吧台）
    item('it_nougat', 'cat_gift', '紅烏龍牛軋糖', 299, 'bar');
    item('it_tea_honey', 'cat_gift', '蜜香紅烏龍茶葉', 400, 'bar');
    item('it_tea_red', 'cat_gift', '紅烏龍茶葉 4 兩', 500, 'bar');
    item('it_beer_box', 'cat_gift', '現釀活菌啤酒禮盒 4 入', 1080, 'bar');
    item('it_teacocktail_1', 'cat_gift', '茶酒調酒禮盒 1 瓶', 550, 'bar');
    item('it_teacocktail_2', 'cat_gift', '茶酒調酒禮盒 2 瓶', 1000, 'bar');
    item('it_teacocktail_3', 'cat_gift', '茶酒調酒禮盒 3 瓶外帶組', 1490, 'bar');
    item('it_nawine', 'cat_gift', '無酒精紅酒禮盒 2 瓶', 2280, 'bar');
  }

  function buildTables(s) {
    const area = (id, name) => s.areas.push({ id, name, sort: s.areas.length });
    area('ar_1f', '1F');
    area('ar_2f', '2F 包廂');
    const table = (id, areaId, name, seats) => s.tables.push({ id, areaId, name, seats, sort: s.tables.length });
    for (let i = 1; i <= 7; i++) table('tb_t' + i, 'ar_1f', 'T' + i, 4);
    table('tb_room', 'ar_2f', '2F 包廂', 16);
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

  /** 模擬某一天的營業紀錄（約 26 桌，中午到晚上），只用來展示報表 */
  function makeHistory(base, dateStr) {
    const O = POS.orders;
    const rnd = mulberry32(20261213);
    const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
    const s = JSON.parse(JSON.stringify(base));
    s.openOrders = {};
    s.tickets = [];
    s.counters = {};
    const day = U.parseDate(dateStr);
    let t = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 11, 20).getTime();
    const inCats = (ids) => s.items.filter((i) => ids.indexOf(i.categoryId) >= 0 && !i.soldOut);
    const mains = inCats(['cat_pasta', 'cat_risotto']);
    const shares = inCats(['cat_fried', 'cat_bites', 'cat_salad', 'cat_alacarte']);
    const desserts = inCats(['cat_dessert']);
    const set2 = O.getItem(s, 'it_set2');
    const set4 = O.getItem(s, 'it_set4');
    const methods = ['現金', '現金', '現金', '信用卡', '信用卡', '信用卡', 'LINE Pay', 'LINE Pay', '街口支付'];
    const tables = s.tables.filter((tb) => tb.seats <= 4);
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
      t += Math.floor((12 + rnd() * 18) * 60000);
      const table = tables[(k * 3) % tables.length];
      const guests = 1 + Math.floor(rnd() * table.seats);
      O.openTable(s, table.id, guests, t);
      const at = t + 3 * 60000;
      if (guests === 2 && rnd() < 0.5) addRandom(table.id, set2, at);
      else if (guests === 4 && rnd() < 0.5) addRandom(table.id, set4, at);
      else {
        for (let g = 0; g < guests; g++) addRandom(table.id, pick(mains), at);
        for (let f = 0; f < Math.ceil(guests / 2); f++) addRandom(table.id, pick(shares), at);
      }
      if (rnd() < 0.4) addRandom(table.id, pick(desserts), at);
      O.sendPending(s, table.id, at + 60000);
      if (k === 6) {
        const line = O.sentLines(s.openOrders[table.id])[0];
        if (line) O.voidLine(s, table.id, line.id, 1, '客人取消', t + 15 * 60000);
      }
      const closeAt = t + Math.floor((50 + rnd() * 60) * 60000);
      const discount = rnd() < 0.12 ? { type: 'rate', value: 90 } : { type: 'none', value: 0 };
      const totals = O.calcTotals(s.openOrders[table.id], {
        discount, serviceCharge: false, serviceRate: s.settings.serviceChargeRate,
      });
      const method = pick(methods);
      const received = U.isCash(method) ? Math.ceil(totals.total / 100) * 100 + (rnd() < 0.4 ? 500 : 0) : totals.total;
      const closed = O.buildClosedOrder(
        s, table.id, { discount, serviceCharge: false, payments: [{ method, amount: totals.total, received }] }, closeAt
      );
      delete s.openOrders[table.id];
      orders.push(closed);
    }
    return orders.sort((a, b) => a.closedAt - b.closedAt);
  }

  /** 示範的現場狀況：2F 包廂坐很久、T3 吃到甜點、T1 剛點還沒送 */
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

    O.openTable(s, 'tb_room', 9, now - 140 * m);
    add('tb_room', 'it_set4', ['c_salad_caesar', 'c_d1_tea', 'c_d2_tea', 'c_d3_milktea', 'c_d4_soda'], 1, '', now - 135 * m);
    add('tb_room', 'it_set4', ['c_salad_ham', 'c_d1_tea', 'c_d2_milktea', 'c_d3_milktea', 'c_d4_tea'], 1, '', now - 135 * m);
    add('tb_room', 'it_ribeye', ['c_ds_5'], 1, '', now - 135 * m);
    add('tb_room', 'it_surf_platter', [], 1, '', now - 134 * m);
    O.sendPending(s, 'tb_room', now - 133 * m);
    finishTickets('tb_room', now - 100 * m);

    O.openTable(s, 'tb_t3', 2, now - 50 * m);
    add('tb_t3', 'it_set2', ['c_m1_duck', 'c_m2_shrimp', 'c_side_oyster', 'c_salad_caesar', 'c_d1_tea', 'c_d2_milktea'], 1, '飲料餐後上', now - 48 * m);
    O.sendPending(s, 'tb_t3', now - 47 * m);
    finishTickets('tb_t3', now - 25 * m);
    add('tb_t3', 'it_tiramisu', [], 1, '', now - 7 * m);
    O.sendPending(s, 'tb_t3', now - 6 * m);

    O.openTable(s, 'tb_t1', 2, now - 4 * m);
    add('tb_t1', 'it_truffle_risotto', [], 1, '', now - 3 * m);
    add('tb_t1', 'it_truffle_fries', [], 1, '', now - 3 * m);
    add('tb_t1', 'it_caesar', [], 1, '', now - 3 * m);
  }

  /** 產生整套初始資料：{ state, history: { 營業日: [訂單] } } */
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
