"use client";

// 买家之声的统计时间（PAGE-VOC、API-VOC-001）：上面（宽屏在左边）预设点了立即生效，日历选起止日、点「应用」生效，写法同看板的范围选择。
// 最近整周、近 4、8、12 周是最近几个完整周（没手选时按页签默认：售后最近整周，其余近 4 周）；上一周和自选日期按起止日写进地址，不对齐整周。
// 日期按商户当地日历（日历里的「今天」也是商户的今天），不能晚于今天，含首尾最多 VOC_MAX_RANGE_DAYS 天；同一天点两次只看这一天。
// 按钮写时段名和实际起止日，手机上占满一行不截断；弹层底部写明比较的是哪几天、按哪个时区。
import { addMonths, format, parseISO } from "date-fns";
import { CalendarIcon } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { getDefaultClassNames, type DateRange } from "react-day-picker";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { VOC_WEEK_OPTIONS, type VocQuery } from "@/contracts/voc";
import { cn } from "@/lib/utils";
import type { FilterPatch } from "./voc-lib";
import { VOC_MAX_RANGE_DAYS, compareRange, datePresets, dateText, dayCount, rangeName, rangeOf, shortDates, todayIn, tzOffset, weeksName } from "./voc-range";

const ymd = (d: Date) => format(d, "yyyy-MM-dd");

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia(query).matches,
    () => true,
  );
}

/**
 * 768 起并排两个月；640 以下（手机，弹层和按钮同宽）一个月占满弹层、七列等分；中间一个月保持自身宽度、居中。
 * 今天：日期按钮自带前景色和字重，盖住了格子上的今天样式，这里直接加到按钮上（选中的首尾日除外）
 */
const dpc = getDefaultClassNames();
const TODAY_MARK = cn("[&>button:not([data-range-start=true]):not([data-range-end=true]):not([data-selected-single=true])]:font-semibold [&>button:not([data-range-start=true]):not([data-range-end=true]):not([data-selected-single=true])]:text-(--semantic-color-text-link)", dpc.today);
const FILL = { root: cn("w-full", dpc.root), months: cn("relative flex flex-col", dpc.months) };

/** 手机上五个预设排成 2 + 3 两行、各自等分：前两个各占半行，后三个各占三分之一 */
const PRESET_SPAN = ["col-span-3", "col-span-3", "col-span-2", "col-span-2", "col-span-2"];

type Props = {
  query: VocQuery;
  tz: string;
  /** 地址里的起止日用不了时，按钮不写成默认时段，免得以为在看默认的那几周 */
  invalid: boolean;
  /** 选过时间（手选近几周、起止日，或链接里的日期用不了）：弹层里给「清空」回到默认 */
  chosen: boolean;
  /** 在「专题与分享」页签：没选时间时专题看整个跟踪期，按钮照这样写 */
  topics: boolean;
  onChange: (p: FilterPatch) => void;
};

