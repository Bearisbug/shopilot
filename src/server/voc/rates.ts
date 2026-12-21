// 买家之声的问题率与突增（FLOW-VOC、REQ-OPS-002）：纯计算，不碰数据库。
// 问题率（‰）= 去重会话 ÷ 近 4 周平均每周发货订单 × 1000；发货订单按发货那天（商户时区）记，缺发货时间的按下单那天兜底，见 service.ts shippedDaily。
// 突增按最后一个完整周判：问题率 ≥ 前 4 周基线 × 2、去重会话 ≥ 10，连续 2 周升「确认」；基线剔除已判突增的周。
// 发货不够算问题率的格子按段数判（basis = count），口径和改版前一样。
import { VOC_MIN_ORDERS, VOC_RATE_WINDOW, VOC_SHARE_DELTA_PP, VOC_SPIKE, VOC_TREND_WEEKS, vocSpikeKey, type VocSpike, type VocStructureRow, type VocTeam, type VocTrendPoint, type VocWeek } from "@/contracts/voc";
import { plusDays } from "./date-period";

/** 每天的发货订单数：键是商户时区的 YYYY-MM-DD */
export type DayCounts = Map<string, number>;

/** 窗口往前多算几天：分母是近 4 周（含当周） */
const LOOKBACK_DAYS = (VOC_RATE_WINDOW - 1) * 7;

const round1 = (n: number) => Math.round(n * 10) / 10;
const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

/** from 到 to（含首尾）共几天 */
export function dayCount(from: string, to: string): number {
  const [a, b] = [from, to].map((d) => {
    const [y, m, day] = d.split("-").map(Number);
    return Date.UTC(y, m - 1, day);
  });
  return Math.round((b - a) / 86_400_000) + 1;
}

/** 一段日子里的合计 */
export function sumDays(m: DayCounts | undefined, from: string, to: string): number {
  if (!m) return 0;
  let s = 0;
  for (let d = from; d <= to; d = plusDays(d, 1)) s += m.get(d) ?? 0;
  return s;
}

/** [from, to] 的平均每周发货：分母窗口从 from 往前 3 周到 to；窗口内发货不足 VOC_MIN_ORDERS 单为 null */
export function shippedPerWeek(m: DayCounts | undefined, from: string, to: string): number | null {
  const start = plusDays(from, -LOOKBACK_DAYS);
  const total = sumDays(m, start, to);
  if (total < VOC_MIN_ORDERS) return null;
  return total / ((dayCount(from, to) + LOOKBACK_DAYS) / 7);
}

/** [from, to] 的问题率（每周平均 ‰）：count ÷ 周数 ÷ 平均每周发货 × 1000；算不了为 null */
export function rateOf(count: number, from: string, to: string, m: DayCounts | undefined): number | null {
  const perWeek = shippedPerWeek(m, from, to);
  if (perWeek === null) return null;
  return round1((count / (dayCount(from, to) / 7) / perWeek) * 1000);
}

/** 一整周（周一开始）的问题率 */
const weekRate = (count: number, monday: string, m: DayCounts | undefined) => rateOf(count, monday, plusDays(monday, 6), m);

// ---------- 突增 ----------

/** 前 baseline 周的简单均值；数据不够或有算不了的周为 null */
function plainBase(v: Array<number | null>, x: number): number | null {
  if (x - VOC_SPIKE.baseline < 0) return null;
  const xs = v.slice(x - VOC_SPIKE.baseline, x);
  return xs.some((n) => n === null) ? null : (avg(xs as number[]) ?? null);
}

const over = (value: number | null, base: number | null, count: number, withMin = true) =>
  value !== null && base !== null && value >= VOC_SPIKE.multiple * base && value > 0 && (!withMin || count >= VOC_SPIKE.minCount);

/** 基线：前 baseline 周的均值，已判突增的周（按不剔除的基线判）不算进去；全被剔除时退回不剔除的均值 */
export function baselineAt(v: Array<number | null>, c: number[], w: number): number | null {
  const kept: number[] = [];
  for (let k = 1; k <= VOC_SPIKE.baseline; k++) {
    const x = w - k;
    if (x < 0) return null;
    const value = v[x];
    if (value === null) return null;
    if (!over(value, plainBase(v, x), c[x])) kept.push(value);
  }
  return kept.length ? avg(kept) : plainBase(v, w);
}

/** 第 w 周是否超线；withMin = false 时不看段数下限（判「几个产品一起升」用） */
export function hitAt(v: Array<number | null>, c: number[], w: number, withMin = true): boolean {
  return w >= 0 && over(v[w], baselineAt(v, c, w), c[w], withMin);
}

/** 一格的逐周序列（下标同判突增的周）：counts 去重会话，rates 问题率（算不了为 null），handoff 转人工的段 */
export type CellSeries = { counts: number[]; rates: Array<number | null>; handoff: number[] };

