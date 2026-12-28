// 买家之声「分析·问题」与详情抽屉（voc2 §5.2、§5.3、§6、§7.2、§7.3，API-VOC-026、027、028）。
// 一次请求先建一个「引擎」：按查看人的店铺范围加载段与发货、做去重、判突增与持续偏高，再按行键算任意一行：
//   cat:<类别> | sub:<二级> | sub:<类别>:none | cell:<类别>:<产品或 none> | mcell:<类别>:<市场> | product:<产品或 none>
//   | appeal:<诉求> | market:<市场> | shop:<店铺> | need:<需求> | feature:<功能或 name-键>:<产品> | concern:<顾虑>
//   | pain:<痛点> | scene:<场景> | rival:<竞品> | stage:<购买环节> | once:<类别>（一次解决） | all
// 去重：同一组（本期按 r.weeks 的分组、平时按本期前的 7 天块、趋势按整周）里同一订单同一类只算最早那段；去重不看筛选，
// 所以同一筛选下任何一行的 count 都等于原话列表的「计入 N 段」（INV-VOC-DRILL，vocSegments 用同一个 dedupe）。
// 突增：按全部产品判（不受产品、类别、团队筛选），类别整体与类别 × 产品同 rates.ts judgeSpikes；类别整体没突增时再逐个市场判（mcell），
// 让「泰国站的物流查询」这类只在一个市场升的问题也能被看到。持续偏高见 §6.4。
import { and, eq, gte, inArray, isNotNull, lt, min, or, isNull, sql } from "drizzle-orm";
import { ISSUE_APPEALS, ISSUE_FACETS_SINCE, ISSUE_PAINS, type IssueFacets } from "@/contracts/issues";
import { VOC_NO_PRODUCT, VOC_SHARE_DELTA_PP, VOC_SPIKE, inProducts, ofName, productsOf, vocSpikeKey, type VocQuery, type VocSpike, type VocTeam, type VocTrendPoint, type VocWeek } from "@/contracts/voc";
import { VOC_FEATURE_SMALL, VOC_NEED_SMALL } from "@/contracts/voc-facets";
import { VOC_CONCERNS, VOC_SCENES, VOC_SCENE_MIN, type VocConcernCode, type VocSceneCode } from "@/contracts/voc-insights";
import { VOC_STAGE_NAME, type VocStageCode } from "@/contracts/voc-pages";
import {
  VOC_HIGH_PEER_MULTIPLE,
  VOC_ISSUE_DIMS,
  type VocAnnotation,
  type VocImpact,
  type VocIssueDetail,
  type VocIssueDim,
  type VocIssueList,
  type VocIssueRow,
  type VocItemStatus,
  type VocMeasure,
  type VocQuoteRef,
} from "@/contracts/voc-v2";
import type { MemberContext } from "@/server/auth/context";
import { db, schema } from "@/server/db/client";
import { notFound, validation } from "@/server/http/problem";
import { categoriesOf } from "@/server/issues/categories";
import { facetKey, featuresOf, subcategoriesOf } from "@/server/issues/catalog";
import { SHIPPED_GROUPS } from "@/server/orders/status";
import { productRoots, rootKey, rootOf } from "@/server/products/family";
import { productsOfItems, type SkuIndex } from "./calc";
import { datesRange, daySpan, dayIn, plusDays, resolveRange, type Span, type VocRange } from "./date-period";
import { impactLiteOf, impactOf, loadImpactData, type ImpactData } from "./impact";
import { REPEAT_DAYS, repeatsOf, stageOf } from "./pages-calc";
import { countMeasure, measureOf, pctMeasure, priorBlocks, PRIOR_WEEKS } from "./measure";
import { buyerQuotes, pickRepresentative } from "./quotes";
import { basisOf, judgeSpikes, spikeOf, trendOf, weeklyRates, type CellSeries, type DayCounts } from "./rates";
import { loadSegments, marketLabel, productRefs, scopeLabel, skuIndex, vocScope, type Labeled, type VocScope } from "./service";
import { categoryTeams, teamOf } from "./teams";

const DAY = 86_400_000;
const round1 = (n: number) => Math.round(n * 10) / 10;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const avg = (xs: number[]) => (xs.length ? sum(xs) / xs.length : null);
/** 购买的每一步交给谁 */
export const STAGE_TEAM: Record<VocStageCode, VocTeam> = { presale: "market", waiting: "ops", transit: "ops", arrived: "product", using: "product", return: "cs" };
/** 持续偏高：本周问题率排进前几 */
const HIGH_TOP = 5;
/** 详情抽屉的代表性原话条数 */
const DETAIL_QUOTES = 6;

export type VocFilters = { market?: string; shopId?: string; productIds?: string[]; categoryId?: string; team?: VocTeam };

/** 段在某个分组里的位置与是否计数（dup = 同组同一订单同一类的第二段起） */
type Slot = { s: Labeled; g: number; dup: boolean };
type Group = { start: string; end: string };

export const groupsOfWeeks = (ws: VocWeek[]): Group[] => ws.map((w) => ({ start: w.start, end: w.end ?? plusDays(w.start, 6) }));
function groupIndex(day: string, groups: Group[]): number {
  for (let i = 0; i < groups.length; i++) if (day >= groups[i].start && day <= groups[i].end) return i;
  return -1;
}

/** 去重：按开始先后（loadSegments 已排好），同组同一订单同一类只算最早那段；剔除的段不算 */
export function dedupe(segs: Labeled[], groups: Group[]): Slot[] {
  const seen = new Set<string>();
  const out: Slot[] = [];
  for (const s of segs) {
    if (s.excluded) continue;
    const g = groupIndex(s.day, groups);
    if (g < 0) continue;
    let dup = false;
    if (s.orderKey) {
      const key = `${g}:${s.categoryId}:${s.orderKey}`;
      dup = seen.has(key);
      seen.add(key);
    }
    out.push({ s, g, dup });
  }
  return out;
}

/** 一单发货：哪家店、哪个市场、哪天（商户时区）、含哪些产品 */
type ShipRow = { shopId: string; market: string; day: string; products: string[] };
type ShipSel = { market?: string; shopId?: string; productId?: string | null };

