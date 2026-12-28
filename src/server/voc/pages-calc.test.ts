// 市场、产品、售后三页的判断规则（FLOW-VOC、REQ-OPS-002）：门槛两侧各一例。纯函数，不连数据库。
import { describe, expect, it } from "vitest";
import { EMPTY_FACETS, type IssueFacets } from "@/contracts/issues";
import type { VocDiagnosis } from "@/contracts/voc-pages";
import { buyerWords, conditionRows, daysSince, diagVerdict, featureVerdict, marketAdvice, median, painRows, reasonRows, releaseResult, repeatsOf, risingNow, scenePains, sceneVerdict, shipBucket, stageOf } from "./pages-calc";

const at = (day: number, hour = 0) => new Date(Date.UTC(2026, 11, day, hour));

const fx = (o: Partial<IssueFacets>): IssueFacets => ({ ...EMPTY_FACETS, pains: [], words: [], conditions: [], returnReason: null, ...o });

describe("痛点、买家说法、出现条件、退换原因", () => {
  const pain = (...codes: Array<"dark" | "sound">) => fx({ pains: codes.map((code) => ({ code, quote: "x" })) });
  it("痛点按场景数段：一段提两个各算一次，没说用途的只进合计，旧版的段不算", () => {
    const rows = painRows([
      { market: "MY", scene: "live", facets: pain("dark", "sound") },
      { market: "MY", scene: "live", facets: pain("dark") },
      { market: "TH", scene: null, facets: pain("dark") },
      { market: "TH", scene: "class", facets: EMPTY_FACETS },
      { market: "TH", scene: "class", facets: null },
    ]);
    expect(rows.map((r) => [r.code, r.total, r.other, r.cells])).toEqual([
      ["dark", 3, 1, [{ scene: "live", count: 2 }]],
      ["sound", 1, 0, [{ scene: "live", count: 1 }]],
    ]);
    expect(scenePains(rows, "live").map((p) => [p.code, p.count])).toEqual([["dark", 2], ["sound", 1]]);
    expect(scenePains(rows, "class")).toEqual([]);
  });
  it("买家说法：大小写不同算同一个，中文意思取第一个有的，市场取最多的", () => {
    const say = (market: string, text: string, zh: string | null) => ({ market, scene: "live" as const, facets: fx({ words: [{ text, zh }] }) });
    expect(buyerWords([say("MY", "No Cameraman", null), say("PH", "no cameraman", "没有摄影师"), say("PH", "no cameraman", "无摄影"), say("MY", "live seorang diri", "一个人直播")])).toEqual([
      { text: "No Cameraman", zh: "没有摄影师", market: "PH", count: 3 },
      { text: "live seorang diri", zh: "一个人直播", market: "MY", count: 1 },
    ]);
  });
  it("出现条件：分母是说了条件的会话；平时说了条件的不够 10 段不比", () => {
    const on = (name: string) => fx({ conditions: [{ kind: "system", name, quote: name }] });
    const now = [on("Mac"), on("Mac"), on("Windows"), fx({}), EMPTY_FACETS, null];
    expect(conditionRows(now, Array(9).fill(on("Mac")))).toEqual({
      detailed: 4,
      known: 3,
      rows: [
        { kind: "system", name: "Mac", now: 2, share: 2 / 3, usual: null },
        { kind: "system", name: "Windows", now: 1, share: 1 / 3, usual: null },
      ],
    });
    expect(conditionRows(now, [...Array(9).fill(on("Mac")), on("Windows")]).rows.map((r) => r.usual)).toEqual([0.9, 0.1]);
    expect(conditionRows([EMPTY_FACETS, null], null)).toEqual({ detailed: 0, known: 0, rows: [] });
  });
  it("退换原因：说了原因的不到 10 段不写占比；没走售后只数对得上订单的", () => {
    const why = (code: "broken" | "wrong", matched = true, kept = true) => ({ facets: fx({ returnReason: { code, quote: "x" } }), matched, kept });
    const few = reasonRows([why("broken"), why("broken", true, false), why("wrong", false, true), { facets: fx({}), matched: true, kept: true }, { facets: EMPTY_FACETS, matched: true, kept: true }], null);
    expect(few).toMatchObject({ detailed: 4, known: 3 });
    expect(few.rows).toEqual([
      { code: "broken", name: "连不上、用不了", count: 2, share: null, usual: null, matched: 2, kept: 1 },
      { code: "wrong", name: "买错型号", count: 1, share: null, usual: null, matched: 0, kept: 0 },
    ]);
    expect(reasonRows([...Array(8).fill(why("broken")), why("wrong"), why("wrong")], null).rows.map((r) => r.share)).toEqual([0.8, 0.2]);
  });
});

