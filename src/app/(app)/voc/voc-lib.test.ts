// 买家之声页面的时间、查询串与地址状态（PAGE-VOC、API-VOC-001、REQ-OPS-002）：商户今天、起止日校验、预设时段、时段文案、残周，
// 概览与原文列表的查询串，五个视图、筛选、下钻层在地址里的读写，旧地址跳转，下钻带着时段走。纯函数，不连数据库。
import { usePathname, useSearchParams } from "next/navigation";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: vi.fn(), useSearchParams: vi.fn() }));

import {
  actionText,
  approxShare,
  cellName,
  drillPatch,
  evidencePatch,
  fmtRate,
  handoffUp,
  itemDetailKey,
  lastFullWeekStart,
  legacyParams,
  namesOf,
  ofName,
  onlyProduct,
  overviewQs,
  parseDetail,
  parseSpike,
  patchParams,
  pct,
  periodLabel,
  productsText,
  readWeek,
  recentMondays,
  segmentsQs,
  spikeDetailKey,
  spikeFallback,
  topCategories,
  useVocParams as readVocParams,
  weekName,
  weekRange,
} from "./voc-lib";
import { seriesGroups, toggleSeries, wholeSeries } from "./voc-filters";
import { VOC_MAX_RANGE_DAYS, compareRange, dateText, dayCount, isFullWeek, isYmd, lastFullWeek, lastWeeks, rangeName, rangeOf, readRange, shortDates, spanText, todayIn, tzOffset, weekEnd, weekSpan } from "./voc-range";

