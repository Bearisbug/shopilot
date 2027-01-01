"use client";

import { createContext, use, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { lastInputWasKeyboard } from "@/components/ui/input-modality";
import { Input } from "@/components/ui/input";
import { Select, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { Ms, type MsName } from "./icons";
import { SelectMenu, SelectMenuItem } from "./menu";
import { TipContent } from "./tip";

type ButtonProps = Omit<React.ComponentProps<typeof Button>, "variant" | "size">;

/** 按钮三档：s 高 28、m 高 36（默认）、l 高 44，每档差 8。所有按钮的高度、内边距、间距、字号、圆角、图标都从下面几张表取，用处不同只换档，不单独写尺寸 */
export type ControlSize = "s" | "m" | "l";

const TEXT_SIZE: Record<ControlSize, string> = {
  s: "h-7 gap-1 rounded-md px-2.5 text-[0.8125rem]/4.5 [&_svg]:size-4",
  m: "h-9 gap-1.5 rounded-lg px-3.5 text-sm [&_svg]:size-4.5",
  l: "h-11 gap-2 rounded-lg px-5 text-base [&_svg]:size-5",
};
const ICON_SIZE = {
  /* 无底方块：图标和同档文字按钮一样大 */
  ghost: { s: "size-7 rounded-md [&_svg]:size-4", m: "size-9 rounded-lg [&_svg]:size-4.5", l: "size-11 rounded-lg [&_svg]:size-5" },
  /* 描边圆：圆圈自带分量，图标比同档小 2 */
  outline: { s: "size-7 [&_svg]:size-3.5", m: "size-9 [&_svg]:size-4", l: "size-11 [&_svg]:size-4.5" },
  /* 主色实底圆：单独立着的「新增」，加号约占圆的一半 */
  solid: { s: "size-7 [&_svg]:size-6", m: "size-9 [&_svg]:size-7.5", l: "size-11 [&_svg]:size-9" },
} as const;
const LINK_SIZE: Record<ControlSize, string> = {
  s: "py-[3px] text-[0.8125rem]/4.5",
  m: "py-0.5 text-sm",
  l: "py-0.5 text-base",
};

const GroupSize = createContext<ControlSize>("m");

/** 按钮组：一组只有一个尺寸，由组来定，里面的按钮自动跟随；间距 8，工具条里用 tight 收到 4 */
export function ButtonGroup({ size = "m", tight = false, className, ...props }: { size?: ControlSize; tight?: boolean } & React.ComponentProps<"div">) {
  return (
    <GroupSize value={size}>
      <div className={cn("flex items-center", tight ? "gap-1" : "gap-2", className)} {...props} />
    </GroupSize>
  );
}

const ACTION_TONE = {
  primary: "",
  destructive: "bg-destructive text-white",
  /* 次要：浅灰底黑字，和主按钮并排的「取消」 */
  quiet: "bg-muted text-foreground shadow-none",
  /* 描边：主色描边和字，透明底，用在白底上不抢主按钮 */
  outline: "border-(--ui-primary-text) bg-transparent text-(--ui-primary-text) shadow-none",
} as const;

/** 文字按钮：主色或危险色实底，尺寸默认跟随所在的按钮组；round 是全圆角带 1px 主色描边，和筛选胶囊排在一行时用 */
export function ActionButton({ tone = "primary", round, size, icon, className, children, ...props }: { tone?: keyof typeof ACTION_TONE; round?: boolean; size?: ControlSize; icon?: MsName } & ButtonProps) {
  const group = use(GroupSize);
  return (
    <Button className={cn(TEXT_SIZE[size ?? group], ACTION_TONE[tone], round && "rounded-full border-(--ui-primary-line) px-3", className)} {...props}>
      {icon && <Ms name={icon} />}
      {children}
    </Button>
  );
}

/** 纯图标按钮，悬停出同名提示：ghost 是无底方块，outline 是描边圆，solid 是主色实底圆；尺寸默认跟随所在的按钮组 */
export function IconButton({
  icon,
  label,
  variant = "ghost",
  size,
  className,
  ...props
}: { icon: MsName; label: string; variant?: keyof typeof ICON_SIZE; size?: ControlSize } & Omit<ButtonProps, "children" | "aria-label">) {
  const group = use(GroupSize);
  return (
    <Tooltip>
      {/* 提示只在悬停和键盘聚焦时出：用鼠标关掉菜单后焦点会回到按钮上，这时不该再弹 */}
      <TooltipTrigger asChild onFocus={(e) => !lastInputWasKeyboard() && e.preventDefault()}>
        <Button variant="ghost" size="icon" aria-label={label} className={cn(ICON_SIZE[variant][size ?? group], variant === "outline" && "rounded-full border-(--ui-solid-line)", variant === "solid" && "rounded-full bg-primary text-primary-foreground", className)} {...props}>
          <Ms name={icon} />
        </Button>
      </TooltipTrigger>
      <TipContent>{label}</TipContent>
    </Tooltip>
  );
}

/** 字链：链接色中粗，不加下划线，悬停出浅底。它跟着文字排，不占按钮高度，三档只换字号；左右各让出 8 给底色，文字位置不动 */
export function TextLink({ size = "m", className, ...props }: { size?: ControlSize } & ButtonProps) {
  return <Button variant="link" className={cn("-mx-2 px-2! font-medium hover:no-underline", LINK_SIZE[size], className)} {...props} />;
}

/** 竖排页签条：宽 56、贴底排，页签间距 16；放在 orientation="vertical" 的 Tabs 里 */
export function SideTabsList({ className, ...props }: React.ComponentProps<typeof TabsList>) {
  return <TabsList variant="line" className={cn("h-full! w-14 shrink-0 justify-end gap-4 rounded-none p-0 pb-4", className)} {...props} />;
}

/** 竖排页签：字 12/16，选中中粗黑字、未选灰字；不带描边和底色，悬停只把字变成正文色 */
export function SideTabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsTrigger>) {
  return (
    <TabsTrigger
      className={cn("h-auto! flex-none justify-center! border-0 px-0 select-none py-1.5 text-xs font-normal [writing-mode:vertical-rl] transition-colors before:hidden after:hidden hover:text-foreground data-[state=active]:font-medium", className)}
      {...props}
    />
  );
}

/** 横排页签：选中黑字加下划线，悬停只把字变成正文色 */
export function LineTabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsTrigger>) {
  return <TabsTrigger className={cn("flex-none px-0 select-none transition-colors after:hidden hover:text-foreground", className)} {...props} />;
}

