// 新手指南（DESIGN REQ-GUIDE-001、API-GUIDE-001、API-GUIDE-002）：员工、组长、管理员各有一份清单，接口按当前角色返回。
import { z } from "zod";
import type { Role } from "@/lib/permissions";

const AGENT_TASKS = ["claim", "draft", "quick_reply", "orders", "learn", "quality"] as const;
const LEAD_TASKS = ["lead_scope", "lead_assign", "lead_review", "lead_check", "lead_quality", "lead_dashboard"] as const;
const ADMIN_TASKS = ["admin_shop", "admin_team", "admin_heads", "admin_products", "admin_knowledge", "admin_mode", "admin_feishu"] as const;

const ALL_TASKS = [...AGENT_TASKS, ...LEAD_TASKS, ...ADMIN_TASKS] as const;
export type GuideTaskId = (typeof ALL_TASKS)[number];

/** 各角色的清单项，按显示顺序。项 ID 在角色之间不重复：跳过与引导记录共用一行，换角色后互不影响 */
export const GUIDE_TASKS = { agent: AGENT_TASKS, lead: LEAD_TASKS, admin: ADMIN_TASKS } as const satisfies Record<Role, readonly GuideTaskId[]>;

/** 要有负责店铺才能做的项：没有店铺时显示「等……给你分配店铺」，不可点。管理员可见全部店铺，没有这类项 */
export const GUIDE_SHOP_TASKS: readonly GuideTaskId[] = ["claim", "draft", "quick_reply", "orders", "learn", "lead_scope", "lead_assign", "lead_check", "lead_quality", "lead_dashboard"];

/** 走完「带我去」即可记下的项：只靠看的项；以及没有待处理的东西时也只靠看的项（我的质检、审核、检查、复核） */
export const GUIDE_TOUR_TASKS = ["orders", "quality", "lead_scope", "lead_review", "lead_check", "lead_quality", "lead_dashboard"] as const;

export type GuideView = "open" | "collapsed" | "closed";
/** blocked：没有负责店铺，暂时做不了，不算未完成 */
export type GuideTaskStatus = "todo" | "done" | "skipped" | "blocked";

export type GuideState = {
  /** 这份清单属于哪个角色 */
  role: Role;
  view: GuideView;
  tasks: Array<{ id: GuideTaskId; status: GuideTaskStatus }>;
  /** 全部项都完成或跳过（且没有 blocked）的时间；完成后显示祝贺卡，点「好的」关闭 */
  completedAt: string | null;
};

/** 一次只改一件事：显示状态、跳过某项、记下某项的引导已走完 */
export const guideBody = z.union([
  z.object({ view: z.enum(["open", "collapsed", "closed"]) }).strict(),
  z.object({ skip: z.enum(ALL_TASKS) }).strict(),
  z.object({ toured: z.enum(GUIDE_TOUR_TASKS) }).strict(),
]);
export type GuideBody = z.infer<typeof guideBody>;
