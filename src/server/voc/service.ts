// 买家之声（FLOW-VOC、REQ-OPS-002）：按产品、市场、问题类别统计会话段，原文追溯与纠错。
// 统计对象：时段内开始、AI 已提取问题的买家会话段（达人会话、回补段不算）；纠错改过的段按改后标签算，标「不是买家的问题」的剔除。
// 范围：管理员全商户，组长只算负责店铺，员工无权（路由 dashboard.view 之外，这里再按角色拦一次）。
import { and, asc, desc, eq, gte, inArray, lt, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import {
  VOC_MESSAGE_LIMIT,
  VOC_NO_PRODUCT,
  VOC_ORDER_LOOKBACK_DAYS,
  VOC_PRESALE_ORDER_DAYS,
  VOC_SEGMENT_PAGE,
  type VocCategoryRow,
  type VocCorrectionBody,
  type VocCorrectionView,
  type VocMarketRef,
  type VocMarketRow,
  type VocMessage,
  type VocOverview,
  type VocProductRef,
  type VocProductRow,
  type VocQuery,
  type VocSegmentDetail,
  type VocSegmentItem,
  type VocSegmentList,
  type VocSegmentQuery,
  type VocSpike,
  type VocStage,
  type VocUnmatchedReasons,
  type VocWeek,
} from "@/contracts/voc";
import type { MemberContext } from "@/server/auth/context";
import { audit } from "@/server/core/audit";
import { db, schema } from "@/server/db/client";
import type { OrderItem } from "@/server/db/schema";
import { MARKET_LABEL } from "@/server/feishu/card";
import { forbidden, notFound, validation } from "@/server/http/problem";
import { categoriesOf } from "@/server/issues/categories";
import { buildSkuIndex, effectiveLabels, listingKey, normalizeCorrection, perThousand, productsOfItems, spikeOf, weekIndex, type AutoLabels, type CorrectionRow, type SkuIndex } from "./calc";
import { pickInsightSegments, vocInsights, type EvidenceSegment } from "./insights";
import { rangeGroups, resolveRange, type Span, type VocRange } from "./date-period";

const G = schema.segment;
const C = schema.conversation;
const S = schema.shop;
const M = schema.message;
const O = schema.order;
const VC = schema.vocCorrection;
const NONE = "00000000-0000-0000-0000-000000000000";
const DAY = 86_400_000;
const CHUNK = 1000;

export type VocScope = { merchantId: string; tz: string; shopIds: string[] | null };
export type VocFilter = { productId?: string; categoryId?: string; market?: string };

/** 管理员全商户、组长负责店铺；员工 403 */
export function vocScope(ctx: MemberContext): VocScope {
  if (ctx.membership.role !== "admin" && ctx.membership.role !== "lead") throw forbidden("买家之声只对管理员和组长开放。", "voc_forbidden");
  return { merchantId: ctx.merchant.id, tz: ctx.merchant.timezone, shopIds: ctx.shopIds };
}

export const scopeLabel = (scope: VocScope) => (scope.shopIds === null ? "全部店铺" : `负责的 ${scope.shopIds.length} 家店铺`);
export const marketLabel = (code: string) => MARKET_LABEL[code] ?? code;

const shopCond = (col: PgColumn, scope: VocScope): SQL | undefined => (scope.shopIds === null ? undefined : inArray(col, scope.shopIds.length ? scope.shopIds : [NONE]));
const chunks = <T>(xs: T[]): T[][] => Array.from({ length: Math.ceil(xs.length / CHUNK) }, (_, i) => xs.slice(i * CHUNK, (i + 1) * CHUNK));
const uuidOk = (id: string) => /^[0-9a-f-]{36}$/i.test(id);

/** 一个会话段与它的标签 */
export type Labeled = {
  id: string;
  conversationId: string;
  startedAt: Date;
  /** 开始那天（商户时区 YYYY-MM-DD） */
  day: string;
  shopId: string;
  shopName: string;
  market: string;
  platform: "shopee" | "tiktok";
  buyerName: string;
  stage: VocStage;
  summary: string | null;
  auto: AutoLabels;
  categoryId: string;
  /** 纠错后的二级；为空是未细分 */
  subcategoryId: string | null;
  productId: string | null;
  /** 改后标签没有产品时的原因；有产品为 null */
  unmatched: keyof VocUnmatchedReasons | null;
  excluded: boolean;
  correction: VocCorrectionView | null;
  /** 售前段：问完 7 天内在本店下了单（不管段开始满没满 7 天） */
  presaleOrdered: boolean;
  /** 售前段，且到 now 时段开始已满 168 小时：只有这些段算下单率 */
  eligible: boolean;
  /** eligible 的段里，同店同一买家在段开始后 168 小时内下了单 */
  converted: boolean;
};

const indexLoading = new Map<string, Promise<SkuIndex>>();

/**
 * 本商户认产品用的对照。一次响应里 loadSegments 认产品要一份，调用方算有效订单（ordersByProduct）还要一份，
 * 两处在同一个 Promise.all 里一起发起：中间没隔 await 的几次调用拿到同一个加载承诺，只查一遍，段和有效订单也就按同一份对照算。
 * 承诺只在发起的那一刻共用，之后的调用重新查，所以关联、物料编码改完再读一定是新的
 */
export function skuIndex(merchantId: string): Promise<SkuIndex> {
  let loading = indexLoading.get(merchantId);
  if (!loading) {
    loading = loadSkuIndex(merchantId);
    indexLoading.set(merchantId, loading);
    queueMicrotask(() => indexLoading.delete(merchantId));
  }
  return loading;
}

/** 产品清单、各店人工关联的卖家 SKU、店铺商品目录各查一次 */
async function loadSkuIndex(merchantId: string): Promise<SkuIndex> {
  const B = schema.productSkuBinding;
  const [products, bindings, listings] = await Promise.all([
    db().select({ id: schema.product.id, code: schema.product.code }).from(schema.product).where(eq(schema.product.merchantId, merchantId)),
    db().select({ shopId: B.shopId, sku: B.sku, productId: B.productId }).from(B).where(eq(B.merchantId, merchantId)),
    db()
      .selectDistinct({ shopId: schema.productListing.shopId, ext: schema.productListing.externalProductId, productId: schema.productListing.productId })
      .from(schema.productListing)
      .where(and(eq(schema.productListing.merchantId, merchantId), sql`${schema.productListing.productId} is not null`)),
  ]);
  return buildSkuIndex({ products, bindings, listings });
}

/**
 * 时段内开始的段与标签；now 是判断售前段满没满 168 小时的时刻。认产品按先后：段内商品卡（本店商品目录里它的各规格对应同一个产品）→ 段内订单卡的订单商品
 * → 售中、售后段取买家在本店段开始前 90 天内最近一单的商品；订单商品怎么对上产品见 calc.ts productsOfItems。
 * 都没有记「未识别产品」并带上原因（VocUnmatchedReasons）。还没提取问题的段只计数，不给标签
 */
export async function loadSegments(scope: VocScope, span: Span, segmentIds?: string[], now = new Date()): Promise<{ segs: Labeled[]; unextractedDays: string[] }> {
  const inSpan = and(eq(G.merchantId, scope.merchantId), gte(G.startedAt, span.start), lt(G.startedAt, span.end), segmentIds ? inArray(G.id, segmentIds) : undefined);
  const segmentRows = db()
    .select({
      id: G.id,
      conversationId: G.conversationId,
      startedAt: G.startedAt,
      day: sql<string>`to_char(${G.startedAt} at time zone ${scope.tz}, 'YYYY-MM-DD')`,
      stage: G.stage,
      summary: G.issueSummary,
      categoryId: G.issueCategoryId,
      subcategoryId: G.issueSubcategoryId,
      extracted: sql<boolean>`${G.issueExtractedAt} is not null`,
      shopId: C.shopId,
      buyerName: C.buyerName,
      buyer: C.buyerExternalId,
      shopName: S.name,
      market: S.market,
      platform: S.platform,
    })
    .from(G)
    .innerJoin(C, eq(C.id, G.conversationId))
    .innerJoin(S, eq(S.id, C.shopId))
    .where(and(inSpan, shopCond(C.shopId, scope), eq(C.buyerKind, "buyer"), eq(G.backfilled, false)));
  // 对照要在第一个 await 之前要：这样才和调用方同时发起、共用一次加载（见 skuIndex）
  const [found, idx] = await Promise.all([segmentRows, skuIndex(scope.merchantId)]);
  const extracted = found.filter((r) => r.extracted);
  const unextractedDays = found.filter((r) => !r.extracted).map((r) => r.day);
  if (extracted.length === 0) return { segs: [], unextractedDays };

  const ids = new Set(extracted.map((r) => r.id));
  const [categories, cards, corrections] = await Promise.all([
    categoriesOf(scope.merchantId),
    db()
      .select({ segmentId: M.segmentId, type: M.type, payload: M.payload })
      .from(M)
      .innerJoin(G, and(eq(G.conversationId, M.conversationId), eq(G.id, M.segmentId)))
      .where(and(inSpan, inArray(M.type, ["product_card", "order_card"])))
      .orderBy(asc(M.sentAt)),
    db()
      .select({ segmentId: VC.segmentId, categoryId: VC.categoryId, subcategoryId: VC.subcategoryId, productSet: VC.productSet, productId: VC.productId, notBuyer: VC.notBuyer, at: VC.correctedAt, by: schema.user.name })
      .from(VC)
      .innerJoin(G, eq(G.id, VC.segmentId))
      .leftJoin(schema.membership, eq(schema.membership.id, VC.correctedBy))
      .leftJoin(schema.user, eq(schema.user.id, schema.membership.userId))
      .where(and(eq(VC.merchantId, scope.merchantId), inSpan)),
  ]);
  const other = categories.find((c) => c.builtin)!.id;

  const cardsBySeg = new Map<string, Array<{ type: string; productId?: string; orderId?: string }>>();
  for (const c of cards) {
    if (!c.segmentId || !ids.has(c.segmentId)) continue;
    const list = cardsBySeg.get(c.segmentId) ?? [];
    list.push({ type: c.type, productId: c.payload?.productId ? String(c.payload.productId) : undefined, orderId: c.payload?.orderId ? String(c.payload.orderId) : undefined });
    cardsBySeg.set(c.segmentId, list);
  }

  // 下面两次查订单都只查有段的店铺，用得上 order 表以 shop_id 开头的两个索引
  const shops = [...new Set(extracted.map((r) => r.shopId))];

  // 订单卡指向的订单
  const cardOrderIds = [...new Set(cards.flatMap((c) => (c.type === "order_card" && c.payload?.orderId ? [String(c.payload.orderId)] : [])))];
  const cardOrders = new Map<string, OrderItem[]>();
  for (const part of chunks(cardOrderIds)) {
    const orders = await db()
      .select({ shopId: O.shopId, ext: O.externalOrderId, items: O.items })
      .from(O)
      .where(and(eq(O.merchantId, scope.merchantId), inArray(O.shopId, shops), inArray(O.externalOrderId, part)));
    for (const o of orders) cardOrders.set(`${o.shopId}:${o.ext}`, o.items);
  }

  // 买家在本店的订单：段开始前 90 天到时段结束后 7 天
  const buyers = [...new Set(extracted.map((r) => r.buyer))];
  const buyerOrders = new Map<string, Array<{ at: Date; items: OrderItem[] }>>();
  for (const part of chunks(buyers)) {
    const orders = await db()
      .select({ shopId: O.shopId, buyer: O.buyerExternalId, at: O.platformCreatedAt, items: O.items })
      .from(O)
      .where(
        and(
          eq(O.merchantId, scope.merchantId),
          inArray(O.shopId, shops),
          inArray(O.buyerExternalId, part),
          gte(O.platformCreatedAt, new Date(span.start.getTime() - VOC_ORDER_LOOKBACK_DAYS * DAY)),
          lt(O.platformCreatedAt, new Date(span.end.getTime() + VOC_PRESALE_ORDER_DAYS * DAY)),
        ),
      )
      .orderBy(asc(O.platformCreatedAt));
    for (const o of orders) {
      const key = `${o.shopId}:${o.buyer}`;
      const list = buyerOrders.get(key) ?? [];
      list.push({ at: o.at, items: o.items });
      buyerOrders.set(key, list);
    }
  }

  const corrBySeg = new Map(corrections.map((c) => [c.segmentId, c]));
  const segs = extracted.map((r): Labeled => {
    const segCards = cardsBySeg.get(r.id) ?? [];
    const orders = buyerOrders.get(`${r.shopId}:${r.buyer}`) ?? [];
    let productId: string | null = null;
    // 没认出产品时的原因：clue 段里有商品卡或带编号的订单商品，missed 该查订单却没查到
    let clue = false;
    let missed = false;
    for (const c of segCards) {
      if (productId) break;
      if (c.type !== "product_card" || !c.productId) continue;
      clue = true;
      productId = idx.byListing.get(listingKey(r.shopId, c.productId)) ?? null;
    }
    // 要查的订单：段内订单卡指的，售中、售后段再加买家段开始前 90 天内最近一单；本店查不到的记 null
    const wanted = segCards.flatMap((c) => (c.type === "order_card" && c.orderId ? [cardOrders.get(`${r.shopId}:${c.orderId}`) ?? null] : []));
    if (r.stage === "insale" || r.stage === "aftersale") {
      const since = r.startedAt.getTime() - VOC_ORDER_LOOKBACK_DAYS * DAY;
      wanted.push(orders.filter((o) => o.at.getTime() <= r.startedAt.getTime() && o.at.getTime() >= since).at(-1)?.items ?? null);
    }
    for (const items of wanted) {
      if (productId) break;
      if (!items) {
        missed = true;
        continue;
      }
      clue ||= items.some((it) => it.sellerSku?.trim() || it.productId);
      productId = productsOfItems(items, r.shopId, idx)[0] ?? null;
    }
    const reason = clue ? "unlinked" : missed ? "noOrder" : "insufficient";
    const auto: AutoLabels = { categoryId: r.categoryId ?? other, productId, subcategoryId: r.subcategoryId };
    const c = corrBySeg.get(r.id);
    const row: CorrectionRow | null = c ? { categoryId: c.categoryId, subcategoryId: c.subcategoryId, productSet: c.productSet, productId: c.productId, notBuyer: c.notBuyer } : null;
    const eff = effectiveLabels(auto, row);
    const t = r.startedAt.getTime();
    const presaleOrdered = r.stage === "presale" && orders.some((o) => o.at.getTime() >= t && o.at.getTime() < t + VOC_PRESALE_ORDER_DAYS * DAY);
    const eligible = r.stage === "presale" && t + VOC_PRESALE_ORDER_DAYS * DAY <= now.getTime();
    return {
      id: r.id,
      conversationId: r.conversationId,
      startedAt: r.startedAt,
      day: r.day,
      shopId: r.shopId,
      shopName: r.shopName,
      market: r.market,
      platform: r.platform,
      buyerName: r.buyerName,
      stage: r.stage,
      summary: r.summary,
      auto,
      categoryId: eff.categoryId,
      subcategoryId: eff.subcategoryId,
      productId: eff.productId,
      unmatched: eff.productId ? null : row?.productSet ? "manual" : reason,
      excluded: eff.excluded,
      correction: c ? { ...row!, by: c.by, at: c.at.toISOString() } : null,
      presaleOrdered,
      eligible,
      converted: eligible && presaleOrdered,
    };
  });
  return { segs, unextractedDays };
}

/** 段是否计入：剔除的不算；筛选按改后标签 */
export function counted(s: Labeled, f: VocFilter): boolean {
  if (s.excluded) return false;
  if (f.market && s.market !== f.market) return false;
  if (f.categoryId && s.categoryId !== f.categoryId) return false;
  if (f.productId && (f.productId === VOC_NO_PRODUCT ? s.productId !== null : s.productId !== f.productId)) return false;
  return true;
}

type Series = { weekly: number[]; byCategory: Map<string, number[]> };
export type Aggregate = {
  weeks: VocWeek[];
  total: number[];
  categories: Map<string, number[]>;
  products: Map<string | null, Series>;
  markets: Map<string, Series & { presale: number[]; ordered: number[]; eligible: number[]; converted: number[] }>;
};

/** 按组累加（weeks 可以是完整周，也可以是自选日期按周一切开的组）：每个类别、产品（含产品 × 类别）、市场一条逐周序列 */
export function aggregate(segs: Labeled[], weeks: VocWeek[], f: VocFilter): Aggregate {
  const zero = () => Array<number>(weeks.length).fill(0);
  const bump = (m: Map<string, number[]>, k: string, w: number) => {
    const xs = m.get(k) ?? zero();
    xs[w] += 1;
    m.set(k, xs);
  };
  const out: Aggregate = { weeks, total: zero(), categories: new Map(), products: new Map(), markets: new Map() };
  for (const s of segs) {
    if (!counted(s, f)) continue;
    const w = weekIndex(s.day, weeks);
    if (w < 0) continue;
    out.total[w] += 1;
    bump(out.categories, s.categoryId, w);
    const p = out.products.get(s.productId) ?? { weekly: zero(), byCategory: new Map() };
    p.weekly[w] += 1;
    bump(p.byCategory, s.categoryId, w);
    out.products.set(s.productId, p);
    const m = out.markets.get(s.market) ?? { weekly: zero(), byCategory: new Map(), presale: zero(), ordered: zero(), eligible: zero(), converted: zero() };
    m.weekly[w] += 1;
    bump(m.byCategory, s.categoryId, w);
    if (s.stage === "presale") m.presale[w] += 1;
    if (s.presaleOrdered) m.ordered[w] += 1;
    if (s.eligible) m.eligible[w] += 1;
    if (s.converted) m.converted[w] += 1;
    out.markets.set(s.market, m);
  }
  return out;
}

const sum = (xs: number[]) => xs.reduce((a, x) => a + x, 0);

/** 取 [from, from + n) 这几组做成表行；prevTotal 取 [prevFrom, from) 这几组（默认紧挨着的前 n 组），数据不够时为 null */
export function rows(agg: Aggregate, from: number, n: number, orders: Map<string, number>, prevFrom = from - n) {
  const cut = (xs: number[]) => xs.slice(from, from + n);
  const prev = (xs: number[]) => (prevFrom >= 0 ? sum(xs.slice(prevFrom, from)) : null);
  const byCat = (m: Map<string, number[]>) => Object.fromEntries([...m].map(([k, xs]): [string, number] => [k, sum(cut(xs))]).filter(([, v]) => v > 0));
  const ranked = <T extends { total: number; prevTotal: number | null }>(xs: T[]) => xs.filter((x) => x.total > 0 || (x.prevTotal ?? 0) > 0).sort((a, b) => b.total - a.total);
  const categories: VocCategoryRow[] = ranked([...agg.categories].map(([categoryId, xs]) => ({ categoryId, weekly: cut(xs), total: sum(cut(xs)), prevTotal: prev(xs) })));
  const products: VocProductRow[] = ranked(
    [...agg.products].map(([productId, s]) => {
      const total = sum(cut(s.weekly));
      const o = productId ? (orders.get(productId) ?? 0) : 0;
      return { productId, weekly: cut(s.weekly), total, prevTotal: prev(s.weekly), orders: o, perThousand: productId ? perThousand(total, o) : null, byCategory: byCat(s.byCategory) };
    }),
  );
  const markets: VocMarketRow[] = ranked(
    [...agg.markets].map(([market, s]) => ({
      market,
      label: marketLabel(market),
      weekly: cut(s.weekly),
      total: sum(cut(s.weekly)),
      prevTotal: prev(s.weekly),
      presale: sum(cut(s.presale)),
      presaleOrdered: sum(cut(s.ordered)),
      eligible: sum(cut(s.eligible)),
      converted: sum(cut(s.converted)),
      byCategory: byCat(s.byCategory),
    })),
  );
  return { total: sum(cut(agg.total)), prevTotal: prev(agg.total), categories, products, markets };
}

/** 突增：类别整体、产品 × 类别各判一次，按最后一周；确认在前，倍数高的在前 */
export function spikes(agg: Aggregate): VocSpike[] {
  const out: VocSpike[] = [];
  for (const [categoryId, xs] of agg.categories) {
    const s = spikeOf(xs);
    if (s) out.push({ categoryId, productId: null, ...s });
  }
  for (const [productId, p] of agg.products) {
    if (!productId) continue;
    for (const [categoryId, xs] of p.byCategory) {
      const s = spikeOf(xs);
      if (s) out.push({ categoryId, productId, ...s });
    }
  }
  const ratio = (s: VocSpike) => (s.base > 0 ? s.count / s.base : Number.POSITIVE_INFINITY);
  return out.sort((a, b) => (a.state === b.state ? ratio(b) - ratio(a) || b.count - a.count : a.state === "confirm" ? -1 : 1));
}

/** 时段内有效订单（未付款、取消的不算）里含各产品的订单数；一单含同一产品多件算一单 */
export async function ordersByProduct(scope: VocScope, span: Span, idx: SkuIndex, market?: string): Promise<Map<string, number>> {
  const found = await db()
    .select({ shopId: O.shopId, items: O.items })
    .from(O)
    .innerJoin(S, eq(S.id, O.shopId))
    .where(
      and(
        eq(O.merchantId, scope.merchantId),
        shopCond(O.shopId, scope),
        market ? eq(S.market, market) : undefined,
        gte(O.platformCreatedAt, span.start),
        lt(O.platformCreatedAt, span.end),
        sql`${O.statusGroup} not in ('unpaid', 'cancelled', 'in_cancel')`,
      ),
    );
  const out = new Map<string, number>();
  for (const o of found) for (const p of productsOfItems(o.items, o.shopId, idx)) out.set(p, (out.get(p) ?? 0) + 1);
  return out;
}

export async function productRefs(merchantId: string): Promise<VocProductRef[]> {
  return db()
    .select({ id: schema.product.id, name: schema.product.name, code: schema.product.code, category: schema.product.category, series: schema.product.series })
    .from(schema.product)
    .where(eq(schema.product.merchantId, merchantId))
    .orderBy(asc(schema.product.name), asc(schema.product.code));
}

export async function marketRefs(scope: VocScope): Promise<VocMarketRef[]> {
  const found = await db()
    .selectDistinct({ code: S.market })
    .from(S)
    .where(and(eq(S.merchantId, scope.merchantId), shopCond(S.id, scope)))
    .orderBy(asc(S.market));
  return found.map((m) => ({ code: m.code, label: marketLabel(m.code) }));
}

/** 本期、上期（紧挨着、天数相同）的汇总与判突增的完整周；分享汇总与统计页共用 */
export function periodRows(r: VocRange, segs: Labeled[], f: VocFilter, orders: Map<string, number>) {
  const { groups, cur } = rangeGroups(r);
  return { ...rows(aggregate(segs, groups, f), cur, r.weeks.length, orders, 0), spikes: spikes(aggregate(segs, r.spikeWeeks, f)) };
}

/** 统计页：最近 n 个完整周，或自选起止日；为了算上期与突增，多取前面的日子 */
export async function vocOverview(ctx: MemberContext, q: VocQuery): Promise<VocOverview> {
  const scope = vocScope(ctx);
  const now = new Date();
  const range = resolveRange(scope.tz, q, now);
  const weeks = range.weeks;
  const f: VocFilter = { productId: q.productId, market: q.market };
  const [{ segs, unextractedDays }, idx, categories, products, markets] = await Promise.all([
    loadSegments(scope, range.load, undefined, now),
    skuIndex(scope.merchantId),
    categoriesOf(scope.merchantId),
    productRefs(scope.merchantId),
    marketRefs(scope),
  ]);
  const r = periodRows(range, segs, f, await ordersByProduct(scope, range.span, idx, q.market));
  const inCurrent = segs.filter((s) => weekIndex(s.day, weeks) >= 0 && (!q.market || s.market === q.market));
  const { current: kept, previous } = periodSegments(range, segs, f);
  const unmatchedReasons: VocUnmatchedReasons = { unlinked: 0, noOrder: 0, insufficient: 0, manual: 0 };
  for (const s of kept) if (s.unmatched) unmatchedReasons[s.unmatched] += 1;
  return {
    ...(q.insights === "1"
      ? { insights: await vocInsights(scope, kept, previous, products, now) }
      : {}),
    generatedAt: now.toISOString(),
    scopeLabel: scopeLabel(scope),
    weeks,
    filters: { products, markets, categories: categories.map((c) => ({ id: c.id, name: c.name, builtin: c.builtin })) },
    totals: {
      segments: r.total,
      prevSegments: r.prevTotal,
      unextracted: unextractedDays.filter((d) => weekIndex(d, weeks) >= 0).length,
      corrected: inCurrent.filter((s) => s.correction && (counted(s, f) || counted({ ...s, ...s.auto, excluded: false }, f))).length,
      excluded: inCurrent.filter((s) => s.excluded && counted({ ...s, ...s.auto, excluded: false }, f)).length,
      unmatchedProduct: kept.filter((s) => s.productId === null).length,
      unmatchedReasons,
    },
    categories: r.categories,
    products: r.products,
    markets: r.markets,
    spikes: r.spikes,
    spikeWeekIndex: weeks.findIndex((w) => w.start === range.spikeWeeks.at(-1)?.start),
  };
}

/**
 * 给洞察用的接入点：按统计页同一套时段与口径，取本期、上期（紧挨着、天数相同）里计入的段。
 * 段已按查看人的店铺范围取、已合并纠错（剔除标「不是买家的问题」的段），并按 q 的产品、市场筛过；
 * 每段的 day 只落在一期里，两期不重叠。range 里有实际起止日、逐周分组与上期起止日
 */
export async function vocPeriodSegments(ctx: MemberContext, q: VocQuery, now = new Date()): Promise<{ range: VocRange; current: Labeled[]; previous: Labeled[] }> {
  const scope = vocScope(ctx);
  const range = resolveRange(scope.tz, q, now);
  const f: VocFilter = { productId: q.productId, market: q.market };
  const { segs } = await loadSegments(scope, range.load, undefined, now);
  return { range, ...periodSegments(range, segs, f) };
}

function periodSegments(range: VocRange, segs: Labeled[], f: VocFilter) {
  const kept = segs.filter((s) => counted(s, f));
  return {
    current: kept.filter((s) => s.day >= range.from && s.day <= range.to),
    previous: kept.filter((s) => s.day >= range.prev.from && s.day <= range.prev.to),
  };
}

function toItem(s: EvidenceSegment): VocSegmentItem {
  return {
    ...(s.buyerQuote && { buyerQuote: s.buyerQuote }),
    segmentId: s.id,
    conversationId: s.conversationId,
    startedAt: s.startedAt.toISOString(),
    shopName: s.shopName,
    market: s.market,
    platform: s.platform,
    buyerName: s.buyerName,
    stage: s.stage,
    summary: s.summary,
    categoryId: s.categoryId,
    subcategoryId: s.subcategoryId,
    productId: s.productId,
    auto: s.auto,
    correction: s.correction,
  };
}

/** 原文追溯：按改后标签筛；改过标签的段在原标签那一格也列出，带纠错信息，方便撤销 */
export async function vocSegments(ctx: MemberContext, q: VocSegmentQuery): Promise<VocSegmentList> {
  const scope = vocScope(ctx);
  const range = resolveRange(scope.tz, q);
  const weeks = range.weeks;
  const { segs } = await loadSegments(scope, range.span);
  const f: VocFilter = { productId: q.productId, categoryId: q.categoryId, market: q.market };
  // 场景和顾虑只列计入该格的段。普通分类仍保留已纠错的原标签，方便撤销。
  const drill = q.scene !== undefined || q.concern !== undefined || q.productCategory !== undefined;
  const candidates = segs.filter((s) => {
    if (q.week !== undefined && weekIndex(s.day, weeks) !== q.week) return false;
    return counted(s, f) || (!drill && s.correction !== null && counted({ ...s, ...s.auto, excluded: false }, f));
  });
  const list = drill ? await pickInsightSegments(scope, candidates, q.productCategory === undefined ? [] : await productRefs(scope.merchantId), q) : candidates;
  list.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime() || a.id.localeCompare(b.id));
  const start = q.cursor ?? 0;
  const page = list.slice(start, start + VOC_SEGMENT_PAGE);
  return { items: page.map(toItem), nextCursor: start + page.length < list.length ? start + page.length : null, total: list.length };
}

