// 买家之声（FLOW-VOC、REQ-OPS-002）：按产品、市场、问题类别统计会话段，原文追溯与纠错。
// 统计对象：时段内开始、AI 已提取问题的买家会话段（达人会话、回补段不算）；纠错改过的段按改后标签算，标「不是买家的问题」的剔除。
// 范围：管理员全商户，组长只算负责店铺，员工无权（路由 dashboard.view 之外，这里再按角色拦一次）。
import { and, asc, desc, eq, gte, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import {
  VOC_MESSAGE_LIMIT,
  VOC_NO_PRODUCT,
  VOC_ORDER_LOOKBACK_DAYS,
  VOC_PRESALE_ORDER_DAYS,
  VOC_RATE_WINDOW,
  VOC_SEGMENT_PAGE,
  VOC_SPIKE,
  VOC_TOP_RATES,
  inProducts,
  productsOf,
  vocSpikeKey,
  type VocCategoryRow,
  type VocCorrectionBody,
  type VocCorrectionView,
  type VocMarketRef,
  type VocShopRef,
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
  type VocTeam,
  type VocTopRate,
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
import { SHIPPED_GROUPS } from "@/server/orders/status";
import { buildSkuIndex, effectiveLabels, listingKey, normalizeCorrection, perThousand, productsOfItems, weekIndex, weeksSpan, type AutoLabels, type CorrectionRow, type SkuIndex } from "./calc";
import { pickInsightSegments, vocInsights, type EvidenceSegment } from "./insights";
import { aovOf, loadImpactData, lostOf } from "./impact";
import { dedupe, groupsOfWeeks } from "./issues";
import { REPEAT_DAYS, repeatsOf, stageOf } from "./pages-calc";
import { buyerQuotes, pickRepresentative } from "./quotes";
import { plusDays, rangeGroups, resolveRange, weeksRange, type Span, type VocRange } from "./date-period";
import { judgeSpikes, rateOf, shippedPerWeek, structureRows, sumDays, weeklyRates, type CellSeries, type DayCounts } from "./rates";
import { categoryTeams, teamOf } from "./teams";
import { ISSUE_APPEAL_CODES, ISSUE_PAINS, ISSUE_RETURN_REASONS, type IssueFacets } from "@/contracts/issues";
import { VOC_CONCERNS, VOC_SCENES } from "@/contracts/voc-insights";
import { VOC_STAGE_NAME } from "@/contracts/voc-pages";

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
/** productIds：选中的任一产品就算，含 VOC_NO_PRODUCT 时连没认出产品的段一起算；空的等于不筛 */
export type VocFilter = { productIds?: string[]; categoryId?: string; market?: string };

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
  /** 这段问的是哪一单（店铺:平台订单号）：段内订单卡指的，或售中、售后段回查到的最近一单；没有为 null。同一组里同一单同一类只算一次 */
  orderKey: string | null;
  /** 这段转过人工 */
  handedOff: boolean;
  /** AI 提取的客户诉求（ISSUE_APPEALS 的代码）；旧版提取为空 */
  appeal?: string | null;
  /** 买家平台编号：挑代表性原话时按买家分散 */
  buyerKey?: string;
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

/** 产品清单、套装表、各店人工关联的卖家 SKU、店铺商品目录各查一次 */
async function loadSkuIndex(merchantId: string): Promise<SkuIndex> {
  const B = schema.productSkuBinding;
  const [products, bundles, bindings, listings] = await Promise.all([
    db()
      .select({ id: schema.product.id, code: schema.product.code, parentId: schema.product.parentId, kind: schema.product.kind, accessoryInBundle: schema.product.accessoryInBundle })
      .from(schema.product)
      .where(eq(schema.product.merchantId, merchantId)),
    db().select({ sku: schema.productBundle.sku, items: schema.productBundle.items }).from(schema.productBundle).where(eq(schema.productBundle.merchantId, merchantId)),
    db().select({ shopId: B.shopId, sku: B.sku, productId: B.productId }).from(B).where(eq(B.merchantId, merchantId)),
    db()
      .selectDistinct({ shopId: schema.productListing.shopId, ext: schema.productListing.externalProductId, productId: schema.productListing.productId })
      .from(schema.productListing)
      .where(and(eq(schema.productListing.merchantId, merchantId), sql`${schema.productListing.productId} is not null`)),
  ]);
  return buildSkuIndex({ products, bundles, bindings, listings });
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
      handedOff: G.handedOff,
      summary: G.issueSummary,
      categoryId: G.issueCategoryId,
      subcategoryId: G.issueSubcategoryId,
      appeal: G.issueAppeal,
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
    .where(and(inSpan, shopCond(C.shopId, scope), eq(C.buyerKind, "buyer"), eq(G.backfilled, false)))
    // 按开始先后：同一单重复问时算最早那段
    .orderBy(asc(G.startedAt), asc(G.id));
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
  const buyerOrders = new Map<string, Array<{ ext: string; at: Date; items: OrderItem[] }>>();
  for (const part of chunks(buyers)) {
    const orders = await db()
      .select({ shopId: O.shopId, buyer: O.buyerExternalId, ext: O.externalOrderId, at: O.platformCreatedAt, items: O.items })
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
      list.push({ ext: o.ext, at: o.at, items: o.items });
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
    const cardKeys = segCards.flatMap((c) => (c.type === "order_card" && c.orderId ? [`${r.shopId}:${c.orderId}`] : []));
    const wanted = cardKeys.map((k) => cardOrders.get(k) ?? null);
    let orderKey: string | null = cardKeys.find((k) => cardOrders.has(k)) ?? null;
    if (r.stage === "insale" || r.stage === "aftersale") {
      const since = r.startedAt.getTime() - VOC_ORDER_LOOKBACK_DAYS * DAY;
      const last = orders.filter((o) => o.at.getTime() <= r.startedAt.getTime() && o.at.getTime() >= since).at(-1);
      wanted.push(last?.items ?? null);
      orderKey ??= last ? `${r.shopId}:${last.ext}` : null;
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
    const row: CorrectionRow | null = c ? { categoryId: c.categoryId, subcategoryId: c.subcategoryId, productSet: c.productSet, productId: c.productId && (idx.root?.(c.productId) ?? c.productId), notBuyer: c.notBuyer } : null;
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
      orderKey,
      handedOff: r.handedOff,
      appeal: r.appeal,
      buyerKey: r.buyer,
    };
  });
  return { segs, unextractedDays };
}

/** 段是否计入：剔除的不算；筛选按改后标签 */
export function counted(s: Labeled, f: VocFilter): boolean {
  if (s.excluded) return false;
  if (f.market && s.market !== f.market) return false;
  if (f.categoryId && s.categoryId !== f.categoryId) return false;
  return inProducts(f.productIds, s.productId);
}

type Series = { weekly: number[]; byCategory: Map<string, number[]> };
export type Aggregate = {
  weeks: VocWeek[];
  total: number[];
  categories: Map<string, number[]>;
  products: Map<string | null, Series>;
  markets: Map<string, Series & { presale: number[]; ordered: number[]; eligible: number[]; converted: number[] }>;
  /** 转人工的段：键是突增键（类别:产品，全部产品写 *） */
  handoff: Map<string, number[]>;
  /** 同一单同一类在同一组里重复、没计数的段 */
  duplicates: number[];
};

/**
 * 按组累加（weeks 可以是完整周，也可以是自选日期按周一切开的组）：每个类别、产品（含产品 × 类别）、市场一条逐周序列。
 * 去重：同一组里同一单（orderKey）同一类问题只算第一段，没有订单的段各算各的
 */
export function aggregate(segs: Labeled[], weeks: VocWeek[], f: VocFilter): Aggregate {
  const zero = () => Array<number>(weeks.length).fill(0);
  const bump = (m: Map<string, number[]>, k: string, w: number) => {
    const xs = m.get(k) ?? zero();
    xs[w] += 1;
    m.set(k, xs);
  };
  const out: Aggregate = { weeks, total: zero(), categories: new Map(), products: new Map(), markets: new Map(), handoff: new Map(), duplicates: zero() };
  const seen = new Set<string>();
  for (const s of segs) {
    if (!counted(s, f)) continue;
    const w = weekIndex(s.day, weeks);
    if (w < 0) continue;
    if (s.orderKey) {
      const key = `${w}:${s.categoryId}:${s.orderKey}`;
      if (seen.has(key)) {
        out.duplicates[w] += 1;
        continue;
      }
      seen.add(key);
    }
    if (s.handedOff) {
      bump(out.handoff, vocSpikeKey(s.categoryId, null), w);
      if (s.productId) bump(out.handoff, vocSpikeKey(s.categoryId, s.productId), w);
    }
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

/**
 * 突增：判定那周是 weeks 的最后一周（都是完整周）。按全部产品（不受产品筛选）判，再按产品筛选留下：
 * 选了产品时留这些产品的和整列偏高的，只看未识别产品时只留整列偏高的
 */
export function spikes(agg: Aggregate, shipped: Shipped, products: VocProductRef[], team: (categoryId: string) => VocTeam, productIds?: string[]): VocSpike[] {
  const weeks = agg.weeks;
  const zero = () => Array<number>(weeks.length).fill(0);
  const categories = new Map<string, CellSeries>();
  const cells = new Map<string, Map<string, CellSeries>>();
  for (const [categoryId, counts] of agg.categories) {
    categories.set(categoryId, { counts, rates: weeklyRates(counts, weeks, shipped.all), handoff: agg.handoff.get(vocSpikeKey(categoryId, null)) ?? zero() });
    const byProduct = new Map<string, CellSeries>();
    // 有发货的产品即使这一类没有段也要有一条（问题率 0），同类目比较才不漏掉问题少的型号
    for (const p of products) {
      const counts = agg.products.get(p.id)?.byCategory.get(categoryId);
      if (!counts && !shipped.byProduct.has(p.id)) continue;
      const c = counts ?? zero();
      byProduct.set(p.id, { counts: c, rates: weeklyRates(c, weeks, shipped.byProduct.get(p.id)), handoff: agg.handoff.get(vocSpikeKey(categoryId, p.id)) ?? zero() });
    }
    cells.set(categoryId, byProduct);
  }
  const list = judgeSpikes({ weeks, categories, cells, productCategory: new Map(products.map((p) => [p.id, p.category])), team });
  if (!productIds?.length) return list;
  return list.filter((s) => (s.productId === null ? s.spread?.column : productIds.includes(s.productId)));
}

/** byProduct：各产品每天的发货订单（一单含几个产品各算一次）；all：范围内全部发货订单；mapped：其中对得上产品清单的；
 *  approx：其中缺发货时间、按下单日兜底的；orders：对得上产品清单的每一单，算几个产品合起来的发货用 */
export type Shipped = { byProduct: Map<string, DayCounts>; all: DayCounts; mapped: DayCounts; approx: DayCounts; orders: Array<{ day: string; products: string[] }> };

/** 含任一所选产品的发货订单（逐天）：同一单含其中几个产品也只算一单，所以不等于各产品相加 */
export function shippedOfProducts(shipped: Pick<Shipped, "orders">, productIds: string[]): DayCounts {
  const out: DayCounts = new Map();
  for (const o of shipped.orders) if (o.products.some((p) => productIds.includes(p))) out.set(o.day, (out.get(o.day) ?? 0) + 1);
  return out;
}

/**
 * span 往前多取 3 周（问题率分母是近 4 周），按天数发货订单（商户时区）。
 * 有发货时间（shipped_at）的按发货那天计，不看现在的状态；没有的（回填前同步的、平台没给的）退回旧口径：
 * 状态到过发货（已发货、已签收、已完成、退货中）的按下单那天计，并记进 approx。
 */
export async function shippedDaily(scope: VocScope, span: Span, idx: SkuIndex, market?: string): Promise<Shipped> {
  const from = new Date(span.start.getTime() - (VOC_RATE_WINDOW - 1) * 7 * DAY);
  const at = sql`coalesce(${O.shippedAt}, ${O.platformCreatedAt})`;
  const found = await db()
    .select({ shopId: O.shopId, items: O.items, approx: sql<boolean>`${O.shippedAt} is null`, day: sql<string>`to_char(${at} at time zone ${scope.tz}, 'YYYY-MM-DD')` })
    .from(O)
    .innerJoin(S, eq(S.id, O.shopId))
    .where(
      and(
        eq(O.merchantId, scope.merchantId),
        shopCond(O.shopId, scope),
        market ? eq(S.market, market) : undefined,
        or(
          and(gte(O.shippedAt, from), lt(O.shippedAt, span.end)),
          and(isNull(O.shippedAt), inArray(O.statusGroup, [...SHIPPED_GROUPS]), gte(O.platformCreatedAt, from), lt(O.platformCreatedAt, span.end)),
        ),
      ),
    );
  const out: Shipped = { byProduct: new Map(), all: new Map(), mapped: new Map(), approx: new Map(), orders: [] };
  const bump = (m: DayCounts, day: string) => m.set(day, (m.get(day) ?? 0) + 1);
  for (const o of found) {
    bump(out.all, o.day);
    if (o.approx) bump(out.approx, o.day);
    const ps = productsOfItems(o.items, o.shopId, idx);
    if (ps.length) {
      bump(out.mapped, o.day);
      out.orders.push({ day: o.day, products: ps });
    }
    for (const p of ps) {
      const m = out.byProduct.get(p) ?? new Map<string, number>();
      bump(m, o.day);
      out.byProduct.set(p, m);
    }
  }
  return out;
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

/** 全部产品（规格不单列），按产品库里的先后 */
export async function productRefs(merchantId: string): Promise<VocProductRef[]> {
  return db()
    .select({ id: schema.product.id, name: schema.product.name, code: schema.product.code, category: schema.product.category, series: schema.product.series, kind: schema.product.kind })
    .from(schema.product)
    .where(and(eq(schema.product.merchantId, merchantId), isNull(schema.product.parentId)))
    .orderBy(asc(schema.product.sort), asc(schema.product.name), asc(schema.product.code));
}

export async function marketRefs(scope: VocScope): Promise<VocMarketRef[]> {
  const found = await db()
    .selectDistinct({ code: S.market })
    .from(S)
    .where(and(eq(S.merchantId, scope.merchantId), shopCond(S.id, scope)))
    .orderBy(asc(S.market));
  return found.map((m) => ({ code: m.code, label: marketLabel(m.code) }));
}

/** 店铺筛选的选项：查看人负责的全部店铺（不随当前选中的那家收窄），按市场、名字排 */
export async function shopRefs(scope: VocScope): Promise<VocShopRef[]> {
  return db()
    .select({ id: S.id, name: S.name, market: S.market, platform: S.platform })
    .from(S)
    .where(and(eq(S.merchantId, scope.merchantId), shopCond(S.id, scope)))
    .orderBy(asc(S.market), asc(S.name));
}

export type PeriodInput = {
  range: VocRange;
  segs: Labeled[];
  f: VocFilter;
  /** 有效订单（按产品表的每千单用） */
  orders: Map<string, number>;
  shipped: Shipped;
  products: VocProductRef[];
  categories: Array<{ id: string; builtin: boolean }>;
  team: (categoryId: string) => VocTeam;
};

/**
 * 本期、上期（紧挨着、天数相同）的汇总，判突增的完整周，问题率、问题结构与问题率前几位；分享汇总与统计页共用。
 * 问题结构与问题率前几位的「前 4 周」是本期开始前的 4 个整周（各 7 天）
 */
export function periodRows(input: PeriodInput) {
  const { range: r, segs, f, shipped } = input;
  const { groups, cur } = rangeGroups(r);
  const agg = aggregate(segs, groups, f);
  const base = rows(agg, cur, r.weeks.length, input.orders, 0);
  const baseWeeks = weeksBefore(r.from, VOC_SPIKE.baseline);
  const before = aggregate(segs, baseWeeks, f);
  const other = new Set(input.categories.filter((c) => c.builtin).map((c) => c.id));

  const products = base.products.map((p): VocProductRow => {
    if (!p.productId) return p;
    const m = shipped.byProduct.get(p.productId);
    const perWeek = shippedPerWeek(m, r.from, r.to);
    return { ...p, shippedAvg: perWeek === null ? null : Math.round(perWeek * 10) / 10, rates: Object.fromEntries(Object.entries(p.byCategory).map(([c, n]) => [c, rateOf(n, r.from, r.to, m)])) };
  });

  const baseFrom = baseWeeks[0].start;
  const baseTo = plusDays(r.from, -1);
  const topRates: VocTopRate[] = products
    .flatMap((p) =>
      p.productId === null
        ? []
        : Object.entries(p.byCategory).flatMap(([categoryId, count]) => {
            const m = shipped.byProduct.get(p.productId!);
            const rate = other.has(categoryId) ? null : rateOf(count, r.from, r.to, m);
            if (rate === null || count === 0) return [];
            const prev = before.products.get(p.productId)?.byCategory.get(categoryId)?.reduce((a, b) => a + b, 0) ?? 0;
            const baseRate = rateOf(prev, baseFrom, baseTo, m);
            return [{ productId: p.productId!, categoryId, rate, base: baseRate, ratio: baseRate ? Math.round((rate / baseRate) * 10) / 10 : null, count }];
          }),
    )
    .sort((a, b) => b.rate - a.rate || b.count - a.count)
    .slice(0, VOC_TOP_RATES);

  const structure = structureRows(
    new Map(base.categories.map((c) => [c.categoryId, c.total])),
    baseWeeks.map((_, k) => new Map([...before.categories].map(([c, xs]) => [c, xs[k]]))),
  );
  const last4 = plusDays(r.to, -(VOC_RATE_WINDOW * 7 - 1));
  const spikeAgg = aggregate(segs, r.spikeWeeks, { market: f.market });
  return {
    ...base,
    products,
    duplicates: agg.duplicates.slice(cur).reduce((a, b) => a + b, 0),
    spikes: r.spikeWeeks.length ? spikes(spikeAgg, shipped, input.products, input.team, f.productIds) : [],
    topRates,
    structure,
    coverage: { shipped: sumDays(shipped.all, last4, r.to), mapped: sumDays(shipped.mapped, last4, r.to), approx: sumDays(shipped.approx, last4, r.to) },
  };
}

/** 这一周（判定那周的周一）已生成的突增专题：突增键 → 专题编号 */
export async function reportIdsOf(merchantId: string, week: string | undefined): Promise<Map<string, string>> {
  if (!week) return new Map();
  const R = schema.vocSpikeReport;
  const rows = await db().select({ id: R.id, key: R.spikeKey }).from(R).where(and(eq(R.merchantId, merchantId), eq(R.week, week)));
  return new Map(rows.map((r) => [r.key, r.id]));
}

/**
 * 最后一个完整周的突增（不筛产品、市场），连同算它用的段、聚合与发货：突增专题、今日看板、侧栏角标、每周推送共用。
 * weeks 是判突增的整周，最后一项是判定那周
 */
export async function currentSpikes(scope: VocScope, now = new Date()) {
  const range = weeksRange(scope.tz, 1, now);
  const span = loadSpan(range, scope.tz);
  const [{ segs }, idx, categories, products, teams] = await Promise.all([
    loadSegments(scope, span, undefined, now),
    skuIndex(scope.merchantId),
    categoriesOf(scope.merchantId),
    productRefs(scope.merchantId),
    categoryTeams(scope.merchantId),
  ]);
  const shipped = await shippedDaily(scope, span, idx);
  const team = teamOf(categories, teams);
  const agg = aggregate(segs, range.spikeWeeks, {});
  return { range, weeks: range.spikeWeeks, segs, agg, shipped, products, categories, team, spikes: spikes(agg, shipped, products, team) };
}

/** from 之前紧挨着的 n 个整周（每组 7 天，带最后一天） */
export function weeksBefore(from: string, n: number): VocWeek[] {
  return Array.from({ length: n }, (_, i) => {
    const start = plusDays(from, -7 * (n - i));
    return { start, label: start.slice(5), end: plusDays(start, 6) };
  });
}

/** 统计页、分享汇总要加载的段与发货订单的时段：时段说明里的本期、上期、判突增的周，再加本期开始前 4 周 */
export function loadSpan(r: VocRange, tz: string): Span {
  const before = weeksSpan(weeksBefore(r.from, VOC_SPIKE.baseline), tz);
  return { start: before.start < r.load.start ? before.start : r.load.start, end: r.load.end };
}

/** 统计页：最近 n 个完整周，或自选起止日；为了算上期与突增，多取前面的日子 */
/** 查询里的 shopId 要在查看人负责的店铺里（否则 422）；给了就把范围收窄到这一家，分母也跟着换成这家店的发货 */
export function scopeFor(ctx: MemberContext, shopId: string | undefined): VocScope {
  const base = vocScope(ctx);
  if (!shopId) return base;
  if (base.shopIds !== null && !base.shopIds.includes(shopId)) throw validation("这家店不在你负责的范围里。", { shopId: "不在范围里" });
  return { ...base, shopIds: [shopId] };
}

export async function vocOverview(ctx: MemberContext, q: VocQuery): Promise<VocOverview> {
  const scope = scopeFor(ctx, q.shopId);
  const now = new Date();
  const range = resolveRange(scope.tz, q, now);
  const weeks = range.weeks;
  const f: VocFilter = { productIds: productsOf(q), market: q.market, categoryId: q.categoryId };
  const span = loadSpan(range, scope.tz);
  const [{ segs: all, unextractedDays }, idx, categories, products, markets, teams, shops] = await Promise.all([
    loadSegments(scope, span, undefined, now),
    skuIndex(scope.merchantId),
    categoriesOf(scope.merchantId),
    productRefs(scope.merchantId),
    marketRefs(scope),
    categoryTeams(scope.merchantId),
    shopRefs(vocScope(ctx)),
  ]);
  const [orders, shipped, reports] = await Promise.all([ordersByProduct(scope, range.span, idx, q.market), shippedDaily(scope, span, idx, q.market), reportIdsOf(scope.merchantId, range.spikeWeeks.at(-1)?.start)]);
  const team = teamOf(categories, teams);
  const segs = q.team ? all.filter((s) => team(s.categoryId) === q.team) : all;
  const r = periodRows({ range, segs, f, orders, shipped, products, categories, team });
  const inCurrent = segs.filter((s) => weekIndex(s.day, weeks) >= 0 && (!q.market || s.market === q.market));
  const { current: kept, previous } = periodSegments(range, segs, f);
  const unmatchedReasons: VocUnmatchedReasons = { unlinked: 0, noOrder: 0, insufficient: 0, manual: 0 };
  for (const s of kept) if (s.unmatched) unmatchedReasons[s.unmatched] += 1;
  return {
    ...(q.insights === "1" ? { insights: await insightsWithLost(scope, kept, previous, products, range.span, now) } : {}),
    generatedAt: now.toISOString(),
    scopeLabel: scopeLabel(scope),
    weeks,
    filters: { products, markets, categories: categories.map((c) => ({ id: c.id, name: c.name, builtin: c.builtin, team: team(c.id) })), shops },
    totals: {
      segments: r.total,
      prevSegments: r.prevTotal,
      unextracted: unextractedDays.filter((d) => weekIndex(d, weeks) >= 0).length,
      corrected: inCurrent.filter((s) => s.correction && (counted(s, f) || counted({ ...s, ...s.auto, excluded: false }, f))).length,
      excluded: inCurrent.filter((s) => s.excluded && counted({ ...s, ...s.auto, excluded: false }, f)).length,
      unmatchedProduct: kept.filter((s) => s.productId === null).length,
      unmatchedReasons,
      duplicates: r.duplicates,
    },
    categories: r.categories,
    products: r.products,
    markets: r.markets,
    spikes: r.spikes.map((s) => ({ ...s, reportId: reports.get(s.key) ?? null })),
    spikeWeekIndex: weeks.findIndex((w) => w.start === range.spikeWeeks.at(-1)?.start),
    spikeWeek: range.spikeWeeks.at(-1)?.start ?? null,
    topRates: r.topRates,
    structure: r.structure,
    coverage: r.coverage,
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
  const f: VocFilter = { productIds: productsOf(q), market: q.market };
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

/** 场景与顾虑，下单少的顾虑补「少成交」估算（时段内平均每单成交额 × 少下的单数） */
async function insightsWithLost(scope: VocScope, kept: Labeled[], previous: Labeled[], products: VocProductRef[], span: Span, now: Date) {
  const [ins, aov] = await Promise.all([vocInsights(scope, kept, previous, products, now), aovOf(scope, span)]);
  for (const r of ins.concerns.rows) r.lost = lostOf(r, ins.concerns.avg, aov);
  return ins;
}

/**
 * 原文追溯（voc2 §7.3）：按改后标签筛。列表分三份，按这个顺序排：
 * 计入统计的段（counted，等于被点的那个数）→ 同一组里同一订单同一类重复问、没计数的段（flag = duplicate）→
 * 纠错后已改到别处、仍列在原标签这里方便撤销的段（flag = moved）。
 * 去重同 issues.ts dedupe（本期按周分组，不看筛选）；场景、顾虑、产品类目与功能、需求、竞品这几种下钻的数字本来就不去重，列表也不去重、不列改走的段。
 * 计入的段默认按代表性排（不同买家 > 不同平台 > 不同市场 > 新的在前），sort = time 按时间倒序；每段带一句买家原话
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 行键 → 原话列表的筛选（和 issues.ts defOf 的键一一对应）；格式不对为 null */
export function keyFilters(key: string): Partial<VocSegmentQuery> | null {
  const [kind, a, b, ...rest] = key.split(":");
  const id = (v: string | undefined): v is string => Boolean(v && UUID_RE.test(v));
  if (rest.length) return null;
  switch (kind) {
    case "cat":
      return id(a) && b === undefined ? { categoryId: a } : null;
    case "sub":
      if (b === "none") return id(a) ? { categoryId: a, subcategoryId: "none" } : null;
      return id(a) && b === undefined ? { subcategoryId: a } : null;
    case "cell":
      return id(a) && (b === VOC_NO_PRODUCT || id(b)) ? { categoryId: a, productId: b } : null;
    case "mcell":
      return id(a) && /^[A-Z]{2}$/.test(b ?? "") ? { categoryId: a, market: b } : null;
    case "product":
      return (a === VOC_NO_PRODUCT || id(a)) && b === undefined ? { productId: a } : null;
    case "appeal":
      return ISSUE_APPEAL_CODES.some((c) => c === a) && b === undefined ? { appeal: a as VocSegmentQuery["appeal"] } : null;
    case "market":
      return /^[A-Z]{2}$/.test(a ?? "") && b === undefined ? { market: a } : null;
    case "shop":
      return id(a) && b === undefined ? { shopId: a } : null;
    case "need":
      return id(a) && b === undefined ? { needId: a } : null;
    case "feature":
      return id(a) && (b === VOC_NO_PRODUCT || id(b)) ? { featureId: a, productId: b } : null;
    case "scene":
      return a in VOC_SCENES && b === undefined ? { scene: a as VocSegmentQuery["scene"] } : null;
    case "concern":
      return a in VOC_CONCERNS && b === undefined ? { concern: a as VocSegmentQuery["concern"] } : null;
    case "rival":
      return id(a) && b === undefined ? { competitorId: a } : null;
    case "once":
    case "repeat":
      return id(a) && b === undefined ? { categoryId: a } : null;
    case "stage":
      return a in VOC_STAGE_NAME && b === undefined ? {} : null;
    case "pain":
      return ISSUE_PAINS.some((x) => x.code === a) && b === undefined ? {} : null;
    case "reason":
      return ISSUE_RETURN_REASONS.some((x) => x.code === a) && b === undefined ? {} : null;
    default:
      return null;
  }
}

/** 这一段里和键对应的那句原话：pain:<痛点>、reason:<退换原因>；没有时为 undefined */
function detailQuote(key: string | undefined, fx: IssueFacets | undefined): string | undefined {
  const [kind, a] = (key ?? "").split(":");
  if (kind === "pain") return fx?.pains?.find((p) => p.code === a)?.quote;
  if (kind === "reason" && fx?.returnReason?.code === a) return fx.returnReason.quote;
  return undefined;
}

/** stage:<环节>、repeat:<类别>、pain:<痛点>、reason:<退换原因> 这几种键换不成筛选项，要按段的发货时间、同一买家的先后、抽取结果另判；别的键为 null */
async function keyTest(scope: VocScope, key: string | undefined, span: Span, segs: Labeled[], facets: Map<string, IssueFacets> | null): Promise<((s: Labeled) => boolean) | null> {
  const [kind, a] = (key ?? "").split(":");
  if (kind === "stage") {
    const { orders } = await loadImpactData(scope.merchantId, segs.flatMap((s) => (s.orderKey ? [s.orderKey] : [])), await skuIndex(scope.merchantId));
    return (s) => stageOf(s, (s.orderKey && orders.get(s.orderKey)?.shippedAt) || null) === a;
  }
  if (kind === "repeat") {
    const before = await loadSegments(scope, { start: new Date(span.start.getTime() - REPEAT_DAYS * DAY), end: span.start });
    const { back } = repeatsOf([...before.segs, ...segs].filter((s) => !s.excluded));
    return (s) => back.has(s.id);
  }
  if (kind === "pain") return (s) => detailQuote(key, facets?.get(s.id)) !== undefined;
  // 和售后页「退换怎么留住」同一批会话：不是下单前问的，而且要退款或换货
  if (kind === "reason") return (s) => s.stage !== "presale" && (s.appeal === "refund" || s.appeal === "exchange") && detailQuote(key, facets?.get(s.id)) !== undefined;
  return null;
}

export async function vocSegments(ctx: MemberContext, q0: VocSegmentQuery): Promise<VocSegmentList> {
  const byKey = q0.key === undefined ? {} : keyFilters(q0.key);
  if (!byKey) throw validation("这一行的键无效。", { key: "格式不对" });
  const q: VocSegmentQuery = { ...q0, ...byKey };
  const scope = scopeFor(ctx, q.shopId);
  const range = resolveRange(scope.tz, q);
  const weeks = range.weeks;
  const { segs } = await loadSegments(scope, range.span);
  const f: VocFilter = { productIds: productsOf(q), categoryId: q.categoryId, market: q.market };
  const insight = q.scene !== undefined || q.concern !== undefined || q.productCategory !== undefined;
  const facet = q.needId !== undefined || q.featureId !== undefined || q.competitorId !== undefined || q.attitude !== undefined;
  const byDetail = /^(pain|reason):/.test(q0.key ?? "");
  const raw = insight || facet || /^(repeat|pain):/.test(q0.key ?? "");
  const [teams, categories, facets] = await Promise.all([
    q.team ? categoryTeams(scope.merchantId) : null,
    q.team ? categoriesOf(scope.merchantId) : null,
    facet || byDetail ? segmentFacets(segs.map((s) => s.id)) : null,
  ]);
  const own = await keyTest(scope, q0.key, range.span, segs, facets);
  const team = teams && categories ? teamOf(categories, teams) : null;
  const facetOk = (id: string) => {
    if (!facets) return true;
    const fx = facets.get(id);
    if (!fx) return false;
    if (q.needId && !fx.needs.some((n) => n.id === q.needId)) return false;
    if (q.competitorId && !fx.competitors.some((c) => c.id === q.competitorId)) return false;
    if (q.featureId || q.attitude) return fx.features.some((x) => (!q.featureId || x.id === q.featureId) && (!q.attitude || x.attitude === q.attitude));
    return true;
  };
  const matches = (s: Labeled) =>
    counted(s, f) &&
    (!own || own(s)) &&
    (!team || team(s.categoryId) === q.team) &&
    (!q.appeal || s.appeal === q.appeal) &&
    (q.subcategoryId === undefined || (q.subcategoryId === "none" ? s.subcategoryId === null : s.subcategoryId === q.subcategoryId)) &&
    facetOk(s.id);
  const inWeek = (s: Labeled) => q.week === undefined || weekIndex(s.day, weeks) === q.week;
  const dup = new Set(raw ? [] : dedupe(segs, groupsOfWeeks(weeks)).filter((x) => x.dup).map((x) => x.s.id));
  const hits = segs.filter((s) => inWeek(s) && matches(s));
  let main: EvidenceSegment[] = hits.filter((s) => !dup.has(s.id));
  if (insight) main = await pickInsightSegments(scope, main, q.productCategory === undefined ? [] : await productRefs(scope.merchantId), q);
  const dups = hits.filter((s) => dup.has(s.id)).map((s) => ({ ...s, flag: "duplicate" as const }));
  const moved = raw ? [] : segs.filter((s) => inWeek(s) && s.correction !== null && !matches(s) && matches({ ...s, ...s.auto, excluded: false })).map((s) => ({ ...s, flag: "moved" as const }));
  const newest = (a: Labeled, b: Labeled) => b.startedAt.getTime() - a.startedAt.getTime() || a.id.localeCompare(b.id);
  main = q.sort === "time" ? [...main].sort(newest) : pickRepresentative(main, main.length);
  const list: Array<EvidenceSegment & { flag?: "duplicate" | "moved" }> = [...main, ...dups.sort(newest), ...moved.sort(newest)];
  const start = q.cursor ?? 0;
  const page = list.slice(start, start + VOC_SEGMENT_PAGE);
  // 每段一句买家原话：需求、竞品、痛点、退换原因下钻优先用抽取出的那句
  const preferred = new Map<string, string>();
  for (const s of page) {
    const fx = facets?.get(s.id);
    const q2 = detailQuote(q0.key, fx) ?? fx?.needs.find((n) => n.id === q.needId)?.quote ?? fx?.competitors.find((c) => c.id === q.competitorId)?.quote;
    if (q2) preferred.set(s.id, q2);
    else if (s.buyerQuote?.text) preferred.set(s.id, s.buyerQuote.text);
  }
  const quotes = await buyerQuotes(scope, page, preferred);
  return {
    items: page.map((s) => {
      const bq = quotes.get(s.id);
      const item = toItem(bq ? { ...s, buyerQuote: { text: bq.text, translation: bq.translation ?? s.buyerQuote?.translation ?? null, messageId: bq.messageId } } : s);
      return s.flag ? { ...item, flag: s.flag } : item;
    }),
    nextCursor: start + page.length < list.length ? start + page.length : null,
    total: list.length,
    counted: main.length,
    duplicates: dups.length,
    moved: moved.length,
  };
}

/** 段上的功能、需求、竞品抽取结果（旧版提取为 null，不在 map 里） */
async function segmentFacets(ids: string[]): Promise<Map<string, IssueFacets>> {
  const out = new Map<string, IssueFacets>();
  for (const part of chunks(ids)) {
    const rows = await db().select({ id: G.id, facets: G.issueFacets }).from(G).where(inArray(G.id, part));
    for (const r of rows) if (r.facets) out.set(r.id, r.facets);
  }
  return out;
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

/** 一段的标签与消息；quote 是列表里那句原话的消息编号，给了就标它，否则按 buyerQuotes 的规则挑一条标 quoted */
export async function vocSegment(ctx: MemberContext, id: string, quote?: string): Promise<VocSegmentDetail> {
  const scope = vocScope(ctx);
  const s = await labeledOne(scope, id);
  const msgs = await db()
    .select({ id: M.id, role: M.senderRole, type: M.type, text: M.text, translation: M.translation, at: M.sentAt })
    .from(M)
    .where(and(eq(M.conversationId, s.conversationId), eq(M.segmentId, s.id), inArray(M.senderRole, ["buyer", "agent", "ai", "platform_human"])))
    .orderBy(desc(M.sentAt), desc(M.createdAt))
    .limit(VOC_MESSAGE_LIMIT);
  const quoted = quote && msgs.some((m) => m.id === quote) ? quote : (await buyerQuotes(scope, [s])).get(s.id)?.messageId;
  const messages: VocMessage[] = msgs.reverse().map((m) => ({ id: m.id, role: m.role as VocMessage["role"], type: m.type, text: m.text, translation: m.translation, at: m.at.toISOString(), ...(m.id === quoted && { quoted: true }) }));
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
