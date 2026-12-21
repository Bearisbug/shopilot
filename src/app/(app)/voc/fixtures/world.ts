// 买家之声页面开发期的假数据（voc2 方案 §10 的演示情形 S1–S13）：一张「类别 × 产品 × 周 × 店铺」的段数表，
// 页面上所有数字都从它汇总出来，所以同一组筛选下各处的数字互相对得上。四种情形用地址里的 fx 切换：
// 不写是正常数据，fx=empty 没有会话，fx=low 样本少且历史不足 4 周，fx=long 名称与原话都是超长文本。
// 接口到位后由 voc-api.ts 换成真接口，这个目录整个删除。
import { addDays, differenceInCalendarDays, format, parseISO, startOfWeek } from "date-fns";
import { VOC_MIN_ORDERS, VOC_SHARE_DELTA_PP, VOC_SPIKE, VOC_TREND_WEEKS, ofName, type VocTeam, type VocTrendPoint } from "@/contracts/voc";
import type { VocImpact, VocImpactLite, VocIssueRow, VocMeasure, VocMoney, VocQuoteRef, VocReliability } from "@/contracts/voc-v2";

export type Scenario = "normal" | "empty" | "low" | "long";
export function scenario(): Scenario {
  const v = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("fx");
  return v === "empty" || v === "low" || v === "long" ? v : "normal";
}
const LONG = "，这是一段特别长的名称，用来检查标题、表格、卡片和抽屉里的截断与换行是否正常";
/** 超长文本情形下把名称拉长 */
export const L = (s: string) => (scenario() === "long" ? `${s}${LONG}` : s);

