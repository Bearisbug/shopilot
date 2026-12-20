// 买家之声的统计时段（FLOW-VOC、REQ-OPS-002、API-VOC-001）：最近几个完整周，或商户当地日历上自选的起止日（含首尾）。
// 一段按开始那天（商户时区）只落进一个分组；上期紧挨着本期、天数相同，两期的日子不重叠，所以同一段不会同时算进两期。
// 日期只按日历比较（YYYY-MM-DD 字符串），本地 0 点换成时刻才用商户时区，夏令时那天照样是一整天。
import { TZDate } from "@date-fns/tz";
import { VOC_MAX_DAYS, VOC_SPIKE, VOC_TREND_WEEKS, vocDays, type VocWeek } from "@/contracts/voc";
import { validation } from "@/server/http/problem";
import { completeWeeks, localDay, weeksSpan } from "./calc";

export type Span = { start: Date; end: Date };

/**
 * 一次统计的时段。
 * weeks 是本期的逐周分组：完整周模式是周一开始的整周（不带 end）；自选日期按周一切开，首尾两组可以不满一周，每组带 end（那组最后一天）。
 * prev 是紧挨着的上期，天数与本期相同：完整周模式是前 n 个整周，自选日期是一整段（一组）。
 * spikeWeeks 是判突增用的完整周，最后一周是本期里最后一个已经过完的整周；本期里没有过完的整周时为空，不判突增。
 * load 是要加载的段的时段：上期、本期、判突增的周三者合起来
 */
export type VocRange = {
  kind: "weeks" | "dates";
  from: string;
  to: string;
  days: number;
  weeks: VocWeek[];
  span: Span;
  prev: { from: string; to: string; groups: VocWeek[]; span: Span };
  spikeWeeks: VocWeek[];
  load: Span;
};

/** 纯日历加减天数，不受进程时区影响 */
export function plusDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** 星期几：周日 0、周一 1 … 周六 6 */
const weekday = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};