/** 这一格按问题率还是段数判：判定那周和它的基线周都算得出问题率才按问题率 */
export function basisOf(s: CellSeries, w: number): "rate" | "count" {
  if (w - VOC_SPIKE.baseline < 0) return "count";
  return s.rates.slice(w - VOC_SPIKE.baseline, w + 1).every((r) => r !== null) ? "rate" : "count";
}

const valuesOf = (s: CellSeries, basis: "rate" | "count"): Array<number | null> => (basis === "rate" ? s.rates : s.counts);

/** 第 w 周的状态：超线且连续 confirm 周都超线为确认 */
export function stateAt(s: CellSeries, w: number): "observe" | "confirm" | null {
  const basis = basisOf(s, w);
  const v = valuesOf(s, basis);
  if (!hitAt(v, s.counts, w)) return null;
  let run = 1;
  while (run < VOC_SPIKE.confirm && hitAt(v, s.counts, w - run)) run++;
  return run >= VOC_SPIKE.confirm ? "confirm" : "observe";
}

/** 第 w 周自己升没升（不看段数下限），按这一格自己的口径 */
const roseAt = (s: CellSeries, w: number) => hitAt(valuesOf(s, basisOf(s, w)), s.counts, w, false);

/** 近 VOC_TREND_WEEKS 周的趋势；line 是突增线（基线 × 倍数），单位跟着 basis */
export function trendOf(s: CellSeries, weeks: VocWeek[], w: number, basis: "rate" | "count", peerRates: Array<number | null> | null): VocTrendPoint[] {
  const v = valuesOf(s, basis);
  const out: VocTrendPoint[] = [];
  for (let k = Math.max(0, w - VOC_TREND_WEEKS + 1); k <= w; k++) {
    const base = baselineAt(v, s.counts, k);
    out.push({ start: weeks[k].start, label: weeks[k].label, count: s.counts[k], rate: s.rates[k], peers: peerRates?.[k] ?? null, line: base === null ? null : round1(VOC_SPIKE.multiple * base) });
  }
  return out;
}

export type SpikeInput = {
  weeks: VocWeek[];
  /** 类别 → 逐周序列（全部产品，含没认出产品的段）；rates 的分母是范围内全部发货订单 */
  categories: Map<string, CellSeries>;
  /** 类别 → 产品 → 逐周序列（只含认出产品的段） */
  cells: Map<string, Map<string, CellSeries>>;
  /** 产品 → 产品清单里的类目（没填为空） */
  productCategory: Map<string, string | null | undefined>;
  team: (categoryId: string) => VocTeam;
};

const ratioOf = (value: number | null, base: number | null) => (value === null || base === null || base <= 0 ? null : round1(value / base));

/** 判定过程：基线用到的 4 周（excluded = 那周按它自己的基线已判突增、不进平时），连续达到几周（含判定那周） */
export function whyOf(s: CellSeries, w: number, weeks: VocWeek[], basis: "rate" | "count"): NonNullable<VocSpike["why"]> {
  const v = valuesOf(s, basis);
  const baseWeeks: NonNullable<VocSpike["why"]>["baseWeeks"] = [];
  for (let x = w - VOC_SPIKE.baseline; x < w; x++) {
    if (x < 0) continue;
    const value = v[x];
    baseWeeks.push({ start: weeks[x].start, value: value === null ? null : round1(value), excluded: value !== null && over(value, plainBase(v, x), s.counts[x]) });
  }
  let run = 0;
  while (w - run >= 0 && hitAt(v, s.counts, w - run)) run++;
  return { baseWeeks, run };
}

export function spikeOf(s: CellSeries, w: number, weeks: VocWeek[], peerRates: Array<number | null> | null) {
  const state = stateAt(s, w);
  if (!state) return null;
  const basis = basisOf(s, w);
  const countBase = baselineAt(s.counts, s.counts, w) ?? 0;
  const rateBase = basis === "rate" ? baselineAt(s.rates, s.counts, w) : null;
  const rate = basis === "rate" ? s.rates[w] : null;
  const prev = s.counts.slice(Math.max(0, w - VOC_SPIKE.baseline), w).reduce((a, b) => a + b, 0);
  const prevHandoff = s.handoff.slice(Math.max(0, w - VOC_SPIKE.baseline), w).reduce((a, b) => a + b, 0);
  return {
    state,
    basis,
    count: s.counts[w],
    base: round1(countBase),
    rate,
    baseRate: rateBase === null ? null : round1(rateBase),
    ratio: basis === "rate" ? ratioOf(rate, rateBase) : ratioOf(s.counts[w], countBase),
    handoff: s.counts[w] > 0 ? { now: s.handoff[w] / s.counts[w], base: prev > 0 ? prevHandoff / prev : null } : null,
    trend: trendOf(s, weeks, w, basis, peerRates),
    why: whyOf(s, w, weeks, basis),
  };
}

