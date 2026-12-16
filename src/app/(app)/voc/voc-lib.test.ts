// 买家之声页面的时间与查询串（PAGE-VOC、API-VOC-001、REQ-OPS-002）：商户今天、起止日校验、预设时段、时段文案、残周与突增周、
// 概览与原文列表的查询串（起止日、洞察、场景、产品类目、售前顾虑）、对比期与时区文案、地址里手选的周数。纯函数，不连数据库。
import { usePathname, useSearchParams } from "next/navigation";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: vi.fn(), useSearchParams: vi.fn() }));

import { overviewQs, periodLabel, samePeriod, segmentsQs, useVocParams as readVocParams, withoutInsights } from "./voc-lib";
import { VOC_MAX_RANGE_DAYS, compareRange, dateText, dayCount, isFullWeek, isYmd, lastFullWeek, lastWeeks, rangeName, rangeOf, readRange, shortDates, spanText, todayIn, tzOffset, weekEnd, weekSpan } from "./voc-range";

const TZ = "Asia/Bangkok";
/** 曼谷 2026-12-16（周三）01:00，UTC 还是 12-15 */
const NOW = new Date("2026-12-15T18:00:00Z");
const TODAY = "2026-12-16";

describe("商户今天", () => {
  it("按商户时区取日期，不按 UTC", () => {
    expect(todayIn(TZ, NOW)).toBe("2026-12-16");
    expect(todayIn("UTC", NOW)).toBe("2026-12-15");
  });
});

describe("读地址里的起止日", () => {
  it("都没给时不筛也不报错", () => {
    expect(readRange(null, null, TODAY)).toEqual({ range: null, error: null });
  });

  it("任意起止日、同一天、含今天都可用", () => {
    expect(readRange("2026-11-03", "2026-12-15", TODAY).range).toEqual({ from: "2026-11-03", to: "2026-12-15" });
    expect(readRange("2026-12-10", "2026-12-10", TODAY).range).toEqual({ from: "2026-12-10", to: "2026-12-10" });
    expect(readRange("2026-12-16", "2026-12-16", TODAY).error).toBeNull();
  });

  it("只给一端时说明，不回退默认时段", () => {
    const r = readRange("2026-12-01", null, TODAY);
    expect(r.range).toBeNull();
    expect(r.error).toContain("开始和结束日期要一起给出");
    expect(readRange(null, "2026-12-01", TODAY).error).toContain("一起给出");
  });

  it("格式不对或日期不存在时说明", () => {
    expect(readRange("2026-12-1", "2026-12-10", TODAY).error).toContain("「2026-12-1」不是有效的年月日");
    expect(readRange("2026-02-28", "2026-02-30", TODAY).error).toContain("「2026-02-30」");
    expect(readRange("x".repeat(500), "2026-12-10", TODAY).error).toContain(`「${"x".repeat(20)}」`);
  });

  it("倒序、晚于今天时说明", () => {
    expect(readRange("2026-12-10", "2026-12-01", TODAY).error).toBe("开始日期 2026-12-10 晚于结束日期 2026-12-01。");
    expect(readRange("2026-12-10", "2026-12-17", TODAY).error).toBe("结束日期 2026-12-17 晚于今天（2026-12-16）。");
  });

  it(`最长 ${VOC_MAX_RANGE_DAYS} 天，多一天就说明`, () => {
    expect(readRange("2026-06-18", "2026-12-16", TODAY).range).not.toBeNull();
    expect(dayCount({ from: "2026-06-18", to: "2026-12-16" })).toBe(182);
    expect(readRange("2026-06-17", "2026-12-16", TODAY).error).toBe("一次最多看 182 天，链接里是 183 天。");
  });

  it("真实日期判断", () => {
    expect(isYmd("2028-02-29")).toBe(true);
    expect(isYmd("2026-02-29")).toBe(false);
    expect(isYmd("2026-13-01")).toBe(false);
  });
});

describe("预设时段", () => {
  it("最近整周、上一周、近 8 周按商户时区的完整周算", () => {
    expect(lastWeeks(TZ, 1, 0, NOW)).toEqual({ from: "2026-12-07", to: "2026-12-13" });
    expect(lastWeeks(TZ, 1, 1, NOW)).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(lastWeeks(TZ, 8, 0, NOW)).toEqual({ from: "2026-10-19", to: "2026-12-13" });
  });

  it("周一当天，最近整周是刚过完的那周", () => {
    expect(lastWeeks(TZ, 1, 0, new Date("2026-12-13T17:30:00Z"))).toEqual({ from: "2026-12-07", to: "2026-12-13" });
  });

  it("时段名：近几周、预设名，其余写起止日", () => {
    expect(rangeName({ weeks: 8 }, TZ, NOW)).toBe("近 8 周");
    expect(rangeName({ weeks: 8, from: "2026-12-07", to: "2026-12-13" }, TZ, NOW)).toBe("最近整周");
    expect(rangeName({ weeks: 8, from: "2026-11-30", to: "2026-12-06" }, TZ, NOW)).toBe("上一周");
    expect(rangeName({ weeks: 8, from: "2026-12-03", to: "2026-12-16" }, TZ, NOW)).toBe("2026-12-03 至 12-16");
  });
});

