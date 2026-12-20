import { describe, expect, it } from "vitest";
import type { VocReportSnapshot, VocSpike } from "@/contracts/voc";
import { conclusion, reportTitle } from "./spike-report-content";

const spike = (p: Partial<VocSpike>): VocSpike => ({
  key: "c:p",
  categoryId: "c",
  productId: "p",
  count: 24,
  base: 6,
  state: "confirm",
  basis: "rate",
  rate: 8.4,
  baseRate: 2.1,
  ratio: 4,
  team: "product",
  peers: null,
  handoff: null,
  trend: [],
  ...p,
});
const snap = (p: Partial<VocSpike>, productName: string | null = "C2"): VocReportSnapshot => ({
  spike: spike(p),
  week: { start: "2026-12-07", label: "12-07" },
  categoryName: "使用与技术支持",
  productName,
  quotes: [],
});

describe("突增专题结论", () => {
  it("单品：问题率、倍数、同类目没一起升、转人工明显升了", () => {
    const text = conclusion(snap({ peers: { rate: 1.2, base: 1.1, up: false }, handoff: { now: 0.42, base: 0.18 } }));
    expect(text).toBe(
      "C2 的「使用与技术支持」问题率 8.4‰（每千单发货），前 4 周平均 2.1‰，是 4.0 倍，共 24 段会话。同类目其他型号 1.2‰，没有一起升，是这个产品自己的问题。转人工比例从 18% 升到 42%，明显升了：AI 答不上来。",
    );
  });

  it("发货量不够时按段数口径写", () => {
    expect(conclusion(snap({ basis: "count", rate: null, baseRate: null, ratio: 4 }))).toBe("C2 的「使用与技术支持」这周 24 段会话，前 4 周平均 6.0 段，是 4.0 倍；发货量不够算问题率，按段数判。");
  });

  it("整列偏高：N 个产品里 M 个一起升，加共性解释", () => {
    const text = conclusion(snap({ productId: null, spread: { up: 4, of: 6, column: true } }, null));
    expect(text).toBe("6 个产品里 4 个的「使用与技术支持」一起升，合计问题率 8.4‰（每千单发货），前 4 周平均 2.1‰，是 4.0 倍，共 24 段会话。整列一起升，多半是活动、物流商或平台规则变了，不是哪个产品的问题。");
  });

  it("基线为 0 时不写倍数；标题按产品与类别拼", () => {
    expect(conclusion(snap({ ratio: null, baseRate: 0 }))).toContain("前 4 周几乎没有这类问题");
    expect(reportTitle(snap({}, null))).toBe("专题分析：全部产品的使用与技术支持");
  });
});
