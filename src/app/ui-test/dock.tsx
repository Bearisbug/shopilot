"use client";

/* eslint-disable @next/next/no-img-element -- 标志是本地 SVG 资产，原样显示 */
import { NavBar, type NavState, NavTabs } from "@/components/ds/nav-bar";
import { AccountMenu } from "./account-menu";
import { ACCOUNT, NAV_TABS } from "./mock";

/** 底栏：账号、工作台、工单、看板 */
export function Dock({ nav, onNavChange }: { nav: NavState; onNavChange: (next: NavState) => void }) {
  return (
    <NavBar aria-label="主导航">
      <AccountMenu account={ACCOUNT} />
      <NavTabs tabs={NAV_TABS} value={nav} onValueChange={onNavChange} />
      <img src="/brand/wordmark-reverse.svg" alt="Shopilot" width={272} height={64} className="ml-auto h-4 w-auto shrink-0" />
    </NavBar>
  );
}
