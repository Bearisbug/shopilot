// 全量 AI 初判的读写（FLOW-QUALITY、REQ-OPS-001）：quality_judgement 每段一行，quality_judge_day 按商户与商户时区的日子累计段数、调用次数与 token。
// 样本初判（fact-check.ts）与全量初判（judge.ts）都经这里写，用量只记一次。
import { and, eq, inArray, sql } from "drizzle-orm";
import { QUALITY_JUDGE_VERSION } from "@/contracts/quality";
import { db, schema } from "@/server/db/client";
import type { SegmentJudgement } from "./fact-check";
import { localDayOf } from "./sampling";

const J = schema.qualityJudgement;
const JD = schema.qualityJudgeDay;

/** 段已按当前判分版本判过、结论可直接沿用（checked、no_basis）时返回结论；失败或占用中的不沿用 */
export async function reusableJudgement(segmentId: string): Promise<SegmentJudgement | null> {
  const [r] = await db()
    .select()
    .from(J)
    .where(and(eq(J.segmentId, segmentId), eq(J.version, QUALITY_JUDGE_VERSION), inArray(J.status, ["checked", "no_basis"])))
    .limit(1);
  if (!r || (r.status !== "checked" && r.status !== "no_basis")) return null;
  return { status: r.status, verdict: r.verdict ?? undefined, confidence: r.confidence, reason: r.reason, evidence: r.evidence, messageId: r.messageId, model: r.model, error: r.error };
}

/** 结论写进 quality_judgement 的列 */
export function judgementColumns(j: SegmentJudgement) {
  return {
    status: j.status,
    verdict: j.verdict ?? null,
    confidence: j.confidence ?? null,
    reason: j.reason ?? null,
    evidence: j.evidence ?? [],
    messageId: j.messageId ?? null,
    model: j.model ?? null,
    error: j.error ?? null,
    judgedAt: new Date(),
  };
}

/** 当天用量加一段；调了模型时再加一次调用和这次的 token */
export async function bumpJudgeDay(merchantId: string, timezone: string, j: SegmentJudgement, now = new Date()) {
  const u = j.usage;
  const add = { judged: 1, modelCalls: u ? 1 : 0, inputTokens: u?.inputTokens ?? 0, cacheHitTokens: u?.cacheHitTokens ?? 0, outputTokens: u?.outputTokens ?? 0 };
  await db()
    .insert(JD)
    .values({ merchantId, day: localDayOf(now, timezone), ...add })
    .onConflictDoUpdate({
      target: [JD.merchantId, JD.day],
      set: {
        judged: sql`${JD.judged} + ${add.judged}`,
        modelCalls: sql`${JD.modelCalls} + ${add.modelCalls}`,
        inputTokens: sql`${JD.inputTokens} + ${add.inputTokens}`,
        cacheHitTokens: sql`${JD.cacheHitTokens} + ${add.cacheHitTokens}`,
        outputTokens: sql`${JD.outputTokens} + ${add.outputTokens}`,
        updatedAt: sql`now()`,
      },
    });
}

/** 样本初判自己判了一段：结论写回（覆盖这段原有的一行）并记用量 */
export async function recordJudgement(
  seg: {
    merchantId: string;
    shopId: string;
    conversationId: string;
    segmentId: string;
    subject: "member" | "ai";
    memberId: string | null;
    day: string;
    segmentEndedAt: Date;
    version: number;
    trigger: "sweep" | "sample";
    timezone: string;
  },
  j: SegmentJudgement,
) {
  const cols = judgementColumns(j);
  const now = new Date();
  await db()
    .insert(J)
    .values({
      merchantId: seg.merchantId,
      shopId: seg.shopId,
      conversationId: seg.conversationId,
      segmentId: seg.segmentId,
      subject: seg.subject,
      memberId: seg.memberId,
      day: seg.day,
      segmentEndedAt: seg.segmentEndedAt,
      version: seg.version,
      trigger: seg.trigger,
      claimedAt: now,
      ...cols,
    })
    .onConflictDoUpdate({ target: J.segmentId, set: { version: seg.version, trigger: seg.trigger, claimedAt: now, ...cols } });
  await bumpJudgeDay(seg.merchantId, seg.timezone, j, now);
}
