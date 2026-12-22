// 买家之声里靠 AI 抽取的几块（FLOW-VOC、REQ-OPS-002，API-VOC-020）：产品页的功能口碑、买家要的功能、竞品，售后页的客户诉求与二级拆分，
// 以及月报里依赖它们的部分。段、范围、纠错合并沿用买家之声的 loadSegments（同一套店铺范围与口径），这里只多读段上的抽取结果。
import { eq, inArray } from "drizzle-orm";
import { VOC_FACET_BASELINE_WEEKS, type VocFacets, type VocMonthlyFacets, type VocSubBreakdown } from "@/contracts/voc-facets";
import { VOC_REPORT_FACETS, productsOf, vocDays, type VocFeatureGroup, type VocQuery, type VocRival, type VocShareView, type VocSubcategoryQuery, type VocWant } from "@/contracts/voc";
import { ISSUE_DETAILS_SINCE, ISSUE_FACETS_SINCE, type IssueFacets } from "@/contracts/issues";
import type { MemberContext } from "@/server/auth/context";
import { db, schema } from "@/server/db/client";
import { validation } from "@/server/http/problem";
import { counted, loadSegments, productRefs, scopeFor, vocScope, type Labeled, type VocFilter, type VocScope } from "@/server/voc/service";
import { daySpan, monthFirst, monthLast, plusDays, prevMonthOf, resolveRange } from "@/server/voc/date-period";
import { featuresOf, productCategories, subcategoriesOf } from "./catalog";
import { appealRows, competitorRows, featureRows, needRows, subBreakdown, type Catalog, type FacetSeg } from "./facets-calc";

const G = schema.segment;
const CHUNK = 1000;

export type Periods = { cur: { from: string; to: string }; prev: { from: string; to: string }; base: { from: string; to: string } };

/** 按日期把计入的段分到本期、上期、前几周基线三份，并补上段上的抽取结果；loaded 是调用方已加载、覆盖这几段日期的段，给了就不再加载 */
export async function facetSegments(scope: VocScope, p: Periods, f: VocFilter, loaded?: Labeled[]) {
  const first = [p.prev.from, p.base.from].sort()[0];
  const segs = loaded ?? (await loadSegments(scope, daySpan(first, p.cur.to, scope.tz))).segs;
  const kept = segs.filter((s) => counted(s, f));
  const extra = new Map<string, { appeal: string | null; facets: IssueFacets | null; version: number | null }>();
  for (let i = 0; i < kept.length; i += CHUNK) {
    const ids = kept.slice(i, i + CHUNK).map((s) => s.id);
    const rows = await db().select({ id: G.id, appeal: G.issueAppeal, facets: G.issueFacets, version: G.issueExtractVersion }).from(G).where(inArray(G.id, ids));
    for (const r of rows) extra.set(r.id, r);
  }
  const toSeg = (s: Labeled): FacetSeg & { legacy: boolean; detailed: boolean } => {
    const e = extra.get(s.id);
    const legacy = !e?.version || e.version < ISSUE_FACETS_SINCE;
    return { id: s.id, day: s.day, productId: s.productId, categoryId: s.categoryId, subcategoryId: s.subcategoryId, platform: s.platform, market: s.market, appeal: e?.appeal ?? null, facets: e?.facets ?? null, legacy, detailed: (e?.version ?? 0) >= ISSUE_DETAILS_SINCE };
  };
  const within = (r: { from: string; to: string }) => kept.filter((s) => s.day >= r.from && s.day <= r.to).map(toSeg);
  return { cur: within(p.cur), prev: within(p.prev), base: within(p.base) };
}

export async function catalog(merchantId: string, scope: VocScope): Promise<Catalog & { productCategories: string[] }> {
  const [features, subcategories, products, cats, needs, competitors] = await Promise.all([
    featuresOf(merchantId),
    subcategoriesOf(merchantId),
    productRefs(scope.merchantId),
    productCategories(merchantId),
    db().select({ id: schema.vocNeed.id, name: schema.vocNeed.name }).from(schema.vocNeed).where(eq(schema.vocNeed.merchantId, merchantId)),
    db().select({ id: schema.vocCompetitor.id, name: schema.vocCompetitor.name }).from(schema.vocCompetitor).where(eq(schema.vocCompetitor.merchantId, merchantId)),
  ]);
  return {
    features,
    subcategories,
    needs: new Map(needs.map((n) => [n.id, n.name])),
    competitors: new Map(competitors.map((c) => [c.id, c.name])),
    productCategory: new Map(products.map((p) => [p.id, p.category?.trim() || null])),
    productCategories: cats,
  };
}