const TZ = "Asia/Bangkok";
/** 曼谷 2026-12-16（周三）01:00，UTC 还是 12-15 */
const NOW = new Date("2026-12-15T18:00:00Z");
const TODAY = "2026-12-16";
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const entries = (p: URLSearchParams) => Object.fromEntries(p);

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
    expect(rangeName({ weeks: 1 }, TZ, NOW)).toBe("最近整周");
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

  it("售前与场景这种看法要洞察时带 insights=1", () => {
    expect(overviewQs({ weeks: 4 }, true)).toBe("weeks=4&insights=1");
  });

  it("原文列表沿用时段，转发场景、产品类目、售前顾虑", () => {
    const qs = new URLSearchParams(segmentsQs({ weeks: 8, from: "2026-12-03", to: "2026-12-16" }, { scene: "直播带货", productCategory: "网络摄像头", concern: "兼容性", week: 1 }));
    expect(Object.fromEntries(qs)).toEqual({ weeks: "8", from: "2026-12-03", to: "2026-12-16", week: "1", scene: "直播带货", productCategory: "网络摄像头", concern: "兼容性" });
  });

  it("店铺、类别、团队有才带", () => {
    expect(overviewQs({ weeks: 4, productId: U(2), market: "TH", shopId: U(3), categoryId: U(1), team: "product" })).toBe(`weeks=4&productId=${U(2)}&market=TH&shopId=${U(3)}&categoryId=${U(1)}&team=product`);
  });

  it("原文列表：抽屉限定的产品、市场、店铺、类别盖过页面筛选，二级、诉求、需求、功能与态度、竞品、周序号、排序原样转给接口", () => {
    const qs = new URLSearchParams(
      segmentsQs(
        { weeks: 4, productId: U(2), market: "TH", shopId: U(3), categoryId: U(1), team: "product" },
        { categoryId: U(11), productId: U(12), market: "MY", shopId: U(13), subcategoryId: U(14), appeal: "refund", needId: U(15), featureId: U(16), attitude: "complain", competitorId: U(17), week: 0, sort: "time" },
      ),
    );
    expect(entries(qs)).toEqual({
      weeks: "4",
      productId: U(12),
      market: "MY",
      shopId: U(13),
      categoryId: U(11),
      team: "product",
      subcategoryId: U(14),
      appeal: "refund",
      needId: U(15),
      featureId: U(16),
      attitude: "complain",
      competitorId: U(17),
      week: "0",
      sort: "time",
    });
    expect(entries(new URLSearchParams(segmentsQs({ weeks: 1, productId: U(2) }, {})))).toEqual({ weeks: "1", productId: U(2) });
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

describe("地址里的视图、筛选与下钻层", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  const open = (qs: string) => {
    vi.mocked(useSearchParams).mockReturnValue(new URLSearchParams(qs) as unknown as ReturnType<typeof useSearchParams>);
    vi.mocked(usePathname).mockReturnValue("/voc");
    const replaceState = vi.fn();
    const pushState = vi.fn();
    vi.stubGlobal("window", { history: { replaceState, pushState } });
    const p = readVocParams(TZ);
    const read = (fn: typeof replaceState) => entries(new URLSearchParams(String(fn.mock.calls.at(-1)?.[2]).split("?")[1] ?? ""));
    return { p, replaced: () => read(replaceState), pushed: () => read(pushState), calls: () => ({ replace: replaceState.mock.calls.length, push: pushState.mock.calls.length }) };
  };

  it("什么都没写：本周视图，看最近一个完整周；市场和产品默认近 4 周，售后默认近 1 周，按类别看问题", () => {
    const { p } = open("");
    expect(p.view).toBe("week");
    expect([p.at, p.pick]).toEqual([null, null]);
    expect([open("view=market").p.query.weeks, open("view=product").p.query.weeks, open("view=after").p.query.weeks]).toEqual([4, 4, 1]);
    expect(p.dim).toBe("category");
    expect(p.week).toBe("2026-12-07");
    expect(p.weekQuery).toMatchObject({ weeks: 1, from: "2026-12-07", to: "2026-12-13" });
    expect(p.period).toEqual(p.weekQuery);
    expect(p.query.weeks).toBe(4);
    expect(p.timeChosen).toBe(false);
    expect([p.detail, p.item, p.evidence, p.segment, p.ask, p.panel, p.topic, p.spike]).toEqual([null, null, null, null, null, null, null, null]);
  });

  it("视图、要滚到的块、拆法、五项筛选都从地址读；认不出的值按默认", () => {
    const { p } = open(`view=product&at=p-feature&dim=cell&weeks=8&product=${U(2)}&market=TH&shopId=${U(3)}&category=${U(1)}&team=product`);
    expect([p.view, p.at, p.dim]).toEqual(["product", "p-feature", "cell"]);
    expect(p.period).toEqual({ weeks: 8, productIds: [U(2)], market: "TH", shopId: U(3), categoryId: U(1), team: undefined });
    // 团队只筛本周与跟进里的事项
    expect([p.filters.team, p.weekQuery.team]).toEqual(["product", "product"]);
    expect(p.timeChosen).toBe(true);
    const bad = open("view=x&at=y&dim=product&weeks=5&product=1&market=th&shopId=s&category=c&team=boss").p;
    expect([bad.view, bad.at, bad.dim]).toEqual(["week", null, "category"]);
    expect(bad.query.weeks).toBe(4);
    expect(bad.timeChosen).toBe(false);
    expect(bad.filters).toEqual({ productIds: undefined, market: undefined, shopId: undefined, categoryId: undefined, team: undefined });
    expect(open("product=none").p.filters.productIds).toEqual(["none"]);
    // 多选：逗号分隔，重复的只留一个，认不出的跳过
    expect(open(`product=${U(2)},${U(3)},${U(2)},x,none`).p.filters.productIds).toEqual([U(2), U(3), "none"]);
  });

  it("明确写了 weeks（含和默认相同的周数）算手选；选了起止日时以起止日为准", () => {
    expect(open("weeks=4").p.timeChosen).toBe(true);
    expect(open("view=product&weeks=12").p.period.weeks).toBe(12);
    const { p } = open("view=product&weeks=8&from=2026-12-01&to=2026-12-07");
    expect(p.period).toMatchObject({ from: "2026-12-01", to: "2026-12-07" });
    expect(p.timeChosen).toBe(true);
    expect(open("view=product&from=2026-12-10&to=2026-12-01").p.rangeError).toContain("晚于结束日期");
  });

  it("请求地址：选了几个产品带 productIds；下钻限定到一个产品时只带那一个", () => {
    const q = { weeks: 4, productIds: [U(2), U(3)] };
    expect(new URLSearchParams(overviewQs(q)).get("productIds")).toBe(`${U(2)},${U(3)}`);
    const one = new URLSearchParams(segmentsQs(q, { productId: U(3) }));
    expect([one.get("productId"), one.get("productIds")]).toEqual([U(3), null]);
    expect(new URLSearchParams(segmentsQs(q, {})).get("productIds")).toBe(`${U(2)},${U(3)}`);
  });

  it("产品按系列分组，先后跟清单走，没系列的排最后；一个系列都没有时只有一组；点系列名补齐整个系列，已全选时全部去掉，别的系列不动", () => {
    const list = [{ id: "a", series: "Tiny" }, { id: "x", series: null }, { id: "b", series: " Tiny " }, { id: "c", series: "Meet" }];
    expect(seriesGroups(list).map((g) => [g.series, g.products.map((p) => p.id)])).toEqual([["Tiny", ["a", "b"]], ["Meet", ["c"]], [null, ["x"]]]);
    expect(seriesGroups([{ id: "a" }, { id: "b", series: "" }]).map((g) => [g.series, g.products.length])).toEqual([[null, 2]]);
    expect([wholeSeries(["b", "a"], list), wholeSeries(["a", "c"], list), wholeSeries(["c"], list)]).toEqual(["Tiny", undefined, undefined]);
    expect(toggleSeries(["c", "a"], ["a", "b"])).toEqual(["c", "a", "b"]);
    expect(toggleSeries(["c", "a", "b"], ["a", "b"])).toEqual(["c"]);
  });

  it("所选产品的叫法：两个以内写全名，多了写前两个和总数；只选一个认得出的才当作单个产品", () => {
    const names = { product: (id: string | null) => `P${id}`, category: String, market: String };
    expect(productsText(undefined, names)).toBeUndefined();
    expect(productsText(["1", "2"], names)).toBe("P1、P2");
    expect(productsText(["1", "2", "3"], names)).toBe("P1、P2 等 3 个产品");
    expect([onlyProduct(["1"]), onlyProduct(["none"]), onlyProduct(["1", "2"])]).toEqual(["1", undefined, undefined]);
  });

  it("本周视图的 week 必须是已经过完的周一，否则按最近一个完整周；三个分页里手选的时间留在地址里不受影响", () => {
    expect(open("week=2026-11-30").p.week).toBe("2026-11-30");
    expect(open("week=2026-12-08").p.week).toBe("2026-12-07");
    expect(open("week=2026-12-14").p.week).toBe("2026-12-07");
    const { p } = open("week=2026-11-30&weeks=8&market=TH");
    expect(p.weekQuery).toEqual({ weeks: 1, productIds: undefined, market: "TH", shopId: undefined, categoryId: undefined, team: undefined, from: "2026-11-30", to: "2026-12-06" });
    expect(p.query.weeks).toBe(8);
  });

  it("下钻三层：详情（d 或 item）、原话列表（ev=1 加限定）、单段（seg，列表开着才算）", () => {
    expect(open(`d=cell:${U(1)}:${U(2)}`).p.detail).toBe(`cell:${U(1)}:${U(2)}`);
    expect(open("d=what:1").p.detail).toBeNull();
    expect(open(`item=${U(5)}`).p.item).toBe(U(5));
    const { p } = open(`ev=1&evc=${U(1)}&evsc=none&evp=none&eva=refund&evn=${U(6)}&evf=${U(7)}&evat=complain&evr=${U(8)}&evm=TH&evsh=${U(3)}&evw=0&evo=time&seg=${U(9)}`);
    expect(p.evidence).toMatchObject({ categoryId: U(1), subcategoryId: "none", productId: "none", appeal: "refund", needId: U(6), featureId: U(7), attitude: "complain", competitorId: U(8), market: "TH", shopId: U(3), week: 0, sort: "time" });
    expect(p.segment).toBe(U(9));
    expect(open(`seg=${U(9)}`).p.segment).toBeNull();
    // 周序号超出当前时段的周数就不算：本周视图只有 1 周，产品页近 4 周有 0 到 3
    expect(open("ev=1&evw=1").p.evidence?.week).toBeUndefined();
    expect(open("view=product&ev=1&evw=3").p.evidence?.week).toBe(3);
    expect(open("view=product&ev=1&evw=4").p.evidence?.week).toBeUndefined();
    const loose = open("ev=1&eva=bad&evat=love").p.evidence;
    expect([loose?.appeal, loose?.attitude]).toEqual([undefined, undefined]);
  });

  it("提问结果、右侧面板、旧地址里的突增、跟进的筛选", () => {
    const { p } = open(`ask=${U(4)}&panel=reports&topic=${U(5)}&spike=${U(1)}:*&st=doing&who=me`);
    expect([p.ask, p.panel, p.topic, p.spike, p.followStatus, p.followWho]).toEqual([U(4), "reports", U(5), `${U(1)}:*`, "doing", "me"]);
    const bad = open("ask=1&panel=x&spike=bad&st=x").p;
    expect([bad.ask, bad.panel, bad.spike, bad.followStatus, bad.followWho]).toEqual([null, null, null, "open", null]);
  });

  it("换视图进历史并关掉下钻层，筛选留着；回到默认值时不留参数", () => {
    const a = open(`weeks=8&market=TH&d=cat:${U(1)}&ev=1&evc=${U(1)}&seg=${U(9)}`);
    a.p.setView("after");
    expect(a.pushed()).toEqual({ weeks: "8", market: "TH", view: "after" });
    expect(a.calls()).toEqual({ replace: 0, push: 1 });
    const b = open("view=market&at=m-scene&pick=live&weeks=8");
    b.p.setView("week");
    expect(b.pushed()).toEqual({ weeks: "8" });
    b.p.setView("product");
    expect(b.pushed()).toEqual({ view: "product", weeks: "8" });
    b.p.setPick("travel");
    expect(b.replaced()).toEqual({ view: "market", at: "m-scene", pick: "travel", weeks: "8" });
    b.p.clearAt();
    expect(b.replaced()).toEqual({ view: "market", pick: "live", weeks: "8" });
    const c = open("view=after&dim=cell");
    c.p.setDim("market");
    expect(c.replaced()).toEqual({ view: "after", dim: "market" });
    c.p.setDim("category");
    expect(c.replaced()).toEqual({ view: "after" });
  });

  it("改筛选回原地址（replace）并关掉下钻层；换市场清掉店铺，换周数清掉起止日", () => {
    const a = open(`view=after&from=2026-12-01&to=2026-12-07&market=TH&shopId=${U(3)}&d=cat:${U(1)}&ev=1`);
    a.p.setFilter({ weeks: 8 });
    expect(a.replaced()).toEqual({ view: "after", weeks: "8", market: "TH", shopId: U(3) });
    a.p.setFilter({ market: "MY" });
    expect(a.replaced()).toEqual({ view: "after", from: "2026-12-01", to: "2026-12-07", market: "MY" });
    a.p.setFilter({ market: "MY", shopId: U(4) });
    expect(a.replaced()).toMatchObject({ market: "MY", shopId: U(4) });
    a.p.setFilter({ range: { from: "2026-11-02", to: "2026-11-15" }, product: [U(2), U(5)], category: U(1), team: "ops" });
    expect(a.replaced()).toEqual({ view: "after", from: "2026-11-02", to: "2026-11-15", market: "TH", shopId: U(3), product: `${U(2)},${U(5)}`, category: U(1), team: "ops" });
    a.p.setFilter({ product: [] });
    expect(a.replaced()).not.toHaveProperty("product");
    expect(a.calls().push).toBe(0);
  });

  it("清空时间只去掉 weeks、from、to；恢复默认连周、产品、范围、类别、团队一起去掉，视图留着", () => {
    const a = open("view=after&weeks=4&market=TH");
    a.p.setFilter({ weeks: null });
    expect(a.replaced()).toEqual({ view: "after", market: "TH" });
    const b = open(`view=product&from=2026-12-01&to=2026-12-07&week=2026-11-30&market=TH&shopId=${U(3)}&product=${U(2)}&category=${U(1)}&team=cs`);
    b.p.resetFilter();
    expect(b.replaced()).toEqual({ view: "product" });
    const c = open("market=TH");
    c.p.setWeek("2026-11-30");
    expect(c.replaced()).toEqual({ market: "TH", week: "2026-11-30" });
  });

  it("下钻带着数字来源的时段走：本周视图写明 week，三个分页写明 weeks 或起止日", () => {
    const a = open("market=TH");
    a.p.openDetail(`cat:${U(1)}`);
    expect(a.pushed()).toEqual({ market: "TH", week: "2026-12-07", d: `cat:${U(1)}` });
    a.p.openEvidence({ categoryId: U(1), productId: U(2) });
    expect(a.pushed()).toEqual({ market: "TH", week: "2026-12-07", ev: "1", evc: U(1), evp: U(2) });
    a.p.openEvidence({ categoryId: U(1) }, { week: "2026-11-30" });
    expect(a.pushed()).toMatchObject({ week: "2026-11-30", ev: "1" });
    const b = open("view=after");
    b.p.openDetail(`cell:${U(1)}:${U(2)}`);
    expect(b.pushed()).toEqual({ view: "after", weeks: "1", d: `cell:${U(1)}:${U(2)}` });
    const c = open("view=after&from=2026-11-02&to=2026-11-15");
    c.p.openEvidence({ appeal: "refund" });
    expect(c.pushed()).toEqual({ view: "after", from: "2026-11-02", to: "2026-11-15", ev: "1", eva: "refund" });
  });

  it("三层各有各的地址：开一层进历史，关一层只去掉这一层", () => {
    const base = `week=2026-12-07&d=cat:${U(1)}&ev=1&evc=${U(1)}`;
    const a = open(base);
    a.p.openSegment(U(9));
    expect(a.pushed()).toEqual({ week: "2026-12-07", d: `cat:${U(1)}`, ev: "1", evc: U(1), seg: U(9) });
    const b = open(`${base}&seg=${U(9)}`);
    b.p.closeSegment();
    expect(b.replaced()).toEqual({ week: "2026-12-07", d: `cat:${U(1)}`, ev: "1", evc: U(1) });
    b.p.closeEvidence();
    expect(b.replaced()).toEqual({ week: "2026-12-07", d: `cat:${U(1)}` });
    b.p.closeDetail();
    expect(b.replaced()).toEqual({ week: "2026-12-07" });
    b.p.sortEvidence("time");
    expect(b.replaced()).toMatchObject({ evo: "time", ev: "1" });
    expect(b.replaced()).not.toHaveProperty("seg");
  });

  it("事项、提问、面板、跳到某一页的某一块", () => {
    const a = open("market=TH");
    a.p.openItem(U(5), "2026-11-30", true);
    expect(a.pushed()).toEqual({ market: "TH", view: "follow", week: "2026-11-30", item: U(5) });
    a.p.openItem(U(5));
    expect(a.pushed()).toEqual({ market: "TH", week: "2026-12-07", item: U(5) });
    a.p.openAsk(U(4));
    expect(a.pushed()).toEqual({ market: "TH", ask: U(4) });
    a.p.openPanel("reports", { month: "2026-11" });
    expect(a.pushed()).toEqual({ market: "TH", panel: "reports", month: "2026-11" });
    a.p.openPanel("metrics");
    expect(a.pushed()).toEqual({ market: "TH", panel: "metrics" });
    a.p.goTo({ at: "p-need", weeks: 4, detail: `need:${U(6)}` });
    expect(a.pushed()).toEqual({ market: "TH", view: "product", at: "p-need", weeks: "4", d: `need:${U(6)}` });
    a.p.goTo({ at: "a-change", dim: "appeal", range: { from: "2026-12-07", to: "2026-12-13" } });
    expect(a.pushed()).toEqual({ market: "TH", view: "after", at: "a-change", dim: "appeal", from: "2026-12-07", to: "2026-12-13" });
    a.p.goTo({ at: "m-profile", pick: "live" });
    expect(a.pushed()).toEqual({ market: "TH", view: "market", at: "m-profile", pick: "live" });
    a.p.setFollow({ status: "doing", who: "me" });
    expect(a.replaced()).toEqual({ market: "TH", st: "doing", who: "me" });
    const b = open(`ask=${U(4)}`);
    b.p.closeAsk();
    expect(b.replaced()).toEqual({});
    const c = open(`panel=reports&topic=${U(5)}&view=follow`);
    c.p.closePanel();
    expect(c.replaced()).toEqual({ view: "follow" });
  });
});

describe("地址里的键", () => {
  it("突增键是类别:产品或类别:*", () => {
    expect(parseSpike(`${U(1)}:${U(2)}`)).toBe(`${U(1)}:${U(2)}`);
    expect(parseSpike(`${U(1)}:*`)).toBe(`${U(1)}:*`);
    expect(parseSpike(`${U(1)}`)).toBeNull();
    expect(parseSpike(`${U(1)}:x`)).toBeNull();
    expect(parseSpike(null)).toBeNull();
  });

  it("突增键、事项键换成详情键：整类是 cat，一格是 cell；需求、功能、顾虑没有问题详情", () => {
    expect(spikeDetailKey(`${U(1)}:*`)).toBe(`cat:${U(1)}`);
    expect(spikeDetailKey(`${U(1)}:${U(2)}`)).toBe(`cell:${U(1)}:${U(2)}`);
    expect(itemDetailKey(`${U(1)}:${U(2)}`)).toBe(`cell:${U(1)}:${U(2)}`);
    expect(itemDetailKey(`${U(1)}:*`)).toBe(`cat:${U(1)}`);
    expect(itemDetailKey(`sub:${U(3)}`)).toBe(`sub:${U(3)}`);
    expect(itemDetailKey(`cell:${U(1)}:none`)).toBe(`cell:${U(1)}:none`);
    expect(itemDetailKey(`need:${U(6)}`)).toBeNull();
    expect(itemDetailKey("concern:compat")).toBeNull();
  });

  it("详情键七种，格式不对或缺一截为空", () => {
    expect(parseDetail(`cat:${U(1)}`)).toEqual({ kind: "cat", categoryId: U(1) });
    expect(parseDetail(`sub:${U(3)}`)).toEqual({ kind: "sub", subcategoryId: U(3) });
    expect(parseDetail(`cell:${U(1)}:${U(2)}`)).toEqual({ kind: "cell", categoryId: U(1), productId: U(2) });
    expect(parseDetail(`cell:${U(1)}:none`)).toEqual({ kind: "cell", categoryId: U(1), productId: "none" });
    expect(parseDetail(`cell:${U(1)}`)).toBeNull();
    expect(parseDetail(`product:${U(2)}`)).toEqual({ kind: "product", productId: U(2) });
    expect(parseDetail(`feature:${U(7)}:${U(2)}`)).toEqual({ kind: "feature", featureId: U(7), productId: U(2) });
    expect(parseDetail(`feature:${U(7)}`)).toEqual({ kind: "feature", featureId: U(7), productId: null });
    expect(parseDetail(`need:${U(6)}`)).toEqual({ kind: "need", needId: U(6) });
    expect(parseDetail(`rival:${U(8)}`)).toEqual({ kind: "rival", competitorId: U(8) });
    expect(parseDetail("item:1")).toBeNull();
    expect(parseDetail("cat:")).toBeNull();
    expect(parseDetail(null)).toBeNull();
  });

  it("改几个参数：null 是删掉，undefined 不动，原对象不变", () => {
    const base = new URLSearchParams("a=1&b=2&c=3");
    expect(entries(patchParams(base, { a: null, b: "9", c: undefined, d: "4" }))).toEqual({ b: "9", c: "3", d: "4" });
    expect(base.toString()).toBe("a=1&b=2&c=3");
  });

  it("打开原话列表写的参数：先清掉上一次的限定和单段", () => {
    const patch = evidencePatch({ categoryId: U(1), week: 0 });
    expect(patch).toMatchObject({ ev: "1", evc: U(1), evw: "0", evp: null, eva: null, evo: null, seg: null });
    expect(entries(patchParams(new URLSearchParams(`ev=1&evp=${U(2)}&seg=${U(9)}&market=TH`), patch))).toEqual({ ev: "1", evc: U(1), evw: "0", market: "TH" });
  });

  it("下钻的时段：本周、跟进写 week，三个分页写 weeks，选了起止日写 from、to", () => {
    const week = "2026-12-07";
    expect(drillPatch("week", { week, query: { weeks: 8 } })).toEqual({ week });
    expect(drillPatch("follow", { week, query: { weeks: 8, from: "2026-11-02", to: "2026-11-15" } })).toEqual({ week });
    expect(drillPatch("after", { week, query: { weeks: 8 } })).toEqual({ weeks: "8" });
    expect(drillPatch("after", { week, query: { weeks: 8, from: "2026-11-02", to: "2026-11-15" } })).toEqual({ from: "2026-11-02", to: "2026-11-15" });
  });
});

describe("本周视图的那一周", () => {
  it("最近一个完整周按商户时区算；week 只认已经过完的周一", () => {
    expect(lastFullWeekStart(TZ, NOW)).toBe("2026-12-07");
    expect(lastFullWeekStart("UTC", NOW)).toBe("2026-12-07");
    expect(readWeek("2026-12-07", TZ, NOW)).toBe("2026-12-07");
    expect(readWeek("2026-11-30", TZ, NOW)).toBe("2026-11-30");
    expect(readWeek("2026-12-14", TZ, NOW)).toBeNull();
    expect(readWeek("2026-12-09", TZ, NOW)).toBeNull();
    expect(readWeek("2026-13-01", TZ, NOW)).toBeNull();
    expect(readWeek("12-07", TZ, NOW)).toBeNull();
    expect(readWeek(null, TZ, NOW)).toBeNull();
  });

  it("一个整周的起止日、叫法、可选的周一", () => {
    expect(weekRange("2026-12-07")).toEqual({ from: "2026-12-07", to: "2026-12-13" });
    expect(weekRange("2026-12-28")).toEqual({ from: "2026-12-28", to: "2027-01-03" });
    expect(weekName("2026-12-07")).toBe("12-07 那周");
    expect(recentMondays(TZ, 2, NOW)).toEqual(["2026-12-14", "2026-12-07", "2026-11-30"]);
  });
});

describe("旧地址跳转（四个页签时的 tab、spike、topic、report）", () => {
  const to = (qs: string) => {
    const next = legacyParams(new URLSearchParams(qs));
    return next && entries(next);
  };
  const key = `${U(1)}:${U(2)}`;

  it("tab=product、market、aftersale 落到产品、市场、售后三页，topics 落到跟进；时间和筛选原样带着", () => {
    expect(to("tab=product")).toEqual({ view: "product", at: "p-list" });
    expect(to("tab=market&market=TH")).toEqual({ market: "TH", view: "market", at: "m-presale" });
    expect(to("tab=aftersale&weeks=8")).toEqual({ weeks: "8", view: "after", at: "a-change" });
    expect(to("tab=topics")).toEqual({ view: "follow" });
  });

  it("分析的五种看法各落到对应的页和块，时间、筛选、下钻层原样带着；售后没写时间的补上原来的近 4 周", () => {
    expect(to("view=explore")).toEqual({ view: "after", at: "a-change", weeks: "4" });
    expect(to(`view=explore&lens=issue&weeks=8&dim=cell&d=cat:${U(1)}`)).toEqual({ view: "after", at: "a-change", weeks: "8", dim: "cell", d: `cat:${U(1)}` });
    expect(to("view=explore&lens=issue&from=2026-12-01&to=2026-12-07")).toEqual({ view: "after", at: "a-change", from: "2026-12-01", to: "2026-12-07" });
    expect(to(`view=explore&lens=product&product=${U(2)}`)).toEqual({ view: "product", at: "p-list", product: U(2) });
    expect(to(`view=explore&lens=feature&d=need:${U(6)}`)).toEqual({ view: "product", at: "p-feature", d: `need:${U(6)}` });
    expect(to("view=explore&lens=presale")).toEqual({ view: "market", at: "m-presale" });
    expect(to(`view=explore&lens=rival&d=rival:${U(8)}`)).toEqual({ view: "market", at: "m-rival", d: `rival:${U(8)}` });
  });

  it("带 spike 的先落到跟进并留着 spike，等页面按事项清单换成 item；格式不对的 spike 直接去掉", () => {
    expect(to(`tab=aftersale&spike=${key}`)).toMatchObject({ view: "follow", spike: key });
    expect(to(`spike=${U(1)}:*`)).toEqual({ view: "follow", spike: `${U(1)}:*` });
    expect(to("spike=bad&weeks=8")).toEqual({ weeks: "8" });
  });

  it("topic、report 打开「报告与分享」面板里对应那份", () => {
    expect(to(`tab=topics&topic=${U(5)}`)).toEqual({ topic: U(5), view: "follow", panel: "reports" });
    expect(to("report=r1")).toEqual({ report: "r1", panel: "reports" });
  });

  it("新地址不动", () => {
    expect(to("")).toBeNull();
    expect(to("view=after&at=a-change&weeks=8")).toBeNull();
    expect(to(`panel=reports&topic=${U(5)}`)).toBeNull();
    expect(to(`view=follow&item=${U(5)}`)).toBeNull();
  });

  it("旧地址里的突增没有对应事项：落到售后页「哪里变了」并打开那一格的详情", () => {
    expect(entries(spikeFallback(new URLSearchParams(`view=follow&spike=${key}&weeks=8`), key))).toEqual({ view: "after", weeks: "8", at: "a-change", d: `cell:${U(1)}:${U(2)}` });
    expect(spikeFallback(new URLSearchParams(`spike=${U(1)}:*`), `${U(1)}:*`).get("d")).toBe(`cat:${U(1)}`);
  });
});

describe("名称与数字写法", () => {
  const names = namesOf({
    filters: { categories: [{ id: U(1), name: "物流", builtin: false, team: "ops" }], products: [{ id: U(2), name: "Tiny 2", code: "T2" }], markets: [{ code: "TH", label: "泰国" }] },
  } as never);

  it("「产品 的 类别」：前半段以字母数字结尾时「的」前留空格，全部产品照写", () => {
    expect(ofName("网络摄像头 C2", "使用与技术支持")).toBe("网络摄像头 C2 的使用与技术支持");
    expect(ofName("云台", "物流")).toBe("云台的物流");
    expect(cellName(names, U(1), null)).toBe("全部产品的物流");
    expect(cellName(names, U(1), U(2))).toBe("Tiny 2 的物流");
  });

  it("类别、产品已被删除时给一句说明，不显示编号；没认出产品有固定叫法；市场没有名称时写代码", () => {
    expect(names.category(U(9))).toBe("已删除的类别");
    expect(names.product(U(9))).toBe("已删除的产品");
    expect(names.product(null)).toBe("未识别产品");
    expect(names.product("none")).toBe("未识别产品");
    expect(names.market("TH")).toBe("泰国");
    expect(names.market("VN")).toBe("VN");
  });

  it("转人工比例高出 10 个百分点算明显升了", () => {
    expect(handoffUp({ now: 0.35, base: 0.25 })).toBe(true);
    expect(handoffUp({ now: 0.34, base: 0.25 })).toBe(false);
    expect(handoffUp({ now: 0.9, base: null })).toBe(false);
    expect(handoffUp(null)).toBe(false);
  });

  it("先确认 / 动作：观察中不推送不加抽，确认的按团队写第一步，整列偏高查规则，转人工升了提示挑原话学习", () => {
    const base = { column: false, product: true, team: "product" as const, handoffUp: false };
    expect(actionText({ ...base, state: "observe" }).act).toBe("观察中：不推送、不交质检加抽，下周再达到就转为「确认」");
    expect(actionText({ ...base, state: "confirm" })).toEqual({ check: "同类目其他型号有没有一起升；读 3 条代表性原话", act: "交给产品：排查是不是固件、批次或设计的问题，附一份专题分析" });
    expect(actionText({ ...base, state: "confirm", handoffUp: true }).act).toContain("转人工也升了，组长从原话里挑消息提交会话学习");
    const column = actionText({ ...base, state: "confirm", column: true, product: false, team: "market" });
    expect(column.check).toBe("是不是活动、物流商或平台规则变了");
    expect(column.act).toBe("交给市场：核对商品页和活动规则，附一份专题分析；组长核对问答库里的相关规则，必要时更新问答");
    expect(actionText({ ...base, state: "confirm", product: false, team: null }).act).toBe("出一份专题分析，交给负责的团队");
  });

  it("段数最多的几类、百分数、缺发货时间的占比", () => {
    expect(topCategories({ a: 3, b: 9, c: 0, d: 5, e: 1 })).toEqual([["b", 9], ["d", 5], ["a", 3]]);
    expect(topCategories({ a: 0 })).toEqual([]);
    expect(fmtRate(3.26)).toBe("3.3");
    expect(pct(0.126)).toBe("13%");
    expect(approxShare(1, 500)).toBe("不到 1%");
    expect(approxShare(30, 1000)).toBe("3%");
  });
});
