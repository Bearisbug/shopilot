"use client";

import { createContext, use } from "react";
import { Button } from "@/components/ui/button";
import { lastInputWasKeyboard } from "@/components/ui/input-modality";
import { SelectTrigger } from "@/components/ui/select";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { Ms, type MsName } from "./icons";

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
} as const;

/** 文字按钮：主色或危险色实底，尺寸默认跟随所在的按钮组 */
export function ActionButton({ tone = "primary", size, icon, className, children, ...props }: { tone?: keyof typeof ACTION_TONE; size?: ControlSize; icon?: MsName } & ButtonProps) {
  const group = use(GroupSize);
  return (
    <Button className={cn(TEXT_SIZE[size ?? group], ACTION_TONE[tone], className)} {...props}>
      {icon && <Ms name={icon} />}
      {children}
    </Button>
  );
}

/** 纯图标按钮，悬停出同名提示：ghost 是无底方块，outline 是描边圆；尺寸默认跟随所在的按钮组 */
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
        <Button variant="ghost" size="icon" aria-label={label} className={cn(ICON_SIZE[variant][size ?? group], variant === "outline" && "rounded-full border-foreground", className)} {...props}>
          <Ms name={icon} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** 字链：链接色中粗，不加下划线，悬停出浅底。它跟着文字排，不占按钮高度，三档只换字号；左右各让出 8 给底色，文字位置不动 */
export function TextLink({ size = "m", className, ...props }: { size?: ControlSize } & ButtonProps) {
  return <Button variant="link" className={cn("-mx-2 px-2! font-medium hover:no-underline", LINK_SIZE[size], className)} {...props} />;
}

/** 底栏入口：m 档的深色胶囊 */
export function NavPill({ icon, className, children, ...props }: { icon: MsName } & ButtonProps) {
  return (
    <Button className={cn(TEXT_SIZE.m, "rounded-full bg-(--ui-dock-raised) font-semibold text-white shadow-none", className)} {...props}>
      <Ms name={icon} />
      {children}
    </Button>
  );
}

/** 底栏当前入口：m 档的主色胶囊，里面嵌一组 s 档的分组切换（未选 70% 白）；右边距 4，和上下留白相等 */
export function NavSegments({ icon, label, items, value, onValueChange }: { icon: MsName; label: string; items: readonly string[]; value: string; onValueChange: (v: string) => void }) {
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 rounded-full bg-primary pr-1 pl-3.5 text-white">
      <span aria-current="page" className="flex items-center gap-1.5 text-sm font-semibold [&_svg]:size-4.5">
        <Ms name={icon} />
        {label}
      </span>
      <ToggleGroup type="single" value={value} onValueChange={(v) => v && onValueChange(v)} spacing={0} aria-label={`${label}分组`}>
        {items.map((g) => (
          <ToggleGroupItem key={g} value={g} className={cn(TEXT_SIZE.s, "rounded-full! px-2.5! font-medium text-white/70 data-[state=on]:bg-transparent data-[state=on]:text-white")}>
            {g}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

/** 竖排页签条：宽 56、贴底排，页签间距 16；放在 orientation="vertical" 的 Tabs 里 */
export function SideTabsList({ className, ...props }: React.ComponentProps<typeof TabsList>) {
  return <TabsList variant="line" className={cn("h-full! w-14 shrink-0 justify-end gap-4 rounded-none p-0 pb-4", className)} {...props} />;
}

/** 竖排页签：字 12/16，选中中粗黑字、未选灰字；不带描边，悬停底色贴满 56 宽 */
export function SideTabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsTrigger>) {
  return (
    <TabsTrigger
      className={cn("h-auto! flex-none justify-center! border-0 px-0 py-1.5 text-xs font-normal [writing-mode:vertical-rl] before:hidden data-[state=active]:font-medium", className)}
      {...props}
    />
  );
}

/** 填色输入框：浅灰底、无描边，圆角 10，字 13/18 */
export function FilledTextarea({ className, ...props }: React.ComponentProps<typeof Textarea>) {
  return <Textarea className={cn("t-body resize-none rounded-lg border-0 bg-muted px-4 py-3 shadow-none", className)} {...props} />;
}

/** 无边框下拉：m 档，和工具条里的图标按钮同高；不显示右侧箭头，前面放一个图标 */
export function GhostSelectTrigger({ className, ...props }: React.ComponentProps<typeof SelectTrigger>) {
  return <SelectTrigger className={cn(TEXT_SIZE.m, "h-9! border-0 bg-transparent shadow-none [&>svg:last-child]:hidden", className)} {...props} />;
}
