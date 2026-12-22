// 买家之声周简报的事实包（voc2 §7.1、§9.2）：程序把一周算成本周视图 W3 至 W9 的全部数字，AI 只负责写成话，不算数、不选事。
// 口径同统计页：按查看人的店铺范围、合并纠错、同一组里同一单同一类只算一次（aggregate 的去重）；「平时」是那周之前 4 个整周的每周平均。
// 买家想要的、抱怨在涨的、下单少的顾虑三项按近 4 周对前 4 周（一周的量太小）。原话一律先遮蔽再进事实包。
import { VOC_NO_PRODUCT, VOC_SPIKE, inProducts, ofName, type VocTeam, type VocWeek } from "@/contracts/voc";
import type { VocBriefFacts, VocFactRef, VocMover } from "@/contracts/voc-ai";
import { VOC_CONCERNS } from "@/contracts/voc-insights";
import { lensQs } from "@/contracts/voc-pages";
import { VOC_MOVERS, VOC_TOP_ITEMS } from "@/contracts/voc-v2";
import { db, schema } from "@/server/db/client";
import { and, eq, gte, inArray, isNotNull, lt, sql } from "drizzle-orm";
import { categoriesOf } from "@/server/issues/categories";
import { catalog, facetSegments } from "@/server/issues/facets";
import { featureRows, needRows } from "@/server/issues/facets-calc";
import { weekIndex, weeksSpan } from "./calc";
import { plusDays } from "./date-period";
import { vocEmerging } from "./emerging";
import { buildEngine, weekRange } from "./issues";
import { followOf, topItems } from "./items";
import { measureOf } from "./measure";
import { vocInsights } from "./insights";
import { maskedQuoteRefs } from "./quotes";
import { rateOf, sumDays, weeklyRates, type DayCounts } from "./rates";
import { aggregate, counted, marketLabel, scopeLabel, shippedDaily, shippedOfProducts, type Labeled, type VocFilter, type VocScope } from "./service";

/** 每件事带几句原话进事实包；首屏升降各列几行；三项「近 4 周」各列几项 */
const ITEM_QUOTES = 2;
const LIST_TOP = 3;
/** 四个关键数的迷你线画近几周 */
const SPARK_WEEKS = 8;
/** 升降榜：本周或平时（取大的）不少于这么多段才列，变化不到这个比例不列 */
const MOVER_MIN_CHANGE = 0.2;

const round1 = (n: number) => Math.round(n * 10) / 10;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** 和 aggregate 同一套去重：同一组里同一单同一类只留最早一段 */
export function dedupedByWeek(segs: Labeled[], weeks: VocWeek[], f: VocFilter): Labeled[][] {
  const out = weeks.map(() => [] as Labeled[]);
  const seen = new Set<string>();
  for (const s of segs) {
    if (!counted(s, f)) continue;
    const w = weekIndex(s.day, weeks);
    if (w < 0) continue;
    if (s.orderKey) {
      const k = `${w}:${s.categoryId}:${s.orderKey}`;
      if (seen.has(k)) continue;
      seen.add(k);
    }
    out[w].push(s);
  }
  return out;
}

export type WeekFilter = VocFilter;

/**
 * 一周的事实包。week 是那周周一，必须已经过完（调用方查）；team 给了只留交给这个团队的事项、升降与相关的看法
 * （产品：买家想要的、抱怨在涨的；市场：下单少的顾虑；运营、客服组长：这三项都不带）。f 是页面上的市场、产品、类别筛选
 */
