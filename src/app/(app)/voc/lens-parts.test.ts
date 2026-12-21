import { describe, expect, it } from "vitest";
import type { VocConcernRow } from "@/contracts/voc-insights";
import type { VocIssueRow, VocMeasure } from "@/contracts/voc-v2";
import { heatStep } from "./issue-matrix";
import { sortIssueRows } from "./lens-parts";
import { lostOf } from "./lens-presale";

const measure = (over: Partial<VocMeasure>): VocMeasure => ({ basis: "rate", value: 1, base: 1, ratio: 1, count: 20, n: 1000, interval: null, reliability: "ok", note: null, ...over });
const row = (key: string, over: Partial<VocMeasure>, amount: number | null = null): VocIssueRow => ({
  key,
  name: key,
  categoryId: null,
  productId: null,
  team: null,
  measure: measure(over),
  share: null,
  trend: [],
  state: null,
  spread: null,
  top: null,
  impact: amount === null ? null : { orders: 5, amount: { cny: amount, byCurrency: {}, unconverted: [] }, afterSales: 0, afterSalesAmount: { cny: 0, byCurrency: {}, unconverted: [] }, matchRate: 1, reliability: "ok" },
  item: null,
});

describe("sortIssueRows：分析表的排序", () => {
  const rows = [row("low", { ratio: 5, reliability: "low", count: 4 }), row("a", { ratio: 1.2, count: 90 }, 300), row("none", { ratio: null, base: null, reliability: "none", count: 50 }, 900), row("b", { ratio: 2.9, count: 16 }, 100)];

  it("默认按倍数从大到小，样本少的排在够样本的后面，算不了的排最后", () => {
    expect(sortIssueRows(rows, "ratio").map((r) => r.key)).toEqual(["b", "a", "low", "none"]);
  });

  it("按会话数、金额排时不分档，直接按那一列", () => {
    expect(sortIssueRows(rows, "count").map((r) => r.key)).toEqual(["a", "none", "b", "low"]);
    expect(sortIssueRows(rows, "amount").map((r) => r.key)).toEqual(["none", "a", "b", "low"]);
  });

  it("按问题率排时，按段数判的行（没有问题率）排在同档最后", () => {
    const out = sortIssueRows([row("count", { basis: "count", value: 30 }), row("rate", { value: 0.4 })], "rate");
    expect(out.map((r) => r.key)).toEqual(["rate", "count"]);
  });
});

describe("heatStep：热力格分档", () => {
  it("0 不上色，最高值落在最深一档，四档等宽", () => {
    expect(heatStep(0, 4)).toBe(-1);
    expect(heatStep(0.5, 4)).toBe(0);
    expect(heatStep(1, 4)).toBe(1);
    expect(heatStep(3.9, 4)).toBe(3);
    expect(heatStep(4, 4)).toBe(3);
  });

  it("整张表都没有够样本的问题率时不上色", () => {
    expect(heatStep(2, 0)).toBe(-1);
  });
});

describe("lostOf：少成交估算", () => {
  const concern = (over: Partial<VocConcernRow>): VocConcernRow => ({ concern: "compat", count: 46, share: 0.3, eligible: 40, converted: 7, rate: 0.175, prevEligible: 36, prevRate: 0.22, low: true, ...over });
  const money = { cny: 4525, byCurrency: {}, unconverted: [] };

  it("接口给了就用接口的；接口明确给 null 时不自己算", () => {
    expect(lostOf(concern({ lost: { orders: 5, amount: money } }), 0.31)).toEqual({ orders: 5, amount: money });
    expect(lostOf(concern({ lost: null }), 0.31)).toBeNull();
  });

  it("接口没带这个字段时，下单少的顾虑按售前平均补差算单数，金额不估", () => {
    expect(lostOf(concern({}), 0.31)).toEqual({ orders: 5, amount: null });
    expect(lostOf(concern({ low: false }), 0.31)).toBeNull();
    expect(lostOf(concern({}), null)).toBeNull();
  });
});