/** 行键 → 这一行怎么筛段、分母用谁的发货、限定的产品与类别、名称与团队 */
type RowDef = {
  key: string;
  test: (s: Labeled) => boolean;
  ship: ShipSel | null;
  productId: string | null;
  categoryId: string | null;
  name: string;
  team: VocTeam | null;
  /** 需求、功能、顾虑、竞品、购买环节：按「比上一段」数段；场景下单率、一次解决按比例。都不算问题率 */
  facet?: boolean;
  /** 按比例的行：分母里的段，和其中算数的段 */
  pct?: { of: (s: Labeled) => boolean; hit: (s: Labeled) => boolean; min: number };
};

type SpikeInfo = Omit<VocSpike, "key" | "categoryId" | "productId" | "team"> & { rowKey: string };

export type Engine = Awaited<ReturnType<typeof buildEngine>>;

/** 商户最早一段已提取问题的开始时间：判断平时有没有满 4 个整周 */
async function firstSegmentAt(merchantId: string): Promise<Date | null> {
  const G = schema.segment;
  const [row] = await db().select({ at: min(G.startedAt) }).from(G).where(and(eq(G.merchantId, merchantId), isNotNull(G.issueExtractedAt)));
  return row?.at ?? null;
}

/** 发货订单（含往前 3 周的分母窗口）：有发货时间按发货那天，没有的、状态到过发货的按下单那天（同 service.ts shippedDaily） */
async function shipRows(scope: VocScope, span: Span, idx: SkuIndex): Promise<ShipRow[]> {
  const O = schema.order;
  const S = schema.shop;
  const from = new Date(span.start.getTime() - 21 * DAY);
  const at = sql`coalesce(${O.shippedAt}, ${O.platformCreatedAt})`;
  const rows = await db()
    .select({ shopId: O.shopId, market: S.market, items: O.items, day: sql<string>`to_char(${at} at time zone ${scope.tz}, 'YYYY-MM-DD')` })
    .from(O)
    .innerJoin(S, eq(S.id, O.shopId))
    .where(
      and(
        eq(O.merchantId, scope.merchantId),
        scope.shopIds === null ? undefined : inArray(O.shopId, scope.shopIds.length ? scope.shopIds : ["00000000-0000-0000-0000-000000000000"]),
        or(
          and(gte(O.shippedAt, from), lt(O.shippedAt, span.end)),
          and(isNull(O.shippedAt), inArray(O.statusGroup, [...SHIPPED_GROUPS]), gte(O.platformCreatedAt, from), lt(O.platformCreatedAt, span.end)),
        ),
      ),
    );
  return rows.map((r) => ({ shopId: r.shopId, market: r.market, day: r.day, products: productsOfItems(r.items, r.shopId, idx) }));
}

/** 查询串里的筛选：shopId 必须在查看人的范围里，否则 422 */
export function filtersOf(scope: VocScope, q: Partial<VocQuery>): VocFilters {
  if (q.shopId && scope.shopIds !== null && !scope.shopIds.includes(q.shopId)) throw validation("这家店不在你负责的范围里。", { shopId: "不在范围里" });
  return { market: q.market, shopId: q.shopId, productIds: productsOf(q), categoryId: q.categoryId, team: q.team };
}

/**
 * 建引擎：range 是本期；f 是全局筛选。加载的段覆盖本期、本期前 8 个 7 天块（平时）、判突增的整周（趋势）
 */
