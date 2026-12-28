// 权限的唯一出处：十个模块各有几档，角色给默认档位，成员可以单独调整；管理员固定全部权限。
// 服务端鉴权、前端显隐、团队页的权限表和成员编辑页都读这里。店铺范围对所有模块生效，不在这里（ctx.shopIds）。
export type Role = "admin" | "lead" | "agent";
export const ROLE_LABEL: Record<Role, string> = { admin: "管理员", lead: "组长", agent: "员工" };

export type Permission =
  | "wb.handle"
  | "wb.transfer"
  | "wb.team"
  | "wb.allShops"
  | "orders.view"
  | "orders.use"
  | "tickets.own"
  | "tickets.manage"
  | "today.view"
  | "today.team"
  | "assessment.manage"
  | "data.own"
  | "dashboard.view"
  | "voc.manage"
  | "reception.view"
  | "reception.modes"
  | "reception.manage"
  | "knowledge.manage"
  | "knowledge.shared"
  | "products.view"
  | "products.manage"
  | "shops.view"
  | "shops.manage"
  | "team.manage"
  | "billing.view"
  | "billing.manage"
  | "billing.owner"
  | "settings.manage"
  | "settings.owner";

export const MODULE_IDS = ["wb", "orders", "tickets", "today", "data", "reception", "kb", "products", "shops", "usage"] as const;
export type ModuleId = (typeof MODULE_IDS)[number];
/** 每个模块的档位，从 1 起；高一档包含低一档的全部操作 */
export type Levels = Record<ModuleId, number>;
/** adds：升到这一档多出来的操作，降下去就是收走的操作；perms：这一档新增的权限点 */
type Level = { name: string; desc: string; adds: string[]; perms: Permission[] };
export type ModuleSpec = { id: ModuleId; name: string; note?: string; lead: number; agent: number; levels: Level[] };

const NONE: Level = { name: "不能看", desc: "导航里没有这个入口", adds: [], perms: [] };

export const MODULES: ModuleSpec[] = [
  {
    id: "wb",
    name: "工作台",
    lead: 2,
    agent: 1,
    levels: [
      { name: "只处理自己的会话", desc: "认领、回复负责店铺的会话，转交自己手上的", adds: [], perms: ["wb.handle", "wb.transfer"] },
      { name: "看全部并改派", desc: "还能看同事正在处理的会话，改派给别人", adds: ["看负责店铺里同事处理中的会话", "改派会话"], perms: ["wb.team"] },
    ],
  },
  {
    id: "orders",
    name: "订单与开票",
    lead: 2,
    agent: 2,
    levels: [
      { name: "只能查", desc: "查负责店铺的订单和物流，不能改", adds: [], perms: ["orders.view"] },
      { name: "能处理", desc: "还能取消订单、处理退货、开票", adds: ["取消订单", "处理退货", "开票"], perms: ["orders.use"] },
    ],
  },
  {
    id: "tickets",
    name: "工单",
    lead: 2,
    agent: 1,
    levels: [
      { name: "只看自己的", desc: "建工单，处理指派给自己的", adds: [], perms: ["tickets.own"] },
      { name: "管全部工单", desc: "看负责店铺全部工单，能改派、作废、改时限", adds: ["看负责店铺全部工单", "改派、作废、改时限"], perms: ["tickets.manage"] },
    ],
  },
  {
    id: "today",
    name: "看板",
    note: "数据看板的「看板」页签",
    lead: 2,
    agent: 1,
    levels: [
      { name: "只看本人", desc: "只看自己的会话、草稿和工单数据", adds: [], perms: ["today.view"] },
      { name: "看负责店铺", desc: "看负责店铺的整体数据，能改 12 小时回复率的考核目标", adds: ["看负责店铺的今日数据", "改 12 小时回复率的考核目标"], perms: ["today.team", "assessment.manage"] },
    ],
  },
  {
    id: "data",
    name: "数据",
    note: "数据看板的「数据」页签、质检、买家之声",
    lead: 3,
    agent: 2,
    levels: [
      { ...NONE, desc: "没有「数据」页签、质检、买家之声" },
      { name: "只看本人", desc: "看自己的质检结果，能提异议", adds: ["看自己的质检结果"], perms: ["data.own"] },
      { name: "看负责店铺", desc: "看负责店铺的数据、质检、买家之声", adds: ["看负责店铺的数据、质检、买家之声"], perms: ["dashboard.view"] },
    ],
  },
  {
    id: "reception",
    name: "接待设置",
    lead: 1,
    agent: 1,
    levels: [
      NONE,
      { name: "只能看", desc: "看负责店铺的接待模式，不能改", adds: ["看负责店铺的接待模式"], perms: ["reception.view"] },
      { name: "能改接待模式", desc: "能改负责店铺的接待模式。提示词和工作时间仍归管理员", adds: ["改负责店铺的接待模式"], perms: ["reception.modes"] },
    ],
  },
  {
    id: "kb",
    name: "知识库",
    lead: 2,
    agent: 1,
    levels: [
      { name: "只能提建议", desc: "提交补充和外语版，有权限的人通过才生效", adds: [], perms: [] },
      {
        name: "管本国内容",
        desc: "直接改只给本国用的内容、补本国语言；共用内容另存一份或提交",
        adds: ["进检查页和待审核", "改、下架只给本国用的内容", "补本国语言，审同事提交的本国语言版", "把共用内容另存一份只给本国用"],
        perms: ["knowledge.manage"],
      },
      {
        name: "能改共用内容",
        desc: "改、合并、下架全部站点共用的内容，审别人提交的修改",
        adds: ["改、合并、下架全部站点共用的内容", "通过或退回别人对共用内容的修改"],
        perms: ["knowledge.shared"],
      },
    ],
  },
  {
    id: "products",
    name: "产品清单",
    lead: 2,
    agent: 2,
    levels: [
      { ...NONE, desc: "知识库里没有「产品」页签" },
      { name: "只能看", desc: "查产品名称、编码和套装", adds: ["查看产品清单"], perms: ["products.view"] },
      { name: "能改", desc: "还能导入、修改、删除产品。清单全商户共用", adds: ["导入、修改、删除产品"], perms: ["products.manage"] },
    ],
  },
  {
    id: "shops",
    name: "店铺与连接",
    lead: 1,
    agent: 1,
    levels: [NONE, { name: "看状态并续期", desc: "看负责店铺的连接状态，给授权续期", adds: ["看负责店铺的连接状态", "给店铺授权续期"], perms: ["shops.view"] }],
  },
  {
    id: "usage",
    name: "用量与套餐",
    lead: 1,
    agent: 1,
    levels: [NONE, { name: "能看用量", desc: "看用量，不能改套餐和付款方式", adds: ["看用量"], perms: ["billing.view"] }],
  },
];

