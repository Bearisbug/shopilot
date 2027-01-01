"use client";

import { AnimatePresence, domAnimation, LazyMotion, useReducedMotion, type Transition } from "motion/react";
import * as m from "motion/react-m";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { lastInputWasKeyboard } from "@/components/ui/input-modality";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DASH_PRESETS, type DashRangeSpec, MAX_RANGE_DAYS, PRESET_LABEL } from "@/contracts/dashboard";
import { type DateSpan, daysIn, monthGrid, monthOf, presetSpan, rowsOf, shiftDay } from "@/lib/date-range";
import { getSpring } from "@/lib/ds-config";
import { cn } from "@/lib/utils";
import { PillButton } from "./controls";
import { Ms } from "./icons";
import { LiquidEntry } from "./liquid-menu";
import { MENU_ITEM, MENU_PANEL } from "./menu";
import { RollingNumber } from "./rolling-number";

/** 一天一格，行距 4；左右两个月隔 24 */
const CELL = 36;
const LINE = CELL + 4;
const MONTH = CELL * 7;
const PITCH = MONTH + 24;
const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];

const WIDE = "(min-width: 768px)";
const watchWide = (cb: () => void) => {
  const q = window.matchMedia(WIDE);
  q.addEventListener("change", cb);
  return () => q.removeEventListener("change", cb);
};
/** 宽屏并排两个月，窄屏一个月 */
const useMonths = () => (useSyncExternalStore(watchWide, () => window.matchMedia(WIDE).matches, () => true) ? 2 : 1);

/** 全局弹簧换成 Motion 的写法；calm 不回弹，给底色条用，免得冲出格子。减少动态效果时直接到位 */
function useSprings(): Record<"move" | "calm", Transition> {
  const still = useReducedMotion();
  if (still) return { move: { duration: 0 }, calm: { duration: 0 } };
  const { omega, zeta } = getSpring();
  const spring = (z: number): Transition => ({ type: "spring", stiffness: omega ** 2 * 2, damping: 2 * z * omega * Math.SQRT2 });
  return { move: spring(zeta), calm: spring(1) };
}

const labelOf = (value: DashRangeSpec) => ("from" in value ? `${value.from.slice(5)} 至 ${value.to.slice(5)}` : PRESET_LABEL[value.preset]);
const spanOf = (value: DashRangeSpec, today: string): DateSpan => ("from" in value ? value : presetSpan(value.preset, today));

/**
 * 日期范围：筛选胶囊样式的按钮，点开是和菜单同一张面的日历，明暗跟菜单走。
 * 左边的预设点了立即生效，指到时先在日历上预览；右边选起止日，点「应用」才生效。today 按商户时区给，之后的日子不能选
 */