describe("场景推不推", () => {
  const s = { count: 20, deltaPp: 2, eligible: 15, rate: 0.4 };
  it("不到 15 段是样本少；满 7 天的售前不到 15 段只说照常", () => {
    expect(sceneVerdict({ ...s, count: 14 }, 0.3).verdict).toBe("small");
    expect(sceneVerdict({ ...s, eligible: 14 }, 0.3).verdict).toBe("hold");
    expect(sceneVerdict(s, null).verdict).toBe("hold");
  });
  it("下单率低于平均七成先不推，低于九成先补内容；不低于平均且占比涨 1 个百分点以上加推", () => {
    expect(sceneVerdict({ ...s, rate: 0.27 }, 0.4).verdict).toBe("avoid");
    expect(sceneVerdict({ ...s, rate: 0.3 }, 0.4).verdict).toBe("content");
    expect(sceneVerdict({ ...s, rate: 0.38 }, 0.4).verdict).toBe("hold");
    expect(sceneVerdict({ ...s, rate: 0.4 }, 0.4).verdict).toBe("push");
    expect(sceneVerdict({ ...s, rate: 0.4, deltaPp: 0.9 }, 0.4).verdict).toBe("hold");
    expect(sceneVerdict({ ...s, rate: 0.4, deltaPp: null }, 0.4).verdict).toBe("hold");
  });
  it("市场建议：会话少先看着，下单低先解决顾虑，其余按主要场景", () => {
    const m = { count: 30, low: false, concern: "价格", concernAction: "核对活动规则", scene: "视频会议" };
    expect(marketAdvice({ ...m, count: 9 })).toBe("会话太少，先看着");
    expect(marketAdvice({ ...m, low: true })).toContain("核对活动规则");
    expect(marketAdvice(m)).toContain("视频会议");
  });
});