/** 不下放的权限点：只有管理员有，不能分给组长和员工 */
const ADMIN_PERMS: Permission[] = ["wb.allShops", "voc.manage", "reception.manage", "shops.manage", "team.manage", "billing.manage", "settings.manage"];
const OWNER_PERMS: Permission[] = ["billing.owner", "settings.owner"];

export const ADMIN_ONLY = ["分配权限", "邀请和停用成员", "接入或断开店铺", "应用密钥", "全商户的提示词与工作时间", "工单类型与时限", "考核目标（12 小时回复率除外）", "用量预警和加购出稿包", "商户设置"];
export const OWNER_ONLY = ["改套餐和付款方式", "转让所有权", "删除商户"];

/** 成员身上和角色默认不同的档位。role 是调整时的角色：角色变了，这份调整就不再生效 */
export type LevelOverrides = { role: Role; levels: Partial<Levels> };

/** 角色的默认档位。legacyLead：按档位分权限之前就是组长的人，知识库默认是「能改共用内容」 */
export function defaultLevels(role: Role, legacyLead = false): Levels {
  return Object.fromEntries(MODULES.map((m) => [m.id, role === "admin" ? m.levels.length : role === "lead" && legacyLead && m.id === "kb" ? 3 : m[role]])) as Levels;
}

/** 实际档位 = 角色默认 + 个人调整；管理员固定最高档 */
export function levelsOf(role: Role, overrides?: LevelOverrides | null): Levels {
  const base = defaultLevels(role);
  if (role === "admin" || overrides?.role !== role) return base;
  for (const m of MODULES) {
    const v = overrides.levels[m.id];
    if (v !== undefined && Number.isInteger(v) && v >= 1 && v <= m.levels.length) base[m.id] = v;
  }
  return base;
}

/** 把选好的档位存成「和角色默认不同」的部分；全部相同时不存 */
export function overridesOf(role: Role, levels: Levels): LevelOverrides | null {
  const base = defaultLevels(role);
  const diff = Object.fromEntries(MODULES.filter((m) => role !== "admin" && levels[m.id] !== base[m.id]).map((m) => [m.id, levels[m.id]]));
  return Object.keys(diff).length ? { role, levels: diff } : null;
}

/** 和默认不同的模块，界面标「不同」用 */
export function adjustedModules(role: Role, levels: Levels, legacyLead = false): ModuleSpec[] {
  const base = defaultLevels(role, legacyLead);
  return MODULES.filter((m) => levels[m.id] !== base[m.id]);
}

export function permissionsFor(role: Role, isOwner: boolean, overrides?: LevelOverrides | null): Permission[] {
  const levels = levelsOf(role, overrides);
  return [...MODULES.flatMap((m) => m.levels.slice(0, levels[m.id]).flatMap((l) => l.perms)), ...(role === "admin" ? ADMIN_PERMS : []), ...(role === "admin" && isOwner ? OWNER_PERMS : [])];
}

export function can(role: Role, isOwner: boolean, perm: Permission, overrides?: LevelOverrides | null): boolean {
  return permissionsFor(role, isOwner, overrides).includes(perm);
}

/** 能不能单独分给组长、员工；不能的只有管理员（或所有者）有 */
export const grantable = (perm: Permission): boolean => MODULES.some((m) => m.levels.some((l) => l.perms.includes(perm)));

/** 默认就有这项权限的角色 */
export function rolesWith(perm: Permission): Role[] {
  return (["admin", "lead", "agent"] as Role[]).filter((role) => can(role, role === "admin", perm));
}
