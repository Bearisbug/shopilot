// 带口径的数（voc2 §6.1–6.3）：按问题率还是段数、平时剔除突增周、三档可靠程度的边界、Wilson 区间。纯计算，不连库。
import { describe, expect, it } from "vitest";
import { VOC_MIN_ORDERS } from "@/contracts/voc";
import { plusDays } from "./date-period";
import { countMeasure, measureOf, priorBlocks, PRIOR_WEEKS } from "./measure";
import { rateOf, type DayCounts } from "./rates";

const FROM = "2026-12-14";
const TO = "2026-12-20";

/** 从 start 起 days 天、每天 perDay 单 */
function daily(start: string, days: number, perDay: number): DayCounts {
  const m: DayCounts = new Map();
  for (let i = 0; i < days; i++) m.set(plusDays(start, i), perDay);
  return m;
}
/** 本期与前 8 个块的分母都够：每天 100 单，每周 700 单 */
const SHIPPED = daily("2026-08-01", 160, 100);
const flat = (n: number) => Array.from({ length: PRIOR_WEEKS }, () => n);

describe("measureOf", () => {
  it("priorBlocks 是本期开始前 8 个 7 天块，最早的在前", () => {
    const b = priorBlocks(FROM);
    expect(b).toHaveLength(8);
    expect(b[0]).toEqual({ start: "2026-10-19", end: "2026-10-25" });
    expect(b.at(-1)).toEqual({ start: "2026-12-07", end: "2026-12-13" });
  });

  it("分母够时按问题率：本期 14 段 ÷ 700 单 = 20‰，平时 10‰，2 倍；n 是本期折合发货单数，区间是 Wilson 95%（手算 12.0–33.3‰）", () => {
    const m = measureOf({ count: 14, from: FROM, to: TO, shipped: SHIPPED, prior: flat(7), hasHistory: true });
    expect(m).toEqual({ basis: "rate", value: 20, base: 10, ratio: 2, count: 14, n: 700, interval: { low: 12, high: 33.3 }, reliability: "ok", note: null });
  });

  it("Wilson 区间第二组手算值：16 段 ÷ 192 单 → 51.9–131.1‰（演示数据 S1 那一格）", () => {
    const perDay = daily("2026-08-01", 160, 192 / 7);
    const m = measureOf({ count: 16, from: FROM, to: TO, shipped: perDay, prior: flat(4), hasHistory: true });
    expect(m.n).toBe(192);
    expect(m.interval).toEqual({ low: 51.9, high: 131.1 });
  });

  it("平时剔除已判突增的周：基线 4 周里有一周 30 段（超过平时 2 倍且够 10 段）不算进平时", () => {
    const prior = [7, 7, 7, 7, 7, 7, 7, 30];
    const m = measureOf({ count: 14, from: FROM, to: TO, shipped: SHIPPED, prior, hasHistory: true });
    expect(m.base).toBe(10);
    expect(m.ratio).toBe(2);
  });

  it("样本少：9 段 low「不到 10 段」，10 段 ok", () => {
    const at = (count: number) => measureOf({ count, from: FROM, to: TO, shipped: SHIPPED, prior: flat(7), hasHistory: true });
    expect(at(9)).toMatchObject({ reliability: "low", note: "不到 10 段", count: 9 });
    expect(at(10)).toMatchObject({ reliability: "ok", note: null, count: 10 });
  });

  it("分母：近 4 周发货 19 单算不出问题率，20 单算得出", () => {
    expect(VOC_MIN_ORDERS).toBe(20);
    const oneDay = (n: number): DayCounts => new Map([[FROM, n]]);
    expect(rateOf(10, FROM, TO, oneDay(19))).toBeNull();
    expect(rateOf(10, FROM, TO, oneDay(20))).not.toBeNull();
  });

  it("发货不够时按段数：value 是每周段数，n 与区间为空，平时按前 4 周段数；note「发货不够，按段数」", () => {
    const m = measureOf({ count: 24, from: FROM, to: TO, shipped: new Map([[FROM, 5]]), prior: flat(6), hasHistory: true });
    expect(m).toEqual({ basis: "count", value: 24, base: 6, ratio: 4, count: 24, n: null, interval: null, reliability: "ok", note: "发货不够，按段数" });
  });

  it("前面不够 4 个整周的数据：本期值照给，平时与倍数为空，none「还没有可比的 4 周」；有历史时为 ok", () => {
    const at = (hasHistory: boolean) => measureOf({ count: 14, from: FROM, to: TO, shipped: SHIPPED, prior: flat(7), hasHistory });
    expect(at(false)).toMatchObject({ value: 20, base: null, ratio: null, reliability: "none", note: "还没有可比的 4 周" });
    expect(at(true)).toMatchObject({ base: 10, reliability: "ok" });
  });

  it("多周时段：value 是每周平均，count 是总段数", () => {
    const m = measureOf({ count: 56, from: "2026-11-23", to: TO, shipped: SHIPPED, prior: flat(7), hasHistory: true });
    expect(m).toMatchObject({ basis: "rate", value: 20, count: 56, n: 2800 });
  });
});

describe("countMeasure（比上一段）", () => {
  it("本期不到下限标 low；没有上一段 none；够了 ok，倍数按两段比", () => {
    expect(countMeasure(4, 2, 5)).toMatchObject({ reliability: "low", note: "不到 5 段", ratio: 2 });
    expect(countMeasure(12, null, 5)).toMatchObject({ reliability: "none", base: null, ratio: null });
    expect(countMeasure(21, 8, 5)).toMatchObject({ basis: "count", value: 21, base: 8, ratio: 2.6, reliability: "ok", note: "比上一段" });
  });
});
