// 买家之声的统计时段（FLOW-VOC、REQ-OPS-002、API-VOC-001）：自选起止日按商户当地日历含首尾、按周一切开，上期紧挨着且天数相同，
// 一天只落进一组；判突增只用过完的整周；夏令时那天按一整天算；不合格的日期 422；完整周模式与改版前一致；分享白名单带上新字段。
import { describe, expect, it } from "vitest";
import { VOC_MAX_DAYS, vocDays, vocQuery, vocSegmentQuery, vocShareBody, vocSubcategoryQuery, vocTopicReportQuery, type VocMarketRow } from "@/contracts/voc";
import { Problem } from "@/server/http/problem";
import { completeWeeks, toShareView, weekIndex, weeksSpan } from "./calc";
import { checkDates, datesRange, dayGroups, dayIn, daySpan, lastMonthAt, monthLast, monthRange, plusDays, prevMonthOf, rangeGroups, rangeLabel, resolveRange, spikeWeeksUntil, topicDateWindow, weeksRange } from "./date-period";

const KL = "Asia/Kuala_Lumpur";
const NY = "America/New_York";
/** 吉隆坡 2026-12-15 周二 11:00；本周一是 12-14 */
const NOW = new Date("2026-12-15T03:00:00Z");

function problemOf(fn: () => unknown): Problem {
  try {
    fn();
  } catch (e) {
    if (e instanceof Problem) return e;
    throw e;
  }
  throw new Error("没有抛出 Problem");
}

describe("日历工具", () => {
  it("plusDays 跨月跨年；vocDays 含首尾，倒序为 0 或负数，不存在的日子为 null", () => {
    expect([plusDays("2026-12-31", 1), plusDays("2027-03-01", -1), plusDays("2028-03-01", -1)]).toEqual(["2027-01-01", "2027-02-28", "2028-02-29"]);
    expect([vocDays("2026-12-15", "2026-12-15"), vocDays("2026-12-01", "2026-12-15"), vocDays("2026-12-15", "2026-12-14")]).toEqual([1, 15, 0]);
    expect([vocDays("2026-02-30", "2026-03-01"), vocDays("2026-12-01", "2026/12/15"), vocDays("2026-13-01", "2026-13-01")]).toEqual([null, null, null]);
  });

  it("dayIn 按商户时区认今天：同一时刻吉隆坡已是次日，UTC 还是当天", () => {
    const late = new Date("2026-12-15T20:00:00Z");
    expect([dayIn(KL, late), dayIn("UTC", late)]).toEqual(["2026-12-16", "2026-12-15"]);
  });
});

describe("按周一切开（dayGroups）", () => {
  it("首尾两组可以不满一周，每组带最后一天；整周一组；单日一组；跨年照样按周一切", () => {
    expect(dayGroups("2026-12-02", "2026-12-15")).toEqual([
      { start: "2026-12-02", label: "12-02", end: "2026-12-06" },
      { start: "2026-12-07", label: "12-07", end: "2026-12-13" },
      { start: "2026-12-14", label: "12-14", end: "2026-12-15" },
    ]);
    expect(dayGroups("2026-12-07", "2026-12-13")).toEqual([{ start: "2026-12-07", label: "12-07", end: "2026-12-13" }]);
    expect(dayGroups("2026-12-13", "2026-12-13")).toEqual([{ start: "2026-12-13", label: "12-13", end: "2026-12-13" }]);
    expect(dayGroups("2026-12-30", "2027-01-05")).toEqual([
      { start: "2026-12-30", label: "12-30", end: "2027-01-03" },
      { start: "2027-01-04", label: "01-04", end: "2027-01-05" },
    ]);
  });

  it("weekIndex 认 end：首日、末日都在组内，末日次日不在；不带 end 的完整周照旧", () => {
    const groups = dayGroups("2026-12-02", "2026-12-15");
    const days = ["2026-12-01", "2026-12-02", "2026-12-06", "2026-12-07", "2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16"];
    expect(days.map((d) => weekIndex(d, groups))).toEqual([-1, 0, 0, 1, 1, 2, 2, -1]);
    const weeks = completeWeeks(KL, 2, NOW);
    expect(["2026-11-29", "2026-11-30", "2026-12-13", "2026-12-14"].map((d) => weekIndex(d, weeks))).toEqual([-1, 0, 1, -1]);
  });

  it("weeksSpan 认 end：到最后一组最后一天的次日 0 点", () => {
    expect(weeksSpan(dayGroups("2026-12-02", "2026-12-15"), KL)).toEqual({ start: new Date("2026-12-01T16:00:00Z"), end: new Date("2026-12-15T16:00:00Z") });
  });
});

