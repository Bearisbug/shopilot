// 买家之声中文提问的执行（voc2 §7.4 第 3 步）：按意图的指标分派到现有统计函数，回答里的每个数都由这里算，不经模型。
// 口径同统计页：按提问人（或打开人）的店铺范围、合并纠错、剔除「不是买家的问题」；会话数按 aggregate 的去重（同一组里同一单同一类只算一次）；
// 功能、需求、竞品、场景、售前下单率沿用各自页面的口径（不去重）。多选筛选（几个产品、几个市场）在这里按「任一命中」放宽。
import { inArray } from "drizzle-orm";
import { ISSUE_APPEALS } from "@/contracts/issues";
import { VOC_DEFAULT_WEEKS, VOC_SPIKE, VOC_TEAM_LABEL, ofName, type VocWeek } from "@/contracts/voc";
import type { VocAskIntent } from "@/contracts/voc-ai";
import { VOC_CONCERNS, VOC_SCENES } from "@/contracts/voc-insights";
import { lensQs } from "@/contracts/voc-pages";
import type { VocLens, VocMoney, VocQuoteRef, VocReliability } from "@/contracts/voc-v2";
import { db, schema } from "@/server/db/client";
import { categoriesOf } from "@/server/issues/categories";
import { featuresOf, subcategoriesOf } from "@/server/issues/catalog";
import { catalog, facetSegments } from "@/server/issues/facets";
import { competitorRows, featureRows, needRows, type FacetSeg } from "@/server/issues/facets-calc";
import { weekIndex } from "./calc";
import { datesRange, dayIn, monthRange, plusDays, weeksRange, type VocRange } from "./date-period";
import { impactLiteOf, impactOf, loadImpactData } from "./impact";
import { segmentSignals, vocInsights } from "./insights";
import { plainQuoteRefs } from "./quotes";
import { rateOf, type DayCounts } from "./rates";
import { productRoots, rootOf } from "@/server/products/family";
import { aggregate, loadSegments, loadSpan, marketLabel, productRefs, shippedDaily, shippedOfProducts, skuIndex, spikes, type Labeled, type Shipped, type VocScope } from "./service";
import { categoryTeams, teamOf } from "./teams";

/**
 * 一行结果：value 是排序和画图用的数，display 是表里显示的写法；count 是这一行的会话数（不适用为 null）。
 * 按倍数排时 ratio 是本期比前一段的倍数；两段对比时 other 是对比那段可直接和 value 比的数
 */
export type AskRow = { key: string; name: string; value: number | null; display: string; count: number | null; href: string | null; extra?: Record<string, string>; ratio?: number | null; other?: number | null };
export type AskResult = {
  range: VocRange;
  /** 值的单位：段、‰、%、单、次、倍 */
  unit: string;
  rows: AskRow[];
  /** 表格里另加的列（金额、售后单等） */
  extraColumns: Array<{ key: string; label: string }>;
  quotes: VocQuoteRef[];
  sample: { segments: number; reliability: VocReliability; note: string | null };
  /** 这次用到的指标口径（voc-metrics 的 key） */
  metrics: string[];
  /** 按比前一段的倍数排了（extra 里有 prev、change） */
  ratio?: boolean;
  /**
   * 两段对比：对比的那段；perWeek 为真时两段天数不同，value 与 other 都折成每周平均（extra 里有 other、change）。
   * total 是数量类两段的合计（先加原始数再折算，不受各行四舍五入影响），比例类为 null
   */
  compare?: { range: VocRange; perWeek: boolean; total: { cur: number; other: number } | null };
};

const round1 = (n: number) => Math.round(n * 10) / 10;
const pctOf = (a: number, b: number) => (b > 0 ? round1((a / b) * 100) : null);
const fmt = (n: number) => round1(n).toLocaleString("en-US", { maximumFractionDigits: 1 });
const QUOTES = 3;

/** 意图里的时段：没给就是近 4 周 */
export function rangeOfIntent(tz: string, period: VocAskIntent["period"], now = new Date()): VocRange {
  if (!period) return weeksRange(tz, VOC_DEFAULT_WEEKS, now);
  if ("weeks" in period) return weeksRange(tz, period.weeks, now);
  if ("month" in period) return monthRange(tz, period.month, now);
  return datesRange(tz, period.from, period.to, now);
}

const mergeDays = (maps: Array<DayCounts | undefined>): DayCounts => {
  const out: DayCounts = new Map();
  for (const m of maps) for (const [d, n] of m ?? []) out.set(d, (out.get(d) ?? 0) + n);
  return out;
};

