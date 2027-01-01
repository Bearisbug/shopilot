"use client";

import { Switch as SwitchPrimitive, ToggleGroup } from "radix-ui";
import { useRef } from "react";
import { Select, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { FilledTextarea, quietReturn } from "./controls";
import { GLASS_CANVAS, type GlassThumbOptions, SLIDER_GLASS, THUMB_SHADOW, useGlassThumb } from "./glass-thumb";
import { Ms } from "./icons";
import { SelectMenu, SelectMenuItem } from "./menu";
import { InfoTip, TipContent } from "./tip";

/* 设置页用的表单件：底色、圆角、字号都和填色输入框同一套，不画描边 */

/** 按下后挪过这么多才算拖，手抖不算 */
const SLOP = 3;
const SWITCH_THUMB: GlassThumbOptions = { ...SLIDER_GLASS, travel: true };

/** 开关的两个尺寸：外框的宽高、槽高、滑块的宽高。M 的槽和滑块就是滑杆的 */
const SWITCH_SIZE = {
  s: { box: "h-5 w-11", track: "h-1.75", thumb: "h-3.5 w-7", width: 28 },
  m: { box: "h-7 w-15", track: "h-2.5", thumb: "h-5 w-10", width: 40 },
};

/** 开关：就是一根只有两头的滑杆，细槽上一颗白色胶囊，走过的一段是主色，按住、滑过去时化成同一种玻璃，透出槽边和页面。
 *  默认 M，占 60×28，和 36 高的控件排一行；S 占 44×20，只用在列表的密行里。点一下切换，也可以拖过去。点按范围往外多留 8 */
export function Switch({ size = "m", className, checked, onCheckedChange, ...props }: { "aria-label": string; size?: keyof typeof SWITCH_SIZE; checked: boolean; onCheckedChange: (on: boolean) => void } & Omit<React.ComponentProps<typeof SwitchPrimitive.Root>, "checked" | "onCheckedChange">) {
  const { start, host, thumb, canvas, drive } = useGlassThumb<HTMLButtonElement>(Number(checked), SWITCH_THUMB);
  /** 按下的横坐标；没按着是 null */
  const from = useRef<number>(null);
  /** 拖到哪了，0 到 1；只是点一下是 null */
  const dragged = useRef<number>(null);
  return (
    <SwitchPrimitive.Root
      ref={host}
      checked={checked}
      onCheckedChange={onCheckedChange}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        from.current = e.clientX;
        dragged.current = null;
        drive.current?.hold(true);
      }}
      onPointerMove={(e) => {
        if (from.current === null || !thumb.current) return;
        const moved = e.clientX - from.current;
        if (dragged.current === null && Math.abs(moved) < SLOP) return;
        dragged.current = Math.min(Math.max(Number(checked) + moved / (e.currentTarget.offsetWidth - thumb.current.offsetWidth), 0), 1);
        drive.current?.to(dragged.current, true);
      }}
      onPointerUp={() => {
        const next = dragged.current === null ? checked : dragged.current > 0.5;
        if (next !== checked) onCheckedChange(next);
        from.current = null;
        drive.current?.hold(false);
        drive.current?.to(Number(next));
      }}
      onLostPointerCapture={() => {
        if (from.current === null) return;
        from.current = null;
        drive.current?.hold(false);
        drive.current?.to(Number(checked));
      }}
      onClick={(e) => {
        // 拖完松手浏览器还会补一次点击，不再切换
        if (dragged.current !== null) e.preventDefault();
        dragged.current = null;
      }}
      onKeyDown={() => (dragged.current = null)}
      className={cn("group/switch focus-ring relative inline-flex shrink-0 cursor-pointer touch-pan-y rounded-full select-none after:absolute after:-inset-2 disabled:pointer-events-none disabled:opacity-40", SWITCH_SIZE[size].box, className)}
      style={{ "--p": start } as React.CSSProperties}
      {...props}
    >
      <span className={cn("absolute inset-x-0 top-1/2 -translate-y-1/2 rounded-full bg-(--ui-track)", SWITCH_SIZE[size].track)} />
      <span className={cn("absolute top-1/2 left-0 -translate-y-1/2 rounded-full bg-primary", SWITCH_SIZE[size].track)} style={{ width: "calc(var(--p) * 100%)" }} />
      <SwitchPrimitive.Thumb ref={thumb} data-thumb="" className={cn("absolute top-1/2 -translate-y-1/2 rounded-full bg-white group-data-glass/switch:opacity-0", SWITCH_SIZE[size].thumb, THUMB_SHADOW)} style={{ left: `calc(var(--p) * (100% - ${SWITCH_SIZE[size].width}px))` }} />
      <canvas ref={canvas} data-glass-canvas="" aria-hidden="true" className={GLASS_CANVAS} />
    </SwitchPrimitive.Root>
  );
}

