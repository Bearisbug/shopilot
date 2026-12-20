// 买家之声的统计时间（PAGE-VOC、API-VOC-001）：商户今天、起止日校验、预设时段、时段文案、逐周的实际首尾日。
// 只依赖 date-fns，不碰 React 与地址栏；日期一律是商户当地日历的年月日串（如 2026-12-01）。
import { TZDate } from "@date-fns/tz";
import { addDays, differenceInCalendarDays, differenceInCalendarWeeks, format, parseISO, startOfWeek } from "date-fns";

/** 自选起止日含首尾最多几天 */
import { VOC_MAX_DAYS, vocDays } from "@/contracts/voc";
export const VOC_MAX_RANGE_DAYS = VOC_MAX_DAYS;

export type DateRangeYmd = { from: string; to: string };
/** 逐周数据里的一周：end 是这周在统计范围里的最后一天（含），没给时按周一加 6 天 */
type WeekLike = { start: string; end?: string };

const ymd = (d: Date) => format(d, "yyyy-MM-dd");

/** 商户时区的今天 */
export function todayIn(tz: string, now = new Date()): string {
  return format(new TZDate(now.getTime(), tz), "yyyy-MM-dd");
}

/** 是真实存在的年月日：格式对，且不是 2026-02-30 这类会被顺延的日子 */
export function isYmd(s: string): boolean {
  return vocDays(s, s) === 1;
}

/** 含首尾的天数 */
export const dayCount = (r: DateRangeYmd) => differenceInCalendarDays(parseISO(r.to), parseISO(r.from)) + 1;

/** 起止日跨了几个自然周（周一开始），首尾不满一周也各算一周 */
export const weekSpan = (r: DateRangeYmd) => differenceInCalendarWeeks(parseISO(r.to), parseISO(r.from), { weekStartsOn: 1 }) + 1;

/**
 * 读地址里的 from、to：都没有时 range 为空、不报错；有问题时给一句能直接展示的说明，不悄悄换成默认时段。
 * 规则与 API-VOC-001 一致：成对给出、真实日期、开始不晚于结束、结束不晚于今天、最长 VOC_MAX_RANGE_DAYS 天
 */
export function readRange(from: string | null, to: string | null, today: string): { range: DateRangeYmd | null; error: string | null } {
  if (from === null && to === null) return { range: null, error: null };
  if (from === null || to === null) return { range: null, error: "链接里的日期只有开始或只有结束，开始和结束日期要一起给出。" };
  const bad = [from, to].find((s) => !isYmd(s));
  if (bad !== undefined) return { range: null, error: `链接里的日期「${Array.from(bad).slice(0, 20).join("")}」不是有效的年月日，格式应像 2026-12-01。` };
  if (from > to) return { range: null, error: `开始日期 ${from} 晚于结束日期 ${to}。` };
  if (to > today) return { range: null, error: `结束日期 ${to} 晚于今天（${today}）。` };
  const days = dayCount({ from, to });
  if (days > VOC_MAX_RANGE_DAYS) return { range: null, error: `一次最多看 ${VOC_MAX_RANGE_DAYS} 天，链接里是 ${days} 天。` };
  return { range: { from, to }, error: null };
}

/** 最近 n 个完整周（周一到周日）；skip 是再往前跳过几周，最近整周是 (1, 0)，上一周是 (1, 1) */
export function lastWeeks(tz: string, n: number, skip = 0, now = new Date()): DateRangeYmd {
  const monday = startOfWeek(parseISO(todayIn(tz, now)), { weekStartsOn: 1 });
  return { from: ymd(addDays(monday, -7 * (n + skip))), to: ymd(addDays(monday, -7 * skip - 1)) };
}

/** 按起止日写进地址的两个预设 */
export function datePresets(tz: string, now = new Date()): Array<{ label: string; range: DateRangeYmd }> {
  return [
    { label: "最近整周", range: lastWeeks(tz, 1, 0, now) },
    { label: "上一周", range: lastWeeks(tz, 1, 1, now) },
  ];
}

/** 起止日原样写出：同一天只写一个日期，同一年时结束日省掉年份 */
export function dateText(r: DateRangeYmd): string {
  if (r.from === r.to) return r.from;
  return `${r.from} 至 ${r.from.slice(0, 4) === r.to.slice(0, 4) ? r.to.slice(5) : r.to}`;
}

/** 和本期比较的时段：紧挨着本期之前、天数相同（API-VOC-001） */
export function compareRange(r: DateRangeYmd): DateRangeYmd {
  const from = parseISO(r.from);
  return { from: ymd(addDays(from, -dayCount(r))), to: ymd(addDays(from, -1)) };
}

/** 按钮里的短日期：首尾都在今年时省掉年份，跨年或不在今年时照 dateText 写全，免得分不清是哪一年 */
export function shortDates(r: DateRangeYmd, today: string): string {
  const year = today.slice(0, 4);
  if (r.from.slice(0, 4) !== year || r.to.slice(0, 4) !== year) return dateText(r);
  return r.from === r.to ? r.from.slice(5) : `${r.from.slice(5)} 至 ${r.to.slice(5)}`;
}

/** 商户时区的 UTC 偏移，如 Asia/Bangkok →「UTC+7」，印度这类半小时时区写「UTC+5:30」 */
export function tzOffset(tz: string, now = new Date()): string {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "shortOffset" }).formatToParts(now).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  return /^GMT(?:[+-]0{1,2}(?::00)?)?$/.test(name) ? "UTC" : name.replace("GMT", "UTC");
}

/** 当前筛选实际看的起止日：选了起止日照用，近几周换成最近几个完整周 */
export function rangeOf(q: { weeks: number; from?: string; to?: string }, tz: string, now = new Date()): DateRangeYmd {
  return q.from && q.to ? { from: q.from, to: q.to } : lastWeeks(tz, q.weeks, 0, now);
}

/** 最近几个完整周的名称：1 周就是「最近整周」，其余写「近 n 周」 */
export const weeksName = (n: number) => (n === 1 ? "最近整周" : `近 ${n} 周`);

/** 筛选按钮与空态里的时段名：近几周、最近整周、上一周，其余写起止日 */
export function rangeName(q: { weeks: number; from?: string; to?: string }, tz: string, now = new Date()): string {
  if (!q.from || !q.to) return weeksName(q.weeks);
  const r = { from: q.from, to: q.to };
  return datePresets(tz, now).find((p) => p.range.from === r.from && p.range.to === r.to)?.label ?? dateText(r);
}

export const weekEnd = (w: WeekLike) => w.end ?? ymd(addDays(parseISO(w.start), 6));

/** 这一周在统计范围里满 7 天；首尾被起止日截掉的残周不满 */
export const isFullWeek = (w: WeekLike) => differenceInCalendarDays(parseISO(weekEnd(w)), parseISO(w.start)) === 6;

/** 最后一个满 7 天的周的序号，没有时为 -1（突增只看完整周） */
export function lastFullWeek(weeks: WeekLike[]): number {
  for (let i = weeks.length - 1; i >= 0; i--) if (isFullWeek(weeks[i])) return i;
  return -1;
}

/** 时段长度：全是完整周时写「8 周」，有残周时写实际天数 */
export function spanText(weeks: WeekLike[]): string {
  if (!weeks.length) return "0 天";
  if (weeks.every(isFullWeek)) return `${weeks.length} 周`;
  return `${dayCount({ from: weeks[0].start, to: weekEnd(weeks[weeks.length - 1]) })} 天`;
}