describe("自选起止日（datesRange）", () => {
  it("本期按周一切开；上期紧挨着、天数相同，是一整组；两期的时刻首尾相接", () => {
    const r = datesRange(KL, "2026-12-02", "2026-12-15", NOW);
    expect(r).toMatchObject({ kind: "dates", from: "2026-12-02", to: "2026-12-15", days: 14 });
    expect(r.weeks).toEqual(dayGroups("2026-12-02", "2026-12-15"));
    expect(r.prev).toMatchObject({ from: "2026-11-18", to: "2026-12-01", groups: [{ start: "2026-11-18", label: "11-18", end: "2026-12-01" }] });
    expect(r.span).toEqual({ start: new Date("2026-12-01T16:00:00Z"), end: new Date("2026-12-15T16:00:00Z") });
    expect(r.prev.span).toEqual({ start: new Date("2026-11-17T16:00:00Z"), end: r.span.start });
    expect(rangeLabel(r)).toBe("2026-12-02 至 2026-12-15（14 天）");
  });

  it("上期第一天到本期最后一天，每天恰好落进一组；落进上期那组的正好是上期的日子，同一天不会两期都算", () => {
    for (const [from, to] of [
      ["2026-12-02", "2026-12-15"],
      ["2026-12-15", "2026-12-15"],
      ["2026-06-17", "2026-12-15"],
    ]) {
      const r = datesRange(KL, from, to, NOW);
      const { groups, cur } = rangeGroups(r);
      expect(groups.slice(cur)).toEqual(r.weeks);
      for (let d = r.prev.from; d <= r.to; d = plusDays(d, 1)) {
        const i = weekIndex(d, groups);
        expect(i, d).toBeGreaterThanOrEqual(0);
        expect(i < cur, d).toBe(d <= r.prev.to);
      }
      expect(weekIndex(plusDays(r.prev.from, -1), groups)).toBe(-1);
      expect(weekIndex(plusDays(r.to, 1), groups)).toBe(-1);
    }
  });

  it("判突增只用过完的整周：本期没有过完的整周时为空；截止到今天时今天所在周不算；往前多取基线周与趋势周（共 12 周），并计入要加载的时段", () => {
    const r = datesRange(KL, "2026-12-02", "2026-12-15", NOW);
    expect(r.spikeWeeks.map((w) => w.start)).toEqual(Array.from({ length: 12 }, (_, i) => plusDays("2026-09-21", 7 * i)));
    expect(r.spikeWeeks.every((w) => w.end === undefined)).toBe(true);
    expect(r.load).toEqual({ start: new Date("2026-09-20T16:00:00Z"), end: r.span.end });
    expect(datesRange(KL, "2026-12-09", "2026-12-15", NOW).spikeWeeks).toEqual([]);
    expect(spikeWeeksUntil("2026-12-07", "2026-12-13").at(-1)?.start).toBe("2026-12-07");
    expect(spikeWeeksUntil("2026-12-08", "2026-12-13")).toEqual([]);
    expect(spikeWeeksUntil("2026-11-30", "2026-12-12").at(-1)?.start).toBe("2026-11-30");
    expect(spikeWeeksUntil("2026-12-07", "2026-12-12")).toEqual([]);
    // 今天是周日、截止到今天：今天还没过完，这一周不算
    const sunday = new Date("2026-12-13T03:00:00Z");
    expect(datesRange(KL, "2026-11-30", "2026-12-13", sunday).spikeWeeks.at(-1)?.start).toBe("2026-11-30");
  });

  it("跨夏令时：开始那天 23 小时、结束那天 25 小时都按一整天算，两期首尾相接", () => {
    const now = new Date("2026-12-01T00:00:00Z");
    const spring = datesRange(NY, "2026-03-08", "2026-03-08", now);
    expect(spring.span).toEqual({ start: new Date("2026-03-08T05:00:00Z"), end: new Date("2026-03-09T04:00:00Z") });
    expect(spring.prev.span).toEqual({ start: new Date("2026-03-07T05:00:00Z"), end: spring.span.start });
    expect([dayIn(NY, new Date("2026-03-09T03:59:59Z")), dayIn(NY, new Date("2026-03-09T04:00:00Z"))]).toEqual(["2026-03-08", "2026-03-09"]);
    const fall = daySpan("2026-11-01", "2026-11-01", NY);
    expect(fall.end.getTime() - fall.start.getTime()).toBe(25 * 3_600_000);
    const week = datesRange(NY, "2026-03-02", "2026-03-15", now);
    expect(week.weeks.map((w) => [w.start, w.end])).toEqual([
      ["2026-03-02", "2026-03-08"],
      ["2026-03-09", "2026-03-15"],
    ]);
    expect(week.span.end.getTime() - week.span.start.getTime()).toBe((14 * 24 - 1) * 3_600_000);
  });

  it("不合格 422：倒序、超过 182 天、不存在的日子、晚于商户当地的今天、只给一端；182 天、截止到今天可以", () => {
    const status = (fn: () => unknown) => {
      const p = problemOf(fn);
      return [p.status, p.type];
    };
    expect(status(() => checkDates(KL, "2026-12-15", "2026-12-14", NOW))).toEqual([422, "validation"]);
    expect(status(() => checkDates(KL, plusDays("2026-12-15", -VOC_MAX_DAYS), "2026-12-15", NOW))).toEqual([422, "validation"]);
    expect(checkDates(KL, plusDays("2026-12-15", -(VOC_MAX_DAYS - 1)), "2026-12-15", NOW)).toBe(VOC_MAX_DAYS);
    expect(status(() => checkDates(KL, "2026-02-27", "2026-02-30", NOW))).toEqual([422, "validation"]);
    expect(status(() => checkDates(KL, "2026-12-15", "2026-12-16", NOW))).toEqual([422, "validation"]);
    // 同一时刻：吉隆坡已到 12-16，可以选到 12-16；UTC 还在 12-15，不行
    const late = new Date("2026-12-15T20:00:00Z");
    expect(checkDates(KL, "2026-12-16", "2026-12-16", late)).toBe(1);
    expect(status(() => checkDates("UTC", "2026-12-16", "2026-12-16", late))).toEqual([422, "validation"]);
    expect(status(() => resolveRange(KL, { weeks: 8, from: "2026-12-01" }, NOW))).toEqual([422, "validation"]);
    expect(status(() => resolveRange(KL, { weeks: 8, to: "2026-12-01" }, NOW))).toEqual([422, "validation"]);
    expect(resolveRange(KL, { weeks: 8, from: "2026-12-01", to: "2026-12-15" }, NOW).kind).toBe("dates");
  });
});