const SEGMENT_THUMB: GlassThumbOptions = { travel: true, under: true };

/** 分段选择：几个选项排在一条灰色胶囊槽里，各段等宽，外高 36、滑块高 28。滑块和滑杆的同一套：平时是白色胶囊，按住、滑过去时化成 DS 的默认玻璃，比槽高一点，折射经过的字；点哪段去哪段，也可以拖着走。
 *  blocked 写为什么不能选：这一段变淡带锁，指到出原因；mark 在字后面点一个点，表示里面有没保存的改动 */
export function Segments<T extends string>({ label, options, value, onValueChange, className }: { label: string; options: readonly { value: T; label: string; blocked?: string; mark?: boolean }[]; value: T; onValueChange: (v: T) => void; className?: string }) {
  const count = options.length;
  const last = count - 1;
  const index = options.findIndex((o) => o.value === value);
  const { start, host, thumb, canvas, drive } = useGlassThumb<HTMLDivElement>(index / last, SEGMENT_THUMB);
  /** 按着时：按下的横坐标、按下的那一段、是不是在拖、现在停在哪一段；没按着是 null */
  const grab = useRef<{ x: number; from: number; dragging: boolean; at: number }>(null);
  const pick = (i: number) => options[i].value !== value && onValueChange(options[i].value);
  const press = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.min(Math.max(Math.floor(((e.clientX - box.left - 4) / (box.width - 8)) * count), 0), last);
    if (options[i].blocked) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = { x: e.clientX, from: i, dragging: false, at: i };
    drive.current?.hold(true);
    drive.current?.to(i / last);
  };
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = grab.current;
    if (!g) return;
    const moved = e.clientX - g.x;
    if (!g.dragging && Math.abs(moved) < SLOP) return;
    g.dragging = true;
    const at = Math.min(Math.max(g.from + (moved / (e.currentTarget.offsetWidth - 8)) * count, 0), last);
    drive.current?.to(at / last, true);
    // 停在不能选的一段上时，还算原来那一段，松手弹回去
    if (options[Math.round(at)].blocked) return;
    g.at = Math.round(at);
    pick(g.at);
  };
  const release = (i: number) => {
    grab.current = null;
    drive.current?.hold(false);
    drive.current?.to(i / last);
  };
  return (
    <ToggleGroup.Root
      ref={host}
      type="single"
      aria-label={label}
      value={value}
      onValueChange={(v) => v && !options.find((o) => o.value === v)?.blocked && onValueChange(v as T)}
      onPointerDown={press}
      onPointerMove={drag}
      onPointerUp={(e) => {
        if (!grab.current) return;
        // 指针被外框收走，浏览器不会把焦点给按下的那一段，自己给，接着能用键盘
        e.currentTarget.querySelectorAll<HTMLElement>("[role=radio]")[grab.current.at].focus({ preventScroll: true });
        pick(grab.current.at);
        release(grab.current.at);
      }}
      // 手机上按着往下滚页面，浏览器会收走指针，不算选中
      onLostPointerCapture={() => grab.current && release(index)}
      className={cn("group/segments relative flex h-9 w-full cursor-pointer touch-pan-y rounded-full p-1 select-none", className)}
      style={{ "--p": start } as React.CSSProperties}
    >
      <span className="absolute inset-0 rounded-full bg-muted" />
      <span ref={thumb} data-thumb="" className={cn("absolute inset-y-1 rounded-full bg-(--ui-segment) group-data-glass/segments:shadow-none", THUMB_SHADOW)} style={{ width: `calc((100% - 8px) / ${count})`, left: `calc(4px + var(--p) * (100% - 8px) * ${last / count})` }} />
      {options.map(({ value: v, label: text, blocked, mark }) => {
        const item = (
          <ToggleGroup.Item
            key={v}
            value={v}
            aria-disabled={!!blocked || undefined}
            className="focus-ring relative flex h-7 min-w-0 flex-1 items-center justify-center gap-1 rounded-full text-[0.8125rem]/4.5 whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground aria-disabled:cursor-default aria-disabled:text-muted-foreground/40 data-[state=on]:font-medium data-[state=on]:text-foreground"
          >
            {blocked && <Ms name="lock" className="size-3" />}
            {text}
            {mark && <span role="img" aria-label="有改动没保存" className="size-1.5 rounded-full bg-primary" />}
          </ToggleGroup.Item>
        );
        if (!blocked) return item;
        return (
          <Tooltip key={v}>
            <TooltipTrigger asChild>{item}</TooltipTrigger>
            <TipContent>{blocked}</TipContent>
          </Tooltip>
        );
      })}
      <canvas ref={canvas} data-glass-canvas="" aria-hidden="true" className={GLASS_CANVAS} />
    </ToggleGroup.Root>
  );
}

