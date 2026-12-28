// 带口径的数（voc2 §6.1–6.3）：本期值、平时、倍数、样本、95% 区间、可靠程度。纯计算，不碰数据库。
// value 一律是「每周」口径：rate 是每周平均 ‰（同 rates.ts rateOf），count 是平均每周段数（一周的时段就是段数）；
// count 字段永远是本期去重会话的总段数，下钻列表的「计入 N 段」对它。
// 平时 = 本期开始前 4 个整周的每周平均，已判突增的周不算（rates.ts baselineAt，和判突增同一个基线）。
// 可靠程度：样本少（本期不到 10 段）> 算不了（平时算不出：前面没有 4 个整周的数据，或那几周发货不够）> 够。
// 算不了只说「比平时」那一半：本期值照样给，页面在倍数处写「—」和 note。
import { VOC_SPIKE } from "@/contracts/voc";
import type { VocMeasure } from "@/contracts/voc-v2";
import { wilson } from "@/server/quality/stats";
import { plusDays } from "./date-period";
import { baselineAt, dayCount, rateOf, shippedPerWeek, type DayCounts } from "./rates";

/** 平时要往前看几周：基线 4 周，每个基线周判「已判突增」还要它自己的前 4 周 */
export const PRIOR_WEEKS = 2 * VOC_SPIKE.baseline;

const round1 = (n: number) => Math.round(n * 10) / 10;

/** 本期开始前 PRIOR_WEEKS 个 7 天块的起止日（最早的在前；块从 from 往前数，不一定是周一） */
export function priorBlocks(from: string): Array<{ start: string; end: string }> {
  return Array.from({ length: PRIOR_WEEKS }, (_, i) => {
    const start = plusDays(from, -7 * (PRIOR_WEEKS - i));
    return { start, end: plusDays(start, 6) };
  });
}

export type MeasureInput = {
  /** 本期去重会话 */
  count: number;
  from: string;
  to: string;
  /** 分母这一组的逐天发货（全部店铺、某个市场、某家店或某个产品）；没有发货给 undefined */
  shipped: DayCounts | undefined;
  /** 本期开始前 PRIOR_WEEKS 个 7 天块的逐块去重会话，最早的在前（priorBlocks 的顺序） */
  prior: number[];
  /** 本期开始前已经有满 4 个整周的数据（商户最早一段早于第一个基线周） */
  hasHistory: boolean;
};

/** 按问题率还是段数：本期和 4 个基线周都算得出问题率才按问题率（同 rates.ts basisOf） */
export function measureOf(m: MeasureInput): VocMeasure {
  const blocks = priorBlocks(m.from);
  const weeks = dayCount(m.from, m.to) / 7;
  const rate = rateOf(m.count, m.from, m.to, m.shipped);
  const priorRates = blocks.map((b, i) => rateOf(m.prior[i] ?? 0, b.start, b.end, m.shipped));
  const basis: "rate" | "count" = rate !== null && priorRates.slice(-VOC_SPIKE.baseline).every((r) => r !== null) ? "rate" : "count";
  const counts = [...m.prior, m.count];
  const series = basis === "rate" ? [...priorRates, rate] : counts.map((c, i) => (i === PRIOR_WEEKS ? c / weeks : c));
  const rawBase = m.hasHistory ? baselineAt(series, counts, PRIOR_WEEKS) : null;
  const base = rawBase === null ? null : round1(rawBase);
  const value = basis === "rate" ? rate : round1(m.count / weeks);
  const ratio = value !== null && base !== null && base > 0 ? round1(value / base) : null;
  const perWeek = basis === "rate" ? shippedPerWeek(m.shipped, m.from, m.to) : null;
  const n = perWeek === null ? null : Math.round(perWeek * weeks);
  let interval: VocMeasure["interval"] = null;
  if (n !== null && n > 0 && m.count <= n) {
    const [low, high] = wilson(m.count, n);
    interval = { low: round1(low * 1000), high: round1(high * 1000) };
  }
  let reliability: VocMeasure["reliability"] = "ok";
  let note: string | null = basis === "count" ? "发货不够，按段数" : null;
  if (m.count < VOC_SPIKE.minCount) {
    reliability = "low";
    note = `不到 ${VOC_SPIKE.minCount} 段`;
  } else if (base === null) {
    reliability = "none";
    note = m.hasHistory ? "平时发货不够" : "还没有可比的 4 周";
  }
  return { basis, value, base, ratio, count: m.count, n, interval, reliability, note };
}

/** 比上一段的数（功能、需求、顾虑这类每周量太小的）：value 本期段数，base 上一段段数，倍数按两段比；本期不到 minCount 标样本少 */
export function countMeasure(now: number, prev: number | null, minCount: number): VocMeasure {
  const ratio = prev !== null && prev > 0 ? round1(now / prev) : null;
  const low = now < minCount;
  return {
    basis: "count",
    value: now,
    base: prev,
    ratio,
    count: now,
    n: null,
    interval: null,
    reliability: low ? "low" : prev === null ? "none" : "ok",
    note: low ? `不到 ${minCount} 段` : prev === null ? "没有上一段可比" : "比上一段",
  };
}

/** 按比例的数（场景问完下单、一次解决）：value、base 是 0–100 的百分数，n 是分母；分母不到 min 标样本少 */
export function pctMeasure(now: { n: number; hit: number }, prev: { n: number; hit: number } | null, min: number): VocMeasure {
  const p = (x: { n: number; hit: number } | null) => (x && x.n > 0 ? round1((x.hit / x.n) * 100) : null);
  const value = p(now);
  const base = prev && prev.n >= min ? p(prev) : null;
  return {
    basis: "pct",
    value,
    base,
    ratio: value !== null && base ? round1(value / base) : null,
    count: now.n,
    n: now.n,
    interval: null,
    reliability: now.n < min ? "low" : base === null ? "none" : "ok",
    note: now.n < min ? `不到 ${min} 段` : base === null ? "没有上一段可比" : "比上一段",
  };
}