export async function buildEngine(scope: VocScope, range: VocRange, f: VocFilters, now = new Date()) {
  const blocks = priorBlocks(range.from);
  const priorSpan = daySpan(blocks[0].start, plusDays(range.from, -1), scope.tz);
  const load: Span = { start: priorSpan.start < range.load.start ? priorSpan.start : range.load.start, end: range.load.end > range.span.end ? range.load.end : range.span.end };
  const [{ segs, unextractedDays }, idx, categories, subs, products, teams, first, shopRows] = await Promise.all([
    loadSegments(scope, load, undefined, now),
    skuIndex(scope.merchantId),
    categoriesOf(scope.merchantId),
    subcategoriesOf(scope.merchantId),
    productRefs(scope.merchantId),
    categoryTeams(scope.merchantId),
    firstSegmentAt(scope.merchantId),
    db().select({ id: schema.shop.id, name: schema.shop.name, market: schema.shop.market }).from(schema.shop).where(eq(schema.shop.merchantId, scope.merchantId)),
  ]);
  const ships = await shipRows(scope, load, idx);
  const team = teamOf(categories, teams);
  const catName = new Map(categories.map((c) => [c.id, c.name]));
  const subById = new Map(subs.map((s) => [s.id, s]));
  const productName = new Map(products.map((p) => [p.id, p.name]));
  const productCat = new Map(products.map((p) => [p.id, p.category?.trim() || null]));
  const shopById = new Map(shopRows.map((s) => [s.id, s]));
  const other = categories.find((c) => c.builtin)?.id ?? null;
  const today = dayIn(scope.tz, now);

  // 全局筛选：范围类（市场、店铺）判突增也看；产品、类别、团队只筛行
  const inScope = (s: Labeled) => (!f.market || s.market === f.market) && (!f.shopId || s.shopId === f.shopId);
  const pass = (s: Labeled) =>
    inScope(s) &&
    (!f.categoryId || s.categoryId === f.categoryId) &&
    inProducts(f.productIds, s.productId) &&
    (!f.team || team(s.categoryId) === f.team);

  const periodGroups = groupsOfWeeks(range.weeks);
  const spikeWeeks = range.spikeWeeks;
  const period = dedupe(segs, periodGroups).filter((x) => pass(x.s));
  const prior = dedupe(segs, blocks).filter((x) => pass(x.s));
  const spikeAll = dedupe(segs, groupsOfWeeks(spikeWeeks)).filter((x) => inScope(x.s));
  const spikeSlots = spikeAll.filter((x) => pass(x.s));
  const counted = (xs: Slot[]) => xs.filter((x) => !x.dup);
  const hasHistory = first !== null && dayIn(scope.tz, first) <= blocks[PRIOR_WEEKS - VOC_SPIKE.baseline].start;

  // 分母：按筛选与这一行的限定取逐天发货
  // 选了产品时是含任一所选产品的订单，同一单只算一次；连「未识别产品」一起选时，没认出产品的段对不上发货，不算问题率
  const picked = f.productIds?.filter((p) => p !== VOC_NO_PRODUCT) ?? [];
  const mixed = picked.length > 0 && picked.length !== f.productIds!.length;
  const shipMemo = new Map<string, DayCounts>();
  const shippedFor = (sel: ShipSel | null): DayCounts | undefined => {
    if (!sel) return undefined;
    const market = sel.market ?? f.market;
    const shopId = sel.shopId ?? f.shopId;
    if (sel.productId === null || (sel.productId === undefined && mixed)) return undefined;
    const ids = sel.productId === undefined ? picked : [sel.productId];
    const key = `${market ?? ""}|${shopId ?? ""}|${ids.join(",")}`;
    let m = shipMemo.get(key);
    if (!m) {
      m = new Map();
      for (const r of ships) {
        if ((market && r.market !== market) || (shopId && r.shopId !== shopId) || (ids.length && !r.products.some((p) => ids.includes(p)))) continue;
        m.set(r.day, (m.get(r.day) ?? 0) + 1);
      }
      shipMemo.set(key, m);
    }
    return m;
  };

  // ---------- 突增与持续偏高（判定那周 = spikeWeeks 的最后一周） ----------
  const w = spikeWeeks.length - 1;
  const seriesOf = (test: (s: Labeled) => boolean, shipped: DayCounts | undefined, slots = spikeAll): CellSeries => {
    const counts = Array<number>(spikeWeeks.length).fill(0);
    const handoff = Array<number>(spikeWeeks.length).fill(0);
    for (const x of slots) {
      if (x.dup || !test(x.s)) continue;
      counts[x.g] += 1;
      if (x.s.handedOff) handoff[x.g] += 1;
    }
    return { counts, rates: weeklyRates(counts, spikeWeeks, shipped), handoff };
  };
  const spikes = new Map<string, SpikeInfo>();
  const high = new Map<string, { rate: number; peer: number }>();
  const peerRatesOf = new Map<string, Array<number | null>>();
  if (w >= 0) {
    const catIds = [...new Set(spikeAll.map((x) => x.s.categoryId))];
    const cats = new Map(catIds.map((c) => [c, seriesOf((s) => s.categoryId === c, shippedFor({ productId: undefined }))]));
    const cells = new Map<string, Map<string, CellSeries>>();
    for (const c of catIds) {
      const byProduct = new Map<string, CellSeries>();
      for (const p of products) {
        const shipped = shippedFor({ productId: p.id });
        const sr = seriesOf((s) => s.categoryId === c && s.productId === p.id, shipped);
        if (!sr.counts.some((n) => n > 0) && !shipped?.size) continue;
        byProduct.set(p.id, sr);
      }
      cells.set(c, byProduct);
    }
    const judged = judgeSpikes({ weeks: spikeWeeks, categories: cats, cells, productCategory: productCat, team });
    for (const s of judged) {
      const rowKey = s.productId === null ? `cat:${s.categoryId}` : `cell:${s.categoryId}:${s.productId}`;
      spikes.set(rowKey, { ...s, rowKey });
    }
    // 只在一个市场升：类别整体和它的各个产品都没突增、范围里不止一个市场时逐个市场判
    const markets = [...new Set(spikeAll.map((x) => x.s.market))];
    if (!f.market && !f.shopId && markets.length > 1) {
      for (const c of catIds) {
        if (spikes.has(`cat:${c}`) || [...spikes.keys()].some((k) => k.startsWith(`cell:${c}:`))) continue;
        for (const mk of markets) {
          const sr = seriesOf((s) => s.categoryId === c && s.market === mk, shippedFor({ market: mk, productId: undefined }));
          const one = spikeOf(sr, w, spikeWeeks, null);
          if (one) spikes.set(`mcell:${c}:${mk}`, { ...one, rowKey: `mcell:${c}:${mk}`, peers: null });
        }
      }
    }
    // 同类目其他型号的逐周平均问题率；持续偏高：不是突增，本周问题率排进前几、不低于同类目平均的 2 倍、够 10 段
    const ranked: Array<{ key: string; rate: number; peer: number | null; count: number }> = [];
    for (const [c, byProduct] of cells) {
      if (c === other) continue;
      for (const [p, sr] of byProduct) {
        const pc = productCat.get(p);
        const peers = pc ? [...byProduct].filter(([id]) => id !== p && productCat.get(id) === pc).map(([, x]) => x) : [];
        const peerRates = peers.length ? spikeWeeks.map((_, k) => avg(peers.map((x) => x.rates[k]).filter((r): r is number => r !== null))) : null;
        if (peerRates) peerRatesOf.set(`cell:${c}:${p}`, peerRates);
        const rate = sr.rates[w];
        if (rate === null || sr.counts[w] < VOC_SPIKE.minCount) continue;
        ranked.push({ key: `cell:${c}:${p}`, rate, peer: peerRates?.[w] ?? null, count: sr.counts[w] });
      }
    }
    ranked.sort((a, b) => b.rate - a.rate || b.count - a.count);
    for (const r of ranked.slice(0, HIGH_TOP)) {
      if (spikes.has(r.key) || r.peer === null || r.peer <= 0 || r.rate < VOC_HIGH_PEER_MULTIPLE * r.peer) continue;
      high.set(r.key, { rate: r.rate, peer: round1(r.peer) });
    }
  }

  // ---------- 行定义 ----------
  const nameOfProduct = (p: string | null) => (p === null ? "未识别产品" : (productName.get(p) ?? "已删除的产品"));
  const nameOfCat = (c: string) => catName.get(c) ?? "已删除的类别";
  const appealName = new Map<string, string>(ISSUE_APPEALS.map((a) => [a.code, a.name]));
  function defOf(raw: string): RowDef | null {
    const key = raw.split(":").map((x) => idx.root?.(x) ?? x).join(":");
    const [kind, a, b] = key.split(":");
    switch (kind) {
      case "all":
        return { key, test: () => true, ship: {}, productId: null, categoryId: null, name: "全部", team: null };
      case "cat":
        if (!catName.has(a)) return null;
        return { key, test: (s) => s.categoryId === a, ship: {}, productId: null, categoryId: a, name: nameOfCat(a), team: team(a) };
      case "sub": {
        if (b === "none") {
          if (!catName.has(a)) return null;
          const known = new Set(subs.filter((x) => x.categoryId === a).map((x) => x.id));
          return { key, test: (s) => s.categoryId === a && !(s.subcategoryId && known.has(s.subcategoryId)), ship: {}, productId: null, categoryId: a, name: `${nameOfCat(a)}（未细分）`, team: team(a) };
        }
        const sub = subById.get(a);
        if (!sub) return null;
        return { key, test: (s) => s.subcategoryId === a, ship: {}, productId: null, categoryId: sub.categoryId, name: sub.name, team: team(sub.categoryId) };
      }
      case "cell": {
        if (!catName.has(a) || !b) return null;
        const p = b === "none" ? null : b;
        if (p !== null && !productName.has(p)) return null;
        return { key, test: (s) => s.categoryId === a && s.productId === p, ship: { productId: p }, productId: p, categoryId: a, name: ofName(nameOfProduct(p), nameOfCat(a)), team: team(a) };
      }
      case "mcell":
        if (!catName.has(a) || !/^[A-Z]{2}$/.test(b ?? "")) return null;
        return { key, test: (s) => s.categoryId === a && s.market === b, ship: { market: b }, productId: null, categoryId: a, name: ofName(`${marketLabel(b)}站`, nameOfCat(a)), team: team(a) };
      case "product": {
        const p = a === "none" ? null : a;
        if (p !== null && !productName.has(p)) return null;
        return { key, test: (s) => s.productId === p, ship: { productId: p }, productId: p, categoryId: null, name: nameOfProduct(p), team: null };
      }
      case "appeal":
        if (!appealName.has(a)) return null;
        return { key, test: (s) => s.appeal === a, ship: {}, productId: null, categoryId: null, name: appealName.get(a)!, team: null };
      case "market":
        if (!/^[A-Z]{2}$/.test(a ?? "")) return null;
        return { key, test: (s) => s.market === a, ship: { market: a }, productId: null, categoryId: null, name: marketLabel(a), team: null };
      case "shop": {
        const shop = shopById.get(a);
        if (!shop || (scope.shopIds !== null && !scope.shopIds.includes(a))) return null;
        return { key, test: (s) => s.shopId === a, ship: { shopId: a }, productId: null, categoryId: null, name: shop.name, team: null };
      }
      case "need":
      case "feature":
      case "concern":
        return facetDef(key, kind, a, b);
      case "scene":
        if (!(a in VOC_SCENES)) return null;
        return {
          key, ship: null, productId: null, categoryId: null, name: `场景「${VOC_SCENES[a as VocSceneCode]}」的问完下单`, team: "market", facet: true,
          test: (s) => signals?.get(s.id)?.scene === a,
          pct: { of: (s) => s.eligible, hit: (s) => s.converted, min: VOC_SCENE_MIN },
        };
      case "rival": {
        const name = facetTests.rival.get(a);
        if (!name) return null;
        return { key, test: (s) => Boolean(facets?.get(s.id)?.facets?.competitors.some((c) => c.id === a)), ship: null, productId: null, categoryId: null, name: `买家拿「${name}」来比`, team: "market", facet: true };
      }
      case "pain": {
        const pain = ISSUE_PAINS.find((x) => x.code === a);
        if (!pain || b !== undefined) return null;
        return { key, test: (s) => Boolean(facets?.get(s.id)?.facets?.pains?.some((p) => p.code === a)), ship: null, productId: null, categoryId: null, name: `买家的麻烦「${pain.name}」`, team: "market", facet: true };
      }
      case "stage":
        if (!(a in VOC_STAGE_NAME)) return null;
        return { key, test: (s) => stageOfSeg(s) === a, ship: null, productId: null, categoryId: null, name: `「${VOC_STAGE_NAME[a as VocStageCode]}」来问的`, team: STAGE_TEAM[a as VocStageCode], facet: true };
      case "once":
        if (!catName.has(a)) return null;
        return {
          key, ship: null, productId: null, categoryId: a, name: `「${nameOfCat(a)}」的一次解决`, team: "cs", facet: true,
          test: (s) => s.categoryId === a,
          pct: { of: (s) => s.startedAt.getTime() + REPEAT_DAYS * DAY <= now.getTime(), hit: (s) => !repeats().again.has(s.id), min: VOC_SPIKE.minCount },
        };
      default:
        return null;
    }
  }

  // ---------- 功能、需求、顾虑（段上的抽取结果，按需加载） ----------
  let facets: Map<string, { facets: IssueFacets | null; legacy: boolean }> | null = null;
  async function loadFacets(): Promise<Map<string, { facets: IssueFacets | null; legacy: boolean }>> {
    if (facets) return facets;
    const G = schema.segment;
    const ids = [...new Set([...period, ...prior].map((x) => x.s.id))];
    const out = new Map<string, { facets: IssueFacets | null; legacy: boolean }>();
    for (let i = 0; i < ids.length; i += 1000) {
      const rows = await db().select({ id: G.id, facets: G.issueFacets, version: G.issueExtractVersion }).from(G).where(inArray(G.id, ids.slice(i, i + 1000)));
      for (const r of rows) out.set(r.id, { facets: r.facets, legacy: !r.version || r.version < ISSUE_FACETS_SINCE });
    }
    facets = out;
    return out;
  }
  let signals: Map<string, { scene: VocSceneCode | null; concern: VocConcernCode | null }> | null = null;
  let allSignals = false;
  /** 售前段的顾虑；all 为真时连同全部段的使用场景 */
  async function loadSignals(all = false) {
    if (signals && (allSignals || !all)) return signals;
    allSignals = all;
    const { segmentSignals } = await import("./insights");
    signals = await segmentSignals(scope, [...new Set([...period, ...prior].map((x) => x.s))].filter((s) => all || s.stage === "presale"));
    return signals;
  }
  /** 一段在购买的哪一步（要先 loadImpact，订单的发货时间在里面） */
  const stageOfSeg = (s: Labeled) => stageOf(s, (s.orderKey && impactData?.orders.get(s.orderKey)?.shippedAt) || null);
  let repeatSets: ReturnType<typeof repeatsOf> | null = null;
  const repeats = () => (repeatSets ??= repeatsOf(segs.filter((s) => !s.excluded)));
  /** 算这些键之前要先备好的数据 */
  async function loadFor(keys: string[]) {
    const has = (re: RegExp) => keys.some((k) => re.test(k));
    await Promise.all([
      has(/^(need|feature|rival):/) ? Promise.all([loadFacets(), loadFacetNames()]) : null,
      has(/^pain:/) ? loadFacets() : null,
      has(/^(concern|scene):/) ? loadSignals(has(/^scene:/)) : null,
      has(/^stage:/) ? loadImpact() : null,
    ]);
  }
  const facetTests = { need: new Map<string, string>(), feature: new Map<string, string>(), concern: new Map<string, string>(), rival: new Map<string, string>() };
  function facetDef(key: string, kind: "need" | "feature" | "concern", a: string, b?: string): RowDef | null {
    if (kind === "concern") {
      if (!(a in VOC_CONCERNS)) return null;
      return { key, test: (s) => s.stage === "presale" && signals?.get(s.id)?.concern === a, ship: null, productId: null, categoryId: null, name: VOC_CONCERNS[a as VocConcernCode].name, team: "market", facet: true };
    }
    if (kind === "need") {
      return { key, test: (s) => Boolean(facets?.get(s.id)?.facets?.needs.some((n) => n.id === a)), ship: null, productId: null, categoryId: null, name: facetTests.need.get(a) ?? "买家想要的功能", team: "product", facet: true };
    }
    if (!b) return null;
    const p = b === "none" ? null : b;
    return {
      key,
      test: (s) => s.productId === p && Boolean(facets?.get(s.id)?.facets?.features.some((x) => (x.id ? x.id === a : `name-${facetKey(x.name)}` === a))),
      ship: null,
      productId: p,
      categoryId: null,
      name: ofName(nameOfProduct(p), facetTests.feature.get(a) ?? "功能"),
      team: "product",
      facet: true,
    };
  }
  /** 需求名、功能名：行名要用，键里只有编号 */
  async function loadFacetNames() {
    const [needs, features, rivals] = await Promise.all([
      db().select({ id: schema.vocNeed.id, name: schema.vocNeed.name }).from(schema.vocNeed).where(eq(schema.vocNeed.merchantId, scope.merchantId)),
      featuresOf(scope.merchantId),
      db().select({ id: schema.vocCompetitor.id, name: schema.vocCompetitor.name }).from(schema.vocCompetitor).where(eq(schema.vocCompetitor.merchantId, scope.merchantId)),
    ]);
    for (const r of rivals) facetTests.rival.set(r.id, r.name);
    for (const n of needs) facetTests.need.set(n.id, n.name);
    for (const x of features) facetTests.feature.set(x.id, x.name);
  }

  // ---------- 一行 ----------
  const weeksN = range.days / 7;
  const priorCounts = (def: RowDef) => {
    const xs = Array<number>(PRIOR_WEEKS).fill(0);
    for (const x of prior) if (!x.dup && def.test(x.s)) xs[x.g] += 1;
    return xs;
  };
  const periodSegs = (def: RowDef) => counted(period).filter((x) => def.test(x.s)).map((x) => x.s);
  /** 平时那 4 个整周同一组的段（影响里比平时多出的售后单用）；前面不满 4 个整周为 null */
  const baseSegsOf = (def: RowDef) => (hasHistory ? counted(prior).filter((x) => x.g >= PRIOR_WEEKS - VOC_SPIKE.baseline && def.test(x.s)).map((x) => x.s) : null);
  const total = counted(period).length;
  const totalPrior = priorCounts({ key: "all", test: () => true, ship: {}, productId: null, categoryId: null, name: "", team: null });

  /** 前 4 个 7 天块各自的占比的均值（没有段的块不算） */
  function shareOf(count: number, prior4: number[]): VocIssueRow["share"] {
    const now = total ? count / total : 0;
    const t4 = totalPrior.slice(-VOC_SPIKE.baseline);
    const shares = prior4.slice(-VOC_SPIKE.baseline).flatMap((c, i) => (t4[i] > 0 ? [c / t4[i]] : []));
    const base = hasHistory ? avg(shares) : null;
    const deltaPp = base === null ? null : round1((now - base) * 100);
    return { now, base, deltaPp, changed: deltaPp !== null && Math.abs(deltaPp) >= VOC_SHARE_DELTA_PP };
  }

  function trendFor(def: RowDef): VocTrendPoint[] {
    if (w < 0 || def.facet) return [];
    const sr = seriesOf(def.test, shippedFor(def.ship), spikeSlots);
    return trendOf(sr, spikeWeeks, w, basisOf(sr, w), peerRatesOf.get(def.key) ?? null);
  }

  /** 机会类（需求、功能、顾虑）：本期段数比上一段 */
  function facetMeasure(def: RowDef, count: number): VocMeasure {
    if (def.pct) {
      const { of, hit, min } = def.pct;
      const at = (xs: Labeled[]) => { const n = xs.filter((s) => def.test(s) && of(s)); return { n: n.length, hit: n.filter(hit).length }; };
      const comparable = range.days <= PRIOR_WEEKS * 7;
      // 和市场、售后两页同一份段：不去掉同一订单重复问的
      return pctMeasure(at(period.map((x) => x.s)), comparable ? at(prior.filter((x) => x.s.day >= range.prev.from).map((x) => x.s)) : null, min);
    }
    // 上一段在本期前 8 个 7 天块里：本期不长于 8 周才比得出
    const prevCount = range.days <= PRIOR_WEEKS * 7 ? prior.filter((x) => !x.dup && x.s.day >= range.prev.from && def.test(x.s)).length : null;
    return countMeasure(count, prevCount, def.key.startsWith("feature:") ? VOC_FEATURE_SMALL : VOC_NEED_SMALL);
  }

  function rowOf(def: RowDef, impactData: ImpactData | null, items: Map<string, { id: string; status: VocItemStatus }>, withShare: boolean): VocIssueRow {
    const segsNow = periodSegs(def);
    const count = segsNow.length;
    const p4 = priorCounts(def);
    const measure = def.facet ? facetMeasure(def, count) : measureOf({ count, from: range.from, to: range.to, shipped: shippedFor(def.ship), prior: p4, hasHistory });
    // 只看一个产品时，类别这一行就是这一格；看几个产品时不替它们合起来判
    const sp = spikes.get(def.key) ?? (picked.length === 1 && !mixed && def.key.startsWith("cat:") ? spikes.get(`cell:${def.categoryId}:${picked[0]}`) : undefined);
    const state: VocIssueRow["state"] = sp ? sp.state : high.has(def.key) ? "high" : null;
    return {
      key: def.key,
      name: def.name,
      categoryId: def.categoryId,
      productId: def.productId,
      team: def.team,
      measure,
      share: withShare ? shareOf(count, p4) : null,
      trend: trendFor(def),
      state,
      spread: sp?.spread ?? null,
      top: null,
      impact: impactData ? impactLiteOf(segsNow, impactData, def.productId, { segs: baseSegsOf(def), weeks: weeksN, baseWeeks: VOC_SPIKE.baseline }) : null,
      item: items.get(def.key) ?? null,
    };
  }

  /** 涉及订单与售后单：本期（与平时）计入的段的订单一次查完 */
  let impactData: ImpactData | null = null;
  async function loadImpact(): Promise<ImpactData> {
    if (impactData) return impactData;
    const keys = [...period, ...prior].flatMap((x) => (!x.dup && x.s.orderKey ? [x.s.orderKey] : []));
    impactData = await loadImpactData(scope.merchantId, keys, idx);
    return impactData;
  }

  return {
    scope,
    range,
    f,
    now,
    today,
    segs,
    unextractedDays,
    idx,
    categories,
    subs,
    products,
    team,
    other,
    period,
    prior,
    spikeWeeks,
    spikes,
    high,
    hasHistory,
    total,
    weeksN,
    shippedFor,
    defOf,
    rowOf,
    periodSegs,
    priorCounts,
    loadImpact,
    loadFacets,
    loadSignals,
    loadFacetNames,
    loadFor,
    stageOfSeg,
    repeats,
    firstDay: first === null ? null : dayIn(scope.tz, first),
    shopById,
    productName,
    nameOfCat,
    counted,
    pass,
  };
}

