"use client";

import { PersonAvatar } from "@/components/ds/display";
import { ENTRY_MENU, ENTRY_SUBMENU, Menu, MenuContent, MenuItem, MenuSeparator, MenuSub, MenuSubContent, MenuSubTrigger, MenuTrigger } from "@/components/ds/menu";
import { ACCOUNT_MENU } from "./mock";

/** 左下角头像和它的入口菜单：上面是管理入口，最下面一行是账号，右侧展开二级菜单 */
export function AccountMenu({ account }: { account: { name: string; email: string } }) {
  return (
    <Menu>
      <MenuTrigger aria-label={`账号菜单：${account.name}`} className="focus-ring shrink-0 rounded-full [--focus-ring-color:white] [--focus-ring-offset:-2px]">
        <PersonAvatar name={account.name} round />
      </MenuTrigger>
      <MenuContent side="top" sideOffset={8} className={ENTRY_MENU}>
        {ACCOUNT_MENU.map((label) => (
          <MenuItem key={label}>{label}</MenuItem>
        ))}
        <MenuSeparator />
        <MenuSub>
          <MenuSubTrigger textValue={account.name} className="mt-0.5 h-11.5">
            <PersonAvatar name={account.name} className="size-7.5 rounded-md border border-white" />
            <span className="grid min-w-0">
              <span className="truncate leading-3.5">{account.name}</span>
              <span className="truncate text-xs leading-3.5 font-normal text-(--ui-on-dock-muted)">{account.email}</span>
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