describe("产品页的判断", () => {
  it("在涨：5 段以上且比上一段多四成；没有上一段不说在涨", () => {
    expect([risingNow(5, 3), risingNow(4, 1), risingNow(10, 8), risingNow(5, null), risingNow(5, 0)]).toEqual([true, false, false, false, true]);
  });
  it("功能分档：抱怨 4 次且占三成要修，问占 65% 没说清，夸占三成当卖点", () => {
    expect(featureVerdict({ ask: 5, praise: 3, complain: 4 }, 12)).toBe("fix");
    expect(featureVerdict({ ask: 9, praise: 1, complain: 3 }, 12)).toBe("tell");
    expect(featureVerdict({ ask: 7, praise: 5, complain: 3 }, 15)).toBe("sell");
    expect(featureVerdict({ ask: 9, praise: 4, complain: 3 }, 15)).toBe("watch");
    expect(featureVerdict({ ask: 1, praise: 1, complain: 9 }, 15)).toBe("small");
  });
  it("发货后第几天归到哪一段", () => {
    expect([0, 3, 4, 7, 8, 14, 15, 30, 31].map(shipBucket)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4]);
    expect(daysSince(at(1, 12), at(2, 11))).toBe(0);
  });

  const days = (shares: number[], usual: number[] | null = null): VocDiagnosis["days"] => shares.map((share, i) => ({ label: String(i), now: 0, share, usual: usual?.[i] ?? null }));
  const cohort = (rate: number | null, count = 5, pending = false) => ({ week: "2026-11-02", label: "11-02", shipped: 100, count, rate, pending });
  it("问题怎么来的：一批特别高是批次；7 天内占六成是开箱；30 天后占一半是用久；都不是就直说；不到 10 段不判", () => {
    const flat = [cohort(10), cohort(12), cohort(11), cohort(10)];
    expect(diagVerdict(20, days([0.2, 0.2, 0.2, 0.2, 0.2]), [cohort(10), cohort(30), cohort(11), cohort(10)]).code).toBe("batch");
    // 还没满 14 天的那批不参加比较
    expect(diagVerdict(20, days([0.2, 0.2, 0.2, 0.2, 0.2]), [...flat, cohort(40, 9, true)]).code).toBe("none");
    expect(diagVerdict(20, days([0.4, 0.2, 0.2, 0.1, 0.1]), flat).code).toBe("unbox");
    expect(diagVerdict(20, days([0.2, 0.2, 0.2, 0.2, 0.2], [0.1, 0.1, 0.3, 0.3, 0.2]), flat).code).toBe("unbox");
    expect(diagVerdict(20, days([0.1, 0.1, 0.1, 0.2, 0.5]), flat).code).toBe("wear");
    expect(diagVerdict(9, days([1, 0, 0, 0, 0]), flat).code).toBe("small");
  });
  it("改动有没有用：满 2 周才判，降到八成以下有用", () => {
    expect(releaseResult(10, 8, 2, 10)).toBe("better");
    expect(releaseResult(10, 8.1, 4, 10)).toBe("same");
    expect(releaseResult(10, 12, 4, 10)).toBe("worse");
    expect(releaseResult(10, 1, 1, 10)).toBe("wait");
    expect(releaseResult(10, 1, 2, 9)).toBe("small");
  });
  it("中位数", () => {
    expect([median([]), median([3]), median([1, 9, 2]), median([1, 3])]).toEqual([null, 3, 2, 2]);
  });
});

describe("售后页的判断", () => {
  it("买家在哪一步：退换优先；售中看发没发货；售后看发货 14 天内外；阶段未判断不归", () => {
    const seg = (stage: "presale" | "insale" | "aftersale" | "unknown", appeal: string | null = null) => ({ stage, startedAt: at(20), appeal });
    expect(stageOf(seg("presale", "refund"), null)).toBe("presale");
    expect(stageOf(seg("insale"), null)).toBe("waiting");
    expect(stageOf(seg("insale"), at(21))).toBe("waiting");
    expect(stageOf(seg("insale"), at(18))).toBe("transit");
    expect(stageOf(seg("aftersale"), at(6))).toBe("arrived");
    expect(stageOf(seg("aftersale"), at(5))).toBe("using");
    expect(stageOf(seg("aftersale", "repair"), at(18))).toBe("return");
    expect(stageOf(seg("unknown"), null)).toBeNull();
  });
  it("7 天内同店同一买家再来问同一类：前一段算没一次解决，后一段算能少来；换类别、换买家、超过 7 天都不算", () => {
    const seg = (id: string, day: number, o: Partial<{ shopId: string; buyerKey: string; categoryId: string }> = {}) => ({ id, startedAt: at(day), shopId: "s", buyerKey: "b", categoryId: "c", ...o });
    const r = repeatsOf([seg("3", 16), seg("1", 1), seg("2", 8), seg("x", 2, { categoryId: "d" }), seg("y", 2, { buyerKey: "z" }), seg("n", 9, { buyerKey: undefined })]);
    expect([...r.again]).toEqual(["1"]);
    expect([...r.back]).toEqual(["2"]);
  });
});
