// 质检概览的合格率区间（FLOW-QUALITY、REQ-OPS-001）：95% Wilson 区间的已知值、边界（0 / 全对 / 没有样本）与两区间是否重叠。
import { describe, expect, it } from "vitest";
import { bandsOverlap, rateBand, wilson } from "./stats";

describe("Wilson 区间", () => {
  it("已知值：10 段对 8 段约 [0.490, 0.943]；样本越多区间越窄", () => {
    const [low, high] = wilson(8, 10);
    expect(low).toBeCloseTo(0.49, 2);
    expect(high).toBeCloseTo(0.943, 2);
    const [l2, h2] = wilson(80, 100);
    expect(h2 - l2).toBeLessThan(high - low);
  });

  it("边界：没有样本是 [0, 1]、合格率 null；全错下限 0；全对上限 1", () => {
    expect(wilson(0, 0)).toEqual([0, 1]);
    expect(rateBand(0, 0)).toEqual({ pass: 0, total: 0, rate: null, low: 0, high: 1 });
    expect(wilson(0, 5)[0]).toBe(0);
    expect(wilson(5, 5)[1]).toBe(1);
    expect(rateBand(3, 4).rate).toBe(0.75);
  });

  it("两区间重叠就分不出高低；样本够多且差得远时不重叠", () => {
    expect(bandsOverlap(rateBand(8, 10), rateBand(6, 10))).toBe(true);
    expect(bandsOverlap(rateBand(95, 100), rateBand(60, 100))).toBe(false);
  });
});
