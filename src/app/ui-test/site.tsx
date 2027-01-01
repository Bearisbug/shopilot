"use client";

import { Activity, useEffect, useRef, useState } from "react";
import { BootScreen } from "@/components/ds/boot-screen";
import type { BrandMark } from "@/components/ds/icons";
import type { ModuleName } from "@/components/ds/nav-bar";
import { ThemeScript } from "@/components/ds/theme-script";
import { Toaster } from "@/components/ds/toast";
import { followDsConfig } from "@/lib/ds-config";
import { useFollowTheme } from "@/lib/ds-theme";
import { followGlassTuning } from "@/lib/glass/defaults";
import { DashboardPage } from "./dashboard";
import { Dock } from "./dock";
import type { Platform } from "./mock";
import type { Conv } from "./demo-data";
import { followRoute, navigate, readScene, readSource, searchTickets, useDemo } from "./store";
import { ReceptionModal } from "./reception-modal";
import { TicketsPage } from "./tickets";
import { UsageModal } from "./usage-modal";
import { UiTestWorkbench } from "./workbench";

/** 测试站外框：上面是当前模块的页面，下面是底栏。在哪个模块、哪个页签、开着哪个窗口都记在地址的 # 后面（见 place.ts），能直接发链接，后退也有效 */
export function UiTestSite({ brands, shadow, lines }: { brands: Record<Platform, BrandMark>; shadow: Conv[]; /** 加载页上的话，已经打乱 */ lines: readonly string[] }) {
  const { placed, tab, group, groups } = useDemo();
  const [booted, setBooted] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  // 换过一次模块，入场就播完了：之后切换只快速淡入（theme.css 的 data-entered）
  const ready = useRef(false);
  useEffect(() => {
    if (ready.current && root.current) root.current.dataset.entered = "";
  }, [tab]);
  // 设计系统页调了什么，这里跟着变
  useEffect(followDsConfig, []);
  useEffect(followGlassTuning, []);
  useEffect(readScene, []);
  // 先换好数据，再按地址打开；打开链接时直接到那个模块，不算换过
  useEffect(() => {
    readSource(shadow);
    const stop = followRoute();
    const frame = requestAnimationFrame(() => (ready.current = true));
    return () => {
      stop();
      cancelAnimationFrame(frame);
    };
  }, [shadow]);
  useFollowTheme();
  // 页面画出来、用到的字体也到了，才揭开加载页；字体最多等 2 秒
  useEffect(() => {
    if (!placed) return;
    let live = true;
    const frame = requestAnimationFrame(async () => {
      await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 2000))]);
      if (live) setBooted(true);
    });
    return () => {
      live = false;
      cancelAnimationFrame(frame);
    };
  }, [placed]);

  const show = (value: ModuleName) => (value === tab ? "visible" : "hidden");

  return (
    <div ref={root} data-module={tab} data-boot={booted ? undefined : ""} className="ds grid h-dvh grid-rows-[minmax(0,1fr)_auto] overflow-hidden">
      <ThemeScript />
      <BootScreen done={booted} lines={lines} />
      {placed && (
        <>
          {/* Activity 藏起来的页面保留状态：切走再回来，输入、滚动和分栏宽度都在 */}
          <div className="grid min-h-0 grid-rows-1">
            <Activity mode={show("wb")}>
              <UiTestWorkbench brands={brands} />
            </Activity>
            <Activity mode={show("tickets")}>
              <TicketsPage brands={brands} mineOnly={groups.tickets === "和我相关"} />
            </Activity>
            <Activity mode={show("dashboard")}>
              <DashboardPage
                brands={brands}
                view={groups.dashboard}
                onSearch={(q) => {
                  searchTickets(q);
                  navigate("tickets");
                }}
              />
            </Activity>
          </div>
          <UsageModal />
          <ReceptionModal />
          <Toaster />
          <Dock nav={{ tab, groups: { ...groups, wb: group } }} onNavChange={(next) => navigate(next.tab, next.groups)} />
        </>
      )}
    </div>
  );
}
