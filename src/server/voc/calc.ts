// 买家之声的纯计算（FLOW-VOC、REQ-OPS-002）：周切分、按订单商品认产品、纠错合并、分享内容白名单。不碰数据库，单测直接调。
import { TZDate } from "@date-fns/tz";
import { addWeeks, format, startOfWeek } from "date-fns";
import { VOC_MIN_ORDERS, type VocCategoryRow, type VocCorrectionBody, type VocMarketRow, type VocProductRow, type VocShareView, type VocWeek } from "@/contracts/voc";
import type { OrderItem } from "@/server/db/schema";
import { normCode } from "@/server/products/dictionary";

const weekOf = (d: Date): VocWeek => ({ start: format(d, "yyyy-MM-dd"), label: format(d, "MM-dd") });

/** 商户时区里今天所在周的周一 0 点 */
export function thisMonday(tz: string, now = new Date()): TZDate {
  const local = new TZDate(now.getTime(), tz);
  return startOfWeek(new TZDate(local.getFullYear(), local.getMonth(), local.getDate(), 0, 0, 0, tz), { weekStartsOn: 1 });
}

/** YYYY-MM-DD 在商户时区的 0 点 */
export function localDay(day: string, tz: string): TZDate {
  const [y, m, d] = day.split("-").map(Number);
  return new TZDate(y, m - 1, d, 0, 0, 0, tz);
}

/** 最近 n 个完整自然周（周一开始），最早的在前；本周还没过完，不算 */
export function completeWeeks(tz: string, n: number, now = new Date()): VocWeek[] {
  const monday = thisMonday(tz, now);
  return Array.from({ length: n }, (_, i) => weekOf(addWeeks(monday, i - n)));
}

/** 从 from 所在周起到 until 之前的完整周，保留最近 max 周 */
export function weeksBetween(tz: string, from: string, until: Date, max: number): VocWeek[] {
  const first = startOfWeek(localDay(from, tz), { weekStartsOn: 1 });
  const out: VocWeek[] = [];
  const windowStart = addWeeks(thisMonday(tz, until), -max);
  for (let d = first > windowStart ? first : windowStart; addWeeks(d, 1).getTime() <= until.getTime() && out.length < max; d = addWeeks(d, 1)) out.push(weekOf(d));
  return out;
}

/** 时段 [start, end)：第一组第一天 0 点到最后一组最后一天的次日 0 点；完整周的最后一天是周日 */
export function weeksSpan(weeks: VocWeek[], tz: string): { start: Date; end: Date } {
  const start = localDay(weeks[0].start, tz);
  return { start: new Date(start.getTime()), end: new Date(localDay(afterLast(weeks[weeks.length - 1]), tz).getTime()) };
}

/** 某天（商户时区 YYYY-MM-DD）落在第几组；不在任何一组返回 -1 */
export function weekIndex(day: string, weeks: VocWeek[]): number {
  for (let i = weeks.length - 1; i >= 0; i--) {
    if (day >= weeks[i].start) return day < afterLast(weeks[i]) ? i : -1;
  }
  return -1;
}

/** 这一组最后一天的次日：有 end 取 end + 1 天，完整周取周一 + 7 天；纯日历计算，不受进程时区影响 */
function afterLast(w: VocWeek): string {
  const [y, m, d] = (w.end ?? w.start).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + (w.end ? 1 : 7))).toISOString().slice(0, 10);
}

/**
 * 认产品用的对照，卖家 SKU 与物料编码都按 normCode 比（去首尾空白、不分大小写）：
 * bySku 本店人工关联的卖家 SKU → 产品；byCode 物料编码 → 产品；byListing 本店平台商品 → 产品。
 * byCode、byListing 的值为 null 表示对上不止一个产品，不猜
 */
export type SkuIndex = { byCode: Map<string, string | null>; byListing: Map<string, string | null>; bySku?: Map<string, string> };
export const listingKey = (shopId: string, externalProductId: string) => `${shopId}:${externalProductId}`;
const skuKey = (shopId: string, sellerSku: string) => `${shopId}:${normCode(sellerSku)}`;

