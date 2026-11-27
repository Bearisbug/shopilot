// 工作台时间线的纯函数：日期分隔的写法、连续消息成组、文字里的网址（PAGE-WB）
import { TZDate } from "@date-fns/tz";
import { differenceInCalendarDays, differenceInMilliseconds, isSameDay } from "date-fns";
import type { MessageItem } from "@/contracts/conversations";
import { inTz } from "@/lib/format";

const RELATIVE_DAY = new Intl.RelativeTimeFormat("zh-CN", { numeric: "auto" });

/** 日期分隔：商户时区下的今天、昨天；2–6 天前写星期几；更早的今年写「11 月 3 日」，往年带年份 */
export function dayLabel(iso: string, tz: string, now: Date = new Date()): string {
  const day = new TZDate(new Date(iso), tz);
  const today = new TZDate(now, tz);
  const ago = differenceInCalendarDays(today, day);
  if (ago === 0 || ago === 1) return RELATIVE_DAY.format(-ago, "day");
  if (ago >= 2 && ago <= 6) return new Intl.DateTimeFormat("zh-CN", { weekday: "long", timeZone: tz }).format(day);
  return day.getFullYear() === today.getFullYear() ? inTz(iso, tz, "M 月 d 日") : inTz(iso, tz, "yyyy 年 M 月 d 日");
}

/** 同一发送方相邻两条之间超过这么久就另起一组 */
export const GROUP_GAP_MS = 5 * 60_000;

type GroupFields = Pick<MessageItem, "direction" | "senderRole" | "senderName" | "sentAt">;

/** b 紧跟在 a 后面时能不能并进 a 那一组：同一发送方、间隔不超过 5 分钟、同一天（商户时区）；系统事件不成组 */
export function sameRun(a: GroupFields, b: GroupFields, tz: string): boolean {
  if (a.senderRole === "system" || b.senderRole === "system") return false;
  if (a.direction !== b.direction || a.senderRole !== b.senderRole || a.senderName !== b.senderName) return false;
  const at = new TZDate(new Date(a.sentAt), tz);
  const bt = new TZDate(new Date(b.sentAt), tz);
  const gap = differenceInMilliseconds(bt, at);
  return gap >= 0 && gap <= GROUP_GAP_MS && isSameDay(at, bt);
}

export type TextPart = { text: string; href?: string };

const URL_RE = /https?:\/\/[^\s<>"'，。；！？、（）【】「」《》]+/gi;
/** 网址末尾常跟着句号、逗号、右括号这类标点，不算进链接；右括号与左括号成对时保留 */
const TRAILING = /[.,;:!?'"\])}]+$/;

/** 把文字拆成普通文字与 http(s) 网址两种片段，顺序不变、拼起来等于原文 */
export function linkParts(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let at = 0;
  for (const match of text.matchAll(URL_RE)) {
    let url = match[0];
    const tail = TRAILING.exec(url)?.[0] ?? "";
    if (tail) url = url.slice(0, url.length - tail.length);
    if (url.includes("(") && tail.startsWith(")")) url += ")";
    if (!/^https?:\/\/[^/]+/i.test(url)) continue;
    const start = match.index;
    if (start > at) parts.push({ text: text.slice(at, start) });
    parts.push({ text: url, href: url });
    at = start + url.length;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}
