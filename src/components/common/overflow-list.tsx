"use client";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/** +N：收起的几项，悬停或键盘聚焦时列出名字，读屏读完整名单 */
function MoreCount({ rest, className }: { rest: string[]; className?: string }) {
  if (!rest.length) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className={cn("focus-ring inline-flex shrink-0 items-center tabular-nums", className)} aria-label={`另外 ${rest.length} 项：${rest.join("、")}`}>
          +{rest.length}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs [overflow-wrap:anywhere]">{rest.join("、")}</TooltipContent>
    </Tooltip>
  );
}

/**
 * 标签组：只显示前 max 个，统一中性色，其余收成 +N。用于店铺、语言、关键词这类一行放不下的短标签。
 * 标签本身能点、能删时不要用它（那是可操作对象，照原样排开）。
 */
export function TagList({ items, max = 3, className }: { items: string[]; max?: number; className?: string }) {
  const shown = items.length > max ? items.slice(0, max - 1) : items;
  const rest = items.slice(shown.length);
  const chip = "inline-flex h-5 max-w-40 min-w-0 items-center rounded-sm bg-well px-1.5 text-xs text-foreground";
  return (
    <span className={cn("flex min-w-0 flex-wrap items-center gap-1", className)}>
      {shown.map((t) => (
        <span key={t} className={chip}>
          <span className="truncate">{t}</span>
        </span>
      ))}
      <MoreCount rest={rest} className={cn(chip, "text-muted-foreground")} />
    </span>
  );
}

export type StackPerson = { id: string; name: string; initial?: string; className?: string };

/**
 * 头像组：一组人（参与人、负责人、成员）叠成一排，最多 max 个，其余 +N；名字在悬停提示和读屏里。
 * 头像底色由调用方按人传 className（沿用页面现有的头像配色）。
 */
export function AvatarStack({ people, max = 4, size = "sm", className }: { people: StackPerson[]; max?: number; size?: "sm" | "md"; className?: string }) {
  const shown = people.length > max ? people.slice(0, max - 1) : people;
  const rest = people.slice(shown.length).map((p) => p.name);
  const dot = cn("flex shrink-0 items-center justify-center rounded-full font-semibold ring-2 ring-card", size === "sm" ? "size-6 text-[11px]" : "size-8 text-xs");
  return (
    <span className={cn("flex items-center -space-x-1.5", className)}>
      {shown.map((p) => (
        <Tooltip key={p.id}>
          <TooltipTrigger asChild>
            <span tabIndex={0} role="img" aria-label={p.name} className={cn("focus-ring", dot, p.className ?? "bg-muted text-muted-foreground")}>
              {p.initial ?? Array.from(p.name)[0]}
            </span>
          </TooltipTrigger>
          <TooltipContent>{p.name}</TooltipContent>
        </Tooltip>
      ))}
      <MoreCount rest={rest} className={cn(dot, "justify-center bg-muted text-muted-foreground")} />
    </span>
  );
}
