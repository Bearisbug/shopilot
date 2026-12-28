import { z } from "zod";
import { MODULES, type Levels, type ModuleId } from "@/lib/permissions";
import type { Cell, ScopeShop } from "@/lib/scope";
import { zEmail, zPassword, zRole } from "./common";

export const membersQuery = z.object({
  role: z.enum(["all", "admin", "lead", "agent"]).default("all"),
  status: z.enum(["all", "active", "disabled", "invited"]).default("all"),
  period: z.enum(["week", "last_week", "30d"]).default("week"),
});

const zUuids = z.array(z.string().uuid()).max(500);
const zCell = z.templateLiteral([z.string().regex(/^[A-Z]{2,8}$/), ":", z.enum(["shopee", "tiktok"])]);
/** 负责范围：勾选的格子，加单独加的店、单独去掉的店。交的是差异，保存时刚好新接的店也不会漏 */
const zScope = z.object({ cells: z.array(zCell).max(100), plus: zUuids, minus: zUuids });
export type ScopeBody = z.infer<typeof zScope>;
/** 十个模块的档位，要一次给全 */
const zLevels = z.object(Object.fromEntries(MODULES.map((m) => [m.id, z.number().int().min(1).max(m.levels.length)])) as Record<ModuleId, z.ZodNumber>);

export const inviteBody = z.object({
  emails: z.array(zEmail).min(1, "至少填一个邮箱").max(20, "一次最多邀请 20 人"),
  role: zRole,
  scope: zScope.default({ cells: [], plus: [], minus: [] }),
  levels: zLevels.optional(),
}).strict();
export type InviteBody = z.infer<typeof inviteBody>;

/** heirs：这次改动让这个人不能再当主负责人的格子，由谁接；没写到的格子空着，暂由所有者接 */
export const updateMemberBody = z
  .object({ role: zRole.optional(), scope: zScope.optional(), levels: zLevels.optional(), heirs: z.record(zCell, z.string().uuid()).optional() })
  .strict()
  .refine((b) => b.role || b.scope || b.levels, "没有要修改的内容");
export type UpdateMemberBody = z.infer<typeof updateMemberBody>;
export const marketHeadBody = z.object({ cell: zCell, membershipId: z.string().uuid().nullable() });
export type MarketHeadBody = z.infer<typeof marketHeadBody>;
export const memberOptionsQuery = z.object({ shopId: z.string().uuid().optional(), /** 只要能看买家之声的人（事项指派用） */ perm: z.enum(["dashboard.view"]).optional() });
export const acceptInviteBody = z.object({ token: z.string().min(16), name: z.string().trim().min(1).max(60).optional(), password: zPassword.optional() });
export const loginEventsQuery = z.object({
  result: z.enum(["all", "success", "failure"]).default("all"),
  range: z.enum(["7d", "30d", "this_month", "last_month"]).default("7d"),
  format: z.enum(["json", "csv"]).default("json"),
});

export type MemberRow = {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  role: "admin" | "lead" | "agent";
  isOwner: boolean;
  status: "active" | "disabled";
  /** 勾选的格子；实际负责的店看 shopIds */
  cells: Cell[];
  shopIds: string[];
  levels: Levels;
  /** 按档位分权限之前就是组长：知识库的默认是「能改共用内容」 */
  legacyLead: boolean;
  twoFactorEnabled: boolean;
  lastSeenAt: string | null;
  online: boolean;
  handled: { segments: number; transferred: number; firstReplyMedianSec: number | null };
};
export type InvitationRow = { id: string; email: string; role: "admin" | "lead" | "agent"; cells: Cell[]; shopIds: string[]; levels: Levels; status: "pending" | "expired"; expiresAt: string; invitedByName: string | null; createdAt: string };
/** 每个国家 × 平台的主负责人；ok = false 时已不符合条件，工单暂由所有者接 */
export type MarketHead = { cell: Cell; membershipId: string; ok: boolean };
export type MembersResponse = {
  members: MemberRow[];
  invitations: InvitationRow[];
  /** 全部店铺，含已断开的 */
  shops: Array<ScopeShop & { status: NonNullable<ScopeShop["status"]> }>;
  heads: MarketHead[];
  stats: { onlineCount: number; activeCount: number; disabledCount: number; firstReplyMedianSec: number | null; longestWaitingSec: number | null; periodStart: string };
  seats: { used: number; limit: number };
  recent: Array<{ id: string; summary: string; actorName: string | null; createdAt: string; action: string }>;
};
export type InviteResult = { items: Array<{ id: string; email: string; link: string; expiresAt: string }> };
export type InvitationPreview = { merchantName: string; inviterName: string | null; email: string; role: "admin" | "lead" | "agent"; shopNames: string[]; accountExists: boolean; loggedInEmail: string | null };
export type MemberOption = { membershipId: string; name: string; role: "admin" | "lead" | "agent" };
export type LoginEventRow = { id: string; email: string; name: string | null; result: "success" | "failure"; reason: string | null; ip: string | null; userAgent: string | null; createdAt: string };