/** 未关闭的事项：键 → 编号与状态（组长只算和负责店铺有交集的） */
export async function openItemsByKey(scope: VocScope): Promise<Map<string, { id: string; status: VocItemStatus }>> {
  const I = schema.vocItem;
  const rows = await db()
    .select({ id: I.id, key: I.key, status: I.status, shopIds: I.shopIds })
    .from(I)
    .where(and(eq(I.merchantId, scope.merchantId), inArray(I.status, ["new", "doing"])));
  const roots = await productRoots(scope.merchantId);
  return new Map(rows.filter((r) => scope.shopIds === null || r.shopIds.some((s) => scope.shopIds!.includes(s))).map((r) => [rootKey(roots, r.key), { id: r.id, status: r.status }]));
}

/** 这一拆法有哪些行 */
function rowKeysOf(e: Engine, dim: VocIssueDim): string[] {
  const live = e.counted(e.period).map((x) => x.s);
  const recent = [...live, ...e.counted(e.prior).map((x) => x.s)];
  const uniq = <T,>(xs: T[]) => [...new Set(xs)];
  switch (dim) {
    case "category":
      return uniq(recent.map((s) => s.categoryId)).map((c) => `cat:${c}`);
    case "cell":
      return uniq(recent.map((s) => `cell:${s.categoryId}:${s.productId ?? "none"}`));
    case "product":
      return uniq(recent.map((s) => `product:${s.productId ?? "none"}`));
    case "appeal":
      return ISSUE_APPEALS.map((a) => `appeal:${a.code}`).filter((k) => recent.some((s) => `appeal:${s.appeal}` === k));
    case "market":
      return uniq(recent.map((s) => `market:${s.market}`));
    case "shop":
      return uniq(recent.map((s) => `shop:${s.shopId}`));
  }
}