export async function weekFacts(scope: VocScope, week: string, team: VocTeam | null, now = new Date(), f: WeekFilter = {}): Promise<VocBriefFacts> {
  const end = plusDays(week, 6);
  // 合计、事项、新冒出来的和问题表同一个引擎（items.ts、issues.ts）；引擎加载的段覆盖下面要用的全部周
  const e = await buildEngine(scope, weekRange(scope.tz, week, now), { market: f.market, productIds: f.productIds, categoryId: f.categoryId }, now);
  const { segs, unextractedDays, idx, categories, products } = e;
  const weeks = e.spikeWeeks;
  const w = weeks.length - 1;
  const load = weeksSpan(weeks, scope.tz);
  const shipped = await shippedDaily(scope, load, idx, f.market);
  const teamFn = e.team;
  const names = { products: new Map(products.map((p) => [p.id, p.name])), categories: new Map(categories.map((c) => [c.id, c.name])) };
  const other = categories.find((c) => c.builtin)?.id ?? null;
  const baseFrom = weeks[w - VOC_SPIKE.baseline].start;
  const baseTo = plusDays(week, -1);
  const byWeek = dedupedByWeek(segs, weeks, f);
  const cur = byWeek[w];
  const base = byWeek.slice(w - VOC_SPIKE.baseline, w);
  const baseFlat = base.flat();

  // 诉求、二级、需求要读段上的抽取结果：本周对前 4 周（新冒出来的、想退款或换货），近 4 周对再前 4 周（买家想要的、抱怨在涨的）
  const four = { from: plusDays(week, -21), to: end };
  const fourPrev = { from: plusDays(week, -49), to: plusDays(week, -22) };
  const [weekFacets, fourFacets, cat] = await Promise.all([
    facetSegments(scope, { cur: { from: week, to: end }, prev: { from: baseFrom, to: baseTo }, base: { from: baseFrom, to: baseTo } }, f, segs),
    facetSegments(scope, { cur: four, prev: fourPrev, base: fourPrev }, f, segs),
    catalog(scope.merchantId, scope),
  ]);
  const appealOf = new Map([...weekFacets.cur, ...weekFacets.base].map((s) => [s.id, s.appeal]));
  const refund = (xs: Labeled[]) => xs.filter((s) => appealOf.get(s.id) === "refund" || appealOf.get(s.id) === "exchange").length;
  const handed = (xs: Labeled[]) => xs.filter((s) => s.handedOff).length;

  const refs: VocFactRef[] = [];
  const explore = (lens: string, from: string, to: string, extra = "") => `/voc?${lensQs(lens)}&from=${from}&to=${to}${f.market ? `&market=${f.market}` : ""}${extra}`;

  // 合计：口径同问题表的合计（issues.ts issuesOf）；段数那个不按发货，够用时不带说明
  const prior = e.priorCounts(e.defOf("all")!);
  const rateShipped: DayCounts | undefined = f.productIds?.length ? (f.productIds.includes(VOC_NO_PRODUCT) ? undefined : shippedOfProducts(shipped, f.productIds)) : shipped.all;
  const bySegments = measureOf({ count: e.total, from: week, to: end, shipped: undefined, prior, hasHistory: e.hasHistory });
  const segments = bySegments.reliability === "ok" ? { ...bySegments, note: null } : bySegments;
  const rate = measureOf({ count: e.total, from: week, to: end, shipped: e.shippedFor({}), prior, hasHistory: e.hasHistory });
  const totals: VocBriefFacts["totals"] = {
    ref: "t1",
    segments,
    rate,
    refundIntent: { count: refund(cur), share: cur.length ? refund(cur) / cur.length : 0, baseShare: baseFlat.length ? refund(baseFlat) / baseFlat.length : null },
    handoff: { now: cur.length ? handed(cur) / cur.length : 0, base: baseFlat.length ? handed(baseFlat) / baseFlat.length : null },
    weekly: weeks.slice(-SPARK_WEEKS).map((wk, i) => {
      const xs = byWeek[Math.max(0, weeks.length - SPARK_WEEKS) + i];
      return { start: wk.start, label: wk.label, segments: xs.length, rate: rateOf(xs.length, wk.start, wk.end ?? plusDays(wk.start, 6), rateShipped), handoff: xs.length ? handed(xs) / xs.length : null };
    }),
  };
  refs.push({ id: "t1", kind: "total", label: "问题会话", href: explore("issue", week, end) });

  // 最该处理的几件（items.ts topItems，按查看人范围与团队）；带了市场、产品、类别筛选时只留有段落在筛选里的事项。每件带两句遮蔽后的原话
  const filtered = Boolean(f.market || f.productIds?.length || f.categoryId);
  const hit = (x: Labeled) =>
    (!f.market || x.market === f.market) &&
    inProducts(f.productIds, x.productId) &&
    (!f.categoryId || x.categoryId === f.categoryId);
  const picked = (await topItems(scope, week, team, { now, limit: filtered ? Number.MAX_SAFE_INTEGER : VOC_TOP_ITEMS })).filter((t) => !filtered || t.segments.some(hit)).slice(0, VOC_TOP_ITEMS);
  const top: VocBriefFacts["top"] = [];
  let quoteNo = 0;
  for (const [k, t] of picked.entries()) {
    const ref = `i${k + 1}`;
    const quotes = (await maskedQuoteRefs(scope, t.segments, ITEM_QUOTES)).map((q) => ({ ref: `q${++quoteNo}`, ...q }));
    top.push({ ref, rank: k + 1, item: t.item, reason: t.reason, hints: t.hints, quotes });
    refs.push({ id: ref, kind: "item", label: t.item.title, href: t.item.href });
    for (const q of quotes) refs.push({ id: q.ref, kind: "quote", label: q.translation ?? q.text, href: `/voc?seg=${q.segmentId}` });
  }

  // 变化最大的：一级类别、产品 × 类别、市场 × 类别；能算问题率的按问题率比，否则按段数。已经作为事项列出的那类问题不再重复
  const spikeAgg = aggregate(segs, weeks, { market: f.market });
  const topCats = new Set(top.map((t) => t.item.categoryId));
  type Cand = Omit<VocMover, "ref">;
  const cands: Cand[] = [];
  const consider = (key: string, name: string, counts: number[], sh: DayCounts | undefined | null, categoryId: string) => {
    if (team && teamFn(categoryId) !== team) return;
    if (categoryId === other || topCats.has(categoryId)) return;
    const nowCount = counts[w];
    const baseCounts = counts.slice(w - VOC_SPIKE.baseline, w);
    const baseAvg = avg(baseCounts);
    if (Math.max(nowCount, baseAvg) < VOC_SPIKE.minCount || baseAvg <= 0) return;
    const rates = sh ? weeklyRates(counts, weeks, sh) : null;
    const ok = rates && rates.slice(w - VOC_SPIKE.baseline, w + 1).every((r) => r !== null);
    const nowV = ok ? (rates![w] as number) : nowCount;
    const baseV = ok ? round1(avg(rates!.slice(w - VOC_SPIKE.baseline, w) as number[])) : round1(baseAvg);
    if (baseV <= 0) return;
    const ratio = round1(nowV / baseV);
    if (Math.abs(nowV / baseV - 1) < MOVER_MIN_CHANGE) return;
    cands.push({ key, name, basis: ok ? "rate" : "count", now: nowV, base: baseV, ratio, count: nowCount });
  };
  for (const [categoryId, counts] of spikeAgg.categories) {
    if (f.categoryId && categoryId !== f.categoryId) continue;
    const catName = names.categories.get(categoryId) ?? "已删除的类别";
    if (!f.productIds?.length) consider(`cat:${categoryId}`, catName, counts, shipped.all, categoryId);
    for (const [productId, series] of spikeAgg.products) {
      if (!productId || !inProducts(f.productIds, productId)) continue;
      const c = series.byCategory.get(categoryId);
      if (c) consider(`cell:${categoryId}:${productId}`, ofName(names.products.get(productId) ?? "产品", catName), c, shipped.byProduct.get(productId), categoryId);
    }
    if (!f.market && spikeAgg.markets.size > 1)
      for (const [m, series] of spikeAgg.markets) {
        const c = series.byCategory.get(categoryId);
        if (c) consider(`market:${m}:cat:${categoryId}`, `${marketLabel(m)}的${catName}`, c, null, categoryId);
      }
  }
  const moverHref = (key: string) => {
    const m = key.match(/^market:([A-Z]{2}):(cat:.+)$/);
    return m ? `/voc?${lensQs("issue")}&from=${week}&to=${end}&market=${m[1]}&d=${encodeURIComponent(m[2])}` : explore("issue", week, end, `&d=${encodeURIComponent(key)}`);
  };
  let moverNo = 0;
  const asMovers = (xs: Cand[]): VocMover[] =>
    xs.slice(0, VOC_MOVERS).map((x) => {
      const ref = `m${++moverNo}`;
      refs.push({ id: ref, kind: "mover", label: x.name, href: moverHref(x.key) });
      return { ref, ...x };
    });
  const movers = {
    up: asMovers(cands.filter((x) => x.now > x.base).sort((a, b) => b.now / b.base - a.now / a.base || b.count - a.count)),
    down: asMovers(cands.filter((x) => x.now < x.base).sort((a, b) => a.now / a.base - b.now / b.base || b.count - a.count)),
  };

  // 新冒出来的：带团队时二级与聚类按所在类别的团队，买家需求只给产品团队
  const subCat = new Map(e.subs.map((x) => [x.id, x.categoryId]));
  const emerging = (await vocEmerging(e, week))
    .filter((x) => !team || (x.kind === "need" ? team === "product" : teamFn(x.kind === "sub" ? subCat.get(x.id)! : e.other!) === team))
    .map((x, k) => {
      const ref = `e${k + 1}`;
      refs.push({ id: ref, kind: "emerging", label: x.name, href: x.href });
      return { ref, kind: x.kind, name: x.name, count: x.count, href: x.href };
    });

  // 近 4 周：买家想要的（在涨）、抱怨在涨的功能、下单少的售前顾虑
  const withProduct = !team || team === "product";
  const withMarket = !team || team === "market";
  const wants = (withProduct ? needRows(fourFacets.cur, fourFacets.prev, cat, 4) : [])
    .filter((n) => n.rising)
    .sort((a, b) => b.now - a.now || a.name.localeCompare(b.name))
    .slice(0, LIST_TOP)
    .map((n, k) => {
      const ref = `n${k + 1}`;
      refs.push({ id: ref, kind: "need", label: n.name, href: explore("feature", four.from, four.to, `&d=${encodeURIComponent(`need:${n.needId}`)}`) });
      return { ref, needId: n.needId, name: n.name, now: n.now, prev: n.prev, cannot: n.verdict === "cannot" };
    });
  const complaints = (withProduct ? featureRows(fourFacets.cur, fourFacets.prev, cat, 4).products : [])
    .flatMap((p) => p.rows.filter((r) => r.complainRising).map((r) => ({ productId: p.productId, r })))
    .sort((a, b) => b.r.complain - a.r.complain || a.r.name.localeCompare(b.r.name))
    .slice(0, LIST_TOP)
    .map(({ productId, r }, k) => {
      const ref = `f${k + 1}`;
      const product = names.products.get(productId) ?? "产品";
      refs.push({ id: ref, kind: "feature", label: ofName(product, r.name), href: explore("feature", four.from, four.to, r.featureId ? `&d=${encodeURIComponent(`feature:${r.featureId}:${productId}`)}` : "") });
      return { ref, featureId: r.featureId, name: r.name, product, now: r.complain, prev: r.complainPrev };
    });
  let concerns: VocBriefFacts["concerns"] = [];
  if (withMarket) {
    const kept = segs.filter((s) => counted(s, f));
    const curFour = kept.filter((s) => s.day >= four.from && s.day <= four.to);
    const prevFour = kept.filter((s) => s.day >= fourPrev.from && s.day <= fourPrev.to);
    const insights = await vocInsights(scope, curFour, prevFour, products, now);
    const avgRate = insights.concerns.avg;
    concerns = insights.concerns.rows
      .filter((r) => r.low && r.rate !== null && avgRate !== null)
      .sort((a, b) => a.rate! - b.rate! || b.eligible - a.eligible)
      .slice(0, LIST_TOP)
      .map((r, k) => {
        const ref = `c${k + 1}`;
        refs.push({ id: ref, kind: "concern", label: VOC_CONCERNS[r.concern].name, href: explore("presale", four.from, four.to, `&ev=1&evcn=${r.concern}`) });
        return { ref, code: r.concern, name: VOC_CONCERNS[r.concern].name, rate: r.rate!, avg: avgRate!, lost: r.lost ?? null };
      });
  }

  // 这页数字有多可靠
  const inWeek = segs.filter((s) => s.day >= week && s.day <= end);
  const keptWeek = inWeek.filter((s) => counted(s, f));
  const baseKept = baseFlat;
  const otherShare = cur.length && other ? cur.filter((s) => s.categoryId === other).length / cur.length : 0;
  const last4 = plusDays(end, -27);
  const shippedAll = sumDays(shipped.all, last4, end);
  const unmatchedReasons = { unlinked: 0, noOrder: 0, insufficient: 0, manual: 0 };
  for (const s of keptWeek) if (s.unmatched) unmatchedReasons[s.unmatched] += 1;
  const quality: VocBriefFacts["quality"] = {
    unextracted: unextractedDays.filter((d) => d >= week && d <= end).length,
    unmatchedShare: keptWeek.length ? keptWeek.filter((s) => s.productId === null).length / keptWeek.length : 0,
    unmatchedReasons,
    otherShare,
    otherBaseShare: baseKept.length && other ? baseKept.filter((s) => s.categoryId === other).length / baseKept.length : null,
    legacy: weekFacets.cur.filter((s) => s.legacy).length,
    approxShippedShare: shippedAll ? sumDays(shipped.approx, last4, end) / shippedAll : 0,
    duplicates: keptWeek.length - cur.length,
    corrected: inWeek.filter((s) => s.correction).length,
  };

  const follow = await followOf(scope, team);

  return {
    week: { start: week, end },
    scopeLabel: scopeLabel(scope),
    team,
    totals,
    top,
    movers,
    emerging,
    wants,
    complaints,
    concerns,
    follow,
    quality,
    refs,
  };
}

