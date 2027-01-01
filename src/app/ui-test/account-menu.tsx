"use client";

import { PersonAvatar } from "@/components/ds/display";
import { ENTRY_MENU, ENTRY_SUBMENU, Menu, MenuContent, MenuItem, MenuSeparator, MenuSub, MenuSubContent, MenuSubTrigger, MenuTrigger } from "@/components/ds/menu";
import { ACCOUNT_MENU, RECEPTION_ENTRY, USAGE_ENTRY } from "./mock";
import { arrive, openReception, openUsage, reset, SCENES, setScene, setSource, useDemo } from "./store";

/** 已经做好的入口；其余的点了没反应 */
const OPEN: Record<string, () => void> = { [USAGE_ENTRY]: () => openUsage(true), [RECEPTION_ENTRY]: () => openReception("modes") };

/** 左下角头像和它的入口菜单：上面是管理入口，最下面一行是账号，右侧展开二级菜单 */
export function AccountMenu({ account }: { account: { name: string; email: string } }) {
  const { scene, source, hasShadow } = useDemo();
  return (
    <Menu>
      <MenuTrigger aria-label={`账号菜单：${account.name}`} className="focus-ring shrink-0 rounded-full [--focus-ring-color:white] [--focus-ring-offset:-2px]">
        <PersonAvatar name={account.name} round />
      </MenuTrigger>
      <MenuContent side="top" sideOffset={8} className={ENTRY_MENU}>
        {ACCOUNT_MENU.map((label) => (
          <MenuItem key={label} onSelect={OPEN[label]}>
            {label}
          </MenuItem>
        ))}
        <MenuSeparator />
        {/* 只有测试站有：切各种状态看界面 */}
        <MenuSub>
          <MenuSubTrigger>测试状态</MenuSubTrigger>
          <MenuSubContent className={ENTRY_SUBMENU}>
            {SCENES.map((s) => (
              <MenuItem key={s.value} endIcon={s.value === scene ? "check" : undefined} onSelect={() => setScene(s.value)}>
                {s.label}
              </MenuItem>
            ))}
            {hasShadow && (
              <>
                <MenuSeparator />
                <MenuItem endIcon={source === "demo" ? "check" : undefined} onSelect={() => setSource("demo")}>
                  演示数据
                </MenuItem>
                <MenuItem endIcon={source === "shadow" ? "check" : undefined} onSelect={() => setSource("shadow")}>
                  线上脱敏数据
                </MenuItem>
              </>
            )}
            <MenuSeparator />
            <MenuItem onSelect={arrive}>来一条新会话</MenuItem>
            <MenuItem onSelect={reset}>还原数据</MenuItem>
          </MenuSubContent>
        </MenuSub>
        <MenuSeparator />
        <MenuSub>
          <MenuSubTrigger textValue={account.name} className="mt-0.5 h-11.5">
            <PersonAvatar name={account.name} className="size-7.5 rounded-md" />
            <span className="grid min-w-0">
              <span className="truncate leading-3.5">{account.name}</span>
              <span className="truncate text-xs leading-3.5 font-normal text-(--ui-on-menu-muted)">{account.email}</span>
            </span>
          </MenuSubTrigger>
          <MenuSubContent className={ENTRY_SUBMENU}>
            <MenuItem>修改密码</MenuItem>
            <MenuItem>账户安全</MenuItem>
            <MenuSeparator />
            <MenuItem danger endIcon="logout">
              退出
            </MenuItem>
          </MenuSubContent>
        </MenuSub>
      </MenuContent>
    </Menu>
  );
}
