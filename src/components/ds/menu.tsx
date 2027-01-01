"use client";

import { DropdownMenu, DropdownMenuContent, DropdownMenuSub, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useOpenedByPointer } from "@/components/ui/input-modality";
import { OverlayMotion } from "@/components/ui/overlay-motion";
import { SelectContent } from "@/components/ui/select";
import { DropdownMenu as MenuPrimitive, Select as SelectPrimitive } from "radix-ui";
import { cn } from "@/lib/utils";
import { Ms, type MsName } from "./icons";
import { LiquidEntry } from "./liquid-menu";

/* 下拉菜单标准样式：和页面明暗相反，浅色页黑底、暗色页白底，外框圆角 14 = 选项圆角 10 + 留白 4；边线分两层，外圈和底同色，里面一圈灰。操作菜单（Menu）和下拉选择（SelectMenu）共用。
   面板挂在 body 上，出了 .ds，所以自带 ds-layer 取值；打开时从按钮里流出来（liquid-menu.tsx），这期间底由画布画；收起来自 ui/ 里的浮层 */
/** 菜单和悬停提示（tip.tsx）共用的面：底、字、两层边线、投影 */
export const MENU_SURFACE = "border border-(--ui-menu) bg-(--ui-menu) text-(--ui-on-menu) shadow-float inset-ring inset-ring-(--ui-menu-line)";
export const MENU_PANEL =
  `ds-layer ui-crdc min-w-30.5 rounded-[14px] p-[3px] ${MENU_SURFACE} data-liquid:border-transparent data-liquid:bg-transparent data-liquid:shadow-none data-liquid:inset-ring-0`;
export const MENU_ITEM =
  "flex cursor-default items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium whitespace-nowrap outline-hidden select-none data-disabled:pointer-events-none data-disabled:opacity-40 data-highlighted:bg-(--ui-menu-raised) data-[state=open]:bg-(--ui-menu-raised) [&_svg]:size-4.5";
/** 入口菜单：从导航入口（如左下角头像）弹出的菜单，一级宽 186、二级宽 150，选项左右留白 12。加在 MenuContent、MenuSubContent 上 */
export const ENTRY_MENU = "w-46.5 *:px-3";
export const ENTRY_SUBMENU = "w-37.5 *:px-3";
/** 分隔线：1px，左右顶到选项的边 */
export const MENU_SEPARATOR = "h-px bg-(--ui-menu-raised)";
/** 下拉选择的选项右边：文字、6、勾 18、6 */
export const SELECT_ITEM = "relative pr-7.5";
export const SELECT_CHECK = "absolute right-1.5";
export const MENU_DANGER = "text-(--ui-menu-danger)";

export const Menu = DropdownMenu;
export const MenuTrigger = DropdownMenuTrigger;

export function MenuContent({ className, children, ...props }: React.ComponentProps<typeof DropdownMenuContent>) {
  return (
    <DropdownMenuContent collisionPadding={8} className={cn(MENU_PANEL, "w-auto", className)} {...props}>
      <LiquidEntry />
      {children}
    </DropdownMenuContent>
  );
}

/** icon 在文字左边，endIcon 靠右；danger 是红字，用于退出、删除 */
export function MenuItem({ icon, endIcon, danger, className, children, ...props }: { icon?: MsName; endIcon?: MsName; danger?: boolean } & React.ComponentProps<typeof MenuPrimitive.Item>) {
  return (
    <MenuPrimitive.Item className={cn(MENU_ITEM, danger && MENU_DANGER, className)} {...props}>
      {icon && <Ms name={icon} />}
      {children}
      {endIcon && <Ms name={endIcon} className="ml-auto" />}
    </MenuPrimitive.Item>
  );
}

/** 能多选的选项：选中的右侧打勾，样子和下拉选择的当前项一样；点一下菜单不收，可以接着点 */
export function MenuCheckItem({ className, children, ...props }: React.ComponentProps<typeof MenuPrimitive.CheckboxItem>) {
  return (
    <MenuPrimitive.CheckboxItem onSelect={(e) => e.preventDefault()} className={cn(MENU_ITEM, SELECT_ITEM, className)} {...props}>
      {children}
      <MenuPrimitive.ItemIndicator className={SELECT_CHECK}>
        <Ms name="check" />
      </MenuPrimitive.ItemIndicator>
    </MenuPrimitive.CheckboxItem>
  );
}

export function MenuSeparator({ className, ...props }: React.ComponentProps<typeof MenuPrimitive.Separator>) {
  return <MenuPrimitive.Separator className={cn(MENU_SEPARATOR, className)} {...props} />;
}

export const MenuSub = DropdownMenuSub;

/** 带二级菜单的选项：右侧箭头，指到或点按展开，展开期间保持底色 */
export function MenuSubTrigger({ className, children, ...props }: React.ComponentProps<typeof MenuPrimitive.SubTrigger>) {
  return (
    <MenuPrimitive.SubTrigger className={cn(MENU_ITEM, className)} {...props}>
      {children}
      <Ms name="chevron_right" className="-mr-1.5 ml-auto size-5" />
    </MenuPrimitive.SubTrigger>
  );
}

/** 二级菜单：在一级右侧，和一级的外框隔 1；第一项和触发它的那一项上沿对齐，靠近屏幕边缘时自动挪进来 */
export function MenuSubContent(props: React.ComponentProps<typeof MenuPrimitive.SubContent>) {
  return (
    <MenuPrimitive.Portal>
      <MenuSubPanel {...props} />
    </MenuPrimitive.Portal>
  );
}

/** 随每次展开挂载，指针展开的才播动画 */
function MenuSubPanel({ className, children, ...props }: React.ComponentProps<typeof MenuPrimitive.SubContent>) {
  const pointer = useOpenedByPointer();
  return (
    <OverlayMotion kind="pop" animated={pointer}>
      <MenuPrimitive.SubContent
        sideOffset={5}
        alignOffset={-4}
        collisionPadding={8}
        className={cn(MENU_PANEL, "z-50 origin-(--radix-dropdown-menu-content-transform-origin) [--ui-pop-x:calc(var(--motion-shift-pop)*-1)]", className)}
        {...props}
      >
        <LiquidEntry />
        {children}
      </MenuPrimitive.SubContent>
    </OverlayMotion>
  );
}

/** 下拉选择的面板：放在 Select 里，代替 SelectContent。宽度按最长的选项，不短于按钮。选项多到放不下时，上下各出一个箭头，透出菜单的底 */
export function SelectMenu({ className, children, ...props }: React.ComponentProps<typeof SelectContent>) {
  return (
    <SelectContent position="popper" align="start" collisionPadding={8} className={cn(MENU_PANEL, "min-w-0 [&_[data-slot^=select-scroll]]:bg-transparent", className)} {...props}>
      <LiquidEntry />
      {children}
    </SelectContent>
  );
}

/** 下拉选择的选项：当前项右侧打勾，每项都留出勾的位置，换选项时菜单宽度不变 */
export function SelectMenuItem({ className, children, ...props }: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item className={cn(MENU_ITEM, SELECT_ITEM, className)} {...props}>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator className={SELECT_CHECK}>
        <Ms name="check" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}
