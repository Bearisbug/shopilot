// 新手指南（REQ-GUIDE-001、API-GUIDE-001、API-GUIDE-002）：按当前角色给对应的清单，各项按真实数据判定是否完成，
// 显示状态、跳过的项、走完引导的项存在 member_guide；显示状态与完成时间每个角色一份。
import { and, eq, gte, inArray, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { GUIDE_SHOP_TASKS, GUIDE_TASKS, type GuideBody, type GuideState, type GuideTaskId, type GuideTaskStatus, type GuideView } from "@/contracts/guide";
import type { Permission, Role } from "@/lib/permissions";
import type { MemberContext } from "../auth/context";
import { db, schema } from "../db/client";
import { Problem } from "../http/problem";

const G = schema.memberGuide;
type Row = typeof G.$inferSelect;

/** 质检待复核只看近 4 周抽到的，与底栏「质检」的数字同一口径 */
const REVIEW_WINDOW_MS = 28 * 24 * 3600 * 1000;

const has = (table: PgTable, where: SQL | undefined) =>
  db()
    .select({ x: sql`1` })
    .from(table)
    .where(where)
    .limit(1)
    .then((r) => r.length > 0);

/** 已完成的项。toured 是走完引导的项：只靠看的直接算；有东西等着处理的，要真的处理了才算 */
type Done = Partial<Record<GuideTaskId, boolean>>;

/** 员工：认领写审计、草稿按处置人、快捷回复按插入记录、学习按提交或确认、质检按「我知道了」 */
async function agentDone(ctx: MemberContext, toured: Set<string>): Promise<Done> {
  const me = ctx.membership.id;
  const m = ctx.merchant.id;
  const S = schema.qualitySample;
  const L = schema.learningTask;
  const [claim, draft, quickReply, learned, confirmed, qualityRead, qualityUnread] = await Promise.all([
    has(schema.auditLog, and(eq(schema.auditLog.merchantId, m), eq(schema.auditLog.action, "conversation_claimed"), eq(schema.auditLog.actorMembershipId, me))),
    has(schema.draft, and(eq(schema.draft.merchantId, m), eq(schema.draft.disposedBy, me), inArray(schema.draft.status, ["sent", "edited_sent"]))),
    has(schema.quickReplyUse, and(eq(schema.quickReplyUse.merchantId, m), eq(schema.quickReplyUse.memberId, me))),
    has(L, and(eq(L.merchantId, m), or(and(eq(L.source, "member"), eq(L.submittedBy, me)), eq(L.reviewedBy, me)))),
    has(schema.experienceCard, and(eq(schema.experienceCard.merchantId, m), eq(schema.experienceCard.confirmedBy, me))),
    has(S, and(eq(S.merchantId, m), eq(S.memberId, me), isNotNull(S.readAt))),
    // 「我的质检」里还有等你点「我知道了」的结果（与 myQuality 的 unread 同一口径）
    has(S, and(eq(S.merchantId, m), eq(S.memberId, me), isNotNull(S.reviewedAt), isNull(S.readAt), or(eq(S.reviewRule, "confirmed"), eq(S.reviewFact, "incorrect")))),
  ]);
  return {
    claim,
    draft,
    quick_reply: quickReply,
    orders: toured.has("orders"),
    learn: learned || confirmed,
    // 有结果要读时必须点「我知道了」；还没有要读的，走完引导看过就算
    quality: qualityRead || (toured.has("quality") && !qualityUnread),
  };
}

/** 组长：都按本人的记录。分会话按转交或改派的审计，审核按审核人，检查按处理记录与提交，质检按复核人 */
async function leadDone(ctx: MemberContext, toured: Set<string>): Promise<Done> {
  const me = ctx.membership.id;
  const m = ctx.merchant.id;
  const S = schema.qualitySample;
  const L = schema.learningTask;
  const Q = schema.knowledgeQa;
  const C = schema.experienceCard;
  const O = schema.knowledgeOp;
  const K = schema.knowledgeChange;
  const P = schema.knowledgePair;
  const inShops = (col: typeof S.shopId | typeof L.shopId) => (ctx.shopIds === null ? undefined : inArray(col, ctx.shopIds));
  const [assigned, qaReviewed, taskReviewed, cardSeen, qaPending, taskPending, operated, submitted, pairOpen, sampleReviewed, samplePending] = await Promise.all([
    has(
      schema.auditLog,
      and(eq(schema.auditLog.merchantId, m), inArray(schema.auditLog.action, ["conversation_transferred", "conversation_reassigned"]), eq(schema.auditLog.actorMembershipId, me)),
    ),
    // 自己手写的问答也记审核人，只有资料整理出的候选才算审核
    has(Q, and(eq(Q.merchantId, m), eq(Q.source, "import"), eq(Q.reviewedBy, me))),
    has(L, and(eq(L.merchantId, m), eq(L.reviewedBy, me))),
    has(C, and(eq(C.merchantId, m), eq(C.sampleSeenBy, me))),
    has(Q, and(eq(Q.merchantId, m), eq(Q.status, "pending"))),
    has(L, and(eq(L.merchantId, m), inShops(L.shopId), eq(L.status, "pending_review"), isNull(L.assigneeId))),
    has(O, and(eq(O.merchantId, m), eq(O.memberId, me))),
    has(K, and(eq(K.merchantId, m), eq(K.submittedBy, me))),
    has(P, and(eq(P.merchantId, m), eq(P.status, "open"))),
    has(S, and(eq(S.merchantId, m), eq(S.reviewedBy, me))),
    // 自己被抽到的由别人复核，不算在等我的里面
    has(S, and(eq(S.merchantId, m), inShops(S.shopId), isNull(S.reviewedAt), gte(S.createdAt, new Date(Date.now() - REVIEW_WINDOW_MS)), or(isNull(S.memberId), ne(S.memberId, me)))),
  ]);
  return {
    lead_scope: toured.has("lead_scope"),
    lead_assign: assigned,
    lead_review: qaReviewed || taskReviewed || cardSeen || (toured.has("lead_review") && !qaPending && !taskPending),
    lead_check: operated || submitted || (toured.has("lead_check") && !pairOpen),
    lead_quality: sampleReviewed || (toured.has("lead_quality") && !samplePending),
    lead_dashboard: toured.has("lead_dashboard"),
  };
}

/** 管理员：都按商户的现状，谁做的都算，已经设好的不用重做 */
async function adminDone(ctx: MemberContext): Promise<Done> {
  const m = ctx.merchant.id;
  const M = schema.membership;
  const I = schema.invitation;
  const Q = schema.knowledgeQa;
  const D = schema.knowledgeDocument;
  const R = schema.shopReception;
  const S = schema.shop;
  const live = and(eq(S.merchantId, m), ne(S.status, "disconnected"));
  const H = schema.marketHead;
  const [shop, headless, assigned, invited, products, qa, docs, modeOn, modeSet, feishu] = await Promise.all([
    has(S, live),
    // 在用的店里，有哪家所在的国家和平台还没有主负责人
    has(S, and(live, sql`not exists (select 1 from ${H} where ${H.merchantId} = ${S.merchantId} and ${H.market} = ${S.market} and ${H.platform} = ${S.platform})`)),
    has(M, and(eq(M.merchantId, m), eq(M.status, "active"), ne(M.role, "admin"), sql`exists (select 1 from ${schema.membershipShop} where ${schema.membershipShop.membershipId} = ${M.id})`)),
    has(I, and(eq(I.merchantId, m), eq(I.status, "pending"), gte(I.expiresAt, new Date()), ne(I.role, "admin"), sql`jsonb_array_length(${I.shopIds}) > 0`)),
    has(schema.product, eq(schema.product.merchantId, m)),
    has(Q, and(eq(Q.merchantId, m), eq(Q.status, "published"))),
    has(D, and(eq(D.merchantId, m), eq(D.status, "ready"))),
    has(R, and(eq(R.merchantId, m), or(ne(R.modeInHours, "off"), ne(R.modeOffHours, "off")))),
    // 明确选过「不接待」也算设好
    has(schema.auditLog, and(eq(schema.auditLog.merchantId, m), eq(schema.auditLog.action, "reception_mode_changed"))),
    has(
      schema.feishuTarget,
      and(
        eq(schema.feishuTarget.merchantId, m),
        sql`exists (select 1 from ${schema.feishuIntegration} where ${schema.feishuIntegration.merchantId} = ${schema.feishuTarget.merchantId} and ${schema.feishuIntegration.status} = 'verified')`,
      ),
    ),
  ]);
  return {
    admin_shop: shop,
    admin_team: assigned || invited,
    admin_heads: shop && !headless,
    admin_products: products,
    admin_knowledge: qa || docs,
    admin_mode: modeOn || modeSet,
    admin_feishu: feishu,
  };
}

async function load(ctx: MemberContext): Promise<Row | undefined> {
  const [row] = await db().select().from(G).where(eq(G.membershipId, ctx.membership.id));
  return row;
}

type Patch = Partial<Omit<Row, "membershipId" | "merchantId" | "createdAt" | "updatedAt">>;

async function save(ctx: MemberContext, patch: Patch) {
  const now = new Date();
  await db()
    .insert(G)
    .values({ membershipId: ctx.membership.id, merchantId: ctx.merchant.id, ...patch, updatedAt: now })
    .onConflictDoUpdate({ target: G.membershipId, set: { ...patch, updatedAt: now } });
}

/** 这几项要有对应权限才做得了；管理员把这项权限收走后，清单里不再列 */
const TASK_PERM: Partial<Record<GuideTaskId, Permission>> = {
  quality: "data.own",
  lead_scope: "dashboard.view",
  lead_assign: "wb.team",
  lead_review: "knowledge.manage",
  lead_check: "knowledge.manage",
  lead_quality: "dashboard.view",
  lead_dashboard: "dashboard.view",
};
const tasksOf = (ctx: MemberContext): GuideTaskId[] => GUIDE_TASKS[ctx.membership.role].filter((id: GuideTaskId) => !TASK_PERM[id] || ctx.can(TASK_PERM[id]));

/** 显示状态与完成时间存在各角色自己的列里 */
const VIEW_COL = { agent: "view", lead: "leadView", admin: "adminView" } as const satisfies Record<Role, keyof Row>;
const COMPLETED_COL = { agent: "completedAt", lead: "leadCompletedAt", admin: "adminCompletedAt" } as const satisfies Record<Role, keyof Row>;
const viewPatch = (role: Role, view: GuideView): Patch => ({ [VIEW_COL[role]]: view });

async function state(ctx: MemberContext, row: Row | undefined): Promise<GuideState> {
  const role = ctx.membership.role;
  const toured = new Set(row?.toured ?? []);
  const skipped = new Set(row?.skipped ?? []);
  const noShops = ctx.shopIds !== null && ctx.shopIds.length === 0;
  const done = role === "agent" ? await agentDone(ctx, toured) : role === "lead" ? await leadDone(ctx, toured) : await adminDone(ctx);
  const tasks = tasksOf(ctx).map((id) => {
    const status: GuideTaskStatus = done[id] ? "done" : noShops && GUIDE_SHOP_TASKS.includes(id) ? "blocked" : skipped.has(id) ? "skipped" : "todo";
    return { id, status };
  });
  let completedAt = row?.[COMPLETED_COL[role]] ?? null;
  if (!completedAt && tasks.every((t) => t.status === "done" || t.status === "skipped")) {
    completedAt = new Date();
    await save(ctx, { [COMPLETED_COL[role]]: completedAt });
  }
  return { role, view: row?.[VIEW_COL[role]] ?? "open", tasks, completedAt: completedAt?.toISOString() ?? null };
}

/** API-GUIDE-001 */
export async function getGuide(ctx: MemberContext): Promise<GuideState> {
  return state(ctx, await load(ctx));
}

/** API-GUIDE-002：一次改一件事；跳过只对还没完成的项有效，重复跳过、重复记引导都不报错 */
export async function updateGuide(ctx: MemberContext, body: GuideBody): Promise<GuideState> {
  const role = ctx.membership.role;
  const row = await load(ctx);
  const id = "skip" in body ? body.skip : "toured" in body ? body.toured : null;
  // 页面还开着时被改了角色，旧清单上的操作会带来别的角色的项
  if (id && !tasksOf(ctx).includes(id)) throw new Problem("not-allowed", { detail: "这一项不在你当前角色的新手指南里，请刷新页面。" });
  if ("view" in body) await save(ctx, viewPatch(role, body.view));
  else if ("skip" in body) {
    const cur = await state(ctx, row);
    const status = cur.tasks.find((t) => t.id === body.skip)?.status;
    if (status === "blocked") throw new Problem("not-allowed", { detail: `这一项要等${role === "lead" ? "管理员" : "组长"}给你分配店铺后才能做。` });
    if (status === "todo") await save(ctx, { skipped: [...(row?.skipped ?? []), body.skip] });
  } else if (!row?.toured.includes(body.toured)) await save(ctx, { toured: [...(row?.toured ?? []), body.toured] });
  return state(ctx, await load(ctx));
}