const uid = (group: string, n: number) => `${group}-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const pid = (n: number) => uid("a1000000", n);
export const cid = (n: number) => uid("c1000000", n);
export const sid = (n: number) => uid("5b000000", n);
export const shopId = (n: number) => uid("50000000", n);
export const anyId = (group: string, n: number) => uid(group, n);

/** shipped：平均每周发货；price：一单里这个产品的成交额（人民币） */
export const PRODUCTS = [
  { id: pid(1), name: "Tiny 2", code: "TINY2", category: "摄像头", shipped: 5000, price: 886 },
  { id: pid(2), name: "Meet 2", code: "MEET2", category: "摄像头", shipped: 4200, price: 1290 },
  { id: pid(3), name: "Meet SE", code: "MEETSE", category: "摄像头", shipped: 3100, price: 690 },
  { id: pid(4), name: "Pivot 3", code: "PIVOT3", category: "云台", shipped: 2600, price: 760 },
  { id: pid(5), name: "Vox Go", code: "VOXGO", category: "麦克风", shipped: 2200, price: 420 },
  { id: pid(6), name: "Vox Pro", code: "VOXPRO", category: "麦克风", shipped: 4, price: 980 },
] as const;
/** 行里的产品下标：6 是没认出产品 */
export const NONE = PRODUCTS.length;

export const CATEGORIES: Array<{ id: string; name: string; builtin: boolean; team: VocTeam; base: number[]; appeal: string }> = [
  { id: cid(1), name: "连接故障", builtin: false, team: "product", base: [5, 4, 3, 2, 2, 0, 2], appeal: "howto" },
  { id: cid(2), name: "画质问题", builtin: false, team: "product", base: [3, 4, 2, 1, 5, 0, 2], appeal: "howto" },
  { id: cid(3), name: "物流查询", builtin: false, team: "ops", base: [9, 7, 5, 5, 4, 1, 5], appeal: "progress" },
  { id: cid(4), name: "退换货与退款", builtin: false, team: "ops", base: [6, 5, 3, 3, 3, 0, 2], appeal: "refund" },
  { id: cid(5), name: "优惠与活动", builtin: false, team: "market", base: [3, 3, 2, 2, 2, 0, 2], appeal: "promo" },
  { id: cid(6), name: "商品咨询", builtin: false, team: "market", base: [8, 6, 4, 4, 3, 1, 4], appeal: "howto" },
  { id: cid(7), name: "开票", builtin: false, team: "cs", base: [1, 1, 0, 1, 0, 0, 1], appeal: "other" },
  { id: cid(8), name: "其他", builtin: true, team: "cs", base: [2, 2, 1, 2, 2, 0, 3], appeal: "other" },
];
export const [CONN, IMAGE, LOGI, REFUND, PROMO] = [0, 1, 2, 3, 4];
export const SUBS = [
  { id: sid(1), categoryId: cid(1), name: "连上就断", share: 0.6 },
  { id: sid(2), categoryId: cid(1), name: "识别不到设备", share: 0.3 },
  { id: sid(3), categoryId: cid(1), name: "充电口松动", share: 0 },
];

export const SHOPS = [
  { id: shopId(1), name: "Demo Store SG", market: "SG", platform: "shopee" as const, share: 0.22, currency: "SGD" },
  { id: shopId(2), name: "Demo Store MY", market: "MY", platform: "shopee" as const, share: 0.24, currency: "MYR" },
  { id: shopId(3), name: "Demo Store TH", market: "TH", platform: "shopee" as const, share: 0.24, currency: "THB" },
  { id: shopId(4), name: "Demo TikTok TH", market: "TH", platform: "tiktok" as const, share: 0.18, currency: "THB" },
  { id: shopId(5), name: "Demo TikTok PH", market: "PH", platform: "tiktok" as const, share: 0.12, currency: "PHP" },
];
export const MARKETS = [
  { code: "SG", label: "新加坡" },
  { code: "MY", label: "马来西亚" },
  { code: "TH", label: "泰国" },
  { code: "PH", label: "菲律宾" },
];
const FX: Record<string, number> = { SGD: 5.21, MYR: 1.58, THB: 0.2, PHP: 0.123 };
export const FX_AS_OF = "2026-12-01";

/** 一共造 16 周：最后一周（下标 15）是最近一个完整周，再往前 4 周给 12 周时段当「平时」 */
export const W = 16;
export const LAST = W - 1;
/** 样本少情形下只有最后 3 周有数据 */
const firstWeek = () => (scenario() === "low" ? W - 3 : 0);

export function lastMonday(now = new Date()): Date {
  return addDays(startOfWeek(now, { weekStartsOn: 1 }), -7);
}
export const weekStart = (w: number) => format(addDays(lastMonday(), (w - LAST) * 7), "yyyy-MM-dd");
export const weekLabel = (w: number) => weekStart(w).slice(5);
/** 日期落在第几周；早于第一周为 0，晚于最后一周为 LAST */
export function weekIndex(day: string): number {
  const i = LAST + Math.floor(differenceInCalendarDays(parseISO(day), lastMonday()) / 7);
  return Math.max(0, Math.min(LAST, i));
}

let cache: { key: string; grid: Int16Array } | null = null;
const at = (c: number, p: number, w: number, s: number) => ((c * (NONE + 1) + p) * W + w) * SHOPS.length + s;

/** 段数表：先按类别 × 产品 × 周算出段数（含各演示情形的脚本），再按店铺份额拆开 */
function grid(): Int16Array {
  const sc = scenario();
  const key = `${sc}:${weekStart(LAST)}`;
  if (cache?.key === key) return cache.grid;
  const g = new Int16Array(CATEGORIES.length * (NONE + 1) * W * SHOPS.length);
  if (sc !== "empty") {
    CATEGORIES.forEach((cat, c) => {
      for (let p = 0; p <= NONE; p++) {
        for (let w = firstWeek(); w < W; w++) {
          let n = cat.base[p] * [0.8, 0.9, 1, 1.1, 1.2][(c * 31 + p * 17 + w * 7) % 5];
          // S1 Tiny 2 的连接故障连续两周翻倍
          if (c === CONN && p === 0) n = w === LAST ? 16 : w === LAST - 1 ? 14 : 4 + ((w * 3) % 3);
          // S2 优惠与活动：最后两周除 Vox Pro 外的产品一起升
          if (c === PROMO && p < 5 && w >= LAST - 1) n = cat.base[p] * 2.6;
          // S5 Meet 2 的画质问题在倒数第 5、6 周突增，之后回落
          if (c === IMAGE && p === 1) n = w === LAST - 5 ? 12 : w === LAST - 4 ? 11 : 3 + (w % 2);
          // S4 Vox Go 的画质问题一直偏高，但不构成突增
          if (c === IMAGE && p === 4) n = 5 + (w % 2);
          if (sc === "low") n *= 0.3;
          const total = Math.round(n);
          // 按店铺份额拆：整数部分照份额，余下的从轮换的起点依次补
          let left = total;
          const parts = SHOPS.map((s) => Math.floor(total * s.share));
          left -= parts.reduce((a, b) => a + b, 0);
          for (let i = 0; left > 0; i++, left--) parts[(c + p + w + i) % SHOPS.length]++;
          // S3 泰国两家店的物流查询只在最后一周升上去
          if (c === LOGI && w === LAST && sc !== "low") {
            parts[2] += Math.round(cat.base[p] * 0.7);
            parts[3] += Math.round(cat.base[p] * 0.6);
          }
          parts.forEach((v, s) => (g[at(c, p, w, s)] = v));
        }
      }
    });
  }
  cache = { key, grid: g };
  return g;
}

export type Pick = { cats?: number[]; prods?: number[]; shops?: number[] };
const all = (n: number) => Array.from({ length: n }, (_, i) => i);

/** 一组条件下某一周的段数 */
export function weekCount(pick: Pick, w: number): number {
  const g = grid();
  let n = 0;
  for (const c of pick.cats ?? all(CATEGORIES.length)) for (const p of pick.prods ?? all(NONE + 1)) for (const s of pick.shops ?? all(SHOPS.length)) n += g[at(c, p, w, s)];
  return n;
}
export const rangeCount = (pick: Pick, a: number, b: number) => {
  let n = 0;
  for (let w = a; w <= b; w++) n += weekCount(pick, w);
  return n;
};

/** 平均每周发货：按产品与店铺份额；没限定产品时是全部产品 */
export function shipped(pick: Pick): number {
  const prods = (pick.prods ?? all(NONE)).filter((p) => p < NONE);
  const share = (pick.shops ?? all(SHOPS.length)).reduce((s, i) => s + SHOPS[i].share, 0);
  return prods.reduce((s, p) => s + PRODUCTS[p].shipped, 0) * share;
}

const round1 = (x: number) => Math.round(x * 10) / 10;
function wilson(k: number, n: number): { low: number; high: number } {
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return { low: round1(Math.max(0, mid - half) * 1000), high: round1((mid + half) * 1000) };
}

/** 平时：本期开始前 4 个整周的每周平均段数；前面不足 4 周为 null */
export function baseAvg(pick: Pick, a: number): number | null {
  if (a - VOC_SPIKE.baseline < firstWeek()) return null;
  return rangeCount(pick, a - VOC_SPIKE.baseline, a - 1) / VOC_SPIKE.baseline;
}

/** 一个带口径的数：a..b 是本期的周下标 */
export function measure(pick: Pick, a: number, b: number): VocMeasure {
  const weeks = b - a + 1;
  const count = rangeCount(pick, a, b);
  const ship = shipped(pick);
  const base = baseAvg(pick, a);
  const byRate = ship >= VOC_MIN_ORDERS;
  const value = byRate ? round1((count / weeks / ship) * 1000) : count;
  const baseValue = base === null ? null : byRate ? round1((base / ship) * 1000) : round1(base);
  const reliability: VocReliability = base === null ? "none" : count < VOC_SPIKE.minCount ? "low" : "ok";
  return {
    basis: byRate ? "rate" : "count",
    value,
    base: baseValue,
    ratio: baseValue ? round1(value / baseValue) : null,
    count,
    n: byRate ? Math.round(ship * weeks) : null,
    interval: byRate && count > 0 ? wilson(count, Math.round(ship * weeks)) : null,
    reliability,
    note: base === null ? "还没有可比的 4 周" : !byRate ? "发货不够" : count < VOC_SPIKE.minCount ? `不到 ${VOC_SPIKE.minCount} 段` : null,
  };
}

/** 某一周是不是达到突增线（够倍数、够段数） */
function hit(pick: Pick, w: number): boolean {
  const base = baseAvg(pick, w);
  const n = weekCount(pick, w);
  return base !== null && base > 0 && n >= VOC_SPIKE.minCount && n / base >= VOC_SPIKE.multiple;
}
export function stateOf(pick: Pick, w: number): "confirm" | "observe" | null {
  if (!hit(pick, w)) return null;
  return w > 0 && hit(pick, w - 1) ? "confirm" : "observe";
}
/** 连续达到几周 */
export function runOf(pick: Pick, w: number): number {
  let n = 0;
  while (w - n >= 0 && hit(pick, w - n)) n++;
  return n;
}

/** 近 8 周趋势，到第 b 周为止；peers 是同类目其他型号的平均问题率 */
export function trend(pick: Pick, b: number, peers?: Pick): VocTrendPoint[] {
  const ship = shipped(pick);
  const byRate = ship >= VOC_MIN_ORDERS;
  const out: VocTrendPoint[] = [];
  for (let w = Math.max(firstWeek(), b - VOC_TREND_WEEKS + 1); w <= b; w++) {
    const count = weekCount(pick, w);
    const base = baseAvg(pick, w);
    const peerShip = peers ? shipped(peers) : 0;
    out.push({
      start: weekStart(w),
      label: weekLabel(w),
      count,
      rate: byRate ? round1((count / ship) * 1000) : null,
      peers: peers && peerShip >= VOC_MIN_ORDERS ? round1((weekCount(peers, w) / peerShip) * 1000) : null,
      line: base === null ? null : byRate ? round1(((base * VOC_SPIKE.multiple) / ship) * 1000) : round1(base * VOC_SPIKE.multiple),
    });
  }
  return out;
}

export function money(cny: number, shops: number[] = all(SHOPS.length)): VocMoney {
  const total = shops.reduce((s, i) => s + SHOPS[i].share, 0) || 1;
  const byCurrency: Record<string, number> = {};
  for (const i of shops) {
    const cur = SHOPS[i].currency;
    byCurrency[cur] = Math.round((byCurrency[cur] ?? 0) + (cny * SHOPS[i].share) / total / FX[cur]);
  }
  return { cny: Math.round(cny), byCurrency: cny ? byCurrency : {}, unconverted: [] };
}

/** 影响摘要：对上订单约七成；金额按产品单价，没限定产品按整单均价 */
export function impactLite(pick: Pick, a: number, b: number): VocImpactLite {
  const count = rangeCount(pick, a, b);
  const s1 = pick.cats?.length === 1 && pick.cats[0] === CONN && pick.prods?.length === 1 && pick.prods[0] === 0 && a === LAST && b === LAST && !pick.shops;
  // 优惠与活动多是下单前来问的，对得上订单的少
  const matched = s1 ? 14 : Math.round(count * (pick.cats?.length === 1 && pick.cats[0] === PROMO ? 0.36 : 0.72));
  const orders = s1 ? 14 : Math.round(matched * 0.94);
  const prods = (pick.prods ?? all(NONE)).filter((p) => p < NONE);
  const price = prods.length ? prods.reduce((s, p) => s + PRODUCTS[p].price, 0) / prods.length : 900;
  const afterSales = s1 ? 5 : Math.round(orders * (pick.cats?.includes(REFUND) ? 0.4 : 0.1));
  const matchRate = count ? matched / count : 0;
  return {
    orders,
    amount: money(orders * price, pick.shops),
    afterSales,
    afterSalesAmount: money(afterSales * price * 0.93, pick.shops),
    matchRate,
    reliability: count === 0 ? "none" : matchRate < 0.6 || orders < 5 ? "low" : "ok",
  };
}

export function impactFull(pick: Pick, a: number, b: number): VocImpact {
  const lite = impactLite(pick, a, b);
  const count = rangeCount(pick, a, b);
  const prods = (pick.prods ?? all(NONE)).filter((p) => p < NONE);
  const weeks = b - a + 1;
  const base = baseAvg(pick, a);
  const baseAfter = base === null ? null : round1(base * 0.72 * 0.94 * 0.1);
  const excess = baseAfter === null ? null : Math.max(0, Math.round(lite.afterSales - baseAfter * weeks));
  const per = lite.afterSales ? lite.afterSalesAmount.cny / lite.afterSales : 0;
  const skus = prods.slice(0, 3).flatMap((p, i) => {
    const part = Math.round(lite.orders / Math.min(3, prods.length) / (i + 1));
    return [
      { sellerSku: `${PRODUCTS[p].code}-BK`, name: L(`${PRODUCTS[p].name} 黑色`), orders: Math.ceil(part * 0.6), amount: money(Math.ceil(part * 0.6) * PRODUCTS[p].price, pick.shops), afterSales: Math.round(lite.afterSales * 0.6) },
      { sellerSku: i === 0 ? null : `${PRODUCTS[p].code}-WH`, name: L(`${PRODUCTS[p].name} 白色`), orders: Math.floor(part * 0.4), amount: money(Math.floor(part * 0.4) * PRODUCTS[p].price, pick.shops), afterSales: Math.round(lite.afterSales * 0.4) },
    ];
  });
  return {
    ...lite,
    segments: count,
    withOrder: Math.round(count * lite.matchRate),
    returns: Math.ceil(lite.afterSales * 0.8),
    cancels: Math.floor(lite.afterSales * 0.2),
    baseAfterSalesPerWeek: baseAfter,
    excess: excess === null ? null : { afterSales: excess, amount: money(excess * per, pick.shops) },
    refundIntent: Math.round(count * (pick.cats?.includes(REFUND) ? 0.8 : pick.cats?.includes(CONN) ? 0.3 : 0.1)),
    skus: skus.filter((s) => s.orders > 0),
    fxAsOf: FX_AS_OF,
    maturing: b >= LAST - 1,
  };
}

/** 买家原话：四种语言各几句，按类别挑 */
const QUOTES: Array<{ c: number; market: string; text: string; zh: string | null }> = [
  { c: CONN, market: "TH", text: "ต่อกับคอมได้ไม่กี่นาทีก็หลุด ต้องถอดสายเสียบใหม่ทุกครั้ง", zh: "连上电脑几分钟就断，每次都要拔线重插" },
  { c: CONN, market: "MY", text: "Kamera asyik terputus sambungan masa meeting, dah tukar kabel pun sama", zh: "开会时摄像头老是断开，换了线也一样" },
  { c: CONN, market: "SG", text: "It disconnects every few minutes on my MacBook. Firmware is already the latest.", zh: "在我的 MacBook 上每隔几分钟就断一次，固件已经是最新的" },
  { c: CONN, market: "PH", text: "Hindi ma-detect ng laptop ko yung camera pagkatapos ng update", zh: "更新之后我的笔记本识别不到摄像头" },
  { c: CONN, market: "SG", text: "充电口有点松，线一碰就断电", zh: null },
  { c: IMAGE, market: "MY", text: "Gambar jadi kabur bila lampu bilik malap", zh: "房间灯光暗的时候画面变模糊" },
  { c: IMAGE, market: "TH", text: "ภาพแตกเวลาไลฟ์สด ทั้งที่เน็ตแรง", zh: "直播时画面有马赛克，网速明明很快" },
  { c: LOGI, market: "TH", text: "พัสดุไม่ขยับมาห้าวันแล้ว ช่วยเช็กให้หน่อย", zh: "包裹五天没动了，帮忙查一下" },
  { c: LOGI, market: "TH", text: "สั่งไปอาทิตย์นึงแล้วยังไม่ได้ของเลย", zh: "下单一周了还没收到货" },
  { c: LOGI, market: "MY", text: "Bila barang saya nak sampai? Tracking tak update", zh: "我的货什么时候到？物流信息没更新" },
  { c: REFUND, market: "SG", text: "I'd like a refund, the mount doesn't fit my monitor.", zh: "我想退款，支架装不上我的显示器" },
  { c: REFUND, market: "PH", text: "Pwede po bang ipapalit? May gasgas yung lens pagdating", zh: "可以换货吗？收到时镜头有划痕" },
  { c: PROMO, market: "MY", text: "Kenapa baucar tak boleh guna masa checkout?", zh: "优惠券为什么结账时用不了" },
  { c: PROMO, market: "TH", text: "โค้ดส่วนลด 12.12 ใช้ไม่ได้ค่ะ", zh: "12.12 的折扣码用不了" },
  { c: 5, market: "SG", text: "Can it work as a virtual camera on Mac for OBS?", zh: "它能在 Mac 上当 OBS 的虚拟摄像头用吗" },
  { c: 5, market: "MY", text: "Boleh guna dengan iPad tak?", zh: "能配 iPad 用吗" },
  { c: 6, market: "SG", text: "发票抬头填错了，可以改吗", zh: null },
  { c: 7, market: "PH", text: "Paano i-reset yung device?", zh: "怎么重置设备" },
];
const BUYERS = ["Somchai P.", "Nur Aisyah", "Wei Jie Tan", "Maria Santos", "Kittipong S.", "Farah Z.", "陈丽华", "John Reyes"];

/** 一组条件下的第 i 句原话：优先本类别、本市场，不够时轮着取 */
export function quoteAt(pick: Pick, i: number, w = LAST): VocQuoteRef & { buyerName: string; shop: (typeof SHOPS)[number] } {
  const cats = pick.cats ?? all(CATEGORIES.length);
  const pool = QUOTES.filter((q) => cats.includes(q.c));
  const marketsOk = new Set((pick.shops ?? all(SHOPS.length)).map((s) => SHOPS[s].market));
  const fit = pool.filter((q) => marketsOk.has(q.market));
  const q = (fit.length ? fit : pool.length ? pool : QUOTES)[i % (fit.length || pool.length || QUOTES.length)];
  const shop = SHOPS.find((s) => s.market === q.market && (!pick.shops || pick.shops.includes(SHOPS.indexOf(s)))) ?? SHOPS[(pick.shops ?? [0])[0]];
  const long = scenario() === "long";
  return {
    segmentId: uid("5e000000", (cats[0] ?? 0) * 1000 + (pick.prods?.[0] ?? 9) * 100 + i),
    messageId: uid("3e000000", i),
    text: long ? `${q.text} ${q.text} ${q.text} ${q.text}` : q.text,
    translation: q.zh && long ? `${q.zh}。${q.zh}。${q.zh}。${q.zh}` : q.zh,
    platform: shop.platform,
    market: shop.market,
    shopName: shop.name,
    day: format(addDays(parseISO(weekStart(w)), (i * 2) % 7), "yyyy-MM-dd"),
    buyerName: BUYERS[i % BUYERS.length],
    shop,
  };
}
export const plainQuote = (q: ReturnType<typeof quoteAt>): VocQuoteRef => ({ segmentId: q.segmentId, messageId: q.messageId, text: q.text, translation: q.translation, platform: q.platform, market: q.market, shopName: q.shopName, day: q.day });

/** Vox Go 的画质问题：一直是同类目平均的两倍多，但没到突增线（S4） */
export const isHigh = (c: number, p: number) => c === IMAGE && p === 4 && scenario() === "normal";

export function cellName(c: number, p: number | null): string {
  return ofName(p === null ? "全部产品" : p === NONE ? "未识别产品" : L(PRODUCTS[p].name), L(CATEGORIES[c].name));
}

/** 整类的扩散：几个有数据的产品这周自己也升了 */
export function spreadOf(c: number, w: number): { up: number; of: number; column: boolean } {
  const withData = all(NONE).filter((p) => weekCount({ cats: [c], prods: [p] }, w) > 0);
  const up = withData.filter((p) => {
    const base = baseAvg({ cats: [c], prods: [p] }, w);
    return base !== null && base > 0 && weekCount({ cats: [c], prods: [p] }, w) / base >= VOC_SPIKE.multiple;
  }).length;
  return { up, of: withData.length, column: withData.length > 0 && up > withData.length / 2 };
}

/** 占比与平时占比 */
export function shareOf(pick: Pick, scope: Pick, a: number, b: number): NonNullable<VocIssueRow["share"]> {
  const total = rangeCount(scope, a, b);
  const now = total ? rangeCount(pick, a, b) / total : 0;
  const baseTotal = a - VOC_SPIKE.baseline < firstWeek() ? 0 : rangeCount(scope, a - VOC_SPIKE.baseline, a - 1);
  const base = baseTotal ? rangeCount(pick, a - VOC_SPIKE.baseline, a - 1) / baseTotal : null;
  const deltaPp = base === null ? null : round1((now - base) * 100);
  return { now, base, deltaPp, changed: deltaPp !== null && Math.abs(deltaPp) >= VOC_SHARE_DELTA_PP };
}