describe("时段文案", () => {
  it("起止日原样写出", () => {
    expect(dateText({ from: "2026-12-10", to: "2026-12-10" })).toBe("2026-12-10");
    expect(dateText({ from: "2026-12-03", to: "2026-12-16" })).toBe("2026-12-03 至 12-16");
    expect(dateText({ from: "2025-12-29", to: "2026-01-04" })).toBe("2025-12-29 至 2026-01-04");
  });

  it("逐周数据有 end 时按 end 写，没给时周一加 6 天", () => {
    expect(weekEnd({ start: "2026-12-07" })).toBe("2026-12-13");
    expect(weekEnd({ start: "2026-12-14", end: "2026-12-16" })).toBe("2026-12-16");
    expect(periodLabel([{ start: "2026-12-03", label: "12/03", end: "2026-12-06" }, { start: "2026-12-14", label: "12/14", end: "2026-12-16" }])).toBe("2026-12-03 至 12-16");
    expect(periodLabel([{ start: "2026-12-10", label: "12/10", end: "2026-12-10" }])).toBe("2026-12-10");
  });

  it("残周不满 7 天，突增取最后一个整周", () => {
    const weeks = [{ start: "2026-12-03", end: "2026-12-06" }, { start: "2026-12-07", end: "2026-12-13" }, { start: "2026-12-14", end: "2026-12-16" }];
    expect(weeks.map(isFullWeek)).toEqual([false, true, false]);
    expect(lastFullWeek(weeks)).toBe(1);
    expect(lastFullWeek([{ start: "2026-12-14", end: "2026-12-16" }])).toBe(-1);
    expect(spanText(weeks)).toBe("14 天");
    expect(spanText([{ start: "2026-11-30" }, { start: "2026-12-07" }])).toBe("2 周");
  });

  it("起止日跨几个自然周", () => {
    expect(weekSpan({ from: "2026-12-07", to: "2026-12-13" })).toBe(1);
    expect(weekSpan({ from: "2026-12-06", to: "2026-12-07" })).toBe(2);
    expect(weekSpan({ from: "2026-12-03", to: "2026-12-16" })).toBe(3);
  });
});

describe("查询串", () => {
  it("近几周只带周数；选了起止日再带 from、to", () => {
    expect(overviewQs({ weeks: 8 })).toBe("weeks=8");
    expect(overviewQs({ weeks: 8, from: "2026-12-03", to: "2026-12-16", market: "TH" })).toBe("weeks=8&from=2026-12-03&to=2026-12-16&market=TH");
  });

  it("市场页签要洞察时带 insights=1", () => {
    expect(overviewQs({ weeks: 4 }, true)).toBe("weeks=4&insights=1");
  });

  it("原文列表沿用时段，转发场景、产品类目、售前顾虑", () => {
    const qs = new URLSearchParams(segmentsQs({ weeks: 8, from: "2026-12-03", to: "2026-12-16" }, { scene: "直播带货", productCategory: "网络摄像头", concern: "兼容性", week: 1 }));
    expect(Object.fromEntries(qs)).toEqual({ weeks: "8", from: "2026-12-03", to: "2026-12-16", week: "1", scene: "直播带货", productCategory: "网络摄像头", concern: "兼容性" });
  });

  it("没限定场景时不带这几项", () => {
    const qs = new URLSearchParams(segmentsQs({ weeks: 8 }, { categoryId: "11111111-1111-1111-1111-111111111111" }));
    expect(qs.has("scene") || qs.has("productCategory") || qs.has("concern") || qs.has("insights")).toBe(false);
  });
});