/** 最近 26 个完整周里有已提取问题的会话的周（周一），新的在前：周切换只列这些周 */
export async function weeksWithData(scope: VocScope, weeks: VocWeek[]): Promise<string[]> {
  if (!weeks.length) return [];
  const G = schema.segment;
  const C = schema.conversation;
  const span = weeksSpan(weeks, scope.tz);
  const rows = await db()
    .selectDistinct({ day: sql<string>`to_char(date_trunc('week', ${G.startedAt} at time zone ${scope.tz}), 'YYYY-MM-DD')` })
    .from(G)
    .innerJoin(C, eq(C.id, G.conversationId))
    .where(
      and(
        eq(G.merchantId, scope.merchantId),
        gte(G.startedAt, span.start),
        lt(G.startedAt, span.end),
        isNotNull(G.issueExtractedAt),
        eq(C.buyerKind, "buyer"),
        eq(G.backfilled, false),
        scope.shopIds === null ? undefined : inArray(C.shopId, scope.shopIds.length ? scope.shopIds : ["00000000-0000-0000-0000-000000000000"]),
      ),
    );
  const has = new Set(rows.map((r) => r.day));
  return weeks.map((x) => x.start).filter((x) => has.has(x)).reverse();
}

/** 商户的产品名与问题类别名（不含内置的「其他」），给校验比对用 */
export async function briefNames(merchantId: string): Promise<string[]> {
  const [products, categories] = await Promise.all([
    db().select({ name: schema.product.name }).from(schema.product).where(eq(schema.product.merchantId, merchantId)),
    categoriesOf(merchantId),
  ]);
  return [...products.map((p) => p.name), ...categories.filter((c) => !c.builtin).map((c) => c.name)];
}
