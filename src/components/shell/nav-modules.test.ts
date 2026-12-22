import { describe, expect, it } from "vitest";
import type { NavSummary } from "@/contracts/nav";
import { permissionsFor, type Role } from "@/lib/permissions";
import { activeGroupKey, moduleOf, navModules, wbGroupHref, type NavModule, type NavModuleId } from "./nav-modules";

const modulesFor = (role: Role, isOwner: boolean, summary?: NavSummary) => navModules({ permissions: permissionsFor(role, isOwner), role, summary });
const ids = (mods: NavModule[]) => mods.map((m) => m.id);
const pick = (mods: NavModule[], id: NavModuleId): NavModule => {
  const m = mods.find((x) => x.id === id);
  if (!m) throw new Error(`没有模块 ${id}`);
  return m;
};

const SUMMARY: NavSummary = {
  counts: { queue: 3, ai: 2, mine: 1, team: 0, done: 9 },
  ticketsBadge: 4,
  knowledgeBadge: 0,
  shopsAttention: 1,
  qualityTodo: 6,
  unreadNotifications: 0,
};

describe("navModules：按角色权限给出底栏模块", () => {
  it("员工有今日看板、工作台、工单、订单与开票、知识库、质检", () => {
    expect(ids(modulesFor("agent", false))).toEqual(["today", "wb", "tickets", "orders", "knowledge", "quality"]);
  });
  it("组长多数据页与买家之声，没有接待设置和管理", () => {
    const mods = modulesFor("lead", false);
    expect(ids(mods)).toEqual(["today", "wb", "tickets", "orders", "dashboard", "knowledge", "quality", "voc"]);
    const dashboard = pick(mods, "dashboard");
    expect(dashboard.label).toBe("数据");
    expect(dashboard.href).toBe("/dashboard");
  });
  it("管理员（所有者）再加接待设置和管理，分组按固定顺序", () => {
    const mods = modulesFor("admin", true);
    expect(ids(mods)).toEqual(["today", "wb", "tickets", "orders", "dashboard", "knowledge", "quality", "voc", "reception", "admin"]);
    const admin = pick(mods, "admin");
    expect(admin.label).toBe("管理");
    expect(admin.href).toBe("/shops");
    expect(admin.groups.map((g) => g.key)).toEqual(["shops", "team", "billing", "settings"]);
    expect(pick(mods, "reception").groups.map((g) => g.key)).toEqual(["modes", "hours", "prompts", "tickets"]);
  });
  it("质检入口给管理员和组长挂待复核数，员工不挂", () => {
    expect(pick(modulesFor("admin", true, SUMMARY), "quality").badge).toBe(6);
    expect(pick(modulesFor("lead", false, SUMMARY), "quality").badge).toBe(6);
    expect(pick(modulesFor("agent", false, SUMMARY), "quality").badge).toBeUndefined();
  });
  it("工作台分组依次是待认领、AI 草稿、我处理中、他人处理中、已结束", () => {
    const wb = pick(modulesFor("agent", false), "wb");
    expect(wb.groups.map((g) => [g.key, g.label, g.href])).toEqual([
      ["queue", "待认领", "/wb?view=queue"],
      ["ai", "AI 草稿", "/wb?view=ai"],
      ["mine", "我处理中", "/wb?view=mine"],
      ["team", "他人处理中", "/wb?view=team"],
      ["done", "已结束", "/wb?view=done"],
    ]);
  });
});