describe("完整周模式（weeksRange）与改版前一致", () => {
  it("本期是最近 n 个完整周、不带 end；上期是再往前 n 周；判突增取最近 12 个完整周（基线 4 周 + 趋势 8 周）；时段说明照旧", () => {
    for (const n of [4, 8, 12]) {
      const r = resolveRange(KL, { weeks: n }, NOW);
      const all = completeWeeks(KL, 2 * n, NOW);
      expect(r.kind).toBe("weeks");
      expect(r.weeks).toEqual(completeWeeks(KL, n, NOW));
      expect(r.prev.groups).toEqual(all.slice(0, n));
      expect(r.span).toEqual(weeksSpan(r.weeks, KL));
      expect(r.prev.span).toEqual(weeksSpan(all.slice(0, n), KL));
      expect(r.spikeWeeks).toEqual(completeWeeks(KL, 12, NOW));
      expect(r.load).toEqual(weeksSpan(completeWeeks(KL, Math.max(2 * n, 12), NOW), KL));
      expect(rangeGroups(r)).toEqual({ groups: all, cur: n });
    }
    const r4 = weeksRange(KL, 4, NOW);
    expect([r4.from, r4.to, r4.days, r4.prev.from, r4.prev.to]).toEqual(["2026-11-16", "2026-12-13", 28, "2026-10-19", "2026-11-15"]);
    expect(rangeLabel(r4)).toBe("2026-11-16 至 2026-12-13（4 周）");
  });
});