/** 本期、上期同 API-VOC-001；二级与诉求的基线是本期开始前的 VOC_FACET_BASELINE_WEEKS 个整周 */
export async function vocFacets(ctx: MemberContext, q: VocQuery, now = new Date()): Promise<VocFacets> {
  const scope = scopeFor(ctx, q.shopId);
  const range = resolveRange(scope.tz, q, now);
  const baseDays = VOC_FACET_BASELINE_WEEKS * 7;
  const p: Periods = { cur: { from: range.from, to: range.to }, prev: { from: range.prev.from, to: range.prev.to }, base: { from: plusDays(range.from, -baseDays), to: plusDays(range.from, -1) } };
  const f: VocFilter = { productIds: productsOf(q), market: q.market, categoryId: q.categoryId };
  const [segs, cat] = await Promise.all([facetSegments(scope, p, f), catalog(ctx.merchant.id, scope)]);
  const weeks = range.days / 7;
  const fresh = (xs: Array<FacetSeg & { legacy: boolean }>) => xs.filter((s) => !s.legacy);
  const features = featureRows(segs.cur, segs.prev, cat, weeks);
  const categoryIds = [...new Set([...segs.cur, ...segs.base].map((s) => s.categoryId))];
  return {
    generatedAt: now.toISOString(),
    weeks,
    legacy: segs.cur.filter((s) => s.legacy).length,
    segments: segs.cur.length,
    features: features.products,
    featureMentions: features.mentions,
    needs: needRows(segs.cur, segs.prev, cat, weeks),
    needSegments: segs.cur.filter((s) => s.facets?.needs.some((n) => cat.needs.has(n.id))).length,
    competitors: competitorRows(segs.cur, segs.prev, cat),
    competitorSegments: segs.cur.filter((s) => s.facets?.competitors.some((c) => cat.competitors.has(c.id))).length,
    appeals: appealRows(fresh(segs.cur), fresh(segs.base), weeks, VOC_FACET_BASELINE_WEEKS),
    subcategories: categoryIds.map((id) => subBreakdown(id, segs.cur, segs.base, cat.subcategories, weeks, VOC_FACET_BASELINE_WEEKS)),
    catalog: { productCategories: cat.productCategories, features: cat.features, subcategories: cat.subcategories },
    canManage: ctx.can("reception.manage"),
  };
}

/**
 * 汇总分享里依赖 AI 抽取的部分：本期段数最多的 limit 个买家想要的功能与竞品，对上期。只有名称与数字，不带原话；
 * range 与筛选同汇总分享（resolveRange 的本期、上期），scope 是分享人的店铺范围；segs 是汇总分享已加载的段（覆盖本期与上期）
 */
export async function vocShareFacets(
  scope: VocScope,
  range: { from: string; to: string; days: number; prev: { from: string; to: string } },
  f: VocFilter,
  limit: number,
  segs: Labeled[],
): Promise<Required<Pick<VocShareView, "wants" | "rivals">>> {
  const cur = { from: range.from, to: range.to };
  const prev = { from: range.prev.from, to: range.prev.to };
  const [split, cat] = await Promise.all([facetSegments(scope, { cur, prev, base: prev }, f, segs), catalog(scope.merchantId, scope)]);
  const weeks = range.days / 7;
  return {
    wants: needRows(split.cur, split.prev, cat, weeks)
      .sort((a, b) => b.now - a.now || a.name.localeCompare(b.name))
      .slice(0, limit)
      .map((n) => ({ name: n.name, now: n.now, prev: n.prev, cannot: n.verdict === "cannot" })),
    rivals: competitorRows(split.cur, split.prev, cat)
      .slice(0, limit)
      .map((c) => ({ name: c.name, now: c.now, prev: c.prev, aspects: c.aspects })),
  };
}

/** 没有段的时段：跟踪专题只看跟踪期合计、一格的二级拆分只比基线，不比上期 */
const NONE = { from: "9999-12-31", to: "0000-01-01" };

/**
 * 一格（产品 × 问题类别）的二级拆分（API-VOC-023）：突增详情「主要集中的二级」与格子抽屉用。时段与筛选同概览，week 给了只看统计时段里的那一组；
 * 产品按 query 的 productId（这一格的产品），基线是本期开始前 VOC_FACET_BASELINE_WEEKS 个整周
 */
