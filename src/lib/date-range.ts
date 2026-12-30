/* 日期范围：全部用 "2026-12-01" 这种字符串算，不带时区，今天由调用方按商户时区给。预设口径和 contracts/dashboard.ts 一致 */
import { addDays, differenceInCalendarDays, endOfMonth, format, getDay, getDaysInMonth, parseISO, startOfMonth, startOfWeek, subMonths } from "date-fns";
import type { DashPreset } from "@/contracts/dashboard";

export type DateSpan = { from: string; to: string };

const ymd = (d: Date) => format(d, "yyyy-MM-dd");

export const shiftDay = (day: string, by: number) => ymd(addDays(parseISO(day), by));
/** 含首尾一共几天 */
export const daysIn = ({ from, to }: DateSpan) => differenceInCalendarDays(parseISO(to), parseISO(from)) + 1;

/** 近 N 天含今天，本周从周一起，本月从 1 日到今天，上月整月 */
export function presetSpan(preset: DashPreset, today: string): DateSpan {
  const now = parseISO(today);
  const last = (n: number) => ({ from: shiftDay(today, 1 - n), to: today });
  switch (preset) {
    case "today":
      return last(1);
    case "yesterday":
      return { from: shiftDay(today, -1), to: shiftDay(today, -1) };
    case "7d":
      return last(7);
    case "28d":
      return last(28);
    case "90d":
      return last(90);
    case "this_week":
      return { from: ymd(startOfWeek(now, { weekStartsOn: 1 })), to: today };
    case "this_month":
      return { from: ymd(startOfMonth(now)), to: today };
    case "last_month": {
      const month = subMonths(now, 1);
      return { from: ymd(startOfMonth(month)), to: ymd(endOfMonth(month)) };
    }
  }
}

/** 月份的序号，相邻两个月差 1，方便算滑多远 */
export const monthOf = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;

/** 某个月的日历：1 日前面空几格（周一起），每一天的日期 */
export function monthGrid(month: number) {
  const first = new Date(Math.floor(month / 12), month % 12, 1);
  return { year: first.getFullYear(), month: first.getMonth() + 1, lead: (getDay(first) + 6) % 7, days: Array.from({ length: getDaysInMonth(first) }, (_, i) => ymd(addDays(first, i))) };
}

/** 范围落在这个月的部分，按行切成段：第几行，从第几列到第几列 */
export function rowsOf(span: DateSpan, { lead, days }: Pick<ReturnType<typeof monthGrid>, "lead" | "days">) {
  const rows = new Map<number, { row: number; start: number; end: number }>();
  days.forEach((day, i) => {
    if (day < span.from || day > span.to) return;
    const row = Math.floor((lead + i) / 7);
    const col = (lead + i) % 7;
    const seg = rows.get(row);
    if (seg) seg.end = col;
    else rows.set(row, { row, start: col, end: col });
  });
  return [...rows.values()];
}
