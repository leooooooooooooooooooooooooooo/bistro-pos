/* 初始資料：1491 茶酒餐館的菜單、暫定桌位，加上示範用的訂單
   - 菜單照店裡的線上點餐頁（微碧愛點餐 iding.tw，2026-12-13）與 2026-11 菜單本整理；售完狀態照當天線上頁
   - 義大利麵、燉飯的選項（軟硬度、辣度、加價購、飲料加購、甜度、冰塊）、套餐的補差價都照線上點餐頁
   - 「飲料加購」「套餐飲料」送單時會另外出一張吧台單（role: 'drink'）；甜度、冰塊跟著飲料走（role: 'drinkMod'）
   - 套餐的主餐、副餐、沙拉是「套餐內容」（role: 'course'），四人套餐另有固定內容（courses，照線上點餐頁的說明），
     出單時每一道分開列，廚房做好一道標一道
   - 餐點照片照線上點餐頁的照片（2026-12-13 下載，51 張），放在 photos/，檔名用品項 id；兩種寄杯卷共用一張
   - 桌位還不知道實際配置，先依菜單上「1F 最多 28 人、2F 包廂最多 16 人」暫定，請到「設定」改
   - 示範訂單只是讓你試用，按「設定 → 開始正式營業」就會清掉（菜單和桌位會留著）
   - MENU_VERSION：初始菜單改版時加一；還在示範模式的裝置打開時會自動換成新的初始資料
   - PHOTO_SEED：內建照片改版時加一；已經開始正式營業的裝置，會幫「從來沒設過照片」的同 id 品項補上照片
   - 掃碼點餐（item.qr）：課程・諮詢、包場・場地預設不給客人點（QR_HIDDEN_CATS）；QR_SEED 改版時，舊資料會照這個規則補上 */