describe("跟踪专题按日期看（topicDateWindow）", () => {
  const topic = { fromWeek: "2026-11-30", stoppedAt: null };

  it("只取与跟踪期的交集：早于起始周的日子不算，交集为空时没有组", () => {
    expect(topicDateWindow(topic, KL, "2026-11-20", "2026-12-15", NOW)).toEqual({ weeks: dayGroups("2026-11-30", "2026-12-15"), span: daySpan("2026-11-30", "2026-12-15", KL) });
    expect(topicDateWindow(topic, KL, "2026-11-01", "2026-11-29", NOW)).toEqual({ weeks: [], span: null });
  });

  it("已结束跟踪：截到结束那一刻，结束那天只算结束之前；结束之后的日子不算", () => {
    const stoppedAt = new Date("2026-12-09T06:00:00Z"); // 吉隆坡 12-09 14:00
    const w = topicDateWindow({ ...topic, stoppedAt }, KL, "2026-12-01", "2026-12-15", NOW);
    expect(w.weeks).toEqual(dayGroups("2026-12-01", "2026-12-09"));
    expect(w.span).toEqual({ start: daySpan("2026-12-01", "2026-12-01", KL).start, end: stoppedAt });
    expect(topicDateWindow({ ...topic, stoppedAt }, KL, "2026-12-10", "2026-12-15", NOW)).toEqual({ weeks: [], span: null });
    // 正好在当地 0 点结束：那一天一段都不会有，不列出来
    const midnight = new Date("2026-12-09T16:00:00Z");
    expect(topicDateWindow({ ...topic, stoppedAt: midnight }, KL, "2026-12-01", "2026-12-15", NOW).weeks.at(-1)?.end).toBe("2026-12-09");
  });

  it("起止日不合格同样 422", () => {
    expect(problemOf(() => topicDateWindow(topic, KL, "2026-12-15", "2026-12-16", NOW)).status).toBe(422);
  });
});