/** 范围内、已提取问题的一段；否则 404 */
async function labeledOne(scope: VocScope, id: string): Promise<Labeled> {
  if (!uuidOk(id)) throw notFound();
  const [row] = await db()
    .select({ startedAt: G.startedAt })
    .from(G)
    .innerJoin(C, eq(C.id, G.conversationId))
    .where(and(eq(G.id, id), eq(G.merchantId, scope.merchantId), shopCond(C.shopId, scope)))
    .limit(1);
  if (!row) throw notFound();
  const { segs } = await loadSegments(scope, { start: row.startedAt, end: new Date(row.startedAt.getTime() + 1) }, [id]);
  if (!segs[0]) throw notFound("这段会话还没有提取问题，不在买家之声里。");
  return segs[0];
}

export async function vocSegment(ctx: MemberContext, id: string): Promise<VocSegmentDetail> {
  const scope = vocScope(ctx);
  const s = await labeledOne(scope, id);
  const msgs = await db()
    .select({ id: M.id, role: M.senderRole, type: M.type, text: M.text, translation: M.translation, at: M.sentAt })
    .from(M)
    .where(and(eq(M.conversationId, s.conversationId), eq(M.segmentId, s.id), inArray(M.senderRole, ["buyer", "agent", "ai", "platform_human"])))
    .orderBy(desc(M.sentAt), desc(M.createdAt))
    .limit(VOC_MESSAGE_LIMIT);
  const messages: VocMessage[] = msgs.reverse().map((m) => ({ id: m.id, role: m.role as VocMessage["role"], type: m.type, text: m.text, translation: m.translation, at: m.at.toISOString() }));
  return { ...toItem(s), messages };
}

