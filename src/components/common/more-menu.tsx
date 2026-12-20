"use client";

import { MoreHorizontalIcon } from "lucide-react";
import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type MoreAction = { label: string; run: () => void; icon?: React.ComponentType<{ className?: string }>; destructive?: boolean; disabled?: boolean };

/**
 * 「更多」菜单：一组操作只留一个主按钮和两三个常用图标按钮，其余收进这里。
 * 破坏性操作排在最后、用分隔线隔开，点了照旧走确认框。选中一项时先把焦点交还触发按钮再执行：
 * 随后打开的确认框、对话框关闭时焦点回到这个按钮，不落到 body。
 * label 写给读屏，带上对象名（「林晓 更多操作」）。variant：表格行、卡片角上用 ghost，页头里和其他描边按钮并排时用 outline。
 */
export function MoreMenu({ label, actions, title, variant = "ghost", size = "icon-sm", className, align = "end" }: { label: string; actions: MoreAction[]; title?: string; variant?: "ghost" | "outline"; size?: "icon-sm" | "icon-xs" | "icon"; className?: string; align?: "start" | "end" }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const normal = actions.filter((a) => !a.destructive);
  const danger = actions.filter((a) => a.destructive);
  const item = (a: MoreAction) => (
    <DropdownMenuItem
      key={a.label}
      variant={a.destructive ? "destructive" : "default"}
      disabled={a.disabled}
      onSelect={() => {
        trigger.current?.focus();
        a.run();
      }}
    >
      {a.icon && <a.icon className="size-4" />}
      {a.label}
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} variant={variant} size={size} className={cn("text-muted-foreground", className)} aria-label={label}>
          <MoreHorizontalIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align}>
        {title && <DropdownMenuLabel className="type-note">{title}</DropdownMenuLabel>}
        {normal.map(item)}
        {normal.length > 0 && danger.length > 0 && <DropdownMenuSeparator />}
        {danger.map(item)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
