// 买家之声里靠 AI 抽取的几块（FLOW-VOC、REQ-OPS-002，API-VOC-020）：产品页的功能口碑、买家要的功能、竞品，售后页的客户诉求与二级拆分，
// 以及月报里依赖它们的部分。段、范围、纠错合并沿用买家之声的 loadSegments（同一套店铺范围与口径），这里只多读段上的抽取结果。
import { eq, inArray } from "drizzle-orm";
import { VOC_FACET_BASELINE_WEEKS, type VocFacets, type VocMonthlyFacets } from "@/contracts/voc-facets";
import type { VocQuery } from "@/contracts/voc";
import { ISSUE_EXTRACT_VERSION, type IssueFacets } from "@/contracts/issues";
import type { MemberContext } from "@/server/auth/context";
import { db, schema } from "@/server/db/client";
import { counted, loadSegments, productRefs, vocScope, type Labeled, type VocFilter, type VocScope } from "@/server/voc/service";
import { daySpan, plusDays, resolveRange } from "@/server/voc/date-period";
import { featuresOf, productCategories, subcategoriesOf } from "./catalog";
import { appealRows, competitorRows, featureRows, needRows, subBreakdown, type Catalog, type FacetSeg } from "./facets-calc";

const G = schema.segment;
const CHUNK = 1000;

type Periods = { cur: { from: string; to: string }; prev: { from: string; to: string }; base: { from: string; to: string } };

/** 按日期把计入的段分到本期、上期、前几周基线三份，并补上段上的抽取结果 */
async function facetSegments(scope: VocScope, p: Periods, f: VocFilter) {
  const first = [p.prev.from, p.base.from].sort()[0];
  const { segs } = await loadSegments(scope, daySpan(first, p.cur.to, scope.tz));
  const kept = segs.filter((s) => counted(s, f));
  const extra = new Map<string, { appeal: string | null; facets: IssueFacets | null; version: number | null }>();
  for (let i = 0; i < kept.length; i += CHUNK) {
    const ids = kept.slice(i, i + CHUNK).map((s) => s.id);
    const rows = await db().select({ id: G.id, appeal: G.issueAppeal, facets: G.issueFacets, version: G.issueExtractVersion }).from(G).where(inArray(G.id, ids));
    for (const r of rows) extra.set(r.id, r);
  }
  const toSeg = (s: Labeled): FacetSeg & { legacy: boolean } => {
    const e = extra.get(s.id);
    const legacy = !e?.version || e.version < ISSUE_EXTRACT_VERSION;
    return { id: s.id, day: s.day, productId: s.productId, categoryId: s.categoryId, subcategoryId: s.subcategoryId, platform: s.platform, market: s.market, appeal: e?.appeal ?? null, facets: e?.facets ?? null, legacy };
  };
  const within = (r: { from: string; to: string }) => kept.filter((s) => s.day >= r.from && s.day <= r.to).map(toSeg);
  return { cur: within(p.cur), prev: within(p.prev), base: within(p.base) };
}

async function catalog(merchantId: string, scope: VocScope): Promise<Catalog & { productCategories: string[] }> {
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
  const scope = vocScope(ctx);
  const range = resolveRange(scope.tz, q, now);
  const baseDays = VOC_FACET_BASELINE_WEEKS * 7;
  const p: Periods = { cur: { from: range.from, to: range.to }, prev: { from: range.prev.from, to: range.prev.to }, base: { from: plusDays(range.from, -baseDays), to: plusDays(range.from, -1) } };
  const f: VocFilter = { productId: q.productId, market: q.market };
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
    competitors: competitorRows(segs.cur, segs.prev, cat),
    appeals: appealRows(fresh(segs.cur), fresh(segs.base), weeks, VOC_FACET_BASELINE_WEEKS),
    subcategories: categoryIds.map((id) => subBreakdown(id, segs.cur, segs.base, cat.subcategories, weeks, VOC_FACET_BASELINE_WEEKS)),
    catalog: { productCategories: cat.productCategories, features: cat.features, subcategories: cat.subcategories },
    canManage: ctx.can("reception.manage"),
  };
}

/** month 是 YYYY-MM：该自然月的最后一天 */
const monthEnd = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
const prevMonthOf = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
};

/**
 * 月报里依赖 AI 抽取的部分（给买家之声月报用）：month 对比上个月的功能口碑（每个产品前 limit 个功能）、买家要的功能、竞品。
 * 只有名称与数字，不带原话，可以直接放进分享出去的月报。scope 由调用方按分享人的店铺范围给
 */
export async function vocMonthlyFacets(scope: VocScope, month: string, limit = 5): Promise<VocMonthlyFacets> {
  const prevMonth = prevMonthOf(month);
  const cur = { from: `${month}-01`, to: monthEnd(month) };
  const prev = { from: `${prevMonth}-01`, to: monthEnd(prevMonth) };
  const [segs, cat, products] = await Promise.all([facetSegments(scope, { cur, prev, base: prev }, {}), catalog(scope.merchantId, scope), productRefs(scope.merchantId)]);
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
