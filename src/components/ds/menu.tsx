"use client";

import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SelectContent } from "@/components/ui/select";
import { DropdownMenu as MenuPrimitive, Select as SelectPrimitive } from "radix-ui";
import { cn } from "@/lib/utils";
import { Ms, type MsName } from "./icons";

/* 下拉菜单标准样式：黑底，外框圆角 14 = 选项圆角 10 + 留白 4；边线分两层，外黑内灰。操作菜单（Menu）和下拉选择（SelectMenu）共用。
   面板挂在 body 上，出了 .ds，所以自带 ds-layer 取值；开合动画来自 ui/ 里的浮层 */
export const MENU_PANEL =
  "ds-layer ui-crdc min-w-30.5 rounded-[14px] border border-(--ui-dock) bg-(--ui-dock) p-[3px] text-white shadow-float inset-ring inset-ring-(--ui-menu-line)";
export const MENU_ITEM =
  "flex cursor-default items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium whitespace-nowrap outline-hidden select-none data-disabled:pointer-events-none data-disabled:opacity-40 data-highlighted:bg-(--ui-dock-raised) [&_svg]:size-4.5";

export const Menu = DropdownMenu;
export const MenuTrigger = DropdownMenuTrigger;

export function MenuContent({ className, ...props }: React.ComponentProps<typeof DropdownMenuContent>) {
  return <DropdownMenuContent collisionPadding={8} className={cn(MENU_PANEL, "w-auto", className)} {...props} />;
}

export function MenuItem({ icon, className, children, ...props }: { icon?: MsName } & React.ComponentProps<typeof MenuPrimitive.Item>) {
  return (
    <MenuPrimitive.Item className={cn(MENU_ITEM, className)} {...props}>
      {icon && <Ms name={icon} />}
      {children}
    </MenuPrimitive.Item>
  );
}

/** 下拉选择的面板：放在 Select 里，代替 SelectContent */
export function SelectMenu({ className, ...props }: React.ComponentProps<typeof SelectContent>) {
  return <SelectContent position="popper" align="start" collisionPadding={8} className={cn(MENU_PANEL, className)} {...props} />;
}

/** 下拉选择的选项：当前项右侧打勾 */
export function SelectMenuItem({ className, children, ...props }: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item className={cn(MENU_ITEM, "justify-between", className)} {...props}>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator>
        <Ms name="check" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}
