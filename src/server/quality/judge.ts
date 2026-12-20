// 全量 AI 初判（FLOW-QUALITY、REQ-OPS-001）：对每个结束的会话段（含没被抽中的）按质检的事实初判（fact-check.ts judgeSegment，同一模型与提示词）判一次。
// 结论用于两处：重点抽查的「AI 初判拿不准」（sampling.ts）和概览的「没抽到的不合格初判」。
// 判哪些段：同质检的可抽段（已结束、非回补、买家会话、段内有成员或 AI 发出的未失败消息），结束满 QUALITY_JUDGE_SETTLE_MINUTES 分钟，
// 且在最近 QUALITY_JUDGE_WINDOW_DAYS 天内、不早于这家商户开判那天（第一次跑时记那天 0 点，不回判历史）。旧的先判。
// 幂等：quality_judgement 按段唯一，先插一行 running 占用再判；已按当前判分版本判过的段不再判，版本加一后窗口内的段按新版本重判。
// 费用护栏：每商户每天（商户时区）最多 QUALITY_JUDGE_DAILY_CAP 段，超出的留到第二天；每轮每商户最多 QUALITY_JUDGE_BATCH 段、合计 QUALITY_JUDGE_SWEEP_LIMIT 段。
// 失败的段不自动重判（避免反复花钱）；抽中后样本初判会再判一次。
import { TZDate } from "@date-fns/tz";
import { startOfDay } from "date-fns";
import { and, asc, eq, gte, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import {
  QUALITY_JUDGE_BATCH,
  QUALITY_JUDGE_DAILY_CAP,
  QUALITY_JUDGE_SETTLE_MINUTES,
  QUALITY_JUDGE_SWEEP_LIMIT,
  QUALITY_JUDGE_VERSION,
  QUALITY_JUDGE_WINDOW_DAYS,
} from "@/contracts/quality";
import { db, schema } from "@/server/db/client";
import { judgeSegment, type SegmentJudgement } from "./fact-check";
import { bumpJudgeDay, judgementColumns } from "./judge-store";
import { loadCandidates, localDayOf } from "./sampling";

const G = schema.segment;
const C = schema.conversation;
const M = schema.message;
const SH = schema.shop;
const J = schema.qualityJudgement;
const JD = schema.qualityJudgeDay;
const JS = schema.qualityJudgeStart;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** 占用超过 10 分钟没写回的段可以再抢 */
const CLAIM_STALE_MS = 10 * MINUTE;
const CONCURRENCY = 4;

export type JudgeSweepResult = { merchants: number; picked: number; checked: number; noBasis: number; failed: number; capped: number };

/** 这家商户从哪个时刻起判：第一次调用时记为当天 0 点（商户时区） */
export async function judgeStartOf(merchant: { id: string; timezone: string }, now = new Date()): Promise<Date> {
  const startFrom = new Date(startOfDay(new TZDate(now.getTime(), merchant.timezone)).getTime());
  await db().insert(JS).values({ merchantId: merchant.id, startFrom }).onConflictDoNothing();
  const [row] = await db().select({ startFrom: JS.startFrom }).from(JS).where(eq(JS.merchantId, merchant.id)).limit(1);
  return row.startFrom;
}

/** 今天（商户时区）已初判的段数 */
export async function judgedToday(merchant: { id: string; timezone: string }, now = new Date()): Promise<number> {
  const [row] = await db()
    .select({ judged: JD.judged })
    .from(JD)
    .where(and(eq(JD.merchantId, merchant.id), eq(JD.day, localDayOf(now, merchant.timezone))))
    .limit(1);
  return row?.judged ?? 0;
}

/** 待判的段：窗口内、可抽、还没有当前版本结论（或占用已过期），旧的在前 */
async function pendingSegments(merchantId: string, from: Date, until: Date, limit: number, now: Date) {
  const stale = new Date(now.getTime() - CLAIM_STALE_MS);
  return db()
    .select({ id: G.id, stage: G.stage, market: SH.market })
    .from(G)
    .innerJoin(C, eq(C.id, G.conversationId))
    .innerJoin(SH, eq(SH.id, C.shopId))
    .where(
      and(
        eq(G.merchantId, merchantId),
        isNotNull(G.endedAt),
        gte(G.endedAt, from),
        lt(G.endedAt, until),
        eq(G.backfilled, false),
        eq(C.buyerKind, "buyer"),
        // 与 loadCandidates 同口径：有成员发出（记了发送人）或 AI 发出的未失败消息
        sql`exists (select 1 from ${M} where ${M.segmentId} = ${G.id} and coalesce(${M.sendStatus}, 'sent') <> 'failed'
          and ((${M.senderRole} = 'agent' and ${M.sentBy} is not null) or ${M.senderRole} = 'ai'))`,
        sql`not exists (select 1 from ${J} where ${J.segmentId} = ${G.id} and ${J.version} >= ${QUALITY_JUDGE_VERSION}
          and (${J.status} <> 'running' or ${J.claimedAt} > ${stale}))`,
      ),
    )
    .orderBy(asc(G.endedAt), asc(G.id))
    .limit(limit);
}

/** 一家商户：取待判段、逐段占用、判、写回、记用量；返回本商户这轮判了的段的结论，capped 表示到了当天上限、还有段在等 */
export async function judgeMerchant(merchant: { id: string; timezone: string }, now: Date, limit: number): Promise<{ results: SegmentJudgement["status"][]; capped: boolean }> {
  const start = await judgeStartOf(merchant, now);
  const windowStart = new Date(now.getTime() - QUALITY_JUDGE_WINDOW_DAYS * DAY);
  const from = start > windowStart ? start : windowStart;
  const until = new Date(now.getTime() - QUALITY_JUDGE_SETTLE_MINUTES * MINUTE);
  if (from >= until) return { results: [], capped: false };
  const room = QUALITY_JUDGE_DAILY_CAP - (await judgedToday(merchant, now));
  const take = Math.min(limit, QUALITY_JUDGE_BATCH, Math.max(0, room));
  if (take <= 0) {
    // 到了当天上限：有待判的段才算顺延
    const waiting = await pendingSegments(merchant.id, from, until, 1, now);
    return { results: [], capped: waiting.length > 0 };
  }
  const segs = await pendingSegments(merchant.id, from, until, take, now);
  if (!segs.length) return { results: [], capped: false };
  const cands = new Map((await loadCandidates(db(), merchant.id, inArray(G.id, segs.map((s) => s.id)))).map((c) => [c.segmentId, c]));

  const results: SegmentJudgement["status"][] = [];
  let next = 0;
  const worker = async () => {
    while (next < segs.length) {
      const seg = segs[next++];
      const c = cands.get(seg.id);
      if (!c) continue;
      const claimedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
      const stale = new Date(claimedAt.getTime() - CLAIM_STALE_MS);
      const [claimed] = await db()
        .insert(J)
        .values({
          merchantId: merchant.id,
          shopId: c.shopId,
          conversationId: c.conversationId,
          segmentId: c.segmentId,
          subject: c.subject,
          memberId: c.memberId,
          day: localDayOf(c.endedAt, merchant.timezone),
          segmentEndedAt: c.endedAt,
          version: QUALITY_JUDGE_VERSION,
          status: "running",
          trigger: "sweep",
          claimedAt,
        })
        .onConflictDoUpdate({
          target: J.segmentId,
          set: { version: QUALITY_JUDGE_VERSION, status: "running", trigger: "sweep", claimedAt, subject: c.subject, memberId: c.memberId },
          setWhere: or(sql`${J.version} < ${QUALITY_JUDGE_VERSION}`, and(eq(J.status, "running"), lt(J.claimedAt, stale))),
        })
        .returning({ id: J.id });
      if (!claimed) continue;
      const j = await judgeSegment({ merchantId: merchant.id, segmentId: seg.id, stage: seg.stage, market: seg.market });
      // 只写回自己的占用；占用期间被样本初判覆盖时丢弃这次结果，但模型已经调了，照样记用量
      await db()
        .update(J)
        .set(judgementColumns(j))
        .where(and(eq(J.id, claimed.id), eq(J.claimedAt, claimedAt), eq(J.status, "running")));
      await bumpJudgeDay(merchant.id, merchant.timezone, j, now);
      results.push(j.status);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, segs.length) }, worker));
  return { results, capped: false };
}

