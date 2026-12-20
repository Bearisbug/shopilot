// 员工新手指南（REQ-GUIDE-001、API-GUIDE-001、API-GUIDE-002）：各项按真实数据判定是否完成，
// 显示状态、跳过的项、走完引导的项存在 member_guide；只给员工角色，组长、管理员 403。
import { and, eq, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { GUIDE_SHOP_TASKS, GUIDE_TASKS, type GuideBody, type GuideState, type GuideTaskId, type GuideTaskStatus } from "@/contracts/guide";
import type { MemberContext } from "../auth/context";
import { db, schema } from "../db/client";
import { Problem } from "../http/problem";

const G = schema.memberGuide;
type Row = typeof G.$inferSelect;

function assertAgent(ctx: MemberContext) {
  if (ctx.membership.role !== "agent") throw new Problem("forbidden", { detail: "新手指南只给员工使用。" });
}

const has = (table: PgTable, where: SQL | undefined) =>
  db()
    .select({ x: sql`1` })
    .from(table)
    .where(where)
    .limit(1)
    .then((r) => r.length > 0);

/** 各项有没有真实发生过：认领写审计、草稿按处置人、快捷回复按插入记录、学习按提交或确认、质检按「我知道了」 */
async function facts(ctx: MemberContext) {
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
  return { claim, draft, quickReply, learn: learned || confirmed, qualityRead, qualityUnread };
}

async function load(ctx: MemberContext): Promise<Row | undefined> {
  const [row] = await db().select().from(G).where(eq(G.membershipId, ctx.membership.id));
  return row;
}

async function save(ctx: MemberContext, patch: Partial<Pick<Row, "view" | "skipped" | "toured" | "completedAt">>) {
  const now = new Date();
  await db()
    .insert(G)
    .values({ membershipId: ctx.membership.id, merchantId: ctx.merchant.id, ...patch, updatedAt: now })
    .onConflictDoUpdate({ target: G.membershipId, set: { ...patch, updatedAt: now } });
}

async function state(ctx: MemberContext, row: Row | undefined): Promise<GuideState> {
  const f = await facts(ctx);
  const toured = new Set(row?.toured ?? []);
  const skipped = new Set(row?.skipped ?? []);
  const noShops = ctx.shopIds !== null && ctx.shopIds.length === 0;
  const done: Record<GuideTaskId, boolean> = {
    claim: f.claim,
    draft: f.draft,
    quick_reply: f.quickReply,
    orders: toured.has("orders"),
    learn: f.learn,
    // 有结果要读时必须点「我知道了」；还没有要读的，走完引导看过就算
    quality: f.qualityRead || (toured.has("quality") && !f.qualityUnread),
  };
  const tasks = GUIDE_TASKS.map((id) => {
    const status: GuideTaskStatus = done[id] ? "done" : noShops && GUIDE_SHOP_TASKS.includes(id) ? "blocked" : skipped.has(id) ? "skipped" : "todo";
    return { id, status };
  });
  let completedAt = row?.completedAt ?? null;
  if (!completedAt && tasks.every((t) => t.status === "done" || t.status === "skipped")) {
    completedAt = new Date();
    await save(ctx, { completedAt });
  }
  return { view: row?.view ?? "open", tasks, completedAt: completedAt?.toISOString() ?? null };
}

/** API-GUIDE-001 */
export async function getGuide(ctx: MemberContext): Promise<GuideState> {
  assertAgent(ctx);
  return state(ctx, await load(ctx));
}

/** API-GUIDE-002：一次改一件事；跳过只对还没完成的项有效，重复跳过、重复记引导都不报错 */
export async function updateGuide(ctx: MemberContext, body: GuideBody): Promise<GuideState> {
  assertAgent(ctx);
  const row = await load(ctx);
  if ("view" in body) await save(ctx, { view: body.view });
  else if ("skip" in body) {
    const cur = await state(ctx, row);
    const status = cur.tasks.find((t) => t.id === body.skip)?.status;
    if (status === "blocked") throw new Problem("not-allowed", { detail: "这一项要等组长给你分配店铺后才能做。" });
    if (status === "todo") await save(ctx, { skipped: [...(row?.skipped ?? []), body.skip] });
  } else if (!row?.toured.includes(body.toured)) await save(ctx, { toured: [...(row?.toured ?? []), body.toured] });
  return state(ctx, await load(ctx));
}