export async function vocCellSubcategories(ctx: MemberContext, q: VocSubcategoryQuery, now = new Date()): Promise<VocSubBreakdown> {
  const scope = vocScope(ctx);
  const range = resolveRange(scope.tz, q, now);
  const group = q.week === undefined ? undefined : range.weeks[q.week];
  if (q.week !== undefined && !group) throw validation("统计时段里没有这一组，请刷新后再试。", { week: "超出统计时段" });
  const cur = group ? { from: group.start, to: group.end ?? plusDays(group.start, 6) } : { from: range.from, to: range.to };
  const base = { from: plusDays(cur.from, -VOC_FACET_BASELINE_WEEKS * 7), to: plusDays(cur.from, -1) };
  const f: VocFilter = { productIds: productsOf(q), market: q.market, categoryId: q.categoryId };
  const [segs, subs] = await Promise.all([facetSegments(scope, { cur, prev: NONE, base }, f), subcategoriesOf(scope.merchantId)]);
  return subBreakdown(q.categoryId, segs.cur, segs.base, subs, (vocDays(cur.from, cur.to) ?? 7) / 7, VOC_FACET_BASELINE_WEEKS);
}

/**
 * 跟踪专题里依赖 AI 抽取的几块：跟踪期（span，起止日都含）内合计的功能口碑（段数最多的几个产品、每个产品前几个功能）、买家想要的与竞品前几项，不比上期。
 * 和汇总分享（vocShareFacets）同一套段与清单；segs 是专题已加载、覆盖跟踪期的段，f 是专题的对象
 */
export async function vocTopicFacets(scope: VocScope, span: { from: string; to: string }, f: VocFilter, segs: Labeled[]): Promise<{ features: VocFeatureGroup[]; wants: VocWant[]; rivals: VocRival[] }> {
  const [split, cat, products] = await Promise.all([facetSegments(scope, { cur: span, prev: NONE, base: NONE }, f, segs), catalog(scope.merchantId, scope), productRefs(scope.merchantId)]);
  const productName = new Map(products.map((p) => [p.id, p.name]));
  const weeks = (vocDays(span.from, span.to) ?? 7) / 7;
  return {
    features: featureRows(split.cur, [], cat, weeks)
      .products.filter((p) => productName.has(p.productId))
      .slice(0, VOC_REPORT_FACETS.products)
      .map((p) => ({ product: productName.get(p.productId)!, rows: p.rows.filter((r) => r.total > 0).slice(0, VOC_REPORT_FACETS.features).map((r) => ({ name: r.name, ask: r.ask, praise: r.praise, complain: r.complain })) })),
    wants: needRows(split.cur, [], cat, weeks)
      .sort((a, b) => b.now - a.now || a.name.localeCompare(b.name))
      .slice(0, VOC_REPORT_FACETS.items)
      .map((n) => ({ name: n.name, now: n.now, cannot: n.verdict === "cannot" })),
    rivals: competitorRows(split.cur, [], cat)
      .slice(0, VOC_REPORT_FACETS.items)
      .map((c) => ({ name: c.name, now: c.now, aspects: c.aspects })),
  };
}

/**
 * 月报里依赖 AI 抽取的部分（给买家之声月报用）：month 对比上个月的功能口碑（每个产品前 limit 个功能）、买家要的功能、竞品。
 * 只有名称与数字，不带原话，可以直接放进分享出去的月报。scope 由调用方按分享人的店铺范围给；loaded 是调用方已加载、覆盖这两个月的段
 */
export async function vocMonthlyFacets(scope: VocScope, month: string, limit = 5, loaded?: Labeled[]): Promise<VocMonthlyFacets> {
  const prevMonth = prevMonthOf(month);
  const cur = { from: monthFirst(month), to: monthLast(month) };
  const prev = { from: monthFirst(prevMonth), to: monthLast(prevMonth) };
  const [segs, cat, products] = await Promise.all([facetSegments(scope, { cur, prev, base: prev }, {}, loaded), catalog(scope.merchantId, scope), productRefs(scope.merchantId)]);
  const weeks = (Number(cur.to.slice(8)) || 30) / 7;
  const productName = new Map(products.map((p) => [p.id, p.name]));
  const features = featureRows(segs.cur, segs.prev, cat, weeks).products;
  return {
    month,
    prevMonth,
    features: features
      .filter((p) => productName.has(p.productId))
      .map((p) => ({
        product: productName.get(p.productId)!,
        rows: p.rows.slice(0, limit).map((r) => ({ name: r.name, ask: r.ask, praise: r.praise, complain: r.complain, complainPrev: r.complainPrev, complainRising: r.complainRising })),
      })),
    needs: needRows(segs.cur, segs.prev, cat, weeks)
      .slice(0, 10)
      .map((n) => ({ name: n.name, verdict: n.verdict, now: n.now, prev: n.prev, rising: n.rising, products: n.productIds.map((id) => productName.get(id)).filter((x): x is string => !!x) })),
    competitors: competitorRows(segs.cur, segs.prev, cat)
      .slice(0, limit)
      .map((c) => ({ name: c.name, now: c.now, prev: c.prev, aspects: c.aspects, us: c.us, them: c.them, none: c.none })),
  };
}