/** 填色下拉：高 36，占满所在的格子，和填色输入框一样的底；菜单是标准下拉菜单 */
export function FilledSelect({ label, options, value, onValueChange, id, className }: { label: string; options: readonly { value: string; label: string }[]; value: string; onValueChange: (v: string) => void; id?: string; className?: string }) {
  return (
    <Select value={value} onValueChange={onValueChange}>
      <SelectTrigger id={id} {...quietReturn} aria-label={label} className={cn("group/select t-body h-9! w-full min-w-0 gap-2 rounded-lg border-0 bg-muted pr-2.5 pl-4 font-medium tabular-nums shadow-none [&>svg:last-child]:hidden", className)}>
        <SelectValue />
        <Ms name="keyboard_arrow_down" className="size-4.5 transition-transform duration-(--motion-duration-move) ease-(--motion-ease-move) group-data-[state=open]/select:rotate-180 motion-reduce:transition-none" />
      </SelectTrigger>
      <SelectMenu>
        {options.map((o) => (
          <SelectMenuItem key={o.value} value={o.value}>
            {o.label}
          </SelectMenuItem>
        ))}
      </SelectMenu>
    </Select>
  );
}

/** 可移除的标签：高 28，灰底圆角 7，右边一个叉；一组放在 ul 里，间距 8 */
export function RemovableTag({ name, onRemove }: { name: string; onRemove: () => void }) {
  return (
    <li className="inline-flex h-7 max-w-full items-center rounded-md bg-muted pl-2.5 text-[0.8125rem]/4.5 font-medium tabular-nums">
      <span className="truncate">{name}</span>
      <button type="button" aria-label={`移除 ${name}`} onClick={onRemove} className="state-layer focus-ring grid size-7 shrink-0 place-items-center rounded-md">
        <Ms name="close" className="size-3.5" />
      </button>
    </li>
  );
}

/** 表单项：名字 13 中粗，隔 8 放控件，再隔 8 一行 12 的灰字；info 是说明，收进名字后面的「i」；aside 跟在名字后面，如「7 / 30」 */
export function Field({ label, htmlFor, info, note, error, aside, className, children }: { label: string; htmlFor?: string; info?: string; note?: string; /** 有错时代替 note，红字 */ error?: string; aside?: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("min-w-0", className)}>
      <div className="t-body mb-2 flex items-center gap-1.5 font-medium">
        {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span>{label}</span>}
        {info && <InfoTip name={label}>{info}</InfoTip>}
        {aside && <span className="font-normal text-muted-foreground tabular-nums">{aside}</span>}
      </div>
      {children}
      {(error ?? note) && (
        <p role={error ? "alert" : undefined} className={cn("mt-2 text-xs/4.5", error ? "text-(--ui-danger-text)" : "text-muted-foreground")}>
          {error ?? note}
        </p>
      )}
    </div>
  );
}

