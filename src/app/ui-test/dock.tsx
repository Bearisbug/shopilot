"use client";

/* eslint-disable @next/next/no-img-element -- 标志是本地 SVG 资产，原样显示 */
import { useState } from "react";
import { PersonAvatar } from "@/components/ds/display";
import { initialNav, NavBar, NavTabs } from "@/components/ds/nav-bar";
import { NAV_TABS } from "./mock";

/** 底栏：账号、工作台、工单、看板；测试站里只做切换，不跳页 */
export function Dock({ account }: { account: string }) {
  const [nav, setNav] = useState(() => initialNav(NAV_TABS));
  return (
    <NavBar aria-label="主导航">
      <PersonAvatar name={account} round />
      <NavTabs tabs={NAV_TABS} value={nav} onValueChange={setNav} />
      <img src="/brand/wordmark-reverse.svg" alt="Shopilot" width={272} height={64} className="ml-auto h-4 w-auto shrink-0" />
    </NavBar>
  );
}