(function () {
  'use strict';
  const POS = window.POS;
  const U = POS.util;
  const MENU_VERSION = 5;
  const PHOTO_SEED = 1;
  const QR_SEED = 1;
  const QR_HIDDEN_CATS = ['cat_course', 'cat_venue'];

  // 品項 id → 內建照片
  const PHOTOS = {};
  [
    'it_set2', 'it_bolo', 'it_pesto', 'it_miso_pasta', 'it_shrimp_pasta', 'it_shrimp_pasta_2xl', 'it_duck_pasta',
    'it_salmon_pasta', 'it_aop', 'it_clam_pasta', 'it_wagyu_pasta', 'it_vegpasta', 'it_chicken_risotto',
    'it_scallop_risotto', 'it_truffle_risotto', 'it_lamb_risotto', 'it_seafood_risotto', 'it_duck', 'it_miso_prawn',
    'it_fish', 'it_shortrib', 'it_ribeye', 'it_popcorn', 'it_truffle_fries', 'it_wings', 'it_mozz', 'it_oyster',
    'it_surf_platter', 'it_caesar', 'it_ham_salad', 'it_salmon_salad', 'it_fiery_prawn', 'it_fiery_chicken',
    'it_beer_rye', 'it_beer_barley', 'it_beer_wheat', 'it_beer_spirulina', 'it_lifenum_2', 'it_lifenum_5',
    'it_lifenum_6', 'it_lifenum_7', 'it_lifenum_8', 'it_wine_lederer_cs', 'it_wine_lederer_m', 'it_wine_zdrep',
    'it_wine_lederer_set', 'it_toast', 'it_tiramisu', 'it_crepe', 'it_strawberry_cake',
  ].forEach((id) => {
    PHOTOS[id] = 'photos/' + id + '.webp';
  });
  PHOTOS.it_card_big = 'photos/beer_card.webp';
  PHOTOS.it_card_small = 'photos/beer_card.webp';

  function defaultSettings() {
    return {
      storeName: '1491 茶酒餐館',
      serviceChargeRate: 10,
      serviceChargeDefault: true,
      dayCutoffHour: 5,
      diningLimitMinutes: 120,
      paymentMethods: ['現金', '信用卡', 'LINE Pay', '街口支付'],
      quickNotes: ['不要辣', '不要香菜', '醬另外放', '先上', '晚點上', '飲料先上', '飲料餐後上', '分盤'],
      showPhotos: true, // 點單畫面的品項顯示照片
      qrOpen: true, // 開放客人掃碼點餐
      qrNotice: '', // 客人點餐頁最上面的提醒
      einvEnabled: false, // 結帳時開電子發票（目前接綠界測試環境）
      sellerBan: '', // 店家統一編號（印在發票證明聯上）
      demo: true,
    };
  }

  function buildMenu(s) {
    const group = (id, name, required, multi, choices, defaultChoiceId, role) =>
      s.optionGroups.push({
        id, name, required, multi, defaultChoiceId: defaultChoiceId || '', role: role || '',
        choices: choices.map((c) => ({ id: c[0], name: c[1], price: c[2] || 0 })),
      });
    // 同一個品項用到的選項，id 不能重複，所以各組加自己的前綴
    const withPrefix = (prefix, list) => list.map((c) => [prefix + c[0], c[1], c[2] || 0]);

    const SET_MAINS = [
      ['duck', '燻鴨胸巴薩米克醋細扁麵'], ['clam', '蒜香蛤蜊墨魚麵'], ['chicken', '香料墨西哥雞腿燉飯'],
      ['truffle', '松露牛肝菌燉飯（蛋奶素）'], ['aop', 'A.O.P 清炒義大利麵'], ['salmon', '冷燻鮭魚奶醬麵'],
      ['veg', '清炒蔬食細扁麵（全素）'], ['pesto', '羅勒青醬鳥巢麵'], ['bolo', '蕃茄肉醬鳥巢麵'],
      ['lamb', '奶油青醬小羔羊燉飯', 170], ['miso', '松阪豬辣麻味噌細扁麵', 10], ['shrimp', '蕃茄蝦醬細扁麵', 30],
      ['scallop', '黑金北海道干貝燉飯', 90], ['wagyu', '日本和牛蒜辣奶油麵', 90], ['seafood', '豪華海鮮橘醬燉飯', 300],
    ];
    const SIDES = [['oyster', '廣島炸牡蠣'], ['wing', '雪花雞翅'], ['toast', '法式吐司'], ['tiramisu', '提拉米蘇']];
    const SALADS = [['caesar', '凱薩沙拉'], ['honey', '蜂蜜檸檬油醋沙拉（全素）'], ['salmon', '冷燻鮭魚酸奶沙拉'], ['ham', '生火腿油醋沙拉']];
    const SET_DRINKS = [
      ['honeytea', '蜜香紅烏龍'], ['oolong', '四季烏龍'], ['milktea', '鮮奶茶'], ['cola', '可樂'], ['colazero', '零卡可樂'],
      ['sprite', '雪碧'], ['grape', '葡萄蘇打'], ['apple', '蘋果蘇打'], ['soda', '舒味思蘇打汽水'], ['lime', '舒味思萊姆氣泡飲'],
      ['orange', '柳橙綜合果汁'], ['asahi', '朝日生啤酒（大）', 100], ['papaya', '現打木瓜鮮奶', 50], ['mango', '現打芒果綜合果汁', 50],
      ['strawberry', '現打草莓果汁', 50], ['strawmilk', '現打草莓鮮奶', 75], ['plum', '金瓶梅', 50],
      ['americano', '美式咖啡', 40], ['latte', '咖啡拿鐵', 70], ['sicilian', '西西里咖啡', 80],
    ];
    const DRINK_ADDONS = [
      ['milktea', '鮮奶茶', 80], ['oolong', '四季烏龍', 50], ['honeytea', '蜜香紅烏龍', 50], ['cola', '可樂', 50],
      ['colazero', '可樂 Zero', 50], ['sprite', '雪碧', 50], ['orange', '柳橙綜合果汁', 50], ['apple', '蘋果蘇打', 60],
      ['grape', '葡萄蘇打', 60], ['lime', '舒味思萊姆氣泡水', 50], ['papaya', '現打木瓜牛奶', 120],
      ['mango', '現打芒果綜合果汁', 120], ['strawmilk', '現打草莓牛奶', 120], ['plum', '金瓶梅', 100],
      ['pinepassion', '現打百香果鳳梨果汁', 120],
    ];

    group('og_set_main1', '主餐①', true, false, withPrefix('c_m1_', SET_MAINS), '', 'course');
    group('og_set_main2', '主餐②', true, false, withPrefix('c_m2_', SET_MAINS), '', 'course');
    group('og_set_side', '副餐（炸物／甜點）', true, false, withPrefix('c_side_', SIDES), '', 'course');
    group('og_set_salad', '沙拉', true, false, withPrefix('c_salad_', SALADS), '', 'course');
    ['①', '②', '③', '④'].forEach((mark, i) =>
      group('og_set_drink' + (i + 1), '飲料' + mark, true, false, withPrefix('c_d' + (i + 1) + '_', SET_DRINKS), '', 'drink')
    );
    group('og_texture', '軟硬度', true, false, [['c_tx_normal', '正常'], ['c_tx_soft', '軟'], ['c_tx_hard', '硬']], 'c_tx_normal');
    group('og_spicy', '辣度', true, false, [['c_sp_none', '不辣'], ['c_sp_low', '小辣'], ['c_sp_mid', '中辣'], ['c_sp_hot', '大辣']]);
    group('og_spicy_min', '辣度（最低中辣）', true, false, [['c_spm_mid', '中辣'], ['c_spm_hot', '大辣']], 'c_spm_mid');
    group('og_addon', '加價購', false, true, [
      ['c_add_chicken', '加雞腿', 150], ['c_add_shrimp', '加鮮蝦', 150],
      ['c_add_scallop', '加生食級干貝', 250], ['c_add_lamb', '加迷迭香小羔羊（2隻）', 309],
    ]);
    group('og_drink_addon', '飲料加購', false, false, withPrefix('c_da_', DRINK_ADDONS), '', 'drink');
    group('og_sugar', '甜度', false, false, [['c_su_0', '無糖'], ['c_su_1', '微糖'], ['c_su_2', '半糖'], ['c_su_3', '正常甜']], '', 'drinkMod');
    group('og_ice', '冰塊', false, false, [['c_ice_0', '去冰'], ['c_ice_1', '微冰'], ['c_ice_2', '正常冰']], '', 'drinkMod');
    group('og_done_steak', '熟度', true, false, [['c_ds_3', '三分熟'], ['c_ds_5', '五分熟'], ['c_ds_7', '七分熟'], ['c_ds_10', '全熟']]);
    group('og_done_duck', '熟度（鴨胸）', true, false, [['c_dd_5', '五分熟'], ['c_dd_7', '七分熟'], ['c_dd_10', '全熟']], 'c_dd_7');

    const cat = (id, name) => s.categories.push({ id, name, sort: s.categories.length });
    cat('cat_set', '套餐');
    cat('cat_pasta', '義大利麵');
    cat('cat_risotto', '燉飯');
    cat('cat_main', '主餐（需預約）');
    cat('cat_fried', '炸物');
    cat('cat_salad', '沙拉');
    cat('cat_bites', '下酒菜');
    cat('cat_alacarte', '單點');
    cat('cat_veg', '素食套餐');
    cat('cat_drink', '飲料');
    cat('cat_herbal', '養生茶');
    cat('cat_beer', '啤酒');
    cat('cat_cocktail', '調酒');
    cat('cat_wine', '葡萄酒');
    cat('cat_spirits', '威士忌・白蘭地');
    cat('cat_dessert', '甜點');
    cat('cat_coupon', '寄杯卷');
    cat('cat_gift', '茶葉・禮盒');
    cat('cat_course', '課程・諮詢');
    cat('cat_venue', '包場・場地');

    // item(id, 分類, 品名, 價格, 出單區 kitchen／bar／none, 選項群組, 售完)
    // 「不出單」的品項（禮盒、茶葉、寄杯卷、課程、場地、紅酒袋）都不收服務費
    const item = (id, categoryId, name, price, station, groups, soldOut) =>
      s.items.push({
        id, categoryId, name, price, station: station || 'kitchen', optionGroupIds: groups || [], soldOut: !!soldOut,
        noService: station === 'none', sort: s.items.filter((i) => i.categoryId === categoryId).length,
      });
    const MAIN_OPTS = ['og_texture', 'og_spicy', 'og_addon', 'og_drink_addon', 'og_sugar', 'og_ice'];
    const TEA_OPTS = ['og_sugar', 'og_ice'];
    const K = 'kitchen';
    const B = 'bar';
    const N = 'none';

    // 套餐
    item('it_set2', 'cat_set', '1491 雙人套餐', 1349, K,
      ['og_set_main1', 'og_set_main2', 'og_set_side', 'og_set_salad', 'og_set_drink1', 'og_set_drink2']);
    item('it_set4', 'cat_set', '1491 四人套餐', 2790, K,
      ['og_set_salad', 'og_set_drink1', 'og_set_drink2', 'og_set_drink3', 'og_set_drink4']);
    // 四人套餐的固定內容（線上點餐頁：沙拉擇一、海陸炸物拼盤、蒜香白酒蛤蜊麵2XL、松露牛肝菌燉飯2XL、香料紙包魚、法式吐司、飲品四杯）
    s.items.find((i) => i.id === 'it_set4').courses = ['海陸炸物拼盤', '蒜香白酒蛤蜊麵 2XL', '松露牛肝菌燉飯 2XL', '香料紙包魚', '法式吐司'];
    // 義大利麵
    item('it_bolo', 'cat_pasta', '蕃茄肉醬鳥巢麵', 299, K, MAIN_OPTS);
    item('it_pesto', 'cat_pasta', '羅勒青醬鳥巢麵', 289, K, MAIN_OPTS);
    item('it_miso_pasta', 'cat_pasta', '松阪豬辣麻味噌細扁麵', 369, K,
      ['og_texture', 'og_spicy_min', 'og_addon', 'og_drink_addon', 'og_sugar', 'og_ice']);
    item('it_shrimp_pasta', 'cat_pasta', '蕃茄蝦醬細扁麵', 399, K, MAIN_OPTS);
    item('it_shrimp_pasta_2xl', 'cat_pasta', '蕃茄蝦醬細扁麵 2XL', 688, K, MAIN_OPTS);
    item('it_duck_pasta', 'cat_pasta', '燻鴨胸巴薩米克醋細扁麵', 329, K, MAIN_OPTS);
    item('it_salmon_pasta', 'cat_pasta', '冷燻鮭魚奶醬麵', 329, K, MAIN_OPTS);
    item('it_aop', 'cat_pasta', 'A.O.P 清炒義大利麵', 299, K, MAIN_OPTS);
    item('it_clam_pasta', 'cat_pasta', '蒜香蛤蜊墨魚麵', 359, K, MAIN_OPTS);
    item('it_wagyu_pasta', 'cat_pasta', '日本和牛蒜辣奶油麵', 459, K, MAIN_OPTS);
    item('it_vegpasta', 'cat_pasta', '清炒蔬食細扁麵（全素）', 299, K, MAIN_OPTS);
    // 燉飯
    item('it_chicken_risotto', 'cat_risotto', '香料墨西哥雞腿燉飯', 359, K, MAIN_OPTS);
    item('it_scallop_risotto', 'cat_risotto', '黑金北海道干貝燉飯', 459, K, MAIN_OPTS);
    item('it_truffle_risotto', 'cat_risotto', '松露牛肝菌燉飯（蛋奶素）', 349, K, MAIN_OPTS);
    item('it_truffle_risotto_2xl', 'cat_risotto', '松露牛肝菌燉飯 2XL（蛋奶素）', 619, K, MAIN_OPTS);
    item('it_lamb_risotto', 'cat_risotto', '奶油青醬小羔羊燉飯', 539, K, MAIN_OPTS);
    item('it_seafood_risotto', 'cat_risotto', '豪華海鮮橘醬燉飯', 699, K, MAIN_OPTS);
    // 主餐（現點約需 1 小時，建議前一天預約）
    item('it_duck', 'cat_main', '法式鴨胸', 629, K, ['og_done_duck']);
    item('it_miso_prawn', 'cat_main', '味噌奶油蝦', 549);
    item('it_fish', 'cat_main', '爐烤香料紙包魚', 458);
    item('it_shortrib', 'cat_main', '6oz 牛小排', 789, K, ['og_done_steak']);
    item('it_ribeye', 'cat_main', '14oz 肋眼牛排', 1450, K, ['og_done_steak']);
    // 炸物
    item('it_onion', 'cat_fried', '洋蔥圈', 140);
    item('it_nugget', 'cat_fried', '香酥雞塊', 160, K, [], true);
    item('it_popcorn', 'cat_fried', '鹹酥雞', 160);
    item('it_fries', 'cat_fried', '原味薯條', 160);
    item('it_truffle_fries', 'cat_fried', '特製松露薯條', 180);
    item('it_kids', 'cat_fried', '1491 開心兒童餐', 200);
    item('it_wings', 'cat_fried', '雪花雞翅', 250);
    item('it_mozz', 'cat_fried', '莫札瑞拉乳酪條', 250);
    item('it_oyster', 'cat_fried', '廣島炸牡蠣', 260);
    item('it_chicken_platter', 'cat_fried', '綜合雙雞炸物拼盤', 380);
    item('it_surf_platter', 'cat_fried', '綜合海陸炸物拼盤', 480);
    // 沙拉
    item('it_caesar', 'cat_salad', '凱薩沙拉', 219, K, ['og_addon']);
    item('it_ham_salad', 'cat_salad', '生火腿油醋沙拉', 309, K, ['og_addon']);
    item('it_salmon_salad', 'cat_salad', '冷燻鮭魚酸奶沙拉', 309, K, ['og_addon']);
    item('it_honey_salad', 'cat_salad', '蜂蜜檸檬油醋沙拉（全素）', 239, K, ['og_addon']);
    // 下酒菜
    item('it_tripe', 'cat_bites', '蒜香滷牛肚', 250);
    item('it_edamame', 'cat_bites', '經典鹽味毛豆', 80);
    item('it_seeds', 'cat_bites', '茶香白瓜子', 80);
    item('it_chicken_feet', 'cat_bites', '勁辣無骨鳳爪', 180, K, [], true);
    item('it_saliva_chicken', 'cat_bites', '香麻口水雞', 300, K, [], true);
    // 單點
    item('it_fiery_prawn', 'cat_alacarte', '1491 香煎赤焰香蝦', 180);
    item('it_fiery_chicken', 'cat_alacarte', '1491 赤焰香煎雞腿排', 180);
    item('it_scallop_raw', 'cat_alacarte', '生食級干貝', 300);
    item('it_lamb_chop', 'cat_alacarte', '迷迭香嫩煎小羔羊（2隻）', 359);
    // 素食套餐（每份附蔬食湯）
    item('it_veg_sichuan', 'cat_veg', '中式素椒麻細扁麵套餐（全素）', 329);
    item('it_veg_linguine', 'cat_veg', '清炒蔬食細扁麵套餐（全素）', 329);
    item('it_veg_xo', 'cat_veg', '野菇素 XO 醬細扁麵套餐（全素）', 329);
    item('it_veg_mala', 'cat_veg', '麻辣奶醬細扁麵套餐（蛋奶素）', 359);
    item('it_veg_orange', 'cat_veg', '時蔬橘醬燉飯套餐（蛋奶素）', 359);
    item('it_veg_truffle', 'cat_veg', '松露牛肝菌燉飯套餐（蛋奶素）', 379);
    // 飲料
    item('it_honeytea', 'cat_drink', '蜜緋．烏紅（蜜香紅烏龍）', 100, B, TEA_OPTS);
    item('it_lishan', 'cat_drink', '梨山高山茶（壺，可回沖）', 300, B);
    item('it_oolong', 'cat_drink', '翠語．春山（四季烏龍）', 80, B, TEA_OPTS);
    item('it_milktea', 'cat_drink', '緋霧．紅奶（鮮奶茶）', 120, B, TEA_OPTS);
    item('it_cola', 'cat_drink', '可樂', 80, B);
    item('it_sprite', 'cat_drink', '雪碧', 80, B);
    item('it_colazero', 'cat_drink', '零卡可樂', 80, B);
    item('it_lime', 'cat_drink', '舒味思萊姆氣泡飲', 80, B);
    item('it_soda', 'cat_drink', '舒味思蘇打汽水', 80, B);
    item('it_apple_soda', 'cat_drink', '蘋果蘇打', 80, B);
    item('it_grape_soda', 'cat_drink', '葡萄蘇打', 80, B);
    item('it_orange', 'cat_drink', '柳橙綜合果汁', 80, B);
    item('it_straw_juice', 'cat_drink', '現打草莓果汁', 150, B);
    item('it_straw_smoothie', 'cat_drink', '現打草莓冰沙', 170, B);
    item('it_straw_milk', 'cat_drink', '現打草莓鮮奶', 175, B);
    item('it_jade_juice', 'cat_drink', '現打翡翠綜合果汁', 150, B);
    item('it_jade_smoothie', 'cat_drink', '現打翡翠綜合果汁冰沙', 170, B);
    item('it_pine_juice', 'cat_drink', '現打鳳梨百香果汁', 150, B);
    item('it_pine_smoothie', 'cat_drink', '現打鳳梨百香果冰沙', 170, B);
    item('it_mango_juice', 'cat_drink', '現打芒果綜合果汁', 160, B);
    item('it_mango_smoothie', 'cat_drink', '現打芒果綜合冰沙', 180, B);
    item('it_papaya_milk', 'cat_drink', '現打木瓜鮮奶', 150, B);
    item('it_plum', 'cat_drink', '金瓶梅（陳皮梅冰沙）', 140, B);
    item('it_americano', 'cat_drink', '美式咖啡', 120, B);
    item('it_latte', 'cat_drink', '咖啡拿鐵', 150, B);
    item('it_sicilian', 'cat_drink', '西西里咖啡', 160, B);
    // 養生茶
    [
      ['apple', '晨光果語～蘋果山楂茶'], ['damp', '霧散清晨～去濕茶'], ['eye', '靜目流光～降火明目茶'],
      ['throat', '潤喉青語～清肺潤喉茶'], ['lavender', '夜語花眠～薰衣草好夢茶', true], ['liver', '青木和風～易肝養甘茶', true],
      ['longan', '桂圓朝露～桂圓紅棗枸杞茶'], ['plum', '梅語清談～烏梅山楂刮刮茶', true], ['morning', '晨曦映顏～早 C 美白早餐茶'],
      ['night', '月光素語～晚 A 素顏晚安茶', true],
    ].forEach((t) => item('it_herbal_' + t[0], 'cat_herbal', t[1], 180, B, [], t[2]));
    // 啤酒
    item('it_maitian_s', 'cat_beer', '麥田精釀生啤酒（小）', 120, B);
    item('it_maitian_m', 'cat_beer', '麥田精釀生啤酒（中）', 190, B);
    item('it_maitian_l', 'cat_beer', '麥田精釀生啤酒（大）', 230, B);
    item('it_beer_rye', 'cat_beer', '文人墨客現釀活菌啤酒（黑麥）', 230, B);
    item('it_beer_barley', 'cat_beer', '俠客英雄現釀活菌啤酒（大麥）', 230, B);
    item('it_beer_wheat', 'cat_beer', '風流雅士現釀活菌啤酒（小麥）', 230, B);
    item('it_beer_spirulina', 'cat_beer', '名門閨秀現釀活菌啤酒（螺旋藻）', 230, B, [], true);
    item('it_asahi_m', 'cat_beer', '朝日生啤酒（中）', 150, B);
    item('it_asahi_l', 'cat_beer', '朝日生啤酒（大）', 190, B);
    item('it_asahi_tower', 'cat_beer', '朝日生啤酒（一柱 6 杯）', 900, B);
    // 調酒
    item('it_tc_years', 'cat_cocktail', '茶酒調酒～那些年（烏龍茶、威士忌）', 320, B);
    item('it_tc_flower', 'cat_cocktail', '茶酒調酒～花都開好了（琴酒、玫瑰覆盆莓）', 320, B);
    item('it_tc_daily', 'cat_cocktail', '茶酒調酒～日常（蜜香紅茶、威士忌）', 320, B);
    item('it_lit', 'cat_cocktail', '長島冰茶', 400, B);
    item('it_jager', 'cat_cocktail', '野格炸彈', 350, B);
    item('it_gt', 'cat_cocktail', '琴通尼', 300, B);
    item('it_cubalibre', 'cat_cocktail', '自由古巴', 300, B);
    item('it_whiskycola', 'cat_cocktail', '威士忌可樂', 300, B);
    item('it_highball', 'cat_cocktail', 'Highball', 300, B);
    item('it_sour', 'cat_cocktail', 'Whiskey Sour', 300, B);
    [
      '烈日之路（威士忌）', '蜜柑微語（白蘭地）', '日落奇航（龍舌蘭）', '青島微風（伏特加）', '無邊海浪（白蘭姆酒）',
      '靛藍擁抱（琴酒）', '神秘之眼（伏特加）', '粉權事務所（白蘭地）', '慈光黃金（金蘭姆酒）',
    ].forEach((n, i) => item('it_lifenum_' + (i + 1), 'cat_cocktail', '微醺 ' + (i + 1) + ' 號～' + n, 350, B));
    // 葡萄酒
    item('it_wine_terrai', 'cat_wine', '特萊 OVG Roble 紅酒（瓶）', 1380, B);
    item('it_wine_araiz', 'cat_wine', 'Pagos de Araiz Joven 紅酒（瓶）', 1380, B);
    item('it_wine_reymos', 'cat_wine', 'Reymos 氣泡葡萄酒（瓶）', 1380, B);
    item('it_wine_lederer_cs', 'cat_wine', 'LEDERER Cabernet Sauvignon 187ml', 580, B, [], true);
    item('it_wine_lederer_m', 'cat_wine', 'LEDERER Merlot 187ml', 580, B);
    item('it_wine_zdrep', 'cat_wine', '黑駒 Zdrepceva Krv 187ml', 580, B);
    item('it_wine_lederer_set', 'cat_wine', 'LEDERER 2 瓶＋黑駒 1 瓶', 1400, B, [], true);
    item('it_wine_zerobush', 'cat_wine', '零酒精粉紅氣泡飲 ZERO BUSH（瓶）', 1380, B);
    item('it_wine_passuluna', 'cat_wine', 'Passuluna 紅酒（瓶）', 1380, B);
    item('it_wine_femminile', 'cat_wine', 'Femminile 紅酒（瓶）', 1380, B);
    item('it_wine_altromondo', 'cat_wine', 'Altromondo 紅酒（瓶）', 1380, B);
    item('it_millon_na', 'cat_wine', '米隆「無」酒精葡萄酒（瓶）', 1400, B);
    item('it_millon_moscato', 'cat_wine', '火烈鳥粉紅莫斯卡托葡萄白酒（瓶）', 1400, B);
    item('it_millon_muscat_glass', 'cat_wine', '火烈鳥麝香葡萄酒 250ml（杯）', 350, B);
    item('it_millon_99', 'cat_wine', '99 品味人生特釀葡萄酒（瓶）', 1400, B, [], true);
    item('it_millon_shiraz', 'cat_wine', '印象派希拉茲葡萄酒（瓶）', 2680, B);
    item('it_millon_pinot_noir', 'cat_wine', '印象派黑皮諾紅葡萄酒（瓶）', 2680, B);
    item('it_millon_pinot_gris', 'cat_wine', '印象派灰皮諾白葡萄酒（瓶）', 2680, B);
    item('it_wine_bag', 'cat_wine', '紅酒袋', 100, N);
    // 威士忌・白蘭地
    [
      ['kaku', '三得利角瓶（杯）', 280], ['deanston', '汀士頓 DEANSTON（杯）', 330], ['glenfiddich', '格蘭菲迪 VAT02（杯）', 360],
      ['singleton', '蘇格登 12 年（杯）', 360], ['jw_black', '約翰走路黑牌 12 年（杯）', 330], ['jura', '吉拉 JURA 12 年（杯）', 330],
      ['jw_black_b', '約翰走路黑牌 12 年（瓶）', 2980], ['ballantines', '百齡罈 17 年（杯）', 360], ['ballantines_b', '百齡罈 17 年（瓶）', 3300],
      ['vsop', '軒尼詩 VSOP（杯）', 360], ['vsop_b', '軒尼詩 VSOP（瓶）', 3300], ['dalmore', '大摩 12 年（杯）', 380],
      ['dalmore_b', '大摩 12 年（瓶）', 3450], ['macallan', '麥卡倫 12 年（杯）', 400], ['macallan_b', '麥卡倫 12 年（瓶）', 3900],
      ['mortlach12', '慕赫 12 年（杯）', 360], ['mortlach14', '慕赫 14 年（杯）', 430], ['mortlach16', '慕赫 16 年（杯）', 490],
    ].forEach((w) => item('it_sp_' + w[0], 'cat_spirits', w[1], w[2], B));
    // 甜點
    item('it_toast', 'cat_dessert', '法式吐司', 219);
    item('it_tiramisu', 'cat_dessert', '提拉米蘇', 219);
    item('it_crepe', 'cat_dessert', '巧克力千層蛋糕', 179);
    item('it_strawberry_cake', 'cat_dessert', '甘王草莓起司蛋糕', 179);
    item('it_orange_cake', 'cat_dessert', '血橙風味起司蛋糕', 179);
    // 寄杯卷（不出單）
    item('it_card_big', 'cat_coupon', '大酒鬼卡（大生啤寄杯 30 杯）', 4000, N);
    item('it_card_small', 'cat_coupon', '小酒鬼卡（大生啤寄杯 15 杯）', 2200, N);
    // 茶葉・禮盒（櫃台直接拿貨，不出單）
    item('it_nougat', 'cat_gift', '紅烏龍牛軋糖', 299, N);
    item('it_tea_red', 'cat_gift', '紅烏龍茶葉 4 兩', 500, N);
    item('it_tea_honey', 'cat_gift', '蜜香紅烏龍茶葉', 400, N);
    item('it_teacocktail_1', 'cat_gift', '茶酒調酒禮盒 1 瓶', 550, N);
    item('it_teacocktail_2', 'cat_gift', '茶酒調酒禮盒 2 瓶', 1000, N);
    item('it_teacocktail_3', 'cat_gift', '茶酒調酒 3 瓶外帶禮盒組', 1490, N);
    item('it_beer_box', 'cat_gift', '現釀活菌啤酒禮盒 4 入', 1080, N);
    item('it_lederer_box', 'cat_gift', 'LEDERER 2 瓶＋黑駒 1 瓶禮盒', 1560, N);
    item('it_nawine', 'cat_gift', '米隆「無」酒精葡萄酒禮盒（2 瓶）', 2280, N);
    item('it_cny_tea2', 'cat_gift', '春節茶葉禮盒（兩款茶葉）', 1380, N);
    item('it_cny_teaset', 'cat_gift', '春節茶葉禮盒（含茶具）', 1200, N);
    // 課程・諮詢（不出單）
    [
      ['ln_basic', '生命靈數教學（初階）', 1200], ['yijing', '數字易經教學', 14910], ['chess_basic', '象棋卜卦初階課程', 6800],
      ['ln_tutor', '生命靈數家教課程（3～6 人）', 6000], ['yijing_tutor', '數字易經家教課程（2～6 人）', 22000],
      ['chess_tutor', '象棋卜卦家教課程（2～6 人）', 28000], ['chess_one', '象棋卜卦單卦（一事一問）', 200],
      ['script30', '人生劇本解析推廣價（30 分鐘）', 2000], ['family40', '親子諮商與劇本解析（40 分鐘）', 5000],
      ['consult40', '諮商與劇本解析（40 分鐘）', 3600],
    ].forEach((c) => item('it_course_' + c[0], 'cat_course', c[1], c[2], N));
    // 包場・場地（不出單）
    item('it_private_diff', 'cat_venue', '包場差額', 2400, N);
    item('it_corkage', 'cat_venue', '開瓶費', 500, N);
    item('it_venue_rent', 'cat_venue', '場地租借', 2625, N);

    s.items.forEach((i) => {
      i.photo = PHOTOS[i.id] || '';
      i.qr = QR_HIDDEN_CATS.indexOf(i.categoryId) < 0;
    });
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
    const drinks = inCats(['cat_drink', 'cat_beer', 'cat_cocktail']);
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
        else if (!g.multi && g.role !== 'drinkMod' && rnd() < 0.15) choiceIds.push(pick(g.choices).id);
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
        for (let g = 0; g < guests; g++) {
          addRandom(table.id, pick(mains), at);
          if (rnd() < 0.6) addRandom(table.id, pick(drinks), at);
        }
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

  /** 示範的現場狀況：2F 包廂餐都出齊了、T3 套餐出到一半、T1 剛點還沒送 */
  function seedOpenTables(s, now) {
    const O = POS.orders;
    const m = 60000;
    const add = (tableId, itemId, choiceIds, qty, note, ts) => {
      const item = O.getItem(s, itemId);
      O.addLine(s, tableId, item, O.makeOptions(s, item, choiceIds), qty, note, ts);
    };
    const lastTicket = (tableId, station) =>
      s.tickets.filter((t) => t.tableId === tableId && t.station === station && t.type === 'order').pop();
    // 出單上的某一道標成做好／已出餐（用品名找）
    const mark = (ticket, name, state, ts) => {
      const i = ticket ? ticket.lines.findIndex((e) => e.name === name) : -1;
      if (i >= 0) O.setEntryState(s, ticket.id, i, state, ts);
    };

    O.openTable(s, 'tb_room', 9, now - 140 * m);
    add('tb_room', 'it_set4', ['c_salad_caesar', 'c_d1_honeytea', 'c_d2_honeytea', 'c_d3_milktea', 'c_d4_cola'], 1, '', now - 135 * m);
    add('tb_room', 'it_set4', ['c_salad_ham', 'c_d1_oolong', 'c_d2_milktea', 'c_d3_asahi', 'c_d4_latte'], 1, '', now - 135 * m);
    add('tb_room', 'it_ribeye', ['c_ds_5'], 1, '', now - 135 * m);
    add('tb_room', 'it_surf_platter', [], 1, '', now - 134 * m);
    O.sendPending(s, 'tb_room', now - 133 * m);
    O.finishTicket(s, lastTicket('tb_room', 'bar').id, now - 125 * m);
    O.finishTicket(s, lastTicket('tb_room', 'kitchen').id, now - 100 * m);

    // T3：雙人套餐的沙拉、炸牡蠣出了，鴨胸麵做好還沒端，蝦醬麵還在做；剛加點的啤酒還沒出
    O.openTable(s, 'tb_t3', 2, now - 32 * m);
    add('tb_t3', 'it_set2',
      ['c_m1_duck', 'c_m2_shrimp', 'c_side_oyster', 'c_salad_caesar', 'c_d1_honeytea', 'c_d2_milktea'], 1, '', now - 30 * m);
    O.sendPending(s, 'tb_t3', now - 29 * m);
    const t3k = lastTicket('tb_t3', 'kitchen');
    mark(t3k, '凱薩沙拉', 'served', now - 22 * m);
    mark(t3k, '廣島炸牡蠣', 'served', now - 15 * m);
    mark(t3k, '燻鴨胸巴薩米克醋細扁麵', 'ready', now - 1 * m);
    O.finishTicket(s, lastTicket('tb_t3', 'bar').id, now - 26 * m);
    add('tb_t3', 'it_asahi_l', [], 2, '', now - 3 * m);
    O.sendPending(s, 'tb_t3', now - 2 * m);

    O.openTable(s, 'tb_t1', 2, now - 4 * m);
    add('tb_t1', 'it_truffle_risotto', ['c_tx_normal', 'c_sp_none', 'c_da_milktea', 'c_su_2', 'c_ice_1'], 1, '', now - 3 * m);
    add('tb_t1', 'it_truffle_fries', [], 1, '', now - 3 * m);
    add('tb_t1', 'it_caesar', ['c_add_shrimp'], 1, '', now - 3 * m);
  }

  /** 產生整套初始資料：{ state, history: { 營業日: [訂單] } } */
  function build(now) {
    now = now || Date.now();
    const s = {
      schema: 1, menuVersion: MENU_VERSION, photoSeed: PHOTO_SEED, qrSeed: QR_SEED, settings: defaultSettings(), categories: [], items: [],
      optionGroups: [], areas: [], tables: [], openOrders: {}, tickets: [], counters: {},
    };
    buildMenu(s);
    buildTables(s);
    const today = U.businessDate(now, s.settings.dayCutoffHour);
    const history = {};
    history[U.addDays(today, -1)] = makeHistory(s, U.addDays(today, -1));
    seedOpenTables(s, now);
    return { state: s, history };
  }

  POS.seed = { defaultSettings, build, MENU_VERSION, PHOTOS, PHOTO_SEED, QR_SEED, QR_HIDDEN_CATS };
})();