/** 某一刻在商户时区是哪天 */
export function dayIn(tz: string, at: Date): string {
  const local = new TZDate(at.getTime(), tz);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())}`;
}

/** [from 当地 0 点, to 次日当地 0 点) */
export function daySpan(from: string, to: string, tz: string): Span {
  return { start: new Date(localDay(from, tz).getTime()), end: new Date(localDay(plusDays(to, 1), tz).getTime()) };
}

/** from 到 to（含首尾）按周一切开：每组从周一（第一组从 from）到周日（最后一组到 to） */
export function dayGroups(from: string, to: string): VocWeek[] {
  const out: VocWeek[] = [];
  for (let start = from; start <= to; ) {
    const sunday = plusDays(start, (7 - weekday(start)) % 7);
    const end = sunday < to ? sunday : to;
    out.push({ start, label: start.slice(5), end });
    start = plusDays(end, 1);
  }
  return out;
}

const spanOf = (a: Span, b: Span): Span => ({ start: a.start < b.start ? a.start : b.start, end: a.end > b.end ? a.end : b.end });
/** 判突增加载的整周：趋势图画 VOC_TREND_WEEKS 周，最早那周的突增线还要前 baseline 周 */
const SPIKE_WEEKS = VOC_TREND_WEEKS + VOC_SPIKE.baseline;

/** 判突增的完整周：截到 lastFull 那天为止最后一个过完的整周，它要在 from 之后开始；往前多取基线与确认要用的周 */
export function spikeWeeksUntil(from: string, lastFull: string): VocWeek[] {
  // lastFull 往前到最近的周日（当天是周日就是当天），再往前 6 天是那周周一
  const lastMonday = plusDays(lastFull, -weekday(lastFull) - 6);
  if (lastMonday < from) return [];
  return Array.from({ length: SPIKE_WEEKS }, (_, i) => {
    const start = plusDays(lastMonday, (i - SPIKE_WEEKS + 1) * 7);
    return { start, label: start.slice(5) };
  });
}

/** 最近 n 个完整周；上期是再往前 n 周。和改版前的口径完全一样 */
export function weeksRange(tz: string, n: number, now = new Date()): VocRange {
  const all = completeWeeks(tz, Math.max(2 * n, SPIKE_WEEKS), now);
  const weeks = all.slice(-n);
  const prevGroups = all.slice(-2 * n, -n);
  const span = weeksSpan(weeks, tz);
  const prevSpan = weeksSpan(prevGroups, tz);
  const spikeWeeks = all.slice(-SPIKE_WEEKS);
  const to = plusDays(weeks[weeks.length - 1].start, 6);
  return {
    kind: "weeks",
    from: weeks[0].start,
    to,
    days: 7 * n,
    weeks,
    span,
    prev: { from: prevGroups[0].start, to: plusDays(weeks[0].start, -1), groups: prevGroups, span: prevSpan },
    spikeWeeks,
    load: weeksSpan(all, tz),
  };
}

/** 自选起止日校验：成对、格式、先后、最长天数、不晚于今天（商户时区）；不合格 422 */
export function checkDates(tz: string, from: string, to: string, now = new Date()): number {
  const days = vocDays(from, to);
  if (days === null) throw validation("日期格式是 YYYY-MM-DD。", { from: "日期不对", to: "日期不对" });
  if (days < 1) throw validation("结束日不能早于开始日。", { to: "结束日不能早于开始日" });
  if (days > VOC_MAX_DAYS) throw validation(`自选日期最长 ${VOC_MAX_DAYS} 天。`, { to: `最长 ${VOC_MAX_DAYS} 天` });
  if (to > dayIn(tz, now)) throw validation("结束日不能晚于今天。", { to: "不能晚于今天" });
  return days;
}

/** 自选起止日（含首尾）；上期是紧挨着的前面同样多天 */
export function datesRange(tz: string, from: string, to: string, now = new Date()): VocRange {
  const days = checkDates(tz, from, to, now);
  const prevTo = plusDays(from, -1);
  const prevFrom = plusDays(from, -days);
  const span = daySpan(from, to, tz);
  const prevSpan = daySpan(prevFrom, prevTo, tz);
  const today = dayIn(tz, now);
  // 今天还没过完：截止到今天时，判突增只看到昨天为止的整周
  const spikeWeeks = spikeWeeksUntil(from, to < today ? to : plusDays(today, -1));
  const load = spikeWeeks.length ? spanOf(spanOf(prevSpan, span), weeksSpan(spikeWeeks, tz)) : spanOf(prevSpan, span);
  return {
    kind: "dates",
    from,
    to,
    days,
    weeks: dayGroups(from, to),
    span,
    prev: { from: prevFrom, to: prevTo, groups: [{ start: prevFrom, label: prevFrom.slice(5), end: prevTo }], span: prevSpan },
    spikeWeeks,
    load,
  };
}

/** month 是 YYYY-MM：该自然月的第一天、最后一天，和上一个自然月 */
export const monthFirst = (month: string) => `${month}-01`;
export const monthLast = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
export const prevMonthOf = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
};
/** 商户当地某一刻的上一个自然月 */
export const lastMonthAt = (tz: string, at: Date) => prevMonthOf(dayIn(tz, at).slice(0, 7));

/** 月报的时段：本期是这个自然月，按周一切组；上期是上一个自然月（不按同样天数往前推） */
export function monthRange(tz: string, month: string, now = new Date()): VocRange {
  const r = datesRange(tz, monthFirst(month), monthLast(month), now);
  const prev = prevMonthOf(month);
  const from = monthFirst(prev);
  const to = monthLast(prev);
  const span = daySpan(from, to, tz);
  return { ...r, prev: { from, to, groups: [{ start: from, label: from.slice(5), end: to }], span }, load: spanOf(r.load, span) };
}

/** 起止日同时给了按日期，否则按最近几个完整周 */
export function resolveRange(tz: string, q: { weeks: number; from?: string; to?: string }, now = new Date()): VocRange {
  if (q.from !== undefined || q.to !== undefined) {
    if (q.from === undefined || q.to === undefined) throw validation("开始日和结束日要一起选。", { [q.from === undefined ? "from" : "to"]: "要一起选" });
    return datesRange(tz, q.from, q.to, now);
  }
  return weeksRange(tz, q.weeks, now);
}

/**
 * 按日期看跟踪专题：起止日与跟踪期的交集，按周一切开。跟踪期从起始周周一起，到结束跟踪那一刻（没结束就到现在），停止那天只算停止之前的段；
 * 交集为空时 weeks 为空、span 为 null。起止日不合格 422（规则同统计页）
 */
export function topicDateWindow(topic: { fromWeek: string; stoppedAt: Date | null }, tz: string, from: string, to: string, now = new Date()): { weeks: VocWeek[]; span: Span | null } {
  checkDates(tz, from, to, now);
  const stopped = topic.stoppedAt && topic.stoppedAt.getTime() < now.getTime() ? topic.stoppedAt : null;
  const lastDay = stopped ? dayIn(tz, new Date(stopped.getTime() - 1)) : dayIn(tz, now);
  const a = from > topic.fromWeek ? from : topic.fromWeek;
  const b = to < lastDay ? to : lastDay;
  if (a > b) return { weeks: [], span: null };
  const span = daySpan(a, b, tz);
  return { weeks: dayGroups(a, b), span: stopped && stopped.getTime() < span.end.getTime() ? { start: span.start, end: stopped } : span };
}

/** 汇总用的分组：上期在前、本期在后；cur 是本期第一组的下标，上期从 0 到 cur */
export function rangeGroups(r: VocRange): { groups: VocWeek[]; cur: number } {
  return { groups: [...r.prev.groups, ...r.weeks], cur: r.prev.groups.length };
}

/** 分享网页上的时段说明 */
export function rangeLabel(r: VocRange): string {
  return r.kind === "weeks" ? `${r.from} 至 ${r.to}（${r.weeks.length} 周）` : `${r.from} 至 ${r.to}（${r.days} 天）`;
}