/**
 * 最后一周（weeks 的最后一项）的突增：每个类别先判全部产品，一半以上的产品一起升（整列偏高）时这一类不再逐个产品列；
 * 否则逐个产品判。确认在前，倍数高的在前，段数多的在前
 */
export function judgeSpikes(input: SpikeInput): VocSpike[] {
  const w = input.weeks.length - 1;
  if (w < 0) return [];
  const out: VocSpike[] = [];
  for (const [categoryId, all] of input.categories) {
    const products = input.cells.get(categoryId) ?? new Map<string, CellSeries>();
    const active = [...products].filter(([, s]) => s.counts.slice(Math.max(0, w - VOC_SPIKE.baseline), w + 1).some((n) => n > 0));
    const up = active.filter(([, s]) => roseAt(s, w)).length;
    const column = active.length >= 2 && up >= Math.ceil(active.length / 2);
    const whole = spikeOf(all, w, input.weeks, null);
    if (whole) {
      out.push({ key: vocSpikeKey(categoryId, null), categoryId, productId: null, team: input.team(categoryId), peers: null, spread: { up, of: active.length, column }, ...whole });
      if (column) continue;
    }
    for (const [productId, s] of products) {
      const cat = input.productCategory.get(productId);
      const peers = cat ? [...products].filter(([id]) => id !== productId && input.productCategory.get(id) === cat).map(([, p]) => p) : [];
      const peerRates = peers.length ? input.weeks.map((_, k) => avg(peers.map((p) => p.rates[k]).filter((r): r is number => r !== null))) : null;
      const one = spikeOf(s, w, input.weeks, peerRates);
      if (!one) continue;
      const withRate = peers.filter((p) => p.rates[w] !== null);
      const peerBases = withRate.map((p) => baselineAt(p.rates, p.counts, w)).filter((b): b is number => b !== null);
      const peerNow = avg(withRate.map((p) => p.rates[w] as number));
      const peerBase = avg(peerBases);
      out.push({
        key: vocSpikeKey(categoryId, productId),
        categoryId,
        productId,
        team: input.team(categoryId),
        peers: peerNow === null || peerBase === null ? null : { rate: round1(peerNow), base: round1(peerBase), up: over(peerNow, peerBase, VOC_SPIKE.minCount) },
        ...one,
      });
    }
  }
  const r = (s: VocSpike) => s.ratio ?? Number.POSITIVE_INFINITY;
  return out.sort((a, b) => (a.state === b.state ? r(b) - r(a) || b.count - a.count : a.state === "confirm" ? -1 : 1));
}

/** 逐周问题率：counts 与 weeks 一一对应（每项是一整周） */
export const weeklyRates = (counts: number[], weeks: VocWeek[], m: DayCounts | undefined): Array<number | null> => counts.map((c, k) => weekRate(c, weeks[k].start, m));

// ---------- 问题结构 ----------

/**
 * 一级占比：本期每类的段数 ÷ 本期合计；基线是本期开始前 4 周各周占比的均值（没有段的周不算）。
 * 变化 = 百分点，|变化| ≥ VOC_SHARE_DELTA_PP 标「变了」。本期和前 4 周都没有段的类别不列
 */
export function structureRows(current: Map<string, number>, baseWeeks: Array<Map<string, number>>): VocStructureRow[] {
  const total = [...current.values()].reduce((a, b) => a + b, 0);
  const weekTotals = baseWeeks.map((m) => [...m.values()].reduce((a, b) => a + b, 0));
  const ids = new Set([...current.keys(), ...baseWeeks.flatMap((m) => [...m.keys()])]);
  const rows: VocStructureRow[] = [];
  for (const categoryId of ids) {
    const count = current.get(categoryId) ?? 0;
    const share = total > 0 ? count / total : 0;
    const shares = baseWeeks.flatMap((m, i) => (weekTotals[i] > 0 ? [(m.get(categoryId) ?? 0) / weekTotals[i]] : []));
    const baseShare = avg(shares);
    const deltaPp = baseShare === null ? null : round1((share - baseShare) * 100);
    if (count === 0 && !shares.some((x) => x > 0)) continue;
    rows.push({ categoryId, count, share, baseShare, deltaPp, changed: deltaPp !== null && Math.abs(deltaPp) >= VOC_SHARE_DELTA_PP });
  }
  return rows.sort((a, b) => b.share - a.share || (b.baseShare ?? 0) - (a.baseShare ?? 0));
}

/** 某一格第 w 周的问题率、基线与是否自己升了（整列偏高的专题里逐个产品列出用） */
export function cellNow(s: CellSeries, w: number): { rate: number | null; base: number | null; up: boolean } {
  const rate = s.rates[w];
  const base = baselineAt(s.rates, s.counts, w);
  return { rate, base: base === null ? null : round1(base), up: roseAt(s, w) };
}
