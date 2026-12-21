"use client";

import { useQuery } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useMemo, useState, ViewTransition } from "react";
import { createPortal } from "react-dom";
import type { NavSummary } from "@/contracts/nav";
import { Assistant } from "@/components/assistant/assistant";
import { GuideChecklist } from "@/components/guide/guide";
import { useMe } from "@/hooks/use-me";
import { useWorkspaceTheme } from "@/hooks/use-workspace-theme";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { BottomBar, MobileGroups } from "./bottom-bar";
import { GlobalDialogs } from "./global-dialogs";
import { moduleOf, navModules } from "./nav-modules";
import { ModuleSwitch, routeMotion, type RouteMotion } from "./route-motion";

const ActionSlot = createContext<HTMLDivElement | null>(null);

const RegisterActions = createContext<React.RefCallback<HTMLDivElement> | null>(null);

/** 保存、邀请等主操作跟随页头，不再单独占一行。 */
export function PageActionSlot() {
  const register = useContext(RegisterActions);
  return <div ref={register} className="flex flex-wrap items-center gap-2 empty:hidden" />;
}

export function PageActions({ children }: { children: React.ReactNode }) {
  const slot = useContext(ActionSlot);
  return slot ? createPortal(children, slot) : null;
}

export function useNavSummary() {
  return useQuery({
    queryKey: ["nav-summary"],
    queryFn: () => api.get<NavSummary>("/api/v1/nav-summary"),
    refetchInterval: () => (typeof document !== "undefined" && document.visibilityState === "hidden" ? false : 10_000),
  });
}

/** 各页的标签页标题（WCAG 2.4.2）：(app) 下的页面是客户端组件，导出不了 metadata，由外壳按路由设置，格式同根布局的 title.template */
const PAGE_TITLES: [prefix: string, title: string][] = [
  ["/today", "今日看板"],
  ["/wb", "工作台"],
  ["/tickets", "工单"],
  ["/orders", "订单与开票"],
  ["/dashboard", "看板"],
  ["/knowledge", "知识库"],
  ["/quality", "质检"],
  ["/voc", "买家之声"],
  ["/reception", "接待设置"],
  ["/shops", "店铺与连接"],
  ["/team", "团队与权限"],
  ["/billing", "用量与套餐"],
  ["/settings", "商户设置"],
  ["/search", "搜索"],
  ["/account", "账号安全"],
];

// 定高外壳（RESP-009）：外壳 100dvh 不滚，主区自己滚动，底栏常驻在下。
// 工作台三栏铺满主区。所有页面都从底栏搜索。
export function AppShell({ children }: { children: React.ReactNode }) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  useWorkspaceTheme();
  const me = useMe();
  const summary = useNavSummary();
  const pathname = usePathname();
  const router = useRouter();
  const pendingDeletion = me.data?.active.merchantStatus === "pending_deletion";
  // 11.10：待删除期间只能访问商户设置与本人账号页
  useEffect(() => {
    if (pendingDeletion && !pathname.startsWith("/settings") && !pathname.startsWith("/account")) router.replace("/settings");
  }, [pendingDeletion, pathname, router]);

  const pageTitle = PAGE_TITLES.find(([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`))?.[1];
  useEffect(() => {
    if (!pageTitle) return;
    const want = `${pageTitle} · Shopilot`;
    const apply = () => {
      if (document.title !== want) document.title = want;
    };
    apply();
    // 根布局的 metadata 是流式下发的，会晚于这里把标题写回「Shopilot」，盯住 head 再改回来
    const mo = new MutationObserver(apply);
    mo.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => mo.disconnect();
  }, [pageTitle]);

  // me 取到之前不知道角色：传 undefined 让底栏先出骨架，不先渲染员工级入口再补项
  const permissions = me.isError ? [] : me.data?.active.permissions;
  const inWb = pathname === "/wb" || pathname.startsWith("/wb/");
  const moduleId = moduleOf(pathname);
  // 换页过渡（motion.css 的 vt-*）：渲染到新地址时按新旧地址定一次方向，这次过渡一开始（onUpdate）就清回 none，
  // 页面里其他由 transition 触发的更新（筛选、刷新、骨架接替）不会让整个主区再播一遍
  const active = me.data?.active;
  const groupHrefs = useMemo(() => (active ? navModules({ permissions: active.permissions, role: active.role }).flatMap((m) => m.groups.map((g) => g.href)) : []), [active]);
  const [route, setRoute] = useState<{ path: string; motion: RouteMotion; moduleSwitch: boolean }>({ path: pathname, motion: "none", moduleSwitch: false });
  if (route.path !== pathname) {
    setRoute({ path: pathname, motion: routeMotion(route.path, pathname, groupHrefs), moduleSwitch: moduleOf(route.path) !== moduleId });
  }
  const settled = () => setRoute((r) => (r.motion === "none" && !r.moduleSwitch ? r : { ...r, motion: "none", moduleSwitch: false }));

  return (
    <RegisterActions.Provider value={setSlot}>
      <ActionSlot.Provider value={slot}>
        <a
          href="#content"
          onClick={(e) => {
            e.preventDefault();
            document.getElementById("content")?.focus();
          }}
          className="focus-ring sr-only rounded-md bg-card text-sm font-medium text-(--semantic-color-text-link) focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2"
        >
          跳到主内容
        </a>
        <div data-shopilot-app data-workbench={inWb || undefined} className="relative flex h-dvh flex-col overflow-hidden bg-background">
          <MobileGroups me={me.data} permissions={permissions} summary={summary.data} />
          {/* 工作台以外的页面是文档页：内容最宽 1200px、居中，左右边距相等（--page-pad，PageScroll 用同一个值把滚动容器铺回视口宽） */}
          <div className={cn("flex min-h-0 flex-1 flex-col", !inWb && "px-(--page-pad) pt-3 [--page-pad:0.75rem] md:pt-4 md:[--page-pad:max(1.5rem,calc((100vw-1200px)/2))]")}>
            <ViewTransition update={route.motion === "none" ? "none" : `vt-${route.motion}`} default="none" onUpdate={settled}>
              <main id="content" tabIndex={-1} className="flex min-h-0 flex-1 flex-col focus-visible:outline-none">
                {children}
              </main>
            </ViewTransition>
          </div>
          <ModuleSwitch value={route.moduleSwitch}>
            <BottomBar me={me.data} permissions={permissions} summary={summary.data} />
          </ModuleSwitch>
        </div>
        <GlobalDialogs me={me.data} />
        <GuideChecklist />
        <Assistant />
      </ActionSlot.Provider>
    </RegisterActions.Provider>
  );
}
