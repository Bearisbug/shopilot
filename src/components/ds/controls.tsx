"use client";

import { Button } from "@/components/ui/button";
import { SelectTrigger } from "@/components/ui/select";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { Ms, type MsName } from "./icons";

type ButtonProps = Omit<React.ComponentProps<typeof Button>, "variant" | "size">;

/* 图标档位跟着按钮走：带字的按钮高 36 配 18、高 44 配 20；纯图标按钮里，描边圆和 28 小方块配 16，32 方块配 20 */

const ACTION_SIZE = {
  md: "h-9 gap-1.5 px-3.5 text-sm [&_svg]:size-4.5",
  lg: "h-11 gap-2 px-5 text-base [&_svg]:size-5",
} as const;
const ACTION_TONE = {
  primary: "",
  destructive: "bg-destructive text-white",
} as const;

/** 文字按钮（矩形）：主色或危险色实底，圆角 10；md 高 36、左右 14，lg 高 44、左右 20 */
export function ActionButton({
  tone = "primary",
  size = "md",
  icon,
  className,
  children,
  ...props
}: { tone?: keyof typeof ACTION_TONE; size?: keyof typeof ACTION_SIZE; icon?: MsName } & ButtonProps) {
  return (
    <Button className={cn("rounded-lg", ACTION_SIZE[size], ACTION_TONE[tone], className)} {...props}>
      {icon && <Ms name={icon} />}
      {children}
    </Button>
  );
}

const ICON_VARIANT = {
  outline: { size: "icon", className: "rounded-full border-foreground [&_svg]:size-4" },
  ghost: { size: "icon-sm", className: "rounded-md [&_svg]:size-5" },
  "ghost-sm": { size: "icon-xs", className: "rounded-sm [&_svg]:size-4" },
} as const;

/** 纯图标按钮，悬停出同名提示：outline 是 36 的描边圆，ghost 是 32 的无底方块，ghost-sm 是 28 的无底小方块 */
export function IconButton({
  icon,
  label,
  variant = "ghost",
  className,
  ...props
}: { icon: MsName; label: string; variant?: keyof typeof ICON_VARIANT } & Omit<ButtonProps, "children" | "aria-label">) {
  const v = ICON_VARIANT[variant];
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size={v.size} aria-label={label} className={cn(v.className, className)} {...props}>
          <Ms name={icon} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** 字链：链接色 16/24 中粗，不加下划线，悬停出浅底；左右各让出 8 给底色，文字位置不动 */
export function TextLink({ className, ...props }: ButtonProps) {
  return <Button variant="link" className={cn("-mx-2 px-2! py-0.5 text-base font-medium hover:no-underline", className)} {...props} />;
}

/** 底栏入口：深色胶囊，高 36、左右 14，字 15/20 粗，图标 18 */
export function NavPill({ icon, className, children, ...props }: { icon: MsName } & ButtonProps) {
  return (
    <Button className={cn("h-9 gap-1.5 rounded-full bg-(--ui-dock-raised) px-3.5 t-nav font-semibold text-white shadow-none [&_svg]:size-4.5", className)} {...props}>
      <Ms name={icon} />
      {children}
    </Button>
  );
}

/** 底栏当前入口：主色胶囊，前面是入口名，后面是分组切换（高 32，未选 70% 白） */
export function NavSegments({ icon, label, items, value, onValueChange }: { icon: MsName; label: string; items: readonly string[]; value: string; onValueChange: (v: string) => void }) {
  return (
    <div className="flex h-9 shrink-0 items-center gap-3 rounded-full bg-primary pr-1.5 pl-4 text-white">
      <span aria-current="page" className="flex items-center gap-1.5 t-nav font-semibold [&_svg]:size-4.5">
        <Ms name={icon} />
        {label}
      </span>
      <ToggleGroup type="single" value={value} onValueChange={(v) => v && onValueChange(v)} spacing={0} aria-label={`${label}分组`}>
        {items.map((g) => (
          <ToggleGroupItem key={g} value={g} className="h-8 rounded-full! px-2.5 text-sm font-medium text-white/70 data-[state=on]:bg-transparent data-[state=on]:text-white">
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

/** 无边框下拉：高 32、圆角 7，字 13/18，不显示右侧箭头，前面放一个 20 的图标 */
export function GhostSelectTrigger({ className, ...props }: React.ComponentProps<typeof SelectTrigger>) {
  return <SelectTrigger size="sm" className={cn("t-body gap-1.5 border-0 bg-transparent px-2 shadow-none [&>svg:last-child]:hidden", className)} {...props} />;
}