/** 各段的诉求（段上 AI 抽的，纠错不改诉求） */
async function appealsOf(ids: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  for (let i = 0; i < ids.length; i += 1000) {
    const rows = await db().select({ id: schema.segment.id, appeal: schema.segment.issueAppeal }).from(schema.segment).where(inArray(schema.segment.id, ids.slice(i, i + 1000)));
    for (const r of rows) out.set(r.id, r.appeal);
  }
  return out;
}

/** 数量类的单位：两段天数不同时折成每周平均再比；比例类（‰、%、倍）直接比 */
const COUNT_UNITS = new Set(["段", "次", "单", ""]);

/** 两段对比的变化：数量说多了少了，比例说高了低了 */
export function changeText(a: number | null, b: number | null, count: boolean): string {
  if (a === null || b === null) return "—";
  if (b === 0) return a === 0 ? "都没有" : "之前没有";
  const p = Math.round(((a - b) / b) * 100);
  if (p === 0) return "持平";
  return `${p > 0 ? (count ? "多了" : "高了") : count ? "少了" : "低了"} ${Math.abs(p)}%`;
}

/** 执行意图；带 compare 时本期和对比的那段各算一次，按行合并 */
export async function runAsk(scope: VocScope, intent: VocAskIntent, now = new Date()): Promise<AskResult> {
  if (!intent.compare) return runOnce(scope, intent, now);
  const cur = await runOnce(scope, { ...intent, compare: null }, now);
  const period = intent.compare === "prev" ? { from: cur.range.prev.from, to: cur.range.prev.to } : intent.compare;
  const other = await runOnce(scope, { ...intent, compare: null, period, limit: null }, now);
  const count = COUNT_UNITS.has(cur.unit);
  const perWeek = count && cur.range.days !== other.range.days;
  const norm = (v: number | null, days: number) => (v === null || !perWeek ? v : round1((v / days) * 7));
  const shown = (display: string, v: number | null) => (perWeek && v !== null ? `${display}（每周 ${fmt(v)}）` : display);
  const zero = count ? 0 : null;
  const zeroText = count ? `0${cur.unit ? ` ${cur.unit}` : ""}` : "—";
  const otherBy = new Map(other.rows.map((r) => [r.key, r]));
  const rowOf = (r: AskRow, o: AskRow | undefined): AskRow => {
    const a = norm(r.value, cur.range.days);
    const b = o ? norm(o.value, other.range.days) : zero;
    return { ...r, value: a, display: shown(r.display, a), other: b, extra: { ...r.extra, other: o ? shown(o.display, b) : zeroText, change: changeText(a, b, count) } };
  };
  const rows = [...cur.rows.map((r) => rowOf(r, otherBy.get(r.key))), ...other.rows.filter((o) => !cur.rows.some((r) => r.key === o.key)).map((o) => rowOf({ ...o, value: zero, display: zeroText, count: zero }, o))];
  const sum = (xs: AskRow[]) => xs.reduce((n, x) => n + (x.value ?? 0), 0);
  const total = count ? { cur: norm(sum(cur.rows), cur.range.days)!, other: norm(sum(other.rows), other.range.days)! } : null;
  return { ...cur, rows: rows.slice(0, intent.limit ?? 50), extraColumns: [], compare: { range: other.range, perWeek, total } };
}