/** 保存纠错：和原标签相同的项不记，全部相同等于撤销；统计与原文列表按改后标签重算 */
export async function saveVocCorrection(ctx: MemberContext, id: string, body: VocCorrectionBody): Promise<VocSegmentItem> {
  const scope = vocScope(ctx);
  const s = await labeledOne(scope, id);
  if (body.categoryId) {
    const [hit] = await db()
      .select({ id: schema.issueCategory.id })
      .from(schema.issueCategory)
      .where(and(eq(schema.issueCategory.id, body.categoryId), eq(schema.issueCategory.merchantId, scope.merchantId)))
      .limit(1);
    if (!hit) throw validation("问题类别不存在，请刷新后重选。", { categoryId: "问题类别不存在" });
  }
  if (body.productId) {
    const [hit] = await db()
      .select({ id: schema.product.id })
      .from(schema.product)
      .where(and(eq(schema.product.id, body.productId), eq(schema.product.merchantId, scope.merchantId)))
      .limit(1);
    if (!hit) throw validation("产品不在产品清单里，请刷新后重选。", { productId: "产品不存在" });
  }
  if (body.subcategoryId) {
    const [hit] = await db()
      .select({ id: schema.issueSubcategory.id })
      .from(schema.issueSubcategory)
      .where(and(eq(schema.issueSubcategory.id, body.subcategoryId), eq(schema.issueSubcategory.merchantId, scope.merchantId), eq(schema.issueSubcategory.categoryId, body.categoryId ?? s.categoryId)))
      .limit(1);
    if (!hit) throw validation("二级不在所选的问题类别下，请刷新后重选。", { subcategoryId: "二级不存在" });
  }
  const row = normalizeCorrection(s.auto, body);
  await db().transaction(async (tx) => {
    if (!row) {
      await tx.delete(VC).where(and(eq(VC.segmentId, id), eq(VC.merchantId, scope.merchantId)));
    } else {
      const set = { ...row, correctedBy: ctx.membership.id, correctedAt: new Date() };
      await tx
        .insert(VC)
        .values({ merchantId: scope.merchantId, segmentId: id, ...set })
        .onConflictDoUpdate({ target: VC.segmentId, set });
    }
    const parts = row ? [row.categoryId && "问题类别", row.subcategoryId && "二级", row.productSet && "产品", row.notBuyer && "不是买家的问题"].filter(Boolean).join("、") : "";
    await audit(
      ctx.actor,
      {
        module: "reception",
        action: row ? "voc_corrected" : "voc_correction_cleared",
        summary: row ? `买家之声纠错：改了${parts}` : "买家之声撤销纠错",
        targetType: "segment",
        targetId: id,
        data: row ? { category_id: row.categoryId, subcategory_id: row.subcategoryId, product_set: row.productSet, product_id: row.productId, not_buyer: row.notBuyer } : undefined,
      },
      tx,
    );
  });
  return toItem(await labeledOne(scope, id));
}

export async function clearVocCorrection(ctx: MemberContext, id: string): Promise<VocSegmentItem> {
  return saveVocCorrection(ctx, id, { notBuyer: false });
}
