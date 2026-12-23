// 底栏的模块与分组（FLOW-NAV、REQ-OPS-003）：只放能按权限算出的入口，不含界面。
import type { NavSummary } from "@/contracts/nav";
import { TODAY_BOARD_OPEN } from "@/lib/home";

export type NavModuleId = "today" | "wb" | "tickets" | "orders" | "dashboard" | "knowledge" | "quality" | "voc" | "reception" | "admin";

export type NavGroup = { key: string; label: string; href: string; count?: number };

export type NavModule = {
  id: NavModuleId;
  label: string;
  href: string;
  /** 模块不是当前模块时显示的待处理数 */
  badge?: number;
  /** 当前模块时在胶囊里展开；没有分组的模块只显示名称 */
  groups: NavGroup[];
};

export type NavContext = { permissions: readonly string[]; summary?: NavSummary };

export const WB_VIEWS = [
  { key: "queue", label: "待认领" },
  { key: "ai", label: "AI 草稿" },
  { key: "mine", label: "我处理中" },
  { key: "team", label: "他人处理中" },
  { key: "done", label: "已结束" },
] as const;

/** 底栏分组与工作台共用同一份列表数据，平台和店铺范围均须匹配。 */
export function conversationListKey(view: string, platform: string, shop: string) {
  return ["conversations", view, platform, shop] as const;
}

const ADMIN_PAGES = [
  { key: "shops", label: "店铺与连接", href: "/shops", perm: "shops.view" },
  { key: "team", label: "团队与权限", href: "/team", perm: "team.manage" },
  { key: "billing", label: "用量与套餐", href: "/billing", perm: "billing.view" },
  { key: "settings", label: "商户设置", href: "/settings", perm: "settings.manage" },
] as const;

const under = (pathname: string, prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);

/** 成员能看到的模块，按底栏从左到右的顺序 */
export function navModules({ permissions, summary }: NavContext): NavModule[] {
  const can = (p: string) => permissions.includes(p);
  const out: NavModule[] = [];
  if (TODAY_BOARD_OPEN && can("today.view")) out.push({ id: "today", label: "今日看板", href: "/today", groups: [] });
  out.push({
    id: "wb",
    label: "工作台",
    href: "/wb",
    badge: (summary?.counts.queue ?? 0) + (summary?.counts.ai ?? 0),
    groups: WB_VIEWS.map((v) => ({ key: v.key, label: v.label, href: `/wb?view=${v.key}`, count: summary?.counts[v.key] })),
  });
  out.push({
    id: "tickets",
    label: "工单",
    href: "/tickets",
    badge: summary?.ticketsBadge,
    groups: [
      { key: "list", label: "列表", href: "/tickets" },
      { key: "board", label: "看板", href: "/tickets/board" },
    ],
  });
  if (can("orders.view"))
    out.push({
      id: "orders",
      label: "订单与开票",
      href: "/orders",
      groups: [
        { key: "orders", label: "订单", href: "/orders" },
        { key: "invoices", label: "发票记录", href: "/orders/invoices" },
      ],
    });
  if (can("dashboard.view")) out.push({ id: "dashboard", label: "看板", href: "/dashboard", groups: [] });
  out.push({ id: "knowledge", label: "知识库", href: "/knowledge", badge: summary?.knowledgeBadge, groups: [] });
  if (can("data.own")) out.push({ id: "quality", label: "质检", href: "/quality", badge: can("dashboard.view") ? summary?.qualityTodo : undefined, groups: [] });
  if (can("dashboard.view")) out.push({ id: "voc", label: "买家之声", href: "/voc", groups: [], badge: summary?.vocSpikes });
  if (can("reception.view"))
    out.push({
      id: "reception",
      label: "接待设置",
      href: "/reception",
      groups: [
        { key: "modes", label: "店铺模式", href: "/reception" },
        ...(can("reception.manage")
          ? [
              { key: "hours", label: "工作时间与转人工", href: "/reception/hours" },
              { key: "prompts", label: "语气与提示词", href: "/reception/prompts" },
              { key: "tickets", label: "工单类型与时限", href: "/reception/tickets" },
            ]
          : []),
      ],
    });
  const admin = ADMIN_PAGES.filter((p) => can(p.perm));
  if (admin.length > 0)
    out.push({
      id: "admin",
      label: "管理",
      href: admin[0].href,
      badge: can("shops.view") ? summary?.shopsAttention : undefined,
      groups: admin.map(({ key, label, href }) => ({ key, label, href, count: key === "shops" ? summary?.shopsAttention : undefined })),
    });
  return out;
}

/** 成员从导航能进入的工作区地址：各模块的落地页；「管理」把几个页面合成一个入口，逐页列出 */
export function workspaceHrefs(mods: readonly NavModule[]): string[] {
  return [...new Set(mods.flatMap((m) => (m.id === "admin" ? m.groups.map((g) => g.href) : [m.href])))];
}

/** 地址属于哪个模块；搜索页、账号页不属于任何模块 */
export function moduleOf(pathname: string): NavModuleId | null {
  if (under(pathname, "/today")) return "today";
  if (under(pathname, "/wb")) return "wb";
  if (under(pathname, "/tickets")) return "tickets";
  if (under(pathname, "/orders")) return "orders";
  if (under(pathname, "/dashboard")) return "dashboard";
  if (under(pathname, "/knowledge") || under(pathname, "/reception/knowledge")) return "knowledge";
  if (under(pathname, "/quality")) return "quality";
  if (under(pathname, "/voc")) return "voc";
  if (under(pathname, "/reception")) return "reception";
  if (ADMIN_PAGES.some((p) => under(pathname, p.href))) return "admin";
  return null;
}

/**
 * 当前分组：工作台按 ?view=（缺省待认领）；其余按地址取最长的匹配，
 * 子页（工单详情、商户设置的子页）归到它所在的分组。
 */
export function activeGroupKey(mod: NavModule, pathname: string, view: string | null): string | null {
  if (mod.id === "wb") return under(pathname, "/wb") ? (view ?? "queue") : null;
  let best: NavGroup | null = null;
  for (const g of mod.groups) if (under(pathname, g.href) && (!best || g.href.length > best.href.length)) best = g;
  return best?.key ?? null;
}

/** 工作台分组链接：在工作台里换分组时保留平台与店铺筛选，打开着的会话关掉回到列表 */
export function wbGroupHref(view: string, current: Pick<URLSearchParams, "get"> | null): string {
  const next = new URLSearchParams({ view });
  for (const k of ["platform", "shop"]) {
    const v = current?.get(k);
    if (v) next.set(k, v);
  }
  return `/wb?${next.toString()}`;
}
