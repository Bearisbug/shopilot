"use client";

import { Switch as SwitchPrimitive } from "radix-ui";
import { Select, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { FilledTextarea, quietReturn } from "./controls";
import { Ms } from "./icons";
import { SelectMenu, SelectMenuItem } from "./menu";
import { InfoTip, TipContent } from "./tip";

/* 设置页用的表单件：底色、圆角、字号都和填色输入框同一套，不画描边 */

/** 开关：36×20，打开是模块主色，白色滑块用全局弹簧滑过去；点按范围往外多留 8 */
export function Switch({ className, ...props }: { "aria-label": string } & React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root className={cn("focus-ring relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full bg-muted-foreground/45 p-0.5 transition-colors after:absolute after:-inset-2 disabled:pointer-events-none disabled:opacity-40 data-[state=checked]:bg-primary", className)} {...props}>
      <SwitchPrimitive.Thumb className="block size-4 rounded-full bg-white transition-transform duration-(--motion-duration-move) ease-(--motion-ease-move) data-[state=checked]:translate-x-4 motion-reduce:transition-none" />
    </SwitchPrimitive.Root>
  );
}

/** 分段选择：几个选项排在一条灰槽里，选中的是浮起的一块，换选项时滑过去。外高 36、选项高 28，各段等宽。
 *  blocked 写为什么不能选：这一段变淡带锁，指到出原因；mark 在字后面点一个点，表示里面有没保存的改动 */
export function Segments<T extends string>({ label, options, value, onValueChange, className }: { label: string; options: readonly { value: T; label: string; blocked?: string; mark?: boolean }[]; value: T; onValueChange: (v: T) => void; className?: string }) {
  return (
    <ToggleGroup type="single" spacing={0} aria-label={label} value={value} onValueChange={(v) => v && !options.find((o) => o.value === v)?.blocked && onValueChange(v as T)} className={cn("h-9 w-full gap-0 rounded-lg bg-muted p-1", className)}>
      {options.map(({ value: v, label: text, blocked, mark }) => {
        const item = (
          <ToggleGroupItem
            key={v}
            value={v}
            aria-disabled={!!blocked || undefined}
            className="h-7 min-w-0 flex-1 gap-1 rounded-md! px-1.5! text-[0.8125rem]/4.5 font-normal text-muted-foreground transition-colors after:hidden hover:text-foreground aria-disabled:opacity-40 aria-disabled:hover:text-muted-foreground data-[state=on]:bg-(--ui-segment) data-[state=on]:font-medium data-[state=on]:text-foreground data-[state=on]:shadow-(--ui-shadow-sm)"
          >
            {blocked && <Ms name="lock" className="size-3" />}
            {text}
            {mark && <span role="img" aria-label="有改动没保存" className="size-1.5 rounded-full bg-primary" />}
          </ToggleGroupItem>
        );
        if (!blocked) return item;
        return (
          <Tooltip key={v}>
            <TooltipTrigger asChild>{item}</TooltipTrigger>
            <TipContent>{blocked}</TipContent>
          </Tooltip>
        );
      })}
    </ToggleGroup>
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

/** 设置表：一行一个对象，每列一个控件。宽 768 以上带表头，各行共用一组列；窄了没有表头，名字占一整行，控件两个一行，各带自己的小标题，wide 的列在手机上占一整行 */
export function FormTable({ label, columns, rows }: { label: string; columns: readonly { name: string; width: string; wide?: boolean }[]; rows: readonly { key: string; cells: readonly React.ReactNode[] }[] }) {
  const grid = "grid gap-x-6 px-6 @min-[48rem]:grid-cols-(--columns)";
  return (
    <div role="table" aria-label={label} className="@container" style={{ "--columns": columns.map((c) => c.width).join(" ") } as React.CSSProperties}>
      <div role="row" className={cn(grid, "t-body h-10.5 items-center border-b font-medium @max-[48rem]:hidden")}>
        {columns.map((c) => (
          <span key={c.name} role="columnheader">
            {c.name}
          </span>
        ))}
      </div>
      {rows.map(({ key, cells }) => (
        <div key={key} role="row" className={cn(grid, "grid-cols-2 items-start gap-y-3 border-b py-3.5 last:border-b-0")}>
          {cells.map((cell, i) => (
            <div key={columns[i].name} role="cell" className={cn("min-w-0", i === 0 && "@max-[48rem]:col-span-2", columns[i].wide && "@max-[34rem]:col-span-2")}>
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