async function runOnce(scope0: VocScope, intent: VocAskIntent, now: Date): Promise<AskResult> {
  const metric = intent.metric!;
  const group = intent.group ?? "none";
  const roots = await productRoots(scope0.merchantId);
  const f = { ...intent.filters, productIds: [...new Set(intent.filters.productIds.map((id) => rootOf(roots, id)))] };
  const scope: VocScope = f.shopIds.length ? { ...scope0, shopIds: scope0.shopIds === null ? f.shopIds : f.shopIds.filter((id) => scope0.shopIds!.includes(id)) } : scope0;
  const range = rangeOfIntent(scope.tz, intent.period, now);
  const span = loadSpan(range, scope.tz);
  const [{ segs }, idx, categories, products, subs, teams] = await Promise.all([
    loadSegments(scope, span, undefined, now),
    skuIndex(scope.merchantId),
    categoriesOf(scope.merchantId),
    productRefs(scope.merchantId),
    subcategoriesOf(scope.merchantId),
    categoryTeams(scope.merchantId),
  ]);
  const nm = {
    category: new Map(categories.map((c) => [c.id, c.name])),
    product: new Map(products.map((p) => [p.id, p.name])),
    sub: new Map(subs.map((s) => [s.id, s.name])),
    shop: new Map(segs.map((s) => [s.shopId, s.shopName])),
  };
  const inRange = (s: Labeled) => s.day >= range.from && s.day <= range.to;
  const inPrev = (s: Labeled) => s.day >= range.prev.from && s.day <= range.prev.to;
  const ratioSort = intent.sort === "ratio" && group !== "none" && group !== "week";
  const basePass = (s: Labeled) =>
    !s.excluded &&
    (!f.markets.length || f.markets.includes(s.market)) &&
    (!f.productIds.length || (s.productId !== null && f.productIds.includes(s.productId))) &&
    (!f.categoryIds.length || f.categoryIds.includes(s.categoryId)) &&
    (!f.subcategoryIds.length || (s.subcategoryId !== null && f.subcategoryIds.includes(s.subcategoryId))) &&
    (!f.stage || s.stage === f.stage);
  let passing = segs.filter(basePass);
  // 场景：只留买家说到这些场景的会话（场景按买家消息认，口径同售前与场景页）
  const scenes = f.scenes ?? [];
  if (scenes.length) {
    const near = passing.filter((s) => inRange(s) || inPrev(s));
    const sig = await segmentSignals(scope, near);
    passing = near.filter((s) => scenes.some((x) => x === sig.get(s.id)?.scene));
  }
  const appeals = await appealsOf(passing.filter((s) => inRange(s) || (ratioSort && inPrev(s))).map((s) => s.id));
  // 诉求：intent、appeal 两个指标用它挑要数的段，其余指标把它当筛选
  const appealSet: Set<string> | null =
    metric === "intent" ? new Set(f.appeal ? [f.appeal] : ["refund", "exchange"]) : metric === "appeal" ? (f.appeal ? new Set([f.appeal]) : null) : f.appeal ? new Set([f.appeal]) : null;
  const appealOk = (s: Labeled) => !appealSet || (metric === "appeal" && group === "none") || appealSet.has(appeals.get(s.id) ?? "");

  // 去重：和 aggregate 一样，同一组里同一单同一类只留最早一段
  const dedupe = (xs: Labeled[], weeks: VocWeek[]): Labeled[] => {
    const out: Labeled[] = [];
    const seen = new Set<string>();
    for (const s of xs) {
      const w = weekIndex(s.day, weeks);
      if (w < 0) continue;
      if (s.orderKey) {
        const k = `${w}:${s.categoryId}:${s.orderKey}`;
        if (seen.has(k)) continue;
        seen.add(k);
      }
      out.push(s);
    }
    return out;
  };
  const kept = dedupe(passing, range.weeks);
  const target = kept.filter(appealOk);

  const q = (lens: VocLens, extra = "") => `/voc?${lensQs(lens)}&from=${range.from}&to=${range.to}${f.markets.length === 1 ? `&market=${f.markets[0]}` : ""}${extra}`;
  const keyOf = (s: Labeled): string => {
    switch (group) {
      case "week":
        return String(weekIndex(s.day, range.weeks));
      case "category":
        return s.categoryId;
      case "subcategory":
        return s.subcategoryId ?? "none";
      case "product":
        return s.productId ?? "none";
      case "market":
        return s.market;
      case "shop":
        return s.shopId;
      case "appeal":
        return appeals.get(s.id) ?? "other";
      default:
        return "all";
    }
  };
  const nameOf = (k: string): string => {
    switch (group) {
      case "week": {
        const w = range.weeks[Number(k)];
        return w ? `${w.start.slice(5)} 那周` : k;
      }
      case "category":
        return nm.category.get(k) ?? "已删除的类别";
      case "subcategory":
        return k === "none" ? "未细分" : (nm.sub.get(k) ?? "已删除的二级");
      case "product":
        return k === "none" ? "未识别产品" : (nm.product.get(k) ?? "产品");
      case "market":
        return marketLabel(k);
      case "shop":
        return nm.shop.get(k) ?? "店铺";
      case "appeal":
        return ISSUE_APPEALS.find((a) => a.code === k)?.name ?? k;
      default:
        return "全部";
    }
  };
  const hrefOf = (k: string): string | null => {
    switch (group) {
      case "week": {
        const w = range.weeks[Number(k)];
        return w ? `/voc?${lensQs("issue")}&from=${w.start}&to=${w.end ?? plusDays(w.start, 6)}` : null;
      }
      case "category":
        return q("issue", `&d=${encodeURIComponent(`cat:${k}`)}`);
      case "subcategory":
        return k === "none" ? null : q("issue", `&d=${encodeURIComponent(`sub:${k}`)}`);
      case "product":
        return k === "none" ? q("product") : q("product", `&d=${encodeURIComponent(`product:${k}`)}`);
      case "market":
        return `/voc?${lensQs("issue")}&from=${range.from}&to=${range.to}&market=${k}`;
      case "shop":
        return q("issue", `&shopId=${k}`);
      case "appeal":
        return q("issue", `&dim=appeal`);
      default:
        return q("issue");
    }
  };
  const groupOf = (xs: Labeled[]) => {
    const m = new Map<string, Labeled[]>();
    for (const s of xs) {
      const k = keyOf(s);
      m.set(k, [...(m.get(k) ?? []), s]);
    }
    return m;
  };
  const groups = new Map<string, Labeled[]>();
  if (group === "week") range.weeks.forEach((_, i) => groups.set(String(i), []));
  for (const [k, xs] of groupOf(target)) groups.set(k, xs);

  const reliability = (n: number): AskResult["sample"] => ({ segments: n, reliability: n === 0 ? "none" : n < VOC_SPIKE.minCount ? "low" : "ok", note: n === 0 ? "没有符合条件的会话" : n < VOC_SPIKE.minCount ? `不到 ${VOC_SPIKE.minCount} 段` : null });
  const quotesOf = async (xs: Labeled[]) => (intent.wantQuotes || metric === "quotes" ? plainQuoteRefs(scope, xs, QUOTES) : []);
  // 按倍数排：本期够 VOC_SPIKE.minCount 段的排前面（几段的小类别倍数容易虚高），再按倍数，之前没有的排在有倍数的后面
  const enough = (r: AskRow) => ((r.count ?? 0) >= VOC_SPIKE.minCount ? 1 : 0);
  const sortRows = (rows: AskRow[]) =>
    group === "week"
      ? rows
      : [...rows].sort(
          (a, b) =>
            (rows.some((r) => r.ratio !== undefined) ? enough(b) - enough(a) || (b.ratio ?? -Infinity) - (a.ratio ?? -Infinity) : 0) ||
            (b.value ?? -Infinity) - (a.value ?? -Infinity) ||
            (b.count ?? 0) - (a.count ?? 0) ||
            a.name.localeCompare(b.name),
        );
  const done = async (unit: string, rows: AskRow[], metrics: string[], sampleSegs: Labeled[], extraColumns: AskResult["extraColumns"] = []): Promise<AskResult> => {
    const sorted = sortRows(rows).slice(0, intent.limit ?? 50);
    const first = sorted[0] ? (groups.get(sorted[0].key) ?? sampleSegs) : sampleSegs;
    return { range, unit, rows: sorted, extraColumns, quotes: await quotesOf(group === "none" || group === "week" ? sampleSegs : first), sample: reliability(sampleSegs.length), metrics };
  };

  // ── 会话数、问题率、转人工、占比、想退款或换货、诉求 ──
  if (["segments", "rate", "handoff", "share", "intent", "appeal"].includes(metric)) {
    if (metric === "appeal" && group === "none") {
      const byAppeal = new Map<string, number>();
      for (const s of target) byAppeal.set(appeals.get(s.id) ?? "other", (byAppeal.get(appeals.get(s.id) ?? "other") ?? 0) + 1);
      const rows = ISSUE_APPEALS.filter((a) => byAppeal.get(a.code)).map((a) => ({ key: a.code, name: a.name, value: byAppeal.get(a.code)!, display: `${byAppeal.get(a.code)} 段`, count: byAppeal.get(a.code)!, href: q("issue", `&dim=appeal`) }));
      return done("段", rows, ["segments"], target);
    }
    let shipFor: (k: string, from: string, to: string) => DayCounts | undefined = () => undefined;
    if (metric === "rate") {
      const shippedOf = async (s: VocScope, market?: string) => shippedDaily(s, span, idx, market);
      const byMarket = async (ms: string[]): Promise<Shipped[]> => Promise.all(ms.map((m) => shippedOf(scope, m)));
      const pickAll = (xs: Shipped[]) => (f.productIds.length ? mergeDays(xs.map((x) => shippedOfProducts(x, f.productIds))) : mergeDays(xs.map((x) => x.all)));
      if (group === "market") {
        const ms = [...groups.keys()];
        const each = await byMarket(ms);
        const m = new Map(ms.map((k, i) => [k, pickAll([each[i]])]));
        shipFor = (k) => m.get(k);
      } else if (group === "shop") {
        const ks = [...groups.keys()];
        const each = await Promise.all(ks.map((id) => shippedOf({ ...scope, shopIds: [id] }, f.markets.length === 1 ? f.markets[0] : undefined)));
        const m = new Map(ks.map((k, i) => [k, pickAll([each[i]])]));
        shipFor = (k) => m.get(k);
      } else {
        const base = f.markets.length > 1 ? await byMarket(f.markets) : [await shippedOf(scope, f.markets[0])];
        if (group === "product") {
          const m = new Map([...groups.keys()].map((k) => [k, mergeDays(base.map((x) => x.byProduct.get(k)))]));
          shipFor = (k) => (k === "none" ? undefined : m.get(k));
        } else {
          const all = pickAll(base);
          shipFor = () => all;
        }
      }
    }
    const measure = (k: string, xs: Labeled[], from: string, to: string, total: number): { value: number | null; display: string } => {
      const n = xs.length;
      if (metric === "rate") {
        const value = rateOf(n, from, to, shipFor(k, from, to));
        return { value, display: value === null ? `— （发货不够，${n} 段）` : `${fmt(value)}‰` };
      }
      if (metric === "handoff" || metric === "share") {
        const value = pctOf(metric === "handoff" ? xs.filter((s) => s.handedOff).length : n, metric === "handoff" ? n : total);
        return { value, display: value === null ? "—" : `${fmt(value)}%` };
      }
      return { value: n, display: `${n} 段` };
    };
    const total = target.length;
    // 按倍数排：和紧挨着的前一段（天数相同）比，口径同本期
    const prevTarget = ratioSort ? dedupe(passing, range.prev.groups).filter(appealOk) : [];
    const prevGroups = groupOf(prevTarget);
    const rows: AskRow[] = [...groups].map(([k, xs]) => {
      const w = group === "week" ? range.weeks[Number(k)] : null;
      const from = w ? w.start : range.from;
      const to = w ? (w.end ?? plusDays(w.start, 6)) : range.to;
      const { value, display } = measure(k, xs, from, to, total);
      const row: AskRow = { key: k, name: nameOf(k), value, display, count: xs.length, href: hrefOf(k) };
      if (!ratioSort) return row;
      const p = measure(k, prevGroups.get(k) ?? [], range.prev.from, range.prev.to, prevTarget.length);
      const ratio = value !== null && p.value ? round1(value / p.value) : null;
      return { ...row, ratio, extra: { prev: p.display, change: ratio !== null ? `×${fmt(ratio)}` : p.value === 0 && value ? "之前没有" : "—" } };
    });
    const unit = metric === "rate" ? "‰" : metric === "handoff" || metric === "share" ? "%" : "段";
    const metrics = { segments: ["segments"], rate: ["rate", "segments"], handoff: ["handoff", "segments"], share: ["share", "segments"], intent: ["intent"], appeal: ["intent"] }[metric as "segments"];
    const result = await done(unit, group === "none" && !rows.length ? [{ key: "all", name: "全部", value: metric === "segments" || metric === "intent" || metric === "appeal" ? 0 : null, display: metric === "segments" ? "0 段" : "—", count: 0, href: hrefOf("all") }] : rows, metrics, target);
    if (!ratioSort) return result;
    return { ...result, ratio: true, extraColumns: [{ key: "prev", label: `前一段（${range.prev.from.slice(5)} 至 ${range.prev.to.slice(5)}）` }, { key: "change", label: "倍数" }] };
  }

  // ── 涉及订单、金额、售后单 ──
  if (metric === "amount" || metric === "afterSales") {
    const g = group === "sku" ? new Map([["all", target]]) : groups.size ? groups : new Map([["all", target]]);
    // 口径同问题表（impact.ts）：限定到一个产品时只算对得上这个产品的商品行，金额折人民币
    const data = await loadImpactData(scope.merchantId, [...g.values()].flat().flatMap((s) => (s.orderKey ? [s.orderKey] : [])), idx);
    const only = f.productIds.length === 1 ? f.productIds[0] : null;
    const productOf = (k: string) => (group === "product" ? (k === "none" ? null : k) : only);
    const impact = new Map([...g].map(([k, xs]) => [k, impactLiteOf(xs, data, productOf(k))]));
    const money = (m: VocMoney) => (m.cny > 0 ? `约 ¥${fmt(Math.round(m.cny))}` : m.unconverted.map((c) => `${c} ${fmt(Math.round(m.byCurrency[c]))}`).join("、") || "—");
    const extraColumns = [
      { key: "orders", label: "涉及订单" },
      { key: "amount", label: "涉及金额（估算）" },
      { key: "afterSales", label: "售后单" },
      { key: "match", label: "对上订单" },
    ];
    let rows: AskRow[];
    if (group === "sku") {
      const skus = impactOf(target, null, data, { productId: only, from: range.from, to: range.to, today: dayIn(scope.tz, now), baseWeeks: VOC_SPIKE.baseline }).skus;
      rows = skus.map((s) => ({ key: s.sellerSku ?? "none", name: s.sellerSku ?? "没填卖家 SKU", value: s.orders, display: `${s.orders} 单`, count: null, href: null, extra: { orders: `${s.orders} 单`, amount: money(s.amount) } }));
    } else {
      rows = [...impact].map(([k, x]) => ({
        key: k,
        name: nameOf(k),
        value: metric === "amount" ? (x.amount.cny > 0 ? x.amount.cny : x.orders) : x.afterSales,
        display: metric === "amount" ? money(x.amount) : `${x.afterSales} 单`,
        count: (g.get(k) ?? []).length,
        href: hrefOf(k),
        extra: { orders: `${x.orders} 单`, amount: money(x.amount), afterSales: `${x.afterSales} 单${x.afterSales ? `，${money(x.afterSalesAmount)}` : ""}`, match: `${Math.round(x.matchRate * 100)}%` },
      }));
    }
    return done(metric === "amount" ? "" : "单", rows, ["orders", "amount", "afterSales", "match"], target, extraColumns);
  }

  // ── 功能口碑、买家想要的、竞品：沿用功能与需求、竞品页的口径（不去重） ──
  if (metric === "feature" || metric === "need" || metric === "rival") {
    const passIds = new Set(passing.filter((s) => appealOk(s)).map((s) => s.id));
    const [split, cat, features] = await Promise.all([facetSegments(scope, { cur: { from: range.from, to: range.to }, prev: range.prev, base: range.prev }, {}, segs), catalog(scope.merchantId, scope), featuresOf(scope.merchantId)]);
    const cur = split.cur.filter((s) => passIds.has(s.id));
    const prev = split.prev.filter((s) => passIds.has(s.id));
    const weeks = range.days / 7;
    const sampleSegs = passing.filter((s) => inRange(s) && appealOk(s));
    const perProduct = (count: (s: FacetSeg) => number): AskRow[] => {
      const m = new Map<string, number>();
      for (const s of cur) if (s.productId) m.set(s.productId, (m.get(s.productId) ?? 0) + count(s));
      return [...m].filter(([, n]) => n > 0).map(([k, n]) => ({ key: k, name: nm.product.get(k) ?? "产品", value: n, display: `${n} ${metric === "feature" ? "次" : "段"}`, count: null, href: q("product", `&d=${encodeURIComponent(`product:${k}`)}`) }));
    };
    if (metric === "feature") {
      const att = f.attitude;
      const featureId = new Map(features.map((x) => [x.name, x.id]));
      if (group === "product") return done("次", perProduct((s) => (s.facets?.features ?? []).filter((x) => !att || x.attitude === att).length), ["feature"], sampleSegs);
      const acc = new Map<string, { ask: number; praise: number; complain: number; products: Set<string> }>();
      for (const p of featureRows(cur, prev, cat, weeks).products) {
        for (const r of p.rows) {
          const a = acc.get(r.name) ?? { ask: 0, praise: 0, complain: 0, products: new Set<string>() };
          a.ask += r.ask;
          a.praise += r.praise;
          a.complain += r.complain;
          a.products.add(p.productId);
          acc.set(r.name, a);
        }
      }
      const rows = [...acc].map(([name, a]) => {
        const v = att ? a[att] : a.ask + a.praise + a.complain;
        const fid = featureId.get(name);
        const only = a.products.size === 1 ? [...a.products][0] : null;
        return { key: name, name, value: v, display: `${v} 次`, count: null, href: fid && only ? q("feature", `&d=${encodeURIComponent(`feature:${fid}:${only}`)}`) : q("feature"), extra: { ask: `${a.ask}`, praise: `${a.praise}`, complain: `${a.complain}` } };
      });
      return done("次", rows.filter((r) => r.value > 0), ["feature"], sampleSegs, [
        { key: "ask", label: "问" },
        { key: "praise", label: "夸" },
        { key: "complain", label: "抱怨" },
      ]);
    }
    if (metric === "need") {
      if (group === "product") return done("段", perProduct((s) => ((s.facets?.needs ?? []).some((n) => cat.needs.has(n.id)) ? 1 : 0)), ["need"], sampleSegs);
      const rows = needRows(cur, prev, cat, weeks).map((n) => ({ key: n.needId, name: n.name, value: n.now, display: `${n.now} 段`, count: n.now, href: q("feature", `&d=${encodeURIComponent(`need:${n.needId}`)}`), extra: { prev: `${n.prev} 段`, verdict: n.verdict === "cannot" ? "做不到" : "买家问有没有" } }));
      return done("段", rows, ["need"], sampleSegs, [
        { key: "prev", label: "上一段" },
        { key: "verdict", label: "判断" },
      ]);
    }
    if (group === "product") return done("段", perProduct((s) => ((s.facets?.competitors ?? []).some((c) => cat.competitors.has(c.id)) ? 1 : 0)), ["rival"], sampleSegs);
    const rows = competitorRows(cur, prev, cat).map((c) => ({ key: c.competitorId, name: c.name, value: c.now, display: `${c.now} 段`, count: c.now, href: q("rival", `&d=${encodeURIComponent(`rival:${c.competitorId}`)}`), extra: { prev: `${c.prev} 段`, aspects: c.aspects.join("、") || "—" } }));
    return done("段", rows, ["rival"], sampleSegs, [
      { key: "prev", label: "上一段" },
      { key: "aspects", label: "比的方面" },
    ]);
  }

  // ── 售前下单率、售前顾虑、使用场景：沿用售前与场景页的口径（不去重） ──
  if (metric === "presaleRate" || metric === "scene" || metric === "concern") {
    const cur = passing.filter((s) => inRange(s) && appealOk(s));
    const prev = passing.filter((s) => s.day >= range.prev.from && s.day <= range.prev.to && appealOk(s));
    const sceneQ = scenes.length === 1 ? `&evs=${scenes[0]}` : "";
    const productHref = (k: string) => q("presale", `&ev=1${sceneQ}${k === "none" ? "" : `&evp=${k}`}`);
    const productName = (k: string) => (k === "none" ? "未识别产品" : (nm.product.get(k) ?? "产品"));
    /** 按产品或市场数段；kind 选数场景还是顾虑 */
    const countBy = async (xs: Labeled[], kind: "scene" | "concern") => {
      const sig = await segmentSignals(scope, xs);
      const hit = xs.filter((s) => sig.get(s.id)?.[kind]);
      const m = new Map<string, number>();
      for (const s of hit) {
        const k = group === "market" ? s.market : (s.productId ?? "none");
        m.set(k, (m.get(k) ?? 0) + 1);
      }
      const rows = [...m].map(([k, n]) => ({ key: k, name: group === "market" ? marketLabel(k) : productName(k), value: n, display: `${n} 段`, count: n, href: group === "market" ? `/voc?${lensQs("presale")}&from=${range.from}&to=${range.to}&market=${k}` : productHref(k) }));
      return { rows, hit };
    };
    if (metric === "concern") {
      const pre = cur.filter((s) => s.stage === "presale");
      if (group !== "concern") {
        const { rows, hit } = await countBy(pre, "concern");
        return done("段", rows, ["segments"], hit);
      }
      const ins = await vocInsights(scope, pre, null, products, now);
      const rows = ins.concerns.rows.map((r) => ({
        key: r.concern,
        name: VOC_CONCERNS[r.concern].name,
        value: r.count,
        display: `${r.count} 段`,
        count: r.count,
        href: q("presale", `&ev=1&evcn=${r.concern}`),
        extra: { share: `${fmt(r.share * 100)}%`, rate: r.rate === null ? "—" : `${fmt(r.rate * 100)}%（满 7 天 ${r.eligible} 段）` },
      }));
      return done("段", rows, ["segments", "presaleRate"], pre, [
        { key: "share", label: "占售前会话" },
        { key: "rate", label: "满 7 天下单率" },
      ]);
    }
    if (metric === "scene" && group === "product") {
      const { rows, hit } = await countBy(cur, "scene");
      return done("段", rows, ["scene"], hit);
    }
    if (metric === "presaleRate" && group === "market") {
      const m = new Map<string, { e: number; c: number }>();
      for (const s of cur) {
        if (!s.eligible) continue;
        const x = m.get(s.market) ?? { e: 0, c: 0 };
        x.e += 1;
        if (s.converted) x.c += 1;
        m.set(s.market, x);
      }
      const rows = [...m].map(([k, x]) => ({ key: k, name: marketLabel(k), value: pctOf(x.c, x.e), display: `${fmt(pctOf(x.c, x.e) ?? 0)}%（满 7 天 ${x.e} 段）`, count: x.e, href: `/voc?${lensQs("presale")}&from=${range.from}&to=${range.to}&market=${k}` }));
      return done("%", rows, ["presaleRate"], cur.filter((s) => s.stage === "presale"));
    }
    const ins = await vocInsights(scope, cur, prev, products, now);
    if (metric === "presaleRate") {
      const rows = ins.concerns.rows.map((r) => ({
        key: r.concern,
        name: VOC_CONCERNS[r.concern].name,
        value: r.rate === null ? null : round1(r.rate * 100),
        display: r.rate === null ? `—（满 7 天 0 段）` : `${fmt(r.rate * 100)}%（满 7 天 ${r.eligible} 段）`,
        count: r.count,
        href: q("presale", `&ev=1&evcn=${r.concern}`),
      }));
      return done("%", rows, ["presaleRate"], cur.filter((s) => s.stage === "presale"));
    }
    if (group === "productCategory") {
      const rows = ins.groups.map((g) => ({ key: g.category ?? "none", name: g.kind === "unmatched" ? "未识别产品" : g.category || "没填类目", value: g.total, display: `${g.total} 段`, count: g.total, href: q("presale") }));
      return done("段", rows, ["scene"], cur);
    }
    const acc = new Map<string, number>();
    for (const g of ins.groups) for (const r of g.rows) acc.set(r.scene, (acc.get(r.scene) ?? 0) + r.count);
    const rows = [...acc].map(([k, n]) => ({ key: k, name: VOC_SCENES[k as keyof typeof VOC_SCENES] ?? k, value: n, display: `${n} 段`, count: n, href: q("presale", `&ev=1&evs=${k}`) }));
    return done("段", rows, ["scene"], cur);
  }

  // ── 突增：本期里最后一个完整周 ──
  if (metric === "spike") {
    if (!range.spikeWeeks.length) return { ...(await done("倍", [], ["rate"], [])), sample: { segments: 0, reliability: "none", note: "这段时间里还没有过完的整周" } };
    const shipped = await shippedDaily(scope, span, idx, f.markets.length === 1 ? f.markets[0] : undefined);
    const agg = aggregate(segs, range.spikeWeeks, { market: f.markets.length === 1 ? f.markets[0] : undefined });
    const team = teamOf(categories, teams);
    const list = spikes(agg, shipped, products, team).filter((s) => (!f.categoryIds.length || f.categoryIds.includes(s.categoryId)) && (!f.productIds.length || s.productId === null || f.productIds.includes(s.productId)));
    const rows = list.map((s) => ({
      key: s.key,
      name: s.productId === null ? `${nm.category.get(s.categoryId) ?? "已删除的类别"}（全部产品）` : ofName(nm.product.get(s.productId) ?? "产品", nm.category.get(s.categoryId) ?? "已删除的类别"),
      value: s.ratio,
      display: `${s.basis === "rate" ? `${s.rate}‰，平时 ${s.baseRate}‰` : `${s.count} 段，平时 ${s.base} 段`}`,
      count: s.count,
      href: q("issue", `&d=${encodeURIComponent(s.productId === null ? `cat:${s.categoryId}` : `cell:${s.categoryId}:${s.productId}`)}`),
      extra: { state: s.state === "confirm" ? "确认突增" : "观察中", team: VOC_TEAM_LABEL[s.team] },
    }));
    const week = range.spikeWeeks.at(-1)!.start;
    const inWeek = kept.filter((s) => s.day >= week && s.day <= plusDays(week, 6));
    return done("倍", rows, ["rate", "ratio"], inWeek, [
      { key: "state", label: "判定" },
      { key: "team", label: "交给" },
    ]);
  }

  // ── 原话 ──
  return done("", [], ["segments"], target);
}