/** 定时全量初判：正常商户随机排序后逐个判，合计最多 limit 段；一家出错不影响其他商户 */
export async function sweepJudgements(now = new Date(), limit = QUALITY_JUDGE_SWEEP_LIMIT): Promise<JudgeSweepResult> {
  const merchants = await db()
    .select({ id: schema.merchant.id, timezone: schema.merchant.timezone })
    .from(schema.merchant)
    .where(eq(schema.merchant.status, "active"));
  // 每轮换个顺序，避免排在前面的商户一直占满合计名额
  merchants.sort(() => Math.random() - 0.5);
  const out: JudgeSweepResult = { merchants: merchants.length, picked: 0, checked: 0, noBasis: 0, failed: 0, capped: 0 };
  for (const m of merchants) {
    const left = limit - out.picked;
    if (left <= 0) break;
    try {
      const { results, capped } = await judgeMerchant(m, now, left);
      if (capped) out.capped += 1;
      for (const r of results) {
        out.picked += 1;
        if (r === "checked") out.checked += 1;
        else if (r === "no_basis") out.noBasis += 1;
        else if (r === "failed") out.failed += 1;
      }
    } catch (err) {
      console.warn(JSON.stringify({ t: new Date().toISOString(), level: "warn", msg: "quality judge sweep failed", merchantId: m.id, err: err instanceof Error ? err.message : String(err) }));
    }
  }
  return out;
}