/** 带字数的填色输入框：下面一行左边放操作，右边是已写和上限，超了变红 */
export function CountedTextarea({ value, max, actions, ...props }: { value: string; max: number; actions?: React.ReactNode } & Omit<React.ComponentProps<typeof FilledTextarea>, "value">) {
  const count = [...value].length;
  const over = count > max;
  return (
    <div>
      <FilledTextarea value={value} aria-invalid={over || undefined} {...props} />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {actions}
        <span className={cn("ml-auto text-xs/4.5 tabular-nums", over ? "text-(--ui-danger-text)" : "text-muted-foreground")}>
          {count.toLocaleString("en-US")} / {max.toLocaleString("en-US")}
        </span>
      </div>
    </div>
  );
}

/** 设置表：一行一个对象，每列一个控件。宽 768 以上带表头，各行共用一组列，和列表一样最后一列靠右；窄了没有表头，名字占一整行，控件两个一行，各带自己的小标题，wide 的列在手机上占一整行 */
export function FormTable({ label, columns, rows }: { label: string; columns: readonly { name: string; width: string; wide?: boolean }[]; rows: readonly { key: string; cells: readonly React.ReactNode[] }[] }) {
  const grid = "grid gap-x-6 px-6 @min-[48rem]:grid-cols-(--columns)";
  return (
    <div role="table" aria-label={label} className="@container" style={{ "--columns": columns.map((c) => c.width).join(" ") } as React.CSSProperties}>
      <div role="row" className={cn(grid, "t-body h-10.5 items-center border-b font-medium @max-[48rem]:hidden")}>
        {columns.map((c) => (
          <span key={c.name} role="columnheader" className="last:text-right">
            {c.name}
          </span>
        ))}
      </div>
      {rows.map(({ key, cells }) => (
        <div key={key} role="row" className={cn(grid, "grid-cols-2 items-start gap-y-3 border-b py-3.5 last:border-b-0")}>
          {cells.map((cell, i) => (
            <div key={columns[i].name} role="cell" className={cn("min-w-0", i === 0 && "@max-[48rem]:col-span-2", columns[i].wide && "@max-[34rem]:col-span-2", i === cells.length - 1 && "@min-[48rem]:text-right @min-[48rem]:*:justify-end")}>
              {i > 0 && (
                <span aria-hidden="true" className="mb-1.5 block text-xs/4.5 text-muted-foreground @min-[48rem]:hidden">
                  {columns[i].name}
                </span>
              )}
              {cell}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** 设置表里的一格：第一行和控件同高 36、上下居中，下面可以跟一行 12 的灰字 */
export function FormCell({ note, children }: { note?: string; children: React.ReactNode }) {
  return (
    <>
      <div className="t-body flex min-h-9 items-center gap-1.5 font-medium">{children}</div>
      {note && <p className="mt-1 text-xs/4.5 text-muted-foreground">{note}</p>}
    </>
  );
}

/** 名词解释：左边名字中粗，右边一句话，两列各自对齐；code 时名字是能抄走的代码，灰底；split 在宽处排成两组 */
export function TermList({ items, code, split, className }: { items: readonly { term: string; text: string }[]; code?: boolean; split?: boolean; className?: string }) {
  return (
    <div className={cn(split && "@container", className)}>
      <dl className={cn("t-body grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-2.5", split && "@min-[44rem]:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)]")}>
        {items.map(({ term, text }) => (
          <div key={term} className="contents">
            <dt className="font-medium">{code ? <code className="rounded-sm bg-muted px-1.5 py-0.5 text-xs/4.5">{term}</code> : term}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** 改不了的正文：灰底圆角 10，按换行分段，「1. 」开头的编号悬挂对齐。bare 去掉灰底，当编号列表用 */
export function FixedText({ text, bare, className }: { text: string; bare?: boolean; className?: string }) {
  return (
    <div className={cn("t-body flex flex-col gap-2 [overflow-wrap:anywhere]", !bare && "rounded-lg bg-muted px-4 py-3", className)}>
      {text.split("\n").map((line, i) => {
        const [, n, rest] = /^(\d+)\.\s+(.*)$/.exec(line) ?? [];
        return (
          <p key={i} className={cn(n && "flex gap-2")}>
            {n ? (
              <>
                <span className="min-w-4 shrink-0 text-muted-foreground tabular-nums">{n}.</span>
                <span className="min-w-0">{rest}</span>
              </>
            ) : (
              line
            )}
          </p>
        );
      })}
    </div>
  );
}