export function DateRangePicker({ value, onValueChange, today, label = "统计范围" }: { value: DashRangeSpec; onValueChange: (value: DashRangeSpec) => void; today: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <PillButton icon="calendar_month" aria-label={`${label}：${labelOf(value)}`}>
          {labelOf(value)}
        </PillButton>
      </PopoverTrigger>
      <PopoverContent
        ref={panel}
        align="end"
        collisionPadding={8}
        aria-label={label}
        className={cn(MENU_PANEL, "w-auto max-w-[calc(100vw-1rem)] gap-0")}
        // 鼠标打开时焦点放在面板上，不在第一个预设上画焦点环
        onOpenAutoFocus={(e) => {
          if (lastInputWasKeyboard()) return;
          e.preventDefault();
          panel.current?.focus({ preventScroll: true });
        }}
      >
        <LiquidEntry />
        <RangePanel
          value={value}
          today={today}
          onCancel={() => setOpen(false)}
          onPick={(next) => {
            onValueChange(next);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** 键盘在日历里走一步：方向键走天、走周，Home、End 到这一周的头尾，翻页键换月；别的键返回空 */
function stepDay(day: string, key: string) {
  const weekday = (monthGrid(monthOf(day)).lead + Number(day.slice(8)) - 1) % 7;
  const inMonth = (by: number) => {
    const { days } = monthGrid(monthOf(day) + by);
    return days[Math.min(Number(day.slice(8)), days.length) - 1];
  };
  const moves: Record<string, () => string> = { ArrowLeft: () => shiftDay(day, -1), ArrowRight: () => shiftDay(day, 1), ArrowUp: () => shiftDay(day, -7), ArrowDown: () => shiftDay(day, 7), Home: () => shiftDay(day, -weekday), End: () => shiftDay(day, 6 - weekday), PageUp: () => inMonth(-1), PageDown: () => inMonth(1) };
  return moves[key]?.();
}

/** 单个日期：同一种按钮和日历，点一天就选定并收起。today 以前的不能选，taken 是已经选过的，也不能再选；最远翻到两年后 */
export function DatePicker({ label, today, taken = [], onPick, children, ...props }: { label: string; today: string; taken?: readonly string[]; onPick: (day: string) => void } & Omit<React.ComponentProps<typeof PillButton>, "icon">) {
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <PillButton icon="calendar_month" {...props}>
          {children}
        </PillButton>
      </PopoverTrigger>
      <PopoverContent
        ref={panel}
        align="start"
        collisionPadding={8}
        aria-label={label}
        className={cn(MENU_PANEL, "w-auto gap-0 p-2")}
        onOpenAutoFocus={(e) => {
          if (lastInputWasKeyboard()) return;
          e.preventDefault();
          panel.current?.focus({ preventScroll: true });
        }}
      >
        <LiquidEntry />
        <DayPanel
          today={today}
          taken={taken}
          onPick={(day) => {
            onPick(day);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function DayPanel({ today, taken, onPick }: { today: string; taken: readonly string[]; onPick: (day: string) => void }) {
  const springs = useSprings();
  const id = useId();
  const start = monthOf(today);
  const end = start + 24;
  const [view, setView] = useState({ at: start, prev: start });
  const [cursor, setCursor] = useState(today);
  const grid = useRef<HTMLDivElement>(null);
  const follow = useRef(false);
  const show = (at: number) => setView((v) => ({ at: Math.min(Math.max(at, start), end), prev: v.at }));
  const blocked = (day: string) => day < today || taken.includes(day);
  const from = Math.min(view.at, view.prev);
  const entry = monthOf(cursor) === view.at ? cursor : view.at === start ? today : monthGrid(view.at).days[0];
  useEffect(() => {
    if (!follow.current) return;
    follow.current = false;
    grid.current?.querySelector<HTMLElement>(`[data-day="${cursor}"]`)?.focus({ preventScroll: true });
  }, [cursor]);
  return (
    <LazyMotion features={domAnimation}>
      <div
        ref={grid}
        className="relative overflow-hidden"
        style={{ width: MONTH, height: 64 + 6 * LINE - 4 }}
        onKeyDown={(e) => {
          let day = stepDay(entry, e.key);
          if (!day) return;
          e.preventDefault();
          // 已经选过的跳过去，落不到能选的一天就不动
          while (day && taken.includes(day)) day = shiftDay(day, day < entry ? -1 : 1);
          if (day < today || monthOf(day) > end) return;
          if (monthOf(day) !== view.at) show(monthOf(day));
          follow.current = true;
          setCursor(day);
        }}
      >
        <m.div className="absolute inset-0" initial={false} animate={{ x: (start - view.at) * PITCH }} transition={springs.calm}>
          {Array.from({ length: Math.abs(view.at - view.prev) + 1 }, (_, i) => from + i).map((index) => (
            <Month key={index} index={index} left={(index - start) * PITCH} shown={index === view.at} headingId={`${id}-${index}`} blocked={blocked} today={today} entry={entry} springs={springs} onPick={onPick} />
          ))}
        </m.div>
        <NavButton label="上个月" className="left-0" onClick={() => show(view.at - 1)} disabled={view.at <= start} back />
        <NavButton label="下个月" className="right-0" onClick={() => show(view.at + 1)} disabled={view.at >= end} />
      </div>
    </LazyMotion>
  );
}

/** 面板里的内容，随每次打开重新挂载，所以每次都从当前范围开始 */
function RangePanel({ value, today, onPick, onCancel }: { value: DashRangeSpec; today: string; onPick: (value: DashRangeSpec) => void; onCancel: () => void }) {
  const months = useMonths();
  const springs = useSprings();
  const id = useId();
  const [picked, setPicked] = useState<{ from: string; to?: string }>(() => spanOf(value, today));
  /** 指到的预设或日子，只用来预览 */
  const [preview, setPreview] = useState<DateSpan>();
  const [hovered, setHovered] = useState<string>();
  /** last 是最右边的月份；prev 是换月之前的，滑过去的途中两边的月份都要画着 */
  const [view, setView] = useState(() => ({ last: monthOf(spanOf(value, today).to), prev: monthOf(spanOf(value, today).to) }));
  /** 自己点过日子，就不再算哪个预设 */
  const [custom, setCustom] = useState(false);
  const [cursor, setCursor] = useState(picked.to ?? picked.from);
  const grid = useRef<HTMLDivElement>(null);
  const follow = useRef(false);

  const end = monthOf(today);
  const first = view.last - months + 1;
  const show = (last: number) => setView((v) => ({ last: Math.min(last, end), prev: v.last }));

  // 选了开始、还没选结束：跟着指到的日子预览
  const pending = !picked.to;
  const other = pending ? (hovered ?? picked.from) : picked.to!;
  const own: DateSpan = other < picked.from ? { from: other, to: picked.from } : { from: picked.from, to: other };
  const span = preview ?? own;
  const days = daysIn(span);
  const tooLong = !preview && days > MAX_RANGE_DAYS;

  const pickDay = (day: string) => {
    setPreview(undefined);
    setHovered(undefined);
    setCustom(true);
    setCursor(day);
    if (picked.to) setPicked({ from: day });
    else setPicked(day < picked.from ? { from: day, to: picked.from } : { from: picked.from, to: day });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const to = stepDay(cursor, e.key);
    if (!to) return;
    e.preventDefault();
    const day = to > today ? today : to;
    const month = monthOf(day);
    if (month < first) show(month + months - 1);
    else if (month > view.last) show(month);
    follow.current = true;
    setCursor(day);
    if (pending) setHovered(day);
  };
  useEffect(() => {
    if (!follow.current) return;
    follow.current = false;
    grid.current?.querySelector<HTMLElement>(`[data-day="${cursor}"]`)?.focus({ preventScroll: true });
  }, [cursor]);

  // 键盘能进日历的那一天：翻走以后落到看得见的最后一个月
  const month = monthOf(cursor);
  const entry = month >= first && month <= view.last ? cursor : monthGrid(view.last).days[0];
  const from = Math.max(Math.min(view.last, view.prev) - months, view.last - 14);
  const to = Math.min(Math.max(view.last, view.prev) + 1, view.last + 14, end);
  const far = Math.abs(view.last - view.prev) > 12;

  const waiting = pending && !hovered && !preview;
  return (
    <LazyMotion features={domAnimation}>
      <div className="flex flex-col md:flex-row">
        <ul aria-label="预设范围" className="grid shrink-0 grid-cols-4 border-b border-(--ui-menu-raised) pb-[3px] md:flex md:w-26 md:flex-col md:border-r md:border-b-0 md:pr-[3px] md:pb-0" onPointerLeave={() => setPreview(undefined)}>
          {DASH_PRESETS.map((p) => (
            <li key={p}>
              <button
                type="button"
                aria-pressed={!custom && "preset" in value && value.preset === p}
                onPointerEnter={(e) => e.pointerType === "mouse" && setPreview(presetSpan(p, today))}
                onFocus={() => lastInputWasKeyboard() && setPreview(presetSpan(p, today))}
                onBlur={() => setPreview(undefined)}
                onClick={() => onPick({ preset: p })}
                className={cn(MENU_ITEM, "focus-ring w-full transition-colors max-md:justify-center [--focus-ring-offset:-2px] hover:bg-(--ui-menu-raised) aria-pressed:bg-(--ui-menu-raised)")}
              >
                {PRESET_LABEL[p]}
              </button>
            </li>
          ))}
        </ul>

        <div className="flex min-w-0 flex-col p-2 md:pl-3">
          <div ref={grid} className="relative mx-auto overflow-hidden" style={{ width: months * PITCH - 24, height: 64 + 6 * LINE - 4 }} onKeyDown={onKeyDown} onPointerLeave={() => setHovered(undefined)}>
            <m.div className="absolute inset-0" initial={false} animate={{ x: (end - first) * PITCH }} transition={far ? { duration: 0 } : springs.calm}>
              {Array.from({ length: to - from + 1 }, (_, i) => from + i).map((index) => (
                <Month
                  key={index}
                  index={index}
                  // 从今天所在的月往左数：用月份序号直接乘会到几百万像素，浏览器算不准点在哪一格
                  left={(index - end) * PITCH}
                  shown={index >= first && index <= view.last}
                  headingId={`${id}-${index}`}
                  span={span}
                  open={pending && !preview ? picked.from : undefined}
                  blocked={(day) => day > today}
                  today={today}
                  entry={entry}
                  springs={springs}
                  onHover={(day) => pending && setHovered(day)}
                  onPick={pickDay}
                />
              ))}
            </m.div>
            <NavButton label="上个月" className="left-0" onClick={() => show(view.last - 1)} back />
            <NavButton label="下个月" className="right-0" onClick={() => show(view.last + 1)} disabled={view.last >= end} />
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-(--ui-menu-raised) pt-2">
            <p className={cn("flex h-7 items-center text-xs tabular-nums", tooLong ? "text-(--ui-menu-danger)" : "text-(--ui-on-menu-muted)")}>
              <span aria-hidden="true" className="flex items-center whitespace-pre">
                {waiting ? (
                  `${span.from}，再选结束日期`
                ) : (
                  <>
                    {tooLong ? `最多 ${MAX_RANGE_DAYS} 天，现在 ` : `${span.from} 至 ${span.to} · `}
                    <RollingNumber value={days} /> 天
                  </>
                )}
              </span>
              {/* 读屏只报选定的结果，不跟着鼠标预览念 */}
              <span role="status" className="sr-only">
                {pending ? `开始日期 ${picked.from}，再选结束日期` : `${own.from} 至 ${own.to}，共 ${daysIn(own)} 天${tooLong ? `，超过 ${MAX_RANGE_DAYS} 天` : ""}`}
              </span>
            </p>
            <div className="ml-auto flex gap-2">
              <button type="button" onClick={onCancel} className={cn(FOOT_BUTTON, "bg-(--ui-menu-range)")}>
                取消
              </button>
              <button type="button" disabled={pending || daysIn(own) > MAX_RANGE_DAYS} onClick={() => onPick(own)} className={cn(FOOT_BUTTON, "bg-(--ui-on-menu) text-(--ui-menu)")}>
                应用
              </button>
            </div>
          </div>
        </div>
      </div>
    </LazyMotion>
  );
}

/** 面板里的按钮：S 档的高和圆角，颜色跟着菜单反过来 */
const FOOT_BUTTON = "state-layer focus-ring inline-flex h-7 items-center rounded-md px-2.5 text-[0.8125rem]/4.5 font-medium select-none disabled:pointer-events-none";

function NavButton({ label, back, className, ...props }: { label: string; back?: boolean } & React.ComponentProps<"button">) {
  return (
    <button type="button" aria-label={label} className={cn("focus-ring absolute top-0 grid size-9 place-items-center rounded-lg bg-(--ui-menu) transition-colors [--focus-ring-offset:-2px] hover:bg-(--ui-menu-raised) disabled:pointer-events-none disabled:text-(--ui-on-menu-muted)/50", className)} {...props}>
      <Ms name="chevron_right" className={back ? "rotate-180" : undefined} />
    </button>
  );
}

/** 一个月：底下是范围的底色条，每行一条，长短用弹簧变；上面是两端的实底块，在格子之间滑；数字盖在最上面 */
function Month({
  index,
  left,
  shown,
  headingId,
  span,
  open,
  blocked,
  today,
  entry,
  springs,
  onHover,
  onPick,
}: {
  index: number;
  left: number;
  shown: boolean;
  headingId: string;
  /** 选中的范围；选单个日期时没有 */
  span?: DateSpan;
  /** 只选了开始时的那一天：这时只有它是实底，另一头还在预览 */
  open?: string;
  /** 不能选的日子 */
  blocked: (day: string) => boolean;
  today: string;
  entry: string;
  springs: ReturnType<typeof useSprings>;
  onHover?: (day: string) => void;
  onPick: (day: string) => void;
}) {
  const month = useMemo(() => monthGrid(index), [index]);
  const { lead, days } = month;
  const place = (day: string) => {
    const at = lead + days.indexOf(day);
    return { x: (at % 7) * CELL, y: Math.floor(at / 7) * LINE };
  };
  const ends = !span ? [] : open ? [{ key: "from", day: open }] : [{ key: "from", day: span.from }, ...(span.to === span.from ? [] : [{ key: "to", day: span.to }])];
  const solid = new Set(ends.map((e) => e.day));
  const weeks = Array.from({ length: Math.ceil((lead + days.length) / 7) }, (_, w) => Array.from({ length: 7 }, (_, c) => days[w * 7 + c - lead] as string | undefined));

  return (
    <section aria-labelledby={headingId} inert={!shown} className="absolute top-0" style={{ left, width: MONTH }}>
      <h3 id={headingId} className="flex h-9 items-center justify-center text-sm font-medium tabular-nums">
        {month.year}年{month.month}月
      </h3>
      <div role="grid" aria-labelledby={headingId} aria-multiselectable={span ? true : undefined}>
        <div role="row" className="flex h-7 items-center text-center text-xs text-(--ui-on-menu-muted)">
          {WEEKDAYS.map((d) => (
            <span key={d} role="columnheader" aria-label={`星期${d}`} className="flex-1">
              {d}
            </span>
          ))}
        </div>
        <div className="relative">
          <AnimatePresence initial={false}>
            {(span ? rowsOf(span, month) : []).map(({ row, start, end }) => (
              <m.span
                key={`row-${row}`}
                aria-hidden="true"
                className="absolute left-0 h-9 rounded-lg bg-(--ui-menu-range)"
                style={{ top: row * LINE }}
                initial={{ opacity: 0, x: start * CELL, width: CELL }}
                animate={{ opacity: 1, x: start * CELL, width: (end - start + 1) * CELL }}
                exit={{ opacity: 0, transition: { duration: 0.12 } }}
                transition={springs.calm}
              />
            ))}
            {ends
              .filter((e) => monthOf(e.day) === index)
              .map((e) => (
                <m.span
                  key={e.key}
                  aria-hidden="true"
                  data-end={e.key}
                  className="absolute top-0 left-0 size-9 rounded-lg bg-(--ui-on-menu)"
                  initial={{ ...place(e.day), scale: 0.6, opacity: 0 }}
                  animate={{ ...place(e.day), scale: 1, opacity: 1 }}
                  exit={{ scale: 0.6, opacity: 0, transition: { duration: 0.12 } }}
                  transition={springs.move}
                />
              ))}
          </AnimatePresence>
          {weeks.map((week, w) => (
            <div key={w} role="row" className="relative mb-1 flex h-9">
              {week.map((day, c) => (
                <div key={c} role="gridcell" aria-selected={day && span ? day >= span.from && day <= span.to : undefined} className="size-9">
                  {day && (
                    <button
                      type="button"
                      data-day={day}
                      tabIndex={day === entry ? 0 : -1}
                      disabled={blocked(day)}
                      aria-current={day === today ? "date" : undefined}
                      aria-label={`${month.year}年${month.month}月${Number(day.slice(8))}日`}
                      onPointerEnter={(e) => e.pointerType === "mouse" && onHover?.(day)}
                      onClick={() => onPick(day)}
                      className={cn(
                        "focus-ring grid size-full place-items-center rounded-lg text-sm tabular-nums transition-colors select-none [--focus-ring-offset:-2px] disabled:text-(--ui-on-menu-muted)/50",
                        day === today && "font-semibold",
                        solid.has(day) ? "text-(--ui-menu)" : "enabled:hover:bg-(--ui-menu-range)",
                      )}
                    >
                      {Number(day.slice(8))}
                    </button>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
