// 影响估算（voc2 §7.2）：一组去重会话涉及哪些订单、多少金额、多少售后单，按 SKU 拆；售前顾虑另给少成交估算。
// 全部来自已有表（订单、售后单），不调模型；金额按参考汇率折成人民币，是估算，不是损失。
import { and, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { SHIPPED_GROUPS } from "@/server/orders/status";
import { VOC_SCENE_MIN, type VocConcernRow } from "@/contracts/voc-insights";
import type { VocImpact, VocImpactLite, VocMoney } from "@/contracts/voc-v2";
import { db, schema } from "@/server/db/client";
import type { OrderItem } from "@/server/db/schema";
import { addMoney, FX_AS_OF, toCny } from "@/lib/fx-reference";
import { productsOfItems, type SkuIndex } from "./calc";
import type { VocRange } from "./date-period";
import { dayCount } from "./rates";
import type { VocScope } from "./service";

/** 对上订单不足这个比例、或涉及订单不足 MIN_ORDERS 单时金额标「样本少」 */
export const IMPACT_MIN_MATCH = 0.6;
export const IMPACT_MIN_ORDERS = 5;
/** 本期结束距今不足这么多天：售后单还会增加 */
export const IMPACT_MATURE_DAYS = 14;
const SKU_TOP = 10;
const CHUNK = 1000;

/** shippedAt：发货时间；平台没给、状态到过发货的按下单时间；还没发货为 null */
export type OrderFact = { shopId: string; currency: string; total: number; items: OrderItem[]; shippedAt?: Date | null };
export type AfterSaleFact = { kind: "return" | "cancel"; amount: number | null; currency: string | null };
/** 订单（键是 店铺:平台订单号，同 Labeled.orderKey）与它们的售后记录 */
export type ImpactData = { orders: Map<string, OrderFact>; afterSales: Map<string, AfterSaleFact[]>; idx: SkuIndex };
/** 影响只需要段上的这几项 */
export type ImpactSeg = { orderKey: string | null; appeal?: string | null };

const num = (s: string | null | undefined) => (s === null || s === undefined ? 0 : Number(s) || 0);

/** 按订单键查订单与售后单：按店铺分组、每批 1,000 个订单号 */
export async function loadImpactData(merchantId: string, orderKeys: Iterable<string>, idx: SkuIndex): Promise<ImpactData> {
  const byShop = new Map<string, string[]>();
  for (const k of new Set(orderKeys)) {
    const i = k.indexOf(":");
    const list = byShop.get(k.slice(0, i)) ?? [];
    list.push(k.slice(i + 1));
    byShop.set(k.slice(0, i), list);
  }
  const out: ImpactData = { orders: new Map(), afterSales: new Map(), idx };
  const O = schema.order;
  const A = schema.afterSale;
  for (const [shopId, exts] of byShop) {
    for (let i = 0; i < exts.length; i += CHUNK) {
      const part = exts.slice(i, i + CHUNK);
      const [orders, sales] = await Promise.all([
        db()
          .select({ ext: O.externalOrderId, currency: O.currency, total: O.totalAmount, items: O.items, shippedAt: O.shippedAt, status: O.statusGroup, createdAt: O.platformCreatedAt })
          .from(O)
          .where(and(eq(O.merchantId, merchantId), eq(O.shopId, shopId), inArray(O.externalOrderId, part))),
        db()
          .select({ ext: A.externalOrderId, kind: A.kind, amount: A.amount, currency: A.currency })
          .from(A)
          .where(and(eq(A.merchantId, merchantId), eq(A.shopId, shopId), inArray(A.externalOrderId, part))),
      ]);
      for (const o of orders) out.orders.set(`${shopId}:${o.ext}`, { shopId, currency: o.currency, total: num(o.total), items: o.items, shippedAt: o.shippedAt ?? ((SHIPPED_GROUPS as readonly string[]).includes(o.status) ? o.createdAt : null) });
      for (const s of sales) {
        const key = `${shopId}:${s.ext}`;
        out.afterSales.set(key, [...(out.afterSales.get(key) ?? []), { kind: s.kind, amount: s.amount === null ? null : num(s.amount), currency: s.currency }]);
      }
    }
  }
  return out;
}

/** 一单里算进这一组的商品行：限定产品时只留对得上这个产品的行（装着它的套装整行算），否则整单 */
function linesOf(o: OrderFact, productId: string | null | undefined, idx: SkuIndex): OrderItem[] {
  if (!productId) return o.items;
  return o.items.filter((it) => productsOfItems([it], o.shopId, idx).includes(productId));
}

/** 一单算进这一组的金额：限定产品时是对得上的商品行 数量 × 单价之和，否则整单金额 */
function amountOf(o: OrderFact, productId: string | null | undefined, idx: SkuIndex): number {
  if (!productId) return o.total;
  return linesOf(o, productId, idx).reduce((s, it) => s + (it.qty || 0) * num(it.unitPrice), 0);
}

type Tally = { orders: Set<string>; amount: Record<string, number>; afterSales: number; returns: number; cancels: number; afterSalesAmount: Record<string, number> };

function tally(segs: ImpactSeg[], data: ImpactData, productId: string | null | undefined): Tally {
  const t: Tally = { orders: new Set(), amount: {}, afterSales: 0, returns: 0, cancels: 0, afterSalesAmount: {} };
  for (const s of segs) if (s.orderKey && data.orders.has(s.orderKey)) t.orders.add(s.orderKey);
  for (const key of t.orders) {
    const o = data.orders.get(key)!;
    const amount = amountOf(o, productId, data.idx);
    addMoney(t.amount, o.currency, amount);
    const sales = data.afterSales.get(key);
    if (!sales?.length) continue;
    t.afterSales += 1;
    if (sales.some((x) => x.kind === "return")) t.returns += 1;
    if (sales.some((x) => x.kind === "cancel")) t.cancels += 1;
    const priced = sales.filter((x) => x.amount !== null && x.amount > 0);
    if (priced.length) for (const x of priced) addMoney(t.afterSalesAmount, x.currency ?? o.currency, x.amount!);
    else addMoney(t.afterSalesAmount, o.currency, amount);
  }
  return t;
}

const segsWithOrder = (segs: ImpactSeg[], data: ImpactData) => segs.filter((s) => s.orderKey && data.orders.has(s.orderKey)).length;

function reliabilityOf(segments: number, matchRate: number, orders: number): VocImpactLite["reliability"] {
  if (segments === 0) return "none";
  return matchRate < IMPACT_MIN_MATCH || orders < IMPACT_MIN_ORDERS ? "low" : "ok";
}

/** 比平时多出的售后单：平时 = baseSegs 的售后单 ÷ baseWeeks 周，折到本期长度，少于 0 记 0 */
function excessOf(afterSales: number, baseSegs: ImpactSeg[], data: ImpactData, productId: string | null | undefined, weeks: number, baseWeeks: number): number {
  const basePerWeek = tally(baseSegs, data, productId).afterSales / baseWeeks;
  return Math.round(Math.max(0, afterSales / weeks - basePerWeek) * weeks);
}

/** 表格、卡片用的影响摘要；给了 base（本期开始前 4 个整周同一组的段）时带比平时多出的售后单 */
export function impactLiteOf(segs: ImpactSeg[], data: ImpactData, productId?: string | null, base?: { segs: ImpactSeg[] | null; weeks: number; baseWeeks: number }): VocImpactLite {
  const t = tally(segs, data, productId);
  const matchRate = segs.length ? segsWithOrder(segs, data) / segs.length : 0;
  return {
    orders: t.orders.size,
    amount: toCny(t.amount),
    afterSales: t.afterSales,
    afterSalesAmount: toCny(t.afterSalesAmount),
    matchRate,
    reliability: reliabilityOf(segs.length, matchRate, t.orders.size),
    ...(base && { excessAfterSales: base.segs ? excessOf(t.afterSales, base.segs, data, productId, base.weeks, base.baseWeeks) : null }),
  };
}

const scale = (m: Record<string, number>, k: number): Record<string, number> => Object.fromEntries(Object.entries(m).map(([c, v]) => [c, v * k]));

/**
 * 详情抽屉用的影响明细。baseSegs 是本期开始前 4 个整周同一组的去重会话（前面没有 4 个整周的数据时传 null）；
 * weeks 本期周数（自选日期按天数 ÷ 7）；periodEnd 本期最后一天，today 商户当地今天
 */
export function impactOf(
  segs: ImpactSeg[],
  baseSegs: ImpactSeg[] | null,
  data: ImpactData,
  opts: { productId?: string | null; from: string; to: string; today: string; baseWeeks: number },
): VocImpact {
  const t = tally(segs, data, opts.productId);
  const withOrder = segsWithOrder(segs, data);
  const matchRate = segs.length ? withOrder / segs.length : 0;
  const weeks = dayCount(opts.from, opts.to) / 7;
  const basePerWeek = baseSegs ? tally(baseSegs, data, opts.productId).afterSales / opts.baseWeeks : null;
  let excess: VocImpact["excess"] = null;
  if (baseSegs) {
    const n = excessOf(t.afterSales, baseSegs, data, opts.productId, weeks, opts.baseWeeks);
    excess = { afterSales: n, amount: toCny(t.afterSales > 0 ? scale(t.afterSalesAmount, n / t.afterSales) : {}) };
  }
  // 按 SKU：涉及订单里算进这一组的商品行
  const skus = new Map<string, { sellerSku: string | null; name: string; orders: Set<string>; amount: Record<string, number>; afterSales: Set<string> }>();
  for (const key of t.orders) {
    const o = data.orders.get(key)!;
    for (const it of linesOf(o, opts.productId, data.idx)) {
      const sku = it.sellerSku?.trim() || null;
      const k = sku ?? "";
      const row = skus.get(k) ?? { sellerSku: sku, name: sku ? it.name : "没填卖家 SKU", orders: new Set<string>(), amount: {}, afterSales: new Set<string>() };
      row.orders.add(key);
      addMoney(row.amount, o.currency, (it.qty || 0) * num(it.unitPrice));
      if (data.afterSales.get(key)?.length) row.afterSales.add(key);
      skus.set(k, row);
    }
  }
  return {
    orders: t.orders.size,
    amount: toCny(t.amount),
    afterSales: t.afterSales,
    afterSalesAmount: toCny(t.afterSalesAmount),
    matchRate,
    reliability: reliabilityOf(segs.length, matchRate, t.orders.size),
    segments: segs.length,
    withOrder,
    returns: t.returns,
    cancels: t.cancels,
    baseAfterSalesPerWeek: basePerWeek === null ? null : Math.round(basePerWeek * 10) / 10,
    excess,
    refundIntent: segs.filter((s) => s.appeal === "refund" || s.appeal === "exchange").length,
    skus: [...skus.values()]
      .map((r) => ({ sellerSku: r.sellerSku, name: r.name, orders: r.orders.size, amount: toCny(r.amount), afterSales: r.afterSales.size }))
      .sort((a, b) => b.orders - a.orders || b.amount.cny - a.amount.cny || (a.sellerSku ?? "").localeCompare(b.sellerSku ?? ""))
      .slice(0, SKU_TOP),
    fxAsOf: FX_AS_OF,
    maturing: dayCount(opts.to, opts.today) - 1 < IMPACT_MATURE_DAYS,
  };
}

/**
 * 少成交（估算）：只在满 7 天的售前段够 VOC_SCENE_MIN 段、且已标「下单少」时给。
 * 单数 = 满 7 天的段 ×（售前平均下单率 − 这个顾虑的下单率），四舍五入，小于 0 记 0；金额 = 单数 × 平均每单成交额（人民币）
 */
export function lostOf(row: Pick<VocConcernRow, "eligible" | "rate" | "low">, avg: number | null, aovCny: number | null): { orders: number; amount: VocMoney } | null {
  if (!row.low || row.eligible < VOC_SCENE_MIN || avg === null || row.rate === null) return null;
  const orders = Math.max(0, Math.round(row.eligible * (avg - row.rate)));
  return { orders, amount: toCny(aovCny === null ? {} : { CNY: orders * aovCny }) };
}

/** 时段内有效订单（未付款、取消的不算）的平均每单成交额，折成人民币；没有订单为 null */
export async function aovOf(scope: { merchantId: string; shopIds: string[] | null }, span: { start: Date; end: Date }): Promise<number | null> {
  const O = schema.order;
  const rows = await db()
    .select({ currency: O.currency, total: sql<string>`sum(${O.totalAmount})`, n: sql<number>`count(*)::int` })
    .from(O)
    .where(
      and(
        eq(O.merchantId, scope.merchantId),
        scope.shopIds === null ? undefined : inArray(O.shopId, scope.shopIds.length ? scope.shopIds : ["00000000-0000-0000-0000-000000000000"]),
        gte(O.platformCreatedAt, span.start),
        lt(O.platformCreatedAt, span.end),
        sql`${O.statusGroup} not in ('unpaid', 'cancelled', 'in_cancel')`,
      ),
    )
    .groupBy(O.currency);
  const n = rows.reduce((a, r) => a + r.n, 0);
  if (!n) return null;
  const sum: Record<string, number> = {};
  for (const r of rows) addMoney(sum, r.currency, num(r.total));
  return toCny(sum).cny / n;
}

/** 若干行键在一个时段里的影响摘要（周简报事实包用）：和问题表同一个引擎、同一套去重；键不存在为 null */
export async function impactLiteByKey(scope: VocScope, range: VocRange, keys: string[], now = new Date()): Promise<Map<string, VocImpactLite | null>> {
  const { buildEngine } = await import("./issues");
  const e = await buildEngine(scope, range, {}, now);
  const data = await e.loadImpact();
  const out = new Map<string, VocImpactLite | null>();
  for (const key of keys) {
    const def = e.defOf(key);
    out.set(key, def ? e.rowOf(def, data, new Map(), false).impact : null);
  }
  return out;
}
