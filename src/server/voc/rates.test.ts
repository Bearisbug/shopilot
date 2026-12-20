// 问题率、突增、问题结构的纯计算（FLOW-VOC、REQ-OPS-002）
import { describe, expect, it } from "vitest";
import { vocSpikeKey, type VocWeek } from "@/contracts/voc";
import { plusDays } from "./date-period";
import { baselineAt, judgeSpikes, rateOf, shippedPerWeek, stateAt, structureRows, type CellSeries, type DayCounts } from "./rates";

const MONDAY = "2026-10-05";
const weeks: VocWeek[] = Array.from({ length: 8 }, (_, i) => {
  const start = plusDays(MONDAY, 7 * i);
  return { start, label: start.slice(5) };
});
/** 每天 per 单发货，从第一周往前多铺 4 周 */
function daily(per: number): DayCounts {
  const m: DayCounts = new Map();
  for (let d = plusDays(MONDAY, -28); d <= plusDays(MONDAY, 7 * 8); d = plusDays(d, 1)) m.set(d, per);
  return m;
}
const series = (counts: number[], rates: Array<number | null> = counts, handoff = counts.map(() => 0)): CellSeries => ({ counts, rates, handoff });

describe("问题率：去重会话 ÷ 近 4 周平均每周发货 × 1000", () => {
  it("每天 100 单 = 每周 700 单；一周 14 段 = 20‰；窗口内发货不足 20 单算不了", () => {
    const m = daily(100);
    expect(shippedPerWeek(m, MONDAY, plusDays(MONDAY, 6))).toBe(700);
    expect(rateOf(14, MONDAY, plusDays(MONDAY, 6), m)).toBe(20);
    expect(rateOf(14, MONDAY, plusDays(MONDAY, 13), m)).toBe(10);
    expect(rateOf(5, MONDAY, plusDays(MONDAY, 6), daily(0))).toBeNull();
    expect(shippedPerWeek(undefined, MONDAY, plusDays(MONDAY, 6))).toBeNull();
  });
});

describe("突增：倍数 2、至少 10 段、连续 2 周确认、基线剔除已判突增的周", () => {
  it("前 4 周不足时不判；本周 ≥10 且 ≥ 基线 2 倍才算；基线 0、本周 10 算，本周 9 不算", () => {
    expect(stateAt(series([0, 0, 0, 30]), 3)).toBeNull();
    expect(stateAt(series([0, 0, 0, 0, 10]), 4)).toBe("observe");
    expect(stateAt(series([0, 0, 0, 0, 9]), 4)).toBeNull();
    expect(stateAt(series([5, 5, 5, 5, 10]), 4)).toBe("observe");
    expect(stateAt(series([6, 6, 6, 6, 11]), 4)).toBeNull();
  });

  it("连续两周都超线标确认；上一周已判突增时不进下一周的基线", () => {
    expect(stateAt(series([2, 2, 2, 2, 12, 20]), 5)).toBe("confirm");
    expect(stateAt(series([2, 2, 2, 2, 4, 20]), 5)).toBe("observe");
    const v = [2, 2, 2, 2, 12, 20];
    expect(baselineAt(v, v, 5)).toBe(2);
  });

  it("基线周有算不了问题率的周时按段数判（basis = count）", () => {
    const [s] = judgeSpikes({
      weeks: weeks.slice(0, 6),
      categories: new Map([["c1", series([2, 2, 2, 2, 12, 20], [1, null, 1, 1, 6, 10])]]),
      cells: new Map(),
      productCategory: new Map(),
      team: () => "product",
    });
    expect(s).toMatchObject({ key: vocSpikeKey("c1", null), basis: "count", rate: null, count: 20, base: 2, ratio: 10, state: "confirm", team: "product" });
  });

  it("一半以上的产品一起升算整列偏高，只列全部产品那条；只有一个产品升时逐个产品列，并带同类目对比", () => {
    const up = series([2, 2, 2, 2, 12, 20], [1, 1, 1, 1, 6, 10], [0, 0, 0, 0, 3, 8]);
    const flat = series([2, 2, 2, 2, 2, 2], [1, 1, 1, 1, 1, 1]);
    const all = series([6, 6, 6, 6, 36, 60], [1, 1, 1, 1, 6, 10]);
    const base = { weeks: weeks.slice(0, 6), categories: new Map([["c1", all]]), team: () => "product" as const };
    const column = judgeSpikes({ ...base, cells: new Map([["c1", new Map([["p1", up], ["p2", up], ["p3", flat]])]]), productCategory: new Map() });
    expect(column.map((x) => x.key)).toEqual(["c1:*"]);
    expect(column[0].spread).toEqual({ up: 2, of: 3, column: true });

    const single = judgeSpikes({
      ...base,
      categories: new Map([["c1", series([6, 6, 6, 6, 16, 24], [1, 1, 1, 1, 1.5, 2])]]),
      cells: new Map([["c1", new Map([["p1", up], ["p2", flat], ["p3", flat]])]]),
      productCategory: new Map([["p1", "摄像头"], ["p2", "摄像头"], ["p3", "云台"]]),
    });
    expect(single.map((x) => x.key)).toEqual(["c1:p1"]);
    expect(single[0]).toMatchObject({ basis: "rate", rate: 10, baseRate: 1, ratio: 10, peers: { rate: 1, base: 1, up: false } });
    expect(single[0].handoff).toEqual({ now: 0.4, base: 3 / 18 });
    expect(single[0].trend.map((t) => t.count)).toEqual([2, 2, 2, 2, 12, 20]);
  });

  it("确认排在观察前，同状态倍数一样时段数多的在前", () => {
    const list = judgeSpikes({
      weeks: weeks.slice(0, 6),
      categories: new Map([
        ["a", series([0, 0, 0, 0, 0, 12])],
        ["b", series([2, 2, 2, 2, 12, 20])],
        ["c", series([3, 3, 3, 3, 12, 30])],
      ]),
      cells: new Map(),
      productCategory: new Map(),
      team: () => "ops",
    });
    expect(list.map((x) => [x.categoryId, x.state])).toEqual([
      ["c", "confirm"],
      ["b", "confirm"],
      ["a", "observe"],
    ]);
  });
});

describe("问题结构：占比与前 4 周均值比百分点", () => {
  it("差 3 个百分点以上标「变了」；前 4 周没有段的周不算均值；两边都没有段的类别不列", () => {
    const rows = structureRows(
      new Map([
        ["a", 60],
        ["b", 40],
        ["z", 0],
      ]),
      [new Map([["a", 50], ["b", 50]]), new Map(), new Map([["a", 50], ["b", 50]]), new Map([["a", 50], ["b", 50]])],
    );
    expect(rows.map((r) => [r.categoryId, r.share, r.baseShare, r.deltaPp, r.changed])).toEqual([
      ["a", 0.6, 0.5, 10, true],
      ["b", 0.4, 0.5, -10, true],
    ]);
  });
});