/** 一组横排页签，放在分区标题右边换看法；选项写成 值: 名字 */
export function LineTabs<T extends string>({ label, items, value, onValueChange }: { label: string; items: Record<T, string>; value: T; onValueChange: (v: T) => void }) {
  return (
    <Tabs value={value} onValueChange={(v) => onValueChange(v as T)}>
      <TabsList variant="line" aria-label={label} className="gap-6 px-0">
        {(Object.keys(items) as T[]).map((k) => (
          <LineTabsTrigger key={k} value={k}>
            {items[k]}
          </LineTabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

/** 用鼠标选完，焦点会回到下拉按钮上；这时不画焦点环、不留底色（globals.css 的 data-pointer-focus），键盘操作照常画 */
export const quietReturn = {
  onFocus: (e: React.FocusEvent<HTMLElement>) => e.currentTarget.toggleAttribute("data-pointer-focus", !lastInputWasKeyboard()),
  onBlur: (e: React.FocusEvent<HTMLElement>) => e.currentTarget.removeAttribute("data-pointer-focus"),
  onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => e.currentTarget.removeAttribute("data-pointer-focus"),
};

/** 描边胶囊：和筛选胶囊同一套尺寸和描边，前面带 16 图标，点开菜单或面板时变黑底白字；放在 MenuTrigger、PopoverTrigger 里用 */
export function PillButton({ icon, className, children, ...props }: { icon: MsName } & React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      {...quietReturn}
      className={cn("state-layer focus-ring inline-flex h-7 items-center gap-1 rounded-full border border-(--ui-solid-line) px-3 text-[0.8125rem]/4.5 font-medium whitespace-nowrap tabular-nums transition-colors select-none data-[state=open]:bg-(--ui-solid) data-[state=open]:text-background", className)}
      {...props}
    >
      <Ms name={icon} className="-ml-1 size-4" />
      {children}
    </button>
  );
}

/** 筛选胶囊：S 档，全圆角。没选是黑色描边，显示筛选项的名字；选了不是默认的值就变黑底白字，显示选中的值。菜单打开时也是黑底，箭头朝上。菜单第一项回到全部。
 *  all={false} 用在必须选一个的地方（近 7 天 / 本期）：没有「全部」，一直是描边，显示选中的值 */
export function FilterSelect({ label, options, value, onValueChange, all = true }: { all?: boolean; label: string; options: readonly { value: string; label: string }[]; value: string; onValueChange: (v: string) => void }) {
  return (
    <Select value={value} onValueChange={onValueChange}>
      <SelectTrigger {...quietReturn} aria-label={label} className={cn(TEXT_SIZE.s, "group/filter h-7! rounded-full border-(--ui-solid-line) bg-transparent px-3 pr-2 font-medium shadow-none data-[state=open]:bg-(--ui-solid) data-[state=open]:text-background [&>svg:last-child]:hidden", all && value !== "all" && "bg-(--ui-solid) text-background")}>
        {all && value === "all" ? <span>{label}</span> : <SelectValue />}
        <Ms name="keyboard_arrow_down" className="text-current transition-transform duration-(--motion-duration-move) ease-(--motion-ease-move) group-data-[state=open]/filter:rotate-180 motion-reduce:transition-none" />
      </SelectTrigger>
      <SelectMenu>
        {all && <SelectMenuItem value="all">全部{label}</SelectMenuItem>}
        {options.map((o) => (
          <SelectMenuItem key={o.value} value={o.value}>
            {o.label}
          </SelectMenuItem>
        ))}
      </SelectMenu>
    </Select>
  );
}

/** 大格子下拉：整格可点，占满所在的格子。上面 12 的灰字写是什么，中间 32 的大字是当前值，放不下就省略；箭头固定在右上角，不占字的宽度；accent 在值下面加一条主色短线，hint 是下面一行灰字 */
export function SelectTile({ label, options, value, onValueChange, hint, accent }: { label: string; options: readonly { value: string; label: string }[]; value: string; onValueChange: (v: string) => void; hint?: string; accent?: boolean }) {
  return (
    <Select value={value} onValueChange={onValueChange}>
      <SelectTrigger {...quietReturn} aria-label={label} className="group/tile relative h-full! min-h-23.75 w-full items-start rounded-none border-0 bg-transparent py-2.5 pr-5 pl-6 shadow-none [--focus-ring-offset:-3px] md:pl-7.5 [&>svg:last-child]:hidden">
        <span className="w-full min-w-0 text-left">
          <span className="block text-xs text-(--ui-on-dock-muted)">{label}</span>
          <span className="relative mt-1 block w-fit max-w-full text-[2rem]/10 font-medium">
            <span className="block truncate">
              <SelectValue />
            </span>
            {accent && <span aria-hidden="true" className="absolute inset-x-0 top-full mt-2.75 h-1 rounded-full bg-primary" />}
          </span>
          {hint && <span className="block text-xs text-(--ui-on-dock-muted)">{hint}</span>}
        </span>
        <Ms name="keyboard_arrow_down" className="absolute top-3 right-5 size-4.5 transition-transform duration-(--motion-duration-move) ease-(--motion-ease-move) group-data-[state=open]/tile:rotate-180 motion-reduce:transition-none" />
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

/** 大格子按钮：整格可点，图标 46 居中，12 的灰字贴底；danger 是红图标 */
export function ActionTile({ icon, danger, className, children, ...props }: { icon: MsName; danger?: boolean } & React.ComponentProps<"button">) {
  return (
    <button type="button" className={cn("state-layer focus-ring relative grid min-h-24 place-items-center [--focus-ring-offset:-3px] disabled:pointer-events-none disabled:[&>svg]:opacity-30", danger && "text-(--ui-danger-icon)", className)} {...props}>
      <Ms name={icon} className="size-11.5" />
      <span className="absolute inset-x-1 bottom-1 text-center text-xs text-(--ui-on-dock-muted)">{children}</span>
    </button>
  );
}

/** 页头搜索：字 18 细体，无框，左边一条黑竖线和标题隔开；回车才搜，清空立即还原。query 是别处带过来的搜索词，变了就填进框里 */
export function SearchField({ label, placeholder, query, onSearch, className }: { label: string; placeholder: string; query?: string; onSearch: (q: string) => void; className?: string }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (query !== undefined && input.current) input.current.value = query;
  }, [query]);
  return (
    <form
      role="search"
      className={cn("flex items-center gap-9", className)}
      onSubmit={(e) => {
        e.preventDefault();
        onSearch(String(new FormData(e.currentTarget).get("q")).trim());
      }}
    >
      <span aria-hidden="true" className="h-4 border-l border-(--ui-solid-line)" />
      <Input
        ref={input}
        name="q"
        enterKeyHint="search"
        aria-label={label}
        placeholder={placeholder}
        onChange={(e) => e.target.value === "" && onSearch("")}
        className="border-0 bg-transparent px-0 text-lg font-light shadow-none md:text-lg"
      />
    </form>
  );
}

/** 列表上方的筛选框：字 13 细体，无框无底，边打边筛；左边缩进 8 */
export function FilterField({ label, className, ...props }: { label: string } & Omit<React.ComponentProps<"input">, "type" | "aria-label">) {
  return <Input type="search" aria-label={label} className={cn("h-9 rounded-md border-0 bg-transparent px-2 text-[0.8125rem] font-light shadow-none md:text-[0.8125rem] [&::-webkit-search-cancel-button]:hidden", className)} {...props} />;
}

/** 单行填色输入框：m 档高 36，和旁边的按钮同高；底色、圆角、字号同填色输入框 */
export function FilledInput({ className, ...props }: React.ComponentProps<typeof Input>) {
  return <Input className={cn("t-body rounded-lg border-0 bg-muted px-4 shadow-none", className)} {...props} />;
}

/** 填色输入框：浅灰底、无描边，圆角 10，字 13/18 */
export function FilledTextarea({ className, ...props }: React.ComponentProps<typeof Textarea>) {
  return <Textarea className={cn("t-body resize-none rounded-lg border-0 bg-muted px-4 py-3 shadow-none", className)} {...props} />;
}

/** 正文式输入框：没有底和框，聚焦只出光标，文字左缘和标题对齐；外面用 margin 留白 */
export function PlainTextarea({ className, ...props }: React.ComponentProps<typeof Textarea>) {
  return <Textarea className={cn("t-body resize-none rounded-none border-0 bg-transparent px-0 py-1.25 shadow-none outline-none! focus-visible:ring-0", className)} {...props} />;
}

/** 无边框下拉：m 档，和工具条里的图标按钮同高；不显示右侧箭头，前面放一个图标 */
export function GhostSelectTrigger({ className, ...props }: React.ComponentProps<typeof SelectTrigger>) {
  return <SelectTrigger className={cn(TEXT_SIZE.m, "h-9! border-0 bg-transparent shadow-none [&>svg:last-child]:hidden", className)} {...props} />;
}
