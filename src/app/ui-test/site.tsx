"use client";

import { Activity, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { BrandMark } from "@/components/ds/icons";
import { Ms } from "@/components/ds/icons";
import { initialNav, type NavState } from "@/components/ds/nav-bar";
import { ThemeScript } from "@/components/ds/theme-script";
import { EmptyState } from "@/components/ui/empty-state-clean";
import { followDsConfig } from "@/lib/ds-config";
import { useFollowTheme } from "@/lib/ds-theme";
import { followGlassTuning } from "@/lib/glass/defaults";
import { Dock } from "./dock";
import { NAV_TABS, type Platform } from "./mock";
import type { Conv } from "./demo-data";
import { openGroup, readScene, readSource, useDemo } from "./store";
import { TicketsPage } from "./tickets";
import { UiTestWorkbench } from "./workbench";

const START = initialNav(NAV_TABS);

function onHash(cb: () => void) {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
}

/** 测试站外框：上面是当前模块的页面，下面是底栏。当前模块记在地址的 # 后面（/ui-test#tickets），能直接发链接，后退也有效 */
export function UiTestSite({ brands, shadow }: { brands: Record<Platform, BrandMark>; shadow: Conv[] }) {
  const hash = useSyncExternalStore(onHash, () => window.location.hash.slice(1), () => "");
  const tab = NAV_TABS.find((t) => t.value === hash)?.value ?? START.tab;
  const [groups, setGroups] = useState<NavState["groups"]>({ ...START.groups, tickets: "全部" });
  const { group } = useDemo();
  const root = useRef<HTMLDivElement>(null);
  // 换过一次模块，入场就播完了：之后切换只快速淡入（theme.css 的 data-entered）
  useEffect(() => onHash(() => void (root.current && (root.current.dataset.entered = ""))), []);
  // 设计系统页调了什么，这里跟着变
  useEffect(followDsConfig, []);
  useEffect(followGlassTuning, []);
  useEffect(readScene, []);
  useEffect(() => readSource(shadow), [shadow]);
  useFollowTheme();

  const onNavChange = (next: NavState) => {
    setGroups(next.groups);
    openGroup(next.groups.wb);
    if (next.tab !== tab) window.location.hash = next.tab;
  };
  const show = (value: NavState["tab"]) => (value === tab ? "visible" : "hidden");

  return (
    <div ref={root} data-module={tab} className="ds grid h-dvh grid-rows-[minmax(0,1fr)_auto] overflow-hidden">
      <ThemeScript />
      {/* Activity 藏起来的页面保留状态：切走再回来，输入、滚动和分栏宽度都在 */}
      <div className="grid min-h-0 grid-rows-1">
        <Activity mode={show("wb")}>
          <UiTestWorkbench brands={brands} />
        </Activity>
        <Activity mode={show("tickets")}>
          <TicketsPage brands={brands} mineOnly={groups.tickets === "和我相关"} />
        </Activity>
        <Activity mode={show("dashboard")}>
          <main data-enter="page" className="grid place-items-center">
            <EmptyState icon={<Ms name="insert_chart" className="size-6" />} title="看板还没有设计稿" text="设计稿到了就在这里还原。" />
          </main>
        </Activity>
      </div>
      <Dock nav={{ tab, groups: { ...groups, wb: group } }} onNavChange={onNavChange} />
    </div>
  );
}