describe("契约：自选起止日", () => {
  it("vocQuery：起止日一起给、格式 YYYY-MM-DD、真实日子、不倒序、最长 182 天；不给时默认 4 周", () => {
    expect(vocQuery.parse({})).toEqual({ weeks: 4 });
    expect(vocQuery.parse({ from: "2026-12-01", to: "2026-12-15" })).toEqual({ weeks: 4, from: "2026-12-01", to: "2026-12-15" });
    expect(vocQuery.safeParse({ from: "2026-12-15", to: "2026-12-15" }).success).toBe(true);
    for (const bad of [
      { from: "2026-12-01" },
      { to: "2026-12-01" },
      { from: "2026-12-15", to: "2026-12-01" },
      { from: "2026/12/01", to: "2026-12-15" },
      { from: "2026-02-30", to: "2026-03-01" },
      { from: plusDays("2026-12-15", -VOC_MAX_DAYS), to: "2026-12-15" },
    ])
      expect(vocQuery.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    expect(vocQuery.safeParse({ from: plusDays("2026-12-15", -(VOC_MAX_DAYS - 1)), to: "2026-12-15" }).success).toBe(true);
  });

  it("原文列表、汇总分享、专题报告用同一套起止日规则；专题分享不收起止日也不受影响", () => {
    expect(vocSegmentQuery.parse({ from: "2026-12-01", to: "2026-12-15", week: "1" })).toEqual({ weeks: 4, from: "2026-12-01", to: "2026-12-15", week: 1 });
    expect(vocSegmentQuery.safeParse({ from: "2026-12-01" }).success).toBe(false);
    expect(vocShareBody.parse({ kind: "summary", title: "汇总", from: "2026-12-01", to: "2026-12-15" })).toEqual({ kind: "summary", title: "汇总", recipients: [], weeks: 4, from: "2026-12-01", to: "2026-12-15" });
    expect(vocShareBody.safeParse({ kind: "summary", title: "汇总", to: "2026-12-15" }).success).toBe(false);
    expect(vocShareBody.safeParse({ kind: "topic", title: "专题", topicId: "00000000-0000-0000-0000-000000000001" }).success).toBe(true);
    expect(vocTopicReportQuery.parse({})).toEqual({});
    expect(vocTopicReportQuery.safeParse({ from: "2026-12-15", to: "2026-12-01" }).success).toBe(false);
  });
});

describe("分享白名单带上自选日期与满 7 天的下单率", () => {
  it("组的 end、市场的 eligible 与 converted 照抄；别的字段照旧不带", () => {
    const markets = [
      { market: "MY", label: "马来西亚", weekly: [3, 4], total: 7, prevTotal: 2, presale: 3, presaleOrdered: 2, eligible: 2, converted: 1, byCategory: { c: 3 }, shopName: "shop-secret" },
    ] satisfies Array<VocMarketRow & { shopName: string }>;
    const weeks = [...dayGroups("2026-12-02", "2026-12-08")].map((w) => ({ ...w, note: "week-secret" }));
    const view = toShareView({ kind: "summary", periodLabel: "2026-12-02 至 2026-12-08（7 天）", filterLabel: null, generatedAt: NOW, weeks, total: 7, prevTotal: 2, categories: [], products: [], markets, categoryNames: {}, productNames: {} });
    expect(view.weeks).toStrictEqual([
      { start: "2026-12-02", label: "12-02", end: "2026-12-06" },
      { start: "2026-12-07", label: "12-07", end: "2026-12-08" },
    ]);
    expect(view.markets).toStrictEqual([{ label: "马来西亚", total: 7, presale: 3, presaleOrdered: 2, eligible: 2, converted: 1 }]);
    expect(JSON.stringify(view)).not.toMatch(/secret|byCategory/);
  });
});

describe("月报的时段（monthRange）", () => {
  it("本期是整个自然月、按周一切组，上期是上一个自然月（天数可以不同）", () => {
    const r = monthRange(KL, "2026-11", NOW);
    expect([r.from, r.to, r.days]).toEqual(["2026-11-01", "2026-11-30", 30]);
    expect(r.weeks[0]).toEqual({ start: "2026-11-01", label: "11-01", end: "2026-11-01" });
    expect(r.prev).toMatchObject({ from: "2026-10-01", to: "2026-10-31", groups: [{ start: "2026-10-01", end: "2026-10-31" }] });
    expect(r.load.start.getTime()).toBeLessThanOrEqual(daySpan("2026-10-01", "2026-10-31", KL).start.getTime());
    expect(monthRange(KL, "2026-03", NOW).prev).toMatchObject({ from: "2026-02-01", to: "2026-02-28" });
  });
  it("跨年、闰月；这个月还没过完不能出", () => {
    expect([prevMonthOf("2027-01"), monthLast("2028-02")]).toEqual(["2026-12", "2028-02-29"]);
    expect(() => monthRange(KL, "2026-12", NOW)).toThrow(Problem);
  });
  it("上个月按商户当地日期算：UTC 还在 11-30 时吉隆坡已是 12-01", () => {
    expect(lastMonthAt(KL, new Date("2026-11-30T17:00:00Z"))).toBe("2026-11");
    expect(lastMonthAt(NY, new Date("2026-11-30T17:00:00Z"))).toBe("2026-10");
  });
});

describe("契约：月报分享与一格的二级拆分", () => {
  it("月报分享要带 YYYY-MM 的月份", () => {
    expect(vocShareBody.safeParse({ kind: "monthly", title: "11 月", month: "2026-11" }).success).toBe(true);
    expect(vocShareBody.safeParse({ kind: "monthly", title: "11 月", month: "2026-13" }).success).toBe(false);
    expect(vocShareBody.safeParse({ kind: "monthly", title: "11 月" }).success).toBe(false);
  });
  it("二级拆分必须带类别，可带第几组", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    expect(vocSubcategoryQuery.parse({ categoryId: id, week: "2" })).toMatchObject({ categoryId: id, week: 2 });
    expect(vocSubcategoryQuery.safeParse({}).success).toBe(false);
  });
});
