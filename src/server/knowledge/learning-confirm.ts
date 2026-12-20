// 学习任务交客服确认（RULE-KB-010）：AI 学出的新卡交给会话处理人（客服自己提交的交提交人），复测通过由客服确认发布，组长按比例抽查；
// 客服确认不了可以交给组长，超过 KB_CONFIRM_TIMEOUT_BUSINESS_DAYS 个工作日没确认由 learning.escalate 自动转给组长。
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { KB_CONFIRM_TIMEOUT_BUSINESS_DAYS, KB_SELF_CONFIRM } from "@/contracts/kb-policy";
import { audit, systemActor } from "@/server/core/audit";
import { notify } from "@/server/core/notify";
import { addBusinessDays, receptionContext, type ReceptionContext } from "@/server/conversations/hours";
import { db, schema, type Executor } from "@/server/db/client";
import type { TaskRow } from "./retest";

const T = schema.learningTask;

export type Assignment = { assigneeId: string | null; assignedAt: Date | null; leadReason: string | null };

const toLead = (leadReason: string): Assignment => ({ assigneeId: null, assignedAt: null, leadReason });

/** 有效的成员（没停用、还在这个商户） */
async function activeMember(merchantId: string, id: string | null | undefined, ex: Executor): Promise<string | null> {
  if (!id) return null;
  const [m] = await ex
    .select({ id: schema.membership.id })
    .from(schema.membership)
    .where(and(eq(schema.membership.id, id), eq(schema.membership.merchantId, merchantId), eq(schema.membership.status, "active")))
    .limit(1);
  return m?.id ?? null;
}

/** AI 学出的新卡交给谁确认：客服提交的交提交人（待定 6），Agent 挑的交会话段首个认领人，没有就会话当前认领人；都没有给组长 */
export async function assignNewCard(task: Pick<TaskRow, "merchantId" | "source" | "submittedBy" | "segmentId" | "conversationId">, ex: Executor = db()): Promise<Assignment> {
  if (task.source === "member") {
    if (KB_SELF_CONFIRM === "lead") return toLead("客服自己提交的学习，直接交给组长");
    const id = await activeMember(task.merchantId, task.submittedBy, ex);
    return id ? { assigneeId: id, assignedAt: new Date(), leadReason: null } : toLead("提交人已停用，转给组长");
  }
  const [seg] = task.segmentId ? await ex.select({ by: schema.segment.firstClaimedBy }).from(schema.segment).where(eq(schema.segment.id, task.segmentId)).limit(1) : [];
  const [conv] = await ex.select({ by: schema.conversation.claimedBy }).from(schema.conversation).where(eq(schema.conversation.id, task.conversationId)).limit(1);
  const id = (await activeMember(task.merchantId, seg?.by, ex)) ?? (await activeMember(task.merchantId, conv?.by, ex));
  return id ? { assigneeId: id, assignedAt: new Date(), leadReason: null } : toLead("找不到会话处理人，交给组长");
}

/** 交给客服后通知他；失败不影响任务 */
export async function notifyAssignee(task: Pick<TaskRow, "id" | "merchantId">, assigneeId: string | null) {
  if (!assigneeId) return;
  await notify({
    merchantId: task.merchantId,
    membershipIds: [assigneeId],
    event: "knowledge_review",
    title: "知识库 Agent 从你处理的会话里学出一张新卡，等你确认",
    body: "看会话和 AI 拟的卡，对就确认发布，不对就改步骤或交给组长。",
    link: `/knowledge?tab=confirm&task=${task.id}`,
    dedupeKey: `learning_assigned:${task.id}`,
  }).catch(() => undefined);
}

/** 从 assignedAt 到 now 已经过了几个工作日（按商户排班与节假日），最多数到 30 */
export function waitingDays(rc: Pick<ReceptionContext, "timezone" | "schedule" | "holidays">, assignedAt: Date, now = new Date()): number {
  let n = 0;
  while (n < 30 && addBusinessDays(rc, assignedAt, n + 1).getTime() <= now.getTime()) n += 1;
  return n;
}

/** learning.escalate：在客服手里、满 KB_CONFIRM_TIMEOUT_BUSINESS_DAYS 个工作日没确认的任务转给组长 */
export async function escalateOverdue(now = new Date()): Promise<{ escalated: number }> {
  const rows = await db()
    .select({ id: T.id, merchantId: T.merchantId, assigneeId: T.assigneeId, assignedAt: T.assignedAt, version: T.version, name: schema.user.name })
    .from(T)
    .innerJoin(schema.membership, eq(schema.membership.id, T.assigneeId))
    .innerJoin(schema.user, eq(schema.user.id, schema.membership.userId))
    .where(and(eq(T.status, "pending_review"), isNotNull(T.assigneeId), isNotNull(T.assignedAt), sql`${T.assignedAt} < ${new Date(now.getTime() - KB_CONFIRM_TIMEOUT_BUSINESS_DAYS * 86400_000)}`));
  const rcs = new Map<string, ReceptionContext>();
  let escalated = 0;
  for (const r of rows) {
    if (!rcs.has(r.merchantId)) rcs.set(r.merchantId, await receptionContext(r.merchantId));
    if (addBusinessDays(rcs.get(r.merchantId)!, r.assignedAt!, KB_CONFIRM_TIMEOUT_BUSINESS_DAYS).getTime() > now.getTime()) continue;
    const reason = `${r.name} 超过 ${KB_CONFIRM_TIMEOUT_BUSINESS_DAYS} 个工作日没确认，转给组长`;
    const [u] = await db()
      .update(T)
      .set({ assigneeId: null, leadReason: reason, version: r.version + 1, updatedAt: new Date() })
      .where(and(eq(T.id, r.id), eq(T.version, r.version), eq(T.status, "pending_review")))
      .returning({ id: T.id });
    if (!u) continue;
    escalated += 1;
    await audit(systemActor(r.merchantId), { module: "reception", action: "learning_escalated", summary: reason, targetType: "learning_task", targetId: r.id, data: { from: r.assigneeId, timeout: true } });
  }
  return { escalated };
}

/** 员工的「待我确认」与「你处理过、转走的」：确认人是自己，或审计里自己确认、转走、驳回过 */
export async function tasksTouchedBy(merchantId: string, memberId: string): Promise<string[]> {
  const a = schema.auditLog;
  const rows = await db()
    .selectDistinct({ id: a.targetId })
    .from(a)
    .where(and(eq(a.merchantId, merchantId), eq(a.targetType, "learning_task"), inArray(a.action, ["learning_escalated", "learning_published", "learning_closed"]), sql`(${a.data}->>'from' = ${memberId} or ${a.data}->>'by' = ${memberId})`));
  return rows.map((r) => r.id).filter((x): x is string => !!x);
}
