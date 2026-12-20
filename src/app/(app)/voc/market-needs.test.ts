import { describe, expect, it } from "vitest";
import { mergeNeeds } from "./market-needs";

const q = (text: string) => ({ text, translation: null, date: "2026-12-01" });

describe("mergeNeeds：场景抽屉「看全部类目的这个场景」", () => {
  it("摘要相同（忽略首尾空白与大小写）的段数相加，产品取并集，原话取段数最多那条", () => {
    const out = mergeNeeds([
      [{ summary: "Zoom 里自动跟随", count: 2, prevCount: 1, rising: false, productIds: ["a"], quote: q("small") }],
      [{ summary: " zoom 里自动跟随", count: 5, prevCount: 2, rising: true, productIds: ["b", "a"], quote: q("big") }],
    ]);
    expect(out).toEqual([{ summary: "Zoom 里自动跟随", count: 7, prevCount: 3, rising: true, productIds: ["a", "b"], quote: q("big") }]);
  });

  it("合并后按合计重判在涨；前期都没有数据时不判", () => {
    const flat = mergeNeeds([[{ summary: "x", count: 3, prevCount: 4 }], [{ summary: "x", count: 3, prevCount: 1 }]]);
    expect(flat[0]).toMatchObject({ count: 6, prevCount: 5, rising: false });
    const none = mergeNeeds([[{ summary: "y", count: 4, prevCount: null }], [{ summary: "y", count: 4, prevCount: null }]]);
    expect(none[0]).toMatchObject({ count: 8, prevCount: null, rising: false });
  });

  it("只出现一次的原样保留，结果按段数从多到少", () => {
    const a = { summary: "a", count: 1, rising: true };
    const out = mergeNeeds([[a], [{ summary: "b", count: 9 }]]);
    expect(out.map((n) => n.summary)).toEqual(["b", "a"]);
    expect(out[1]).toBe(a);
  });
});
