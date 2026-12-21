// 指标口径（voc2 方案 §6.1、§6.2）：每个指标都取得到定义、算式、样本、可靠程度四行；给了数就把数带进算式。
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { VOC_METRICS, VOC_METRIC_KEYS } from "@/contracts/voc-metrics";
import type { VocMeasure } from "@/contracts/voc-v2";
import { MetricLabel, metricRows } from "./metric-label";

const measure = (p: Partial<VocMeasure> = {}): VocMeasure => ({ basis: "rate", value: 3.2, base: 1.1, ratio: 2.9, count: 16, n: 5000, interval: { low: 2, high: 5.1 }, reliability: "ok", note: null, ...p });
const row = (rows: ReturnType<typeof metricRows>, label: string) => rows.find((r) => r.label === label)?.text ?? "";

describe("口径的四行", () => {
  it.each(VOC_METRIC_KEYS)("%s：定义、算式、样本、可靠程度都有字", (key) => {
    const rows = metricRows(key);
    expect(rows.map((r) => r.label)).toEqual(["定义", "算式", "样本", "可靠程度"]);
    for (const r of rows) expect(r.text.trim().length).toBeGreaterThan(0);
    expect(rows[0].text).toBe(VOC_METRICS[key].definition);
    expect(VOC_METRICS[key].name.length).toBeGreaterThan(0);
  });

  it("问题率带入实际数字：段数、周数、平均每周发货、结果；样本给出分子、分母和 95% 区间", () => {
    const one = metricRows("rate", measure(), 1);
    expect(row(one, "算式")).toBe("16 段 ÷ 平均每周发货 5,000 单 × 1,000 = 3.2‰");
    expect(row(one, "样本")).toBe("去重会话 16 段；本期折合发货 5,000 单；3.2‰（95% 区间 2.0 至 5.1）");
    expect(row(one, "可靠程度").startsWith("够。")).toBe(true);
    const four = metricRows("rate", measure({ count: 64, n: 20000 }), 4);
    expect(row(four, "算式")).toBe("64 段 ÷ 4 周 ÷ 平均每周发货 5,000 单 × 1,000 = 3.2‰");
  });

  it("倍数写成本期 ÷ 平时；没有平时就退回通用写法", () => {
    expect(row(metricRows("ratio", measure()), "算式")).toBe("3.2 ÷ 1.1 = 2.9 倍");
    const noBase = row(metricRows("ratio", measure({ base: null, ratio: null })), "算式");
    expect(noBase).not.toContain("null");
    expect(noBase.length).toBeGreaterThan(0);
  });

  it("发货不够时按段数写，并说明没算问题率；样本少时可靠程度写出原因", () => {
    const byCount = metricRows("rate", measure({ basis: "count", value: 12, n: null, interval: null, reliability: "none", note: "发货不够" }));
    expect(row(byCount, "算式")).toBe("去重后 16 段；发货不够，没有算问题率");
    expect(row(byCount, "可靠程度").startsWith("算不了（发货不够）。")).toBe(true);
    const low = metricRows("segments", measure({ count: 6, reliability: "low", note: "不到 10 段" }));
    expect(row(low, "可靠程度").startsWith("样本少（不到 10 段）。")).toBe(true);
  });

  it("调用处写明的算式、样本、可靠程度优先", () => {
    const rows = metricRows("lost", null, 1, { formula: "31% × 16 段 − 3 单 = 约 2 单", sample: "满 7 天的售前段 16 段", reliability: "样本少（不到 15 段）" });
    expect(rows.slice(1).map((r) => r.text)).toEqual(["31% × 16 段 − 3 单 = 约 2 单", "满 7 天的售前段 16 段", "样本少（不到 15 段）"]);
  });
});

describe("指标名", () => {
  it("是一个能点开口径的按钮，默认显示口径表里的名称，也可以换成调用处的写法", () => {
    const plain = renderToStaticMarkup(createElement(MetricLabel, { metric: "rate" }));
    expect(plain).toContain("<button");
    expect(plain).toContain(`aria-label="${VOC_METRICS.rate.name}的口径"`);
    expect(plain).toContain(`>${VOC_METRICS.rate.name}</button>`);
    expect(renderToStaticMarkup(createElement(MetricLabel, { metric: "amount" }, "涉及金额（约，元）"))).toContain(">涉及金额（约，元）</button>");
  });
});