export function VocRangePicker({ query, tz, invalid, chosen, topics, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateRange | undefined>();
  // 打开时预选的是当前时段；第一次点日期重新开始选，否则只会挪动这个时段的一端
  const [fresh, setFresh] = useState(false);
  const wide = useMedia("(min-width: 768px)");
  const narrow = !useMedia("(min-width: 640px)");
  const todayYmd = todayIn(tz);
  const today = parseISO(todayYmd);
  const zone = tzOffset(tz);
  const current = rangeOf(query, tz);
  const whole = topics && !chosen;
  const name = whole ? "整个跟踪期" : rangeName(query, tz);
  const dates = whole || dateText(current) === name ? null : shortDates(current, todayYmd);
  // 「最近整周」就是 weeks=1（链接里按起止日写的最近整周也算选中它）；「上一周」按起止日写
  const [lastWeek, prevWeek] = datePresets(tz);
  const sameRange = (r: { from: string; to: string }) => query.from === r.from && query.to === r.to;
  const presets: Array<{ label: string; patch: FilterPatch; active: boolean }> = [
    { label: weeksName(1), patch: { weeks: 1 }, active: (!query.from && query.weeks === 1 && !whole) || sameRange(lastWeek.range) },
    { label: prevWeek.label, patch: { range: prevWeek.range }, active: sameRange(prevWeek.range) },
    ...VOC_WEEK_OPTIONS.filter((n) => n > 1).map((n) => ({ label: weeksName(n), patch: { weeks: n }, active: !query.from && query.weeks === n && !whole })),
  ];

  const openWith = (o: boolean) => {
    if (o) {
      setDraft({ from: parseISO(current.from), to: parseISO(current.to) });
      setFresh(true);
    }
    setOpen(o);
  };
  /** 第一下定开始日，第二下定结束日（点得比开始早就对调，点同一天只看这一天），再点重新开始 */
  const pickDay = (day: Date) => {
    if (fresh || !draft?.from || draft.to) {
      setFresh(false);
      setDraft({ from: day, to: undefined });
    } else setDraft(day < draft.from ? { from: day, to: draft.from } : { from: draft.from, to: day });
  };
  const picked = draft?.from && draft.to ? { from: ymd(draft.from), to: ymd(draft.to) } : null;
  const days = picked ? dayCount(picked) : 0;
  const tooLong = days > VOC_MAX_RANGE_DAYS;
  const pick = (p: FilterPatch) => {
    onChange(p);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={openWith}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          aria-label={`统计时间：${invalid ? "日期用不了，重选" : dates ? `${name}，${dateText(current)}` : name}`}
          className="h-auto min-h-9 min-w-36 justify-start py-1.5 whitespace-normal tabular-nums max-sm:col-span-2 max-sm:w-full max-sm:min-w-0"
        >
          <CalendarIcon />
          {invalid ? (
            <span className="text-destructive">日期用不了，重选</span>
          ) : (
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
              <span className="whitespace-nowrap">{name}</span>
              {dates && <span className="text-xs whitespace-nowrap text-muted-foreground">{dates}</span>}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={12}
        aria-label="选择统计时间"
        className="max-h-(--radix-popover-content-available-height) w-auto max-w-[calc(100vw-1.5rem)] overflow-y-auto overscroll-contain p-0 max-sm:w-(--radix-popover-trigger-width)"
      >
        <div className="flex flex-col sm:flex-row">
          <ul aria-label="预设时间" className="grid grid-cols-6 gap-1 border-b border-border p-2 sm:flex sm:w-28 sm:flex-col sm:border-r sm:border-b-0">
            {presets.map((p, i) => (
              <li key={p.label} className={PRESET_SPAN[i]}>
                <Button variant="ghost" size="sm" aria-pressed={p.active} onClick={() => pick(p.patch)} className={cn("w-full max-sm:justify-center sm:justify-start", p.active && "bg-accent text-accent-foreground")}>
                  {p.label}
                </Button>
              </li>
            ))}
          </ul>
          <div className="flex min-w-0 flex-col gap-2 p-3">
            <Calendar
              mode="range"
              selected={draft}
              onSelect={(_, day) => pickDay(day)}
              numberOfMonths={wide ? 2 : 1}
              defaultMonth={addMonths(draft?.to ?? today, wide ? -1 : 0)}
              endMonth={today}
              today={today}
              disabled={{ after: today }}
              className={narrow ? "p-0" : "mx-auto"}
              classNames={narrow ? { ...FILL, today: TODAY_MARK } : { today: TODAY_MARK }}
            />
            <div className="flex flex-col gap-2 border-t border-border pt-3 max-sm:sticky max-sm:bottom-0 max-sm:bg-popover sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
              <div className="min-w-0 text-xs text-pretty tabular-nums sm:max-w-80" aria-live="polite">
                <p className={tooLong ? "text-destructive" : undefined}>
                  {!draft?.from
                    ? "选择开始日期"
                    : !picked
                      ? "选择结束日期；再点一次同一天只看这一天"
                      : tooLong
                        ? `一次最多看 ${VOC_MAX_RANGE_DAYS} 天，当前 ${days} 天，请缩短`
                        : `${dateText(picked)}，共 ${days} 天`}
                </p>
                {picked && !tooLong && <p className="text-muted-foreground">对比前 {days} 天：{dateText(compareRange(picked))}</p>}
                <p className="text-muted-foreground">按商户时区 {zone} 的日期</p>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:flex">
                {chosen && (
                  <Button variant="ghost" size="sm" className="col-span-2" onClick={() => pick({ weeks: null })}>
                    清空，回到默认
                  </Button>
                )}
                <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
                  取消
                </Button>
                <Button size="sm" disabled={!picked || tooLong} onClick={() => picked && pick({ range: picked })}>
                  应用
                </Button>
              </div>
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