/** 由产品清单、各店人工关联、店铺商品目录（一个平台商品的每个规格一行）建对照；没对应产品的行不算 */
export function buildSkuIndex(src: {
  products: Array<{ id: string; code: string }>;
  bindings: Array<{ shopId: string; sku: string; productId: string | null }>;
  listings: Array<{ shopId: string; ext: string; productId: string | null }>;
}): SkuIndex {
  const only = (m: Map<string, string | null>, key: string, productId: string) => m.set(key, m.has(key) && m.get(key) !== productId ? null : productId);
  const idx = { byCode: new Map<string, string | null>(), byListing: new Map<string, string | null>(), bySku: new Map<string, string>() };
  for (const p of src.products) only(idx.byCode, normCode(p.code), p.id);
  for (const l of src.listings) if (l.productId) only(idx.byListing, listingKey(l.shopId, l.ext), l.productId);
  for (const b of src.bindings) if (b.productId) idx.bySku.set(skuKey(b.shopId, b.sku), b.productId);
  return idx;
}

/** 一件订单商品的产品：先看本店人工关联的卖家 SKU，再看物料编码，最后看本店平台商品；物料编码对上不止一个产品时不猜，也不再看平台商品 */
function productOfItem(it: OrderItem, shopId: string, idx: SkuIndex): string | null {
  const sku = it.sellerSku?.trim();
  const hit = sku ? (idx.bySku?.get(skuKey(shopId, sku)) ?? idx.byCode.get(normCode(sku))) : undefined;
  if (hit !== undefined) return hit;
  return (it.productId && idx.byListing.get(listingKey(shopId, it.productId))) || null;
}

/** 订单里能对上产品清单的产品，按商品出现的先后 */
export function productsOfItems(items: OrderItem[], shopId: string, idx: SkuIndex): string[] {
  const out: string[] = [];
  for (const it of items) {
    const hit = productOfItem(it, shopId, idx);
    if (hit && !out.includes(hit)) out.push(hit);
  }
  return out;
}

/** subcategoryId：AI 给的二级，没有或旧版提取为 null */
export type AutoLabels = { categoryId: string; productId: string | null; subcategoryId?: string | null };
export type CorrectionRow = { categoryId: string | null; productSet: boolean; productId: string | null; notBuyer: boolean; subcategoryId?: string | null };

/** 纠错后的标签：没改的项沿用原标签；改了一级又没选二级时二级为空（未细分），不沿用原一级下的二级 */
export function effectiveLabels(auto: AutoLabels, c: CorrectionRow | null | undefined): Required<AutoLabels> & { excluded: boolean } {
  const categoryId = c?.categoryId ?? auto.categoryId;
  const subcategoryId = c?.subcategoryId ?? (categoryId === auto.categoryId ? (auto.subcategoryId ?? null) : null);
  return { categoryId, subcategoryId, productId: c?.productSet ? c.productId : auto.productId, excluded: c?.notBuyer ?? false };
}

/** 提交的纠错 → 要存的行；和原标签相同的项不记，全部相同返回 null（删掉纠错） */
export function normalizeCorrection(auto: AutoLabels, body: VocCorrectionBody): CorrectionRow | null {
  const categoryId = body.categoryId && body.categoryId !== auto.categoryId ? body.categoryId : null;
  const subcategoryId = body.subcategoryId && body.subcategoryId !== auto.subcategoryId ? body.subcategoryId : null;
  const productSet = body.productId !== undefined && body.productId !== auto.productId;
  const row = { categoryId, subcategoryId, productSet, productId: productSet ? (body.productId ?? null) : null, notBuyer: body.notBuyer };
  return !row.categoryId && !row.subcategoryId && !row.productSet && !row.notBuyer ? null : row;
}

/** 每千单：订单不足 VOC_MIN_ORDERS 单时不算 */
export const perThousand = (segments: number, orders: number) => (orders >= VOC_MIN_ORDERS ? Math.round((segments / orders) * 10000) / 10 : null);

/**
 * 分享网页的内容：逐项照抄数字与名称，别的字段一概不带（不含会话文字、买家、店铺、订单号、链接，也不带分享人、专题填的标题）。
 * 标题按类型固定生成；名称查不到的类别、产品不出现在分享里
 */
export const SHARE_TITLE = { summary: "买家之声汇总", topic: "买家之声跟踪", spike: "买家之声突增专题", monthly: "买家之声月报", brief: "买家之声周简报", page: "买家之声" } as const;

