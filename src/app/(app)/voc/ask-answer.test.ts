import { describe, expect, it } from "vitest";
import type { VocOverview } from "@/contracts/voc";
import type { VocAskAnswer, VocAskIntent } from "@/contracts/voc-ai";
import { askChips } from "./ask-answer";
import type { VocNames } from "./voc-lib";

const P = "01a29704-2f70-753b-b1ba-930bfe49cf8b";
const intent: VocAskIntent = {
  supported: true,
  reason: null,
  metric: "segments",
  group: "none",
  period: { from: "2026-12-01", to: "2026-12-21" },
  compare: { month: "2026-11" },
  filters: { productIds: [P], categoryIds: [], subcategoryIds: [], markets: [], shopIds: [], appeal: null, attitude: null, stage: null, scenes: [] },
  sort: null,
  limit: null,
  wantQuotes: false,
  ambiguous: [],
  suggestions: [],
};
const answer = {
  intent,
  chips: [
    { field: "period", label: "12-01 至 12-21", value: "2026-12-01~2026-12-21" },
    { field: "product", label: "Tiny 2", value: P },
    { field: "metric", label: "问题会话", value: "segments" },
    { field: "other", label: "和 11 月 比", value: "" },
  ],
} as unknown as VocAskAnswer;
const d = { filters: { shops: [], markets: [], products: [{ id: P, name: "Tiny 2" }], categories: [] } } as unknown as VocOverview;
const names: VocNames = { category: () => "", product: () => "Tiny 2", market: (c) => c };

describe("askChips：「我是这样理解的」", () => {
  it("标签名固定，显示接口给的文字，不显示代码", () => {
    const chips = askChips(answer, d, names);
    expect(chips.map((c) => `${c.label}=${c.value}`)).toEqual(["时间=12-01 至 12-21", "范围=全部店铺", "产品=Tiny 2", "类别=全部类别", "指标=问题会话", "分组=不分组", "另外=和 11 月 比"]);
  });
  it("改成按周或突增时去掉对比，其余标签保留对比", () => {
    const chips = askChips(answer, d, names);
    expect(chips.find((c) => c.field === "group")?.choices.find((x) => x.key === "none")?.next.compare).toEqual({ month: "2026-11" });
    expect(chips.find((c) => c.field === "metric")?.choices.find((x) => x.key === "spike")?.next.compare).toBeNull();
    expect(chips.find((c) => c.field === "period")?.choices[0].next.compare).toEqual({ month: "2026-11" });
  });
});
