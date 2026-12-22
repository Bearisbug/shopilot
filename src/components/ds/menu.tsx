"use client";

import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { DropdownMenu as MenuPrimitive, Select as SelectPrimitive } from "radix-ui";
import { createContext, use, useState } from "react";
import { useOpenedByPointer } from "@/components/ui/input-modality";
import { MOTION } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { Ms, type MsName } from "./icons";

/* 下拉菜单标准样式：黑底，外框圆角 14 = 选项圆角 10 + 留白 4；边线分两层，外黑内灰。操作菜单（Menu）和下拉选择（SelectMenu）共用。
   面板挂在 body 上，出了 .ds，所以自带 ds-layer 取值 */
export const MENU_PANEL =
  "ds-layer z-50 min-w-30.5 overflow-x-hidden overflow-y-auto rounded-[14px] border border-(--ui-dock) bg-(--ui-dock) p-[3px] text-white shadow-float inset-ring inset-ring-(--ui-menu-line)";
export const MENU_ITEM =
  "flex cursor-default items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium whitespace-nowrap outline-hidden select-none data-disabled:pointer-events-none data-disabled:opacity-40 data-highlighted:bg-(--ui-dock-raised) [&_svg]:size-4.5";

/** 从贴着触发器的那条边长出来，起点 96% 大小 */
const POP = { initial: { opacity: 0, scale: 0.96 }, animate: { opacity: 1, scale: 1 }, transition: MOTION.pop } as const;
const POP_EXIT = { opacity: 0, scale: 0.96, transition: MOTION.popExit };

const MenuOpen = createContext(false);

export function Menu({ onOpenChange, ...props }: Omit<React.ComponentProps<typeof MenuPrimitive.Root>, "open" | "defaultOpen">) {
  const [open, setOpen] = useState(false);
  return (
    <MenuOpen value={open}>
      <MenuPrimitive.Root
        open={open}
        onOpenChange={(v) => {
          setOpen(v);
          onOpenChange?.(v);
        }}
        {...props}
      />
    </MenuOpen>
  );
}

export const MenuTrigger = MenuPrimitive.Trigger;

export function MenuContent(props: React.ComponentProps<typeof MenuPrimitive.Content>) {
  const open = use(MenuOpen);
  return <AnimatePresence>{open && <MenuPanel {...props} />}</AnimatePresence>;
}

/** 随每次打开挂载：指针打开的有弹出收起，键盘打开的直接出现 */
function MenuPanel({ align = "start", sideOffset = 4, className, children, ...props }: React.ComponentProps<typeof MenuPrimitive.Content>) {
  const pointer = useOpenedByPointer();
  return (
    <MenuPrimitive.Portal forceMount>
      <MenuPrimitive.Content asChild forceMount align={align} sideOffset={sideOffset} collisionPadding={8} {...props}>
        <m.div
          {...POP}
          initial={pointer && POP.initial}
          exit={pointer ? POP_EXIT : undefined}
          style={{ transformOrigin: "var(--radix-dropdown-menu-content-transform-origin)" }}
          className={cn(MENU_PANEL, "max-h-(--radix-dropdown-menu-content-available-height)", className)}
        >
          {children}
        </m.div>
      </MenuPrimitive.Content>
    </MenuPrimitive.Portal>
  );
}

export function MenuItem({ icon, className, children, ...props }: { icon?: MsName } & React.ComponentProps<typeof MenuPrimitive.Item>) {
  return (
    <MenuPrimitive.Item className={cn(MENU_ITEM, className)} {...props}>
      {icon && <Ms name={icon} />}
      {children}
    </MenuPrimitive.Item>
  );
}

/** 下拉选择的面板：放在 Select 里，代替 SelectContent。Radix 的下拉选择关闭即卸载，只有弹出，没有收起 */
export function SelectMenu({ className, children, ...props }: React.ComponentProps<typeof SelectPrimitive.Content>) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content asChild position="popper" align="start" sideOffset={4} collisionPadding={8} {...props}>
        <m.div {...POP} style={{ transformOrigin: "var(--radix-select-content-transform-origin)" }} className={cn(MENU_PANEL, "max-h-(--radix-select-content-available-height)", className)}>
          <SelectPrimitive.Viewport>{children}</SelectPrimitive.Viewport>
        </m.div>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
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