const rank = (r: VocIssueRow) => (r.measure.reliability === "ok" ? 0 : r.measure.reliability === "none" ? 1 : 2);
/** 默认排序：够样本的在前，倍数高的在前，再按段数 */
export const byRatio = (a: VocIssueRow, b: VocIssueRow) => rank(a) - rank(b) || (b.measure.ratio ?? -1) - (a.measure.ratio ?? -1) || b.measure.count - a.measure.count || a.name.localeCompare(b.name);

/** 产品、市场、店铺拆法的「最多的三类问题」 */
function topCategories(e: Engine, test: (s: Labeled) => boolean): Array<{ categoryId: string; count: number }> {
  const m = new Map<string, number>();
  for (const x of e.counted(e.period)) if (test(x.s)) m.set(x.s.categoryId, (m.get(x.s.categoryId) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([categoryId, count]) => ({ categoryId, count }));
}

export type VocIssuesQuery = Partial<VocQuery> & { weeks: number; dim?: VocIssueDim };

/** API-VOC-026：分析·问题的一张表 */
export async function vocIssues(ctx: MemberContext, q: VocIssuesQuery, now = new Date()): Promise<VocIssueList> {
  const scope = vocScope(ctx);
  const dim = q.dim ?? "category";
  if (!VOC_ISSUE_DIMS.includes(dim)) throw validation("拆法不对。", { dim: "拆法不对" });
  const f = filtersOf(scope, q);
  const range = resolveRange(scope.tz, { weeks: q.weeks, from: q.from, to: q.to }, now);
  return issuesOf(scope, range, f, dim, now);
}

export async function issuesOf(scope: VocScope, range: VocRange, f: VocFilters, dim: VocIssueDim, now = new Date()): Promise<VocIssueList> {
  const e = await buildEngine(scope, range, f, now);
  const [impact, items] = await Promise.all([e.loadImpact(), openItemsByKey(scope)]);
  const withShare = dim === "category" || dim === "appeal";
  const rows: VocIssueRow[] = [];
  for (const key of rowKeysOf(e, dim)) {
    const def = e.defOf(key);
    if (!def) continue;
    const row = e.rowOf(def, impact, items, withShare);
    if (row.measure.count === 0 && !row.trend.some((t) => t.count > 0) && sum(e.priorCounts(def)) === 0) continue;
    if (dim === "product" || dim === "market" || dim === "shop") row.top = topCategories(e, def.test);
    if (dim === "category") {
      const catId = def.categoryId!;
      const inner = [...e.spikes]
        .filter(([k]) => k.startsWith(`cell:${catId}:`) || k.startsWith(`mcell:${catId}:`))
        .map(([k, s]) => ({ key: k, name: e.defOf(k)?.name ?? k, state: s.state }));
      if (inner.length) row.inner = inner;
      const mine = e.subs.filter((s) => s.categoryId === catId);
      if (mine.length) {
        row.children = [...mine.map((s) => `sub:${s.id}`), `sub:${catId}:none`]
          .map((k) => e.rowOf(e.defOf(k)!, impact, items, true))
          .filter((c) => c.measure.count > 0 || sum(e.priorCounts(e.defOf(c.key)!)) > 0)
          .sort(byRatio);
      }
    }
    rows.push(row);
  }
  rows.sort(byRatio);
  const allDef = e.defOf("all")!;
  const totals = measureOf({ count: e.total, from: range.from, to: range.to, shipped: e.shippedFor({}), prior: e.priorCounts(allDef), hasHistory: e.hasHistory });
  const columns =
    dim === "cell"
      ? e.categories.filter((c) => rows.some((r) => r.categoryId === c.id)).map((c) => c.id)
      : undefined;
  return {
    generatedAt: now.toISOString(),
    scopeLabel: scopeLabel(scope),
    period: { from: range.from, to: range.to, weeks: round1(range.days / 7), baseFrom: e.hasHistory ? priorBlocks(range.from)[PRIOR_WEEKS - VOC_SPIKE.baseline].start : null, baseTo: e.hasHistory ? plusDays(range.from, -1) : null },
    dim,
    totals: { segments: totals, changed: rows.filter((r) => r.share?.changed).length, openItems: items.size },
    rows,
    ...(columns && { columns }),
  };
}

/** 段 → 页面上显示的一句原话引用 */
export async function quoteRefs(scope: VocScope, segs: Labeled[], n: number, shopName: (id: string) => string, preferred?: Map<string, string>): Promise<VocQuoteRef[]> {
  const picked = pickRepresentative(segs, Math.min(segs.length, n * 3));
  const quotes = await buyerQuotes(scope, picked, preferred);
  return picked
    .filter((s) => quotes.has(s.id))
    .slice(0, n)
    .map((s) => {
      const q = quotes.get(s.id)!;
      return { segmentId: s.id, messageId: q.messageId, text: q.text, translation: q.translation, platform: s.platform, market: s.market, shopName: shopName(s.shopId), day: s.day };
    });
}

/** 这一组本期与平时的拆分：now 本期段数，base 平时每周 × 本期周数（和 now 同一长度，可直接比） */
function breakdownsOf(e: Engine, test: (s: Labeled) => boolean, skip: string): VocIssueDetail["breakdowns"] {
  const nowSegs = e.counted(e.period).filter((x) => test(x.s)).map((x) => x.s);
  const baseSegs = e.counted(e.prior).filter((x) => x.g >= PRIOR_WEEKS - VOC_SPIKE.baseline && test(x.s)).map((x) => x.s);
  const subName = new Map(e.subs.map((s) => [s.id, s.name]));
  const dims: Record<"sub" | "product" | "market" | "shop" | "appeal", (s: Labeled) => [string, string] | null> = {
    sub: (s) => (s.subcategoryId && subName.has(s.subcategoryId) ? [`sub:${s.subcategoryId}`, subName.get(s.subcategoryId)!] : [`sub:${s.categoryId}:none`, "未细分"]),
    product: (s) => [`product:${s.productId ?? "none"}`, s.productId ? (e.productName.get(s.productId) ?? "已删除的产品") : "未识别产品"],
    market: (s) => [`market:${s.market}`, marketLabel(s.market)],
    shop: (s) => [`shop:${s.shopId}`, s.shopName],
    appeal: (s) => (s.appeal ? [`appeal:${s.appeal}`, ISSUE_APPEALS.find((a) => a.code === s.appeal)?.name ?? s.appeal] : null),
  };
  const out: VocIssueDetail["breakdowns"] = {};
  const scale = e.hasHistory ? e.weeksN / VOC_SPIKE.baseline : null;
  for (const [dim, of] of Object.entries(dims) as Array<[keyof typeof dims, (s: Labeled) => [string, string] | null]>) {
    if (dim === skip) continue;
    const rows = new Map<string, { key: string; name: string; now: number; base: number }>();
    for (const [list, field] of [
      [nowSegs, "now"],
      [baseSegs, "base"],
    ] as const) {
      for (const s of list) {
        const k = of(s);
        if (!k) continue;
        const r = rows.get(k[0]) ?? { key: k[0], name: k[1], now: 0, base: 0 };
        r[field] += 1;
        rows.set(k[0], r);
      }
    }
    if (rows.size < 2) continue;
    out[dim] = [...rows.values()].map((r) => ({ key: r.key, name: r.name, now: r.now, base: scale === null ? null : round1(r.base * scale) })).sort((a, b) => b.now - a.now || (b.base ?? 0) - (a.base ?? 0));
  }
  return out;
}

/** 行键对应的旧突增键（突增专题按它存） */
export function spikeKeyOfRow(key: string): string | null {
  const [kind, a, b] = key.split(":");
  if (kind === "cat") return vocSpikeKey(a, null);
  if (kind === "cell" && b && b !== "none") return vocSpikeKey(a, b);
  return null;
}
/** 旧突增键 → 行键 */
export const rowKeyOfSpike = (spikeKey: string) => {
  const [c, p] = spikeKey.split(":");
  return p === "*" ? `cat:${c}` : `cell:${c}:${p}`;
};

/** 范围里的标注：和这一行限定的产品、市场相关的 */
export async function annotationsIn(merchantId: string, from: string, to: string, productId: string | null, market: string | null): Promise<VocAnnotation[]> {
  const A = schema.vocAnnotation;
  const roots = await productRoots(merchantId);
  const found = await db()
    .select({ id: A.id, day: A.day, label: A.label, productId: A.productId, market: A.market, by: schema.user.name })
    .from(A)
    .leftJoin(schema.membership, eq(schema.membership.id, A.createdBy))
    .leftJoin(schema.user, eq(schema.user.id, schema.membership.userId))
    .where(and(eq(A.merchantId, merchantId), gte(A.day, from), sql`${A.day} <= ${to}`))
    .orderBy(A.day);
  return found
    .map((r) => ({ ...r, productId: r.productId && rootOf(roots, r.productId) }))
    .filter((r) => (r.productId === null || productId === null || r.productId === productId) && (r.market === null || market === null || r.market === market))
    .map((r) => ({ id: r.id, day: r.day, label: r.label, productId: r.productId, market: r.market, createdBy: r.by ?? null }));
}

export type VocDetailQuery = VocIssuesQuery & { key: string };

/** API-VOC-027：详情抽屉 */
export async function vocIssueDetail(ctx: MemberContext, q: VocDetailQuery, now = new Date()): Promise<VocIssueDetail> {
  const scope = vocScope(ctx);
  const f = filtersOf(scope, q);
  const range = resolveRange(scope.tz, { weeks: q.weeks, from: q.from, to: q.to }, now);
  return detailOf(scope, range, f, q.key, now);
}

export async function detailOf(scope: VocScope, range: VocRange, f: VocFilters, key: string, now = new Date()): Promise<VocIssueDetail> {
  const e = await buildEngine(scope, range, f, now);
  await e.loadFor([key]);
  const def = e.defOf(key);
  if (!def) throw notFound("这一项不存在，或不在你的范围里。");
  const [impactData, items] = await Promise.all([e.loadImpact(), openItemsByKey(scope)]);
  const row = e.rowOf(def, impactData, items, !def.facet && !key.startsWith("product:") && !key.startsWith("market:") && !key.startsWith("shop:"));
  const sp = e.spikes.get(key);
  const nowSegs = e.periodSegs(def);
  const priorSlots = e.counted(e.prior).filter((x) => def.test(x.s));
  const baseSegs = e.hasHistory ? priorSlots.filter((x) => x.g >= PRIOR_WEEKS - VOC_SPIKE.baseline).map((x) => x.s) : null;
  const impact: VocImpact = impactOf(nowSegs, baseSegs, impactData, { productId: def.productId, from: range.from, to: range.to, today: e.today, baseWeeks: VOC_SPIKE.baseline });
  const handedNow = nowSegs.filter((s) => s.handedOff).length;
  const handedBase = baseSegs?.filter((s) => s.handedOff).length ?? 0;
  const skip = key.split(":")[0] === "cell" ? "product" : key.split(":")[0];
  const shopName = (id: string) => e.shopById.get(id)?.name ?? "";
  let preferred: Map<string, string> | undefined;
  if (key.startsWith("need:")) {
    const facets = await e.loadFacets();
    preferred = new Map(nowSegs.flatMap((s) => {
      const n = facets.get(s.id)?.facets?.needs.find((x) => x.id === key.slice(5));
      return n?.quote ? [[s.id, n.quote] as [string, string]] : [];
    }));
  }
  const [quotes, annotations, item, reportId] = await Promise.all([
    quoteRefs(scope, nowSegs, DETAIL_QUOTES, shopName, preferred),
    annotationsIn(scope.merchantId, row.trend[0]?.start ?? range.from, range.to, def.productId, key.startsWith("mcell:") ? key.split(":")[2] : (f.market ?? null)),
    latestItem(scope, key),
    reportOf(scope.merchantId, key, e.spikeWeeks.at(-1)?.start),
  ]);
  return {
    row,
    why: sp?.why ?? null,
    peers: sp?.peers ?? null,
    handoff: nowSegs.length ? { now: handedNow / nowSegs.length, base: baseSegs && baseSegs.length ? handedBase / baseSegs.length : null } : null,
    breakdowns: breakdownsOf(e, def.test, skip),
    impact,
    quotes,
    annotations,
    item,
    reportId,
  };
}

/** API-VOC-028：单组影响明细 */
export async function vocImpact(ctx: MemberContext, q: VocDetailQuery, now = new Date()): Promise<VocImpact> {
  const d = await vocIssueDetail(ctx, q, now);
  return d.impact!;
}

async function reportOf(merchantId: string, key: string, week: string | undefined): Promise<string | null> {
  const spikeKey = spikeKeyOfRow(key);
  if (!spikeKey || !week) return null;
  const R = schema.vocSpikeReport;
  const [r] = await db().select({ id: R.id }).from(R).where(and(eq(R.merchantId, merchantId), eq(R.week, week), eq(R.spikeKey, spikeKey))).limit(1);
  return r?.id ?? null;
}

/** 这个键最近的一件事项（未关闭的优先）；items.ts 负责拼成 VocItem */
async function latestItem(scope: VocScope, key: string) {
  const { itemForKey } = await import("./items");
  return itemForKey(scope, key);
}

/** 一周的时段（周一到周日），给本周视图、事项、周一任务用 */
export function weekRange(tz: string, monday: string, now = new Date()): VocRange {
  return datesRange(tz, monday, plusDays(monday, 6), now);
}