/** 汇总、专题、突增专题在基础数字之外可带的内容；调用方已换成名称、原话已遮蔽 */
type ShareExtras = Pick<VocShareView, "spikes" | "topRates" | "quotes" | "rates" | "moves" | "scenes" | "concerns" | "features" | "wants" | "rivals" | "report" | "to" | "brief" | "page">;

export function toShareView(
  input: {
    kind: VocShareView["kind"];
    periodLabel: string;
    filterLabel: string | null;
    generatedAt: Date;
    weeks: VocWeek[];
    total: number;
    prevTotal: number | null;
    categories: VocCategoryRow[];
    products: VocProductRow[];
    markets: VocMarketRow[];
    categoryNames: Record<string, string>;
    productNames: Record<string, string>;
  } & ShareExtras,
): VocShareView {
  const quote = (q: NonNullable<VocShareView["quotes"]>[number]) => ({ text: q.text, translation: q.translation, platform: q.platform, market: q.market, date: q.date });
  return {
    title: SHARE_TITLE[input.kind],
    kind: input.kind,
    periodLabel: input.periodLabel,
    filterLabel: input.filterLabel,
    generatedAt: input.generatedAt.toISOString(),
    weeks: input.weeks.map((w) => (w.end ? { start: w.start, label: w.label, end: w.end } : { start: w.start, label: w.label })),
    total: input.total,
    prevTotal: input.prevTotal,
    categories: input.categories
      .filter((c) => c.total > 0 && input.categoryNames[c.categoryId])
      .map((c) => ({ name: input.categoryNames[c.categoryId], weekly: [...c.weekly], total: c.total })),
    products: input.products
      .filter((p) => p.total > 0 && (p.productId === null || input.productNames[p.productId]))
      .map((p) => ({ name: p.productId === null ? "未识别产品" : input.productNames[p.productId], total: p.total, perThousand: p.perThousand })),
    markets: input.markets
      .filter((m) => m.total > 0)
      .map((m) => ({
        label: m.label,
        total: m.total,
        presale: m.presale,
        presaleOrdered: m.presaleOrdered,
        ...(m.eligible === undefined ? {} : { eligible: m.eligible, converted: m.converted ?? 0 }),
      })),
    ...(input.spikes && { spikes: input.spikes.map((x) => ({ name: x.name, state: x.state, team: x.team, rate: x.rate, baseRate: x.baseRate, count: x.count, base: x.base })) }),
    ...(input.topRates && { topRates: input.topRates.map((x) => ({ name: x.name, rate: x.rate, count: x.count })) }),
    ...(input.quotes && { quotes: input.quotes.map(quote) }),
    ...(input.rates && { rates: input.rates.map((x) => ({ name: x.name, weekly: [...x.weekly], states: [...x.states] })) }),
    ...(input.moves && { moves: input.moves.map((x) => ({ name: x.name, now: x.now, prev: x.prev, change: x.change, unit: x.unit })) }),
    ...(input.scenes && { scenes: input.scenes.map((x) => ({ name: x.name, count: x.count, share: x.share })) }),
    ...(input.concerns && { concerns: input.concerns.map((x) => ({ name: x.name, count: x.count, rate: x.rate })) }),
    ...(input.features && {
      features: input.features.map((g) => ({
        product: g.product,
        rows: g.rows.map((r) => ({ name: r.name, ask: r.ask, praise: r.praise, complain: r.complain, ...(r.complainPrev !== undefined && { complainPrev: r.complainPrev, rising: Boolean(r.rising) }) })),
      })),
    }),
    ...(input.wants && { wants: input.wants.map((x) => ({ name: x.name, now: x.now, ...(x.prev !== undefined && { prev: x.prev }), cannot: x.cannot })) }),
    ...(input.rivals && { rivals: input.rivals.map((x) => ({ name: x.name, now: x.now, ...(x.prev !== undefined && { prev: x.prev }), aspects: [...x.aspects] })) }),
    ...(input.report && {
      report: { snapshot: { ...input.report.snapshot, quotes: input.report.snapshot.quotes.map(quote) }, advice: [...input.report.advice], team: input.report.team, finalizedAt: input.report.finalizedAt },
    }),
    ...(input.to && { to: [...input.to] }),
    ...(input.brief && { brief: input.brief }),
    ...(input.page && { page: { ...input.page, quotes: input.page.quotes.map(quote) } }),
  };
}
