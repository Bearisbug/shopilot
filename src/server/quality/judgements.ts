// 全量 AI 初判的查询（FLOW-QUALITY、REQ-OPS-001）：「没抽到的不合格初判」列表与本月初判用量。只给管理员与组长；
// 列表按调用者范围（组长限负责的店铺），用量是整个商户的。没抽到的不合格初判只统计趋势：不通知人、不进合格率。
import { and, desc, eq, gte, lte, sql, type SQL } from "drizzle-orm";
import {
  QUALITY_JUDGE_DAILY_CAP,
  QUALITY_JUDGE_PEAK_FACTOR,
  QUALITY_JUDGE_PRICE,
  type QualityJudgeUsage,
  type QualityJudgementItem,
  type QualityJudgementList,
} from "@/contracts/quality";
import type { MemberContext } from "@/server/auth/context";
import { db, schema } from "@/server/db/client";
import { Problem } from "@/server/http/problem";
import { localDay, requireReviewer, scopeOf } from "./access";
import { shiftDay } from "./sampling";

const J = schema.qualityJudgement;
const JD = schema.qualityJudgeDay;
const S = schema.qualitySample;
const SH = schema.shop;
const C = schema.conversation;
const MB = schema.membership;
const U = schema.user;
const MSG = schema.message;

/** 列表最多给几条 */
const LIST_LIMIT = 100;
const REPLY_CHARS = 200;

/** 调用者范围内、全量初判不合格、没被抽中的段 */
export function unsampledFailWhere(ctx: MemberContext): SQL {
  return and(
    scopeOf(ctx, { merchantId: J.merchantId, shopId: J.shopId }),
    eq(J.status, "checked"),
    eq(J.verdict, "fail"),
    sql`not exists (select 1 from ${S} where ${S.segmentId} = ${J.segmentId})`,
  )!;
}

/** 按 token 与单价估费用（元），保留两位小数 */
export function judgeCost(t: { inputTokens: number; cacheHitTokens: number; outputTokens: number }, factor = 1): number {
  const p = QUALITY_JUDGE_PRICE;
  const yuan = ((t.inputTokens - t.cacheHitTokens) * p.inputMiss + t.cacheHitTokens * p.inputHit + t.outputTokens * p.output) / 1e6;
  return Math.round(yuan * factor * 100) / 100;
}

/** 本月（商户时区）初判用量与今天已判段数 */
export async function judgeUsage(merchant: { id: string; timezone: string }, now = new Date()): Promise<QualityJudgeUsage> {
  const today = localDay(merchant.timezone, 0, now);
  const month = today.slice(0, 7);
  const [row] = await db()
    .select({
      judged: sql<number>`coalesce(sum(${JD.judged}), 0)::int`,
      modelCalls: sql<number>`coalesce(sum(${JD.modelCalls}), 0)::int`,
      inputTokens: sql<number>`coalesce(sum(${JD.inputTokens}), 0)::bigint`.mapWith(Number),
      cacheHitTokens: sql<number>`coalesce(sum(${JD.cacheHitTokens}), 0)::bigint`.mapWith(Number),
      outputTokens: sql<number>`coalesce(sum(${JD.outputTokens}), 0)::bigint`.mapWith(Number),
      today: sql<number>`coalesce(sum(${JD.judged}) filter (where ${JD.day} = ${today}), 0)::int`,
    })
    .from(JD)
    .where(and(eq(JD.merchantId, merchant.id), gte(JD.day, `${month}-01`), lte(JD.day, today)));
  const t = { inputTokens: row?.inputTokens ?? 0, cacheHitTokens: row?.cacheHitTokens ?? 0, outputTokens: row?.outputTokens ?? 0 };
  return {
    month,
    judged: row?.judged ?? 0,
    modelCalls: row?.modelCalls ?? 0,
    ...t,
    costIdle: judgeCost(t),
    costPeak: judgeCost(t, QUALITY_JUDGE_PEAK_FACTOR),
    today: row?.today ?? 0,
    dailyCap: QUALITY_JUDGE_DAILY_CAP,
  };
}

/** 某一周（段结束的那一周，周一）没抽到的不合格初判，新的在前，最多 100 条；附本月用量 */
export async function listUnsampledFails(ctx: MemberContext, week: string): Promise<QualityJudgementList> {
  requireReviewer(ctx);
  if (shiftDay(week, 0) !== week || new Date(`${week}T00:00:00Z`).getUTCDay() !== 1) throw new Problem("validation", { detail: "周写成某一周的周一，如 2026-12-14。" });
  const weekEnd = shiftDay(week, 6);
  const where = and(unsampledFailWhere(ctx), gte(J.day, week), lte(J.day, weekEnd));
  const [rows, [{ total }], usage] = await Promise.all([
    db()
      .select({
        j: J,
        shopName: SH.name,
        platform: SH.platform,
        market: SH.market,
        buyerName: C.buyerName,
        memberName: U.name,
        reply: MSG.text,
      })
      .from(J)
      .innerJoin(SH, eq(SH.id, J.shopId))
      .innerJoin(C, eq(C.id, J.conversationId))
      .leftJoin(MB, eq(MB.id, J.memberId))
      .leftJoin(U, eq(U.id, MB.userId))
      .leftJoin(MSG, eq(MSG.id, J.messageId))
      .where(where)
      .orderBy(desc(J.segmentEndedAt), desc(J.id))
      .limit(LIST_LIMIT),
    db().select({ total: sql<number>`count(*)::int` }).from(J).where(where),
    judgeUsage({ id: ctx.merchant.id, timezone: ctx.merchant.timezone }),
  ]);
  const items: QualityJudgementItem[] = rows.map((r) => ({
    segmentId: r.j.segmentId,
    conversationId: r.j.conversationId,
    shop: { id: r.j.shopId, name: r.shopName, platform: r.platform, market: r.market },
    buyerName: r.buyerName,
    subject: r.j.subject,
    memberName: r.memberName,
    confidence: r.j.confidence,
    reason: r.j.reason,
    reply: r.reply ? [...r.reply.replace(/\s+/g, " ").trim()].slice(0, REPLY_CHARS).join("") : null,
    segmentEndedAt: r.j.segmentEndedAt.toISOString(),
  }));
  return { week, weekEnd, total, items, usage };
}