describe("对比期、短日期与时区", () => {
  it("对比期紧挨着本期之前、天数相同，跨月跨年照算", () => {
    expect(compareRange({ from: "2026-11-16", to: "2026-11-29" })).toEqual({ from: "2026-11-02", to: "2026-11-15" });
    expect(compareRange({ from: "2026-12-10", to: "2026-12-10" })).toEqual({ from: "2026-12-09", to: "2026-12-09" });
    expect(compareRange({ from: "2026-01-01", to: "2026-01-07" })).toEqual({ from: "2025-12-25", to: "2025-12-31" });
  });

  it("按钮里的短日期：今年内省年份，跨年或往年写全", () => {
    expect(shortDates({ from: "2026-12-07", to: "2026-12-13" }, TODAY)).toBe("12-07 至 12-13");
    expect(shortDates({ from: "2026-12-10", to: "2026-12-10" }, TODAY)).toBe("12-10");
    expect(shortDates({ from: "2025-12-29", to: "2026-01-04" }, "2026-01-06")).toBe("2025-12-29 至 2026-01-04");
    expect(shortDates({ from: "2025-11-03", to: "2025-11-09" }, TODAY)).toBe("2025-11-03 至 11-09");
  });

  it("时区写成 UTC 偏移", () => {
    expect(tzOffset("Asia/Bangkok", NOW)).toBe("UTC+7");
    expect(tzOffset("Asia/Kuala_Lumpur", NOW)).toBe("UTC+8");
    expect(tzOffset("Asia/Kolkata", NOW)).toBe("UTC+5:30");
    expect(tzOffset("UTC", NOW)).toBe("UTC");
  });

  it("实际看的起止日：选了起止日照用，近几周换成完整周", () => {
    expect(rangeOf({ weeks: 8, from: "2026-12-03", to: "2026-12-16" }, TZ, NOW)).toEqual({ from: "2026-12-03", to: "2026-12-16" });
    expect(rangeOf({ weeks: 4 }, TZ, NOW)).toEqual({ from: "2026-11-16", to: "2026-12-13" });
  });
});

describe("屏上数据和当前筛选是否同一段时间", () => {
  it("只看周数与起止日，产品、市场、洞察不管", () => {
    expect(samePeriod("weeks=8&market=TH", "weeks=8&insights=1")).toBe(true);
    expect(samePeriod("weeks=8", "weeks=4")).toBe(false);
    expect(samePeriod("weeks=8&from=2026-12-01&to=2026-12-07", "weeks=8")).toBe(false);
  });

  it("去掉洞察开关后比筛选", () => {
    expect(withoutInsights("weeks=8&market=TH&insights=1")).toBe("weeks=8&market=TH");
    expect(withoutInsights("weeks=8&insights=1")).toBe(withoutInsights("weeks=8"));
  });
});

describe("地址里的时间", () => {
  afterEach(() => vi.unstubAllGlobals());
  const open = (qs: string) => {
    vi.mocked(useSearchParams).mockReturnValue(new URLSearchParams(qs) as unknown as ReturnType<typeof useSearchParams>);
    vi.mocked(usePathname).mockReturnValue("/voc");
    const replaceState = vi.fn();
    vi.stubGlobal("window", { history: { replaceState, pushState: vi.fn() } });
    const p = readVocParams(TZ);
    const written = () => new URLSearchParams(String(replaceState.mock.calls.at(-1)?.[2]).split("?")[1] ?? "");
    return { p, written };
  };

  it("明确写了 weeks（含默认的 8 周）算手选，没写或写错不算", () => {
    expect(open("weeks=8").p.weeksPinned).toBe(true);
    expect(open("weeks=12").p.query.weeks).toBe(12);
    expect(open("").p.weeksPinned).toBe(false);
    expect(open("weeks=5").p.weeksPinned).toBe(false);
    expect(open("weeks=5").p.query.weeks).toBe(8);
  });

  it("选了起止日时以起止日为准，不算手选周数", () => {
    const { p } = open("weeks=8&from=2026-12-01&to=2026-12-07");
    expect(p.weeksPinned).toBe(false);
    expect(p.query.from).toBe("2026-12-01");
  });

  it("点近 8 周照写进地址，换周数清掉起止日", () => {
    const { p, written } = open("from=2026-12-01&to=2026-12-07&market=TH");
    p.setFilter({ weeks: 8 });
    expect(Object.fromEntries(written())).toEqual({ weeks: "8", market: "TH" });
  });

  it("清空时间只去掉 weeks、from、to，恢复默认连产品、市场一起去掉", () => {
    const a = open("weeks=4&market=TH&tab=market");
    a.p.setFilter({ weeks: null });
    expect(Object.fromEntries(a.written())).toEqual({ market: "TH", tab: "market" });
    const b = open("from=2026-12-01&to=2026-12-07&market=TH&tab=market");
    b.p.resetFilter();
    expect(Object.fromEntries(b.written())).toEqual({ tab: "market" });
  });
});