describe("navModules：计数", () => {
  it("工作台角标是待认领加 AI 草稿，各分组带自己的数", () => {
    const wb = pick(modulesFor("admin", true, SUMMARY), "wb");
    expect(wb.badge).toBe(5);
    expect(wb.groups.map((g) => [g.key, g.count])).toEqual([
      ["queue", 3],
      ["ai", 2],
      ["mine", 1],
      ["team", 0],
      ["done", 9],
    ]);
  });
  it("工单角标取 ticketsBadge，管理角标与店铺分组取待处理店铺数", () => {
    const mods = modulesFor("admin", true, SUMMARY);
    expect(pick(mods, "tickets").badge).toBe(4);
    const admin = pick(mods, "admin");
    expect(admin.badge).toBe(1);
    expect(admin.groups.find((g) => g.key === "shops")?.count).toBe(1);
    expect(admin.groups.filter((g) => g.key !== "shops").map((g) => g.count)).toEqual([undefined, undefined, undefined]);
  });
  it("没有汇总数据时工作台角标为 0、分组不带数", () => {
    const wb = pick(modulesFor("agent", false), "wb");
    expect(wb.badge).toBe(0);
    expect(wb.groups.every((g) => g.count === undefined)).toBe(true);
  });
});

describe("moduleOf：地址归到哪个模块", () => {
  it.each([
    ["/wb", "wb"],
    ["/wb/abc", "wb"],
    ["/tickets/123", "tickets"],
    ["/tickets/board", "tickets"],
    ["/orders/invoices", "orders"],
    ["/dashboard", "dashboard"],
    ["/knowledge", "knowledge"],
    ["/reception/knowledge", "knowledge"],
    ["/reception", "reception"],
    ["/reception/hours", "reception"],
    ["/quality", "quality"],
    ["/voc", "voc"],
    ["/settings/notify", "admin"],
    ["/shops/connect/tiktok", "admin"],
    ["/team", "admin"],
    ["/billing/plans", "admin"],
    ["/today", "today"],
  ] as const)("%s → %s", (pathname, id) => {
    expect(moduleOf(pathname)).toBe(id);
  });
  it("只按路径段匹配前缀，/wbx 不算工作台", () => {
    expect(moduleOf("/wbx")).toBeNull();
  });
  it("搜索页、账号页不属于任何模块", () => {
    expect(moduleOf("/search")).toBeNull();
    expect(moduleOf("/account/security")).toBeNull();
  });
});

describe("activeGroupKey：当前分组", () => {
  const mods = modulesFor("admin", true);
  it("工作台按 view 取分组，缺省待认领，不在工作台时没有当前分组", () => {
    const wb = pick(mods, "wb");
    expect(activeGroupKey(wb, "/wb", null)).toBe("queue");
    expect(activeGroupKey(wb, "/wb", "mine")).toBe("mine");
    expect(activeGroupKey(wb, "/tickets", null)).toBeNull();
  });
  it("接待设置按最长地址匹配", () => {
    const reception = pick(mods, "reception");
    expect(activeGroupKey(reception, "/reception", null)).toBe("modes");
    expect(activeGroupKey(reception, "/reception/hours", null)).toBe("hours");
  });
  it("工单详情归列表，工单看板归看板", () => {
    const tickets = pick(mods, "tickets");
    expect(activeGroupKey(tickets, "/tickets/123", null)).toBe("list");
    expect(activeGroupKey(tickets, "/tickets/board", null)).toBe("board");
  });
  it("管理的子页归到所在分组", () => {
    const admin = pick(mods, "admin");
    expect(activeGroupKey(admin, "/settings/audit", null)).toBe("settings");
    expect(activeGroupKey(admin, "/shops/connect/shopee", null)).toBe("shops");
  });
  it("没有分组的模块没有当前分组", () => {
    expect(activeGroupKey(pick(mods, "knowledge"), "/knowledge", null)).toBeNull();
  });
});

describe("wbGroupHref：工作台换分组的链接", () => {
  it("保留平台与店铺筛选，丢掉打开着的对话框与面板", () => {
    const current = new URLSearchParams("platform=tiktok&shop=s1&dialog=transfer&panel=buyer");
    expect(wbGroupHref("ai", current)).toBe("/wb?view=ai&platform=tiktok&shop=s1");
  });
  it("没有当前查询参数时只带 view", () => {
    expect(wbGroupHref("mine", null)).toBe("/wb?view=mine");
  });
});
