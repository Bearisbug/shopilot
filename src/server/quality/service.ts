// 质检复核服务（FLOW-QUALITY、REQ-OPS-001）：样本列表、样本详情（整段对话、平台规则命中、事实初判）、保存复核与改进动作、手动触发初判、
// 概览、本人结果与已读、AI 问题清单、待复核数。平台规则全量检查与命中另见 hits.ts。
// 角色在这里校验（lib/permissions 没有质检行）：列表、详情、复核、初判、概览、问题清单只给管理员与组长；员工只能看本人被抽中且已复核的样本与 /mine。
// 范围：管理员当前商户全部店铺，组长与员工限当前负责的店铺（本人结果与详情也一样，调岗后原店铺的看不到）；自己被抽到的样本不能自己复核。
// 口径：首版用于辅导，不计入考核；没初判、初判失败、没有依据的样本不算合格；合格率与「AI 对人工」只算随机抽样里复核为「答对」「答错」的样本。
// 改进动作（复核选了答错和归属后，归属变了才再执行）：知识 → 用复核人身份提交学习任务；AI → 记进 AI 问题清单并通知管理员；
// 本人 → 通知客服；团队 → 只记归属。原样发出的 AI 草稿归给 AI 时，客服只收到一条提示。
import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { LEARNING_NOTE_MAX } from "@/contracts/cards";
import {
  ATTRIBUTIONS,
  QUALITY_AI_PER_SHOP,
  QUALITY_COMPARE_WEEKS,
  QUALITY_PER_PERSON,
  QUALITY_REVIEWER_CAP,
  QUALITY_REVIEW_MINUTES,
  QUALITY_SETTLE_HOURS,
  REVIEW_FACT_LABEL,
  REVIEW_RULE_LABEL,
  type QualityAiIssue,
  type QualityAiIssueList,
  type QualityAttribution,
  type QualityListQuery,
  type QualityMemberRow,
  type QualityMine,
  type QualityOverview,
  type QualityReplySource,
  type QualityReview,
  type QualityReviewBody,
  type QualitySampleDetail,
  type QualitySampleItem,
  type QualitySampleList,
  type QualitySummary,
} from "@/contracts/quality";
import type { MemberContext } from "@/server/auth/context";
import { audit } from "@/server/core/audit";
import { admins, notify } from "@/server/core/notify";
import { db, schema } from "@/server/db/client";
import type { QualityFollowUpRow } from "@/server/db/schema";
import { Problem } from "@/server/http/problem";
import { submitLearning } from "@/server/knowledge/learning";
import { isReviewer, isUuid, localDay, requireReviewer, scopeOf } from "./access";
import { factCheckSample } from "./fact-check";
import { unsampledFailWhere } from "./judgements";
import { dismissSegmentHits, myHits, openHitCount } from "./hits";
import { ensureQualityWeeks, localWeekStart, shiftDay } from "./sampling";
import { bandsOverlap, rateBand } from "./stats";
import { loadTranscript, messageSource, NOT_FAILED, replySource } from "./transcript";

const S = schema.qualitySample;
const QW = schema.qualityWeek;
const H = schema.qualityRuleHit;
const AI = schema.qualityAiIssue;
const J = schema.qualityJudgement;
const SH = schema.shop;
const C = schema.conversation;
const G = schema.segment;
const M = schema.membership;
const U = schema.user;
const MSG = schema.message;
const D = schema.draft;

/** 列表每个视图最多给几条 */
const LIST_LIMIT = 200;
/** 本人结果看最近几周、最多几条 */
const MINE_WEEKS = 4;
const MINE_LIMIT = 100;
const WEEK_MS = 7 * 24 * 3600_000;

const scopeWhere = (ctx: MemberContext) => scopeOf(ctx, { merchantId: S.merchantId, shopId: S.shopId });
const notFound = () => new Problem("not-found", { detail: "找不到这条质检样本，或它不在你的可见范围内。" });

/* ---------- 样本行 ---------- */

async function itemRows(where: SQL | undefined, order: SQL[], limit: number) {
  return db()
    .select({
      s: S,
      shopName: SH.name,
      platform: SH.platform,
      market: SH.market,
      buyerName: C.buyerName,
      memberName: U.name,
      segmentStartedAt: G.startedAt,
      segmentEndReason: G.endReason,
    })
    .from(S)
    .innerJoin(SH, eq(SH.id, S.shopId))
    .innerJoin(C, eq(C.id, S.conversationId))
    .innerJoin(G, eq(G.id, S.segmentId))
    .leftJoin(M, eq(M.id, S.memberId))
    .leftJoin(U, eq(U.id, M.userId))
    .where(where)
    .orderBy(...order)
    .limit(limit);
}
type ItemRow = Awaited<ReturnType<typeof itemRows>>[number];
type SampleRow = ItemRow["s"];

async function loadOne(where: SQL | undefined): Promise<ItemRow> {
  const [row] = await itemRows(where, [], 1);
  if (!row) throw notFound();
  return row;
}

/** 复核类操作读样本：只读调用者范围内的 */
async function loadScoped(ctx: MemberContext, id: string): Promise<ItemRow> {
  if (!isUuid(id)) throw notFound();
  return loadOne(and(scopeWhere(ctx), eq(S.id, id)));
}

function reviewOf(s: SampleRow): QualityReview | null {
  if (!s.reviewedAt || !s.reviewFact) return null;
  return {
    rule: s.reviewRule,
    fact: s.reviewFact,
    attribution: s.reviewAttribution,
    note: s.reviewNote,
    reviewerName: s.reviewedByName ?? "",
    reviewedAt: s.reviewedAt.toISOString(),
  };
}

function toItem(r: ItemRow): QualitySampleItem {
  const s = r.s;
  return {
    id: s.id,
    day: s.day,
    shop: { id: s.shopId, name: r.shopName, platform: r.platform, market: r.market },
    buyerName: r.buyerName,
    subject: s.subject,
    memberId: s.memberId,
    memberName: r.memberName,
    source: s.source,
    focusReason: s.focusReason,
    focusDetail: s.focusDetail,
    segmentEndedAt: s.segmentEndedAt.toISOString(),
    ruleHits: s.ruleHits.length,
    fact: { status: s.factStatus, verdict: s.factStatus === "checked" ? s.factVerdict : null, confidence: s.factStatus === "checked" ? s.factConfidence : null },
    review: reviewOf(s),
  };
}

/** 这段有没有 AI 发出的回复：AI 自动发送，或客服发出的 AI 草稿（原样或改后）；没有时不能归给 AI */
async function aiInvolved(merchantId: string, segmentId: string): Promise<boolean> {
  const rows = await db()
    .select({ id: MSG.id })
    .from(MSG)
    .leftJoin(D, and(eq(D.conversationId, MSG.conversationId), eq(D.sentMessageId, MSG.id), inArray(D.status, ["sent", "edited_sent"])))
    .where(and(eq(MSG.merchantId, merchantId), eq(MSG.segmentId, segmentId), NOT_FAILED, or(eq(MSG.senderRole, "ai"), and(eq(MSG.senderRole, "agent"), isNotNull(D.id)))))
    .limit(1);
  return rows.length > 0;
}

/** 能选的归属：被抽对象是 AI 时只能归知识或 AI；段里没有 AI 发出的回复时不能归 AI */
async function attributionsOf(merchantId: string, s: SampleRow): Promise<QualityAttribution[]> {
  if (s.subject === "ai") return ["knowledge", "ai"];
  return (await aiInvolved(merchantId, s.segmentId)) ? [...ATTRIBUTIONS] : ATTRIBUTIONS.filter((a) => a !== "ai");
}

/* ---------- 列表 ---------- */

export async function listSamples(ctx: MemberContext, query: QualityListQuery): Promise<QualitySampleList> {
  requireReviewer(ctx);
  const now = new Date();
  await ensureQualityWeeks({ id: ctx.merchant.id, timezone: ctx.merchant.timezone }, now);
  const base = and(scopeWhere(ctx), gte(S.createdAt, new Date(now.getTime() - query.weeks * WEEK_MS)));
  const todo = query.view === "todo";
  const [rows, [counts]] = await Promise.all([
    itemRows(and(base, todo ? isNull(S.reviewedAt) : isNotNull(S.reviewedAt)), todo ? [desc(S.segmentEndedAt), desc(S.id)] : [desc(S.reviewedAt), desc(S.id)], LIST_LIMIT),
    db()
      .select({
        todo: sql<number>`count(*) filter (where ${S.reviewedAt} is null)::int`,
        done: sql<number>`count(*) filter (where ${S.reviewedAt} is not null)::int`,
      })
      .from(S)
      .where(base),
  ]);
  return { weeks: query.weeks, view: query.view, items: rows.map(toItem), counts: { todo: counts?.todo ?? 0, done: counts?.done ?? 0 } };
}

/* ---------- 详情 ---------- */

export async function getSample(ctx: MemberContext, id: string): Promise<QualitySampleDetail> {
  if (!isUuid(id)) throw notFound();
  const reviewer = isReviewer(ctx);
  const row = reviewer
    ? await loadScoped(ctx, id)
    : await loadOne(and(scopeWhere(ctx), eq(S.id, id), eq(S.memberId, ctx.membership.id), isNotNull(S.reviewedAt)));
  const s = row.s;

  const { transcript, truncated } = await loadTranscript({ merchantId: ctx.merchant.id, conversationId: s.conversationId, segmentId: s.segmentId, buyerName: row.buyerName });
  const attributions = await attributionsOf(ctx.merchant.id, s);
  let factSource: QualityReplySource | null = null;
  if (s.factMessageId) {
    const inTranscript = transcript.find((m) => m.id === s.factMessageId);
    factSource = inTranscript ? inTranscript.source : await messageSource(ctx.merchant.id, s.factMessageId);
  }
  const suggestedAttribution: QualityAttribution =
    s.subject === "ai" || ((factSource === "ai_auto" || factSource === "ai_draft_as_is") && attributions.includes("ai")) ? "ai" : "person";

  const self = s.memberId === ctx.membership.id;
  const canReview = reviewer && !self;
  return {
    ...toItem(row),
    conversationId: s.conversationId,
    segmentStartedAt: row.segmentStartedAt.toISOString(),
    segmentEndReason: row.segmentEndReason,
    transcript,
    transcriptTruncated: truncated,
    rules: s.ruleHits,
    factDetail: {
      status: s.factStatus,
      verdict: s.factStatus === "checked" ? s.factVerdict : null,
      confidence: s.factStatus === "checked" ? s.factConfidence : null,
      reason: s.factReason,
      evidence: s.factEvidence,
      messageId: s.factMessageId,
      checkedAt: s.factCheckedAt ? s.factCheckedAt.toISOString() : null,
      error: s.factError,
    },
    replySource: factSource,
    attributions,
    suggestedAttribution,
    followUp: s.followUp ?? null,
    version: s.version,
    canReview,
    cannotReviewReason: canReview ? null : !reviewer ? "你只能查看结果" : "自己被抽到的会话由其他能复核的人或管理员复核",
  };
}

/* ---------- 保存复核 ---------- */

export async function reviewSample(ctx: MemberContext, id: string, body: QualityReviewBody): Promise<QualitySampleDetail> {
  requireReviewer(ctx);
  const row = await loadScoped(ctx, id);
  const s = row.s;
  if (s.memberId === ctx.membership.id) throw new Problem("forbidden", { detail: "自己被抽到的会话由其他能复核的人或管理员复核。" });
  if (s.ruleHits.length > 0 && body.rule === null) {
    throw new Problem("validation", { detail: "有平台规则命中，要选确认违规还是规则误判。", extra: { fields: { rule: "要选一项" } } });
  }
  if (s.ruleHits.length === 0 && body.rule !== null) {
    throw new Problem("validation", { detail: "没有平台规则命中，不用判。", extra: { fields: { rule: "没有平台规则命中，不用判。" } } });
  }
  if (body.attribution && !(await attributionsOf(ctx.merchant.id, s)).includes(body.attribution)) {
    const detail = s.subject === "ai" ? "被抽的是 AI，只能归到知识或 AI。" : "这段没有 AI 发出的回复，不能归给 AI。";
    throw new Problem("validation", { detail, extra: { fields: { attribution: detail } } });
  }

  await db().transaction(async (tx) => {
    const updated = await tx
      .update(S)
      .set({
        reviewRule: body.rule,
        reviewFact: body.fact,
        reviewAttribution: body.attribution,
        reviewNote: body.note || null,
        reviewedBy: ctx.membership.id,
        reviewedByName: ctx.user.name,
        reviewedAt: new Date(),
        version: sql`${S.version} + 1`,
      })
      .where(and(eq(S.id, s.id), eq(S.merchantId, ctx.merchant.id), eq(S.version, body.version)))
      .returning({ id: S.id });
    if (updated.length === 0) throw new Problem("conflict", { detail: "这条样本刚被别人复核过，请看最新结果。" });
    const verdict = `${REVIEW_FACT_LABEL[body.fact]}${body.rule ? `，平台规则${REVIEW_RULE_LABEL[body.rule]}` : ""}`;
    await audit(
      ctx.actor,
      {
        module: "team",
        action: "quality.reviewed",
        summary: `${s.reviewedAt ? "改判" : "复核"}质检样本：${row.shopName} 的买家 ${row.buyerName}（${s.day}），${verdict}`,
        targetType: "quality_sample",
        targetId: s.id,
        data: {
          rule: body.rule,
          fact: body.fact,
          attribution: body.attribution,
          previous: { rule: s.reviewRule, fact: s.reviewFact, attribution: s.reviewAttribution },
        },
      },
      tx,
    );
  });
  if (body.rule === "dismissed") await dismissSegmentHits(ctx, s.segmentId);
  await followUp(ctx, row, body);
  return getSample(ctx, id);
}

/** 段内被检查的回复与它前面最近的一句买家文字；初判没指出时取段内最后一条本方文字回复 */
async function judgedPair(s: SampleRow) {
  const msgs = await db()
    .select({ id: MSG.id, role: MSG.senderRole, type: MSG.type, text: MSG.text })
    .from(MSG)
    .where(and(eq(MSG.segmentId, s.segmentId), NOT_FAILED))
    .orderBy(asc(MSG.sentAt), asc(MSG.createdAt), asc(MSG.id));
  const ours = (m: (typeof msgs)[number]) => m.role === "agent" || m.role === "ai";
  let i = s.factMessageId ? msgs.findIndex((m) => m.id === s.factMessageId) : -1;
  if (i < 0) i = msgs.findLastIndex((m) => ours(m) && m.type === "text" && !!m.text?.trim());
  if (i < 0) i = msgs.findLastIndex(ours);
  const reply = i >= 0 ? msgs[i] : null;
  const buyer = msgs.slice(0, i < 0 ? msgs.length : i).findLast((m) => m.role === "buyer" && m.type === "text" && !!m.text?.trim()) ?? null;
  return { reply, buyer };
}

const cutChars = (s: string, max: number) => [...s].slice(0, max).join("");

/**
 * 复核后的改进动作：只在答错且归属与上次执行时不同才执行，执行结果写回 follow_up；规则新确认违规时也通知客服。
 * 任一动作出错都不回滚复核：学习任务生成失败写进 learningError，在详情上显示。
 */
async function followUp(ctx: MemberContext, row: ItemRow, body: QualityReviewBody) {
  const s = row.s;
  const attribution = body.fact === "incorrect" ? body.attribution : null;
  const fresh = attribution !== null && s.followUp?.attribution !== attribution;
  const newlyConfirmed = body.rule === "confirmed" && s.reviewRule !== "confirmed";
  if (!fresh && !newlyConfirmed) return;

  const { reply, buyer } = await judgedPair(s);
  const source = reply ? await messageSource(ctx.merchant.id, reply.id) : null;
  // 只是规则新确认违规、归属没变时，不改记录的改进动作，只通知客服
  const next: QualityFollowUpRow | null = fresh
    ? { attribution: attribution!, learningTaskId: null, learningError: null, aiIssueId: null, notifiedMember: false, at: new Date().toISOString() }
    : null;
  const where = `${row.shopName} 的买家 ${row.buyerName}`;
  const memberLines: string[] = [];

  if (fresh && attribution === "knowledge") {
    const messageIds = [buyer?.id, reply?.id].filter((x): x is string => !!x);
    try {
      if (!messageIds.length) throw new Error("这段没有可提交的消息");
      const note = cutChars(`质检复核：${body.note || "知识错了或缺了"}`, LEARNING_NOTE_MAX);
      const r = await submitLearning(ctx, s.conversationId, { messageIds, note });
      next!.learningTaskId = r.task.id;
    } catch (e) {
      next!.learningError = e instanceof Problem ? (e.detail ?? e.type) : e instanceof Error ? e.message : String(e);
    }
  }
  if (fresh && attribution === "ai") {
    const [issue] = await db()
      .insert(AI)
      .values({
        merchantId: ctx.merchant.id,
        shopId: s.shopId,
        sampleId: s.id,
        conversationId: s.conversationId,
        segmentId: s.segmentId,
        messageId: reply?.id ?? null,
        question: buyer?.text ?? null,
        reply: reply?.text ?? null,
        replySource: source,
        note: body.note || null,
        createdBy: ctx.membership.id,
        createdByName: ctx.user.name,
      })
      .onConflictDoUpdate({ target: AI.sampleId, set: { note: body.note || null, status: "open", resolvedBy: null, resolvedByName: null, resolvedAt: null } })
      .returning({ id: AI.id });
    next!.aiIssueId = issue.id;
    await notify({
      merchantId: ctx.merchant.id,
      membershipIds: (await admins(ctx.merchant.id)).filter((m) => m !== ctx.membership.id),
      event: "quality_ai_issue",
      title: `质检：AI 回答记进问题清单（${row.shopName}）`,
      body: `${where}。${body.note}`,
      link: "/quality?tab=overview",
      dedupeKey: `quality-ai-issue:${s.id}`,
    });
    if (s.memberId && source === "ai_draft_as_is") memberLines.push("你原样发出的 AI 草稿答错了，已记给 AI 去改，不记在你名下。以后发草稿前对一下问答。");
  }
  if (fresh && attribution === "person") memberLines.push(`组长复核确认这段回复答错了：${body.note}`);
  if (newlyConfirmed) memberLines.push(`平台规则确认违规：${body.note}`);

  if (s.memberId && s.memberId !== ctx.membership.id && memberLines.length) {
    await notify({
      merchantId: ctx.merchant.id,
      membershipIds: [s.memberId],
      event: "quality_result",
      title: `质检：${where}的复核结果要你看`,
      body: memberLines.join("\n"),
      link: "/quality",
      dedupeKey: `quality-result:${s.id}:${s.version + 1}`,
    });
    if (next) next.notifiedMember = true;
  }
  if (next) await db().update(S).set({ followUp: next }).where(eq(S.id, s.id));
}

/* ---------- 手动初判 ---------- */

export { FACT_RECHECK_GAP_MS } from "./fact-check";

/** 自动初判每条只做一次；还没初判、没有依据或失败的，组长可以在页面上手动再判一次，同一条 10 分钟内只能判一次 */
export async function runFactCheck(ctx: MemberContext, id: string): Promise<QualitySampleDetail> {
  requireReviewer(ctx);
  const row = await loadScoped(ctx, id);
  if (row.s.factStatus === "checked") throw new Problem("not-allowed", { detail: "这条已经初判过。" });
  const status = await factCheckSample(row.s.id, "manual");
  if (status === "skipped") throw new Problem("not-allowed", { detail: "这条刚判过，10 分钟后再试。", code: "fact_recheck_too_soon" });
  return getSample(ctx, id);
}

/* ---------- 概览 ---------- */

const RANDOM = sql`${S.source} = 'random'`;
const JUDGED = sql`${S.reviewedAt} is not null and ${S.reviewFact} in ('correct', 'incorrect')`;

/** 各项计数；合格率的分子分母只来自随机抽样里复核为答对、答错的样本 */
const COUNTS = {
  sampled: sql<number>`count(*)::int`,
  reviewed: sql<number>`count(*) filter (where ${S.reviewedAt} is not null)::int`,
  pendingRandom: sql<number>`count(*) filter (where ${S.reviewedAt} is null and ${RANDOM})::int`,
  pendingFocus: sql<number>`count(*) filter (where ${S.reviewedAt} is null and ${S.source} = 'focus')::int`,
  correct: sql<number>`count(*) filter (where ${RANDOM} and ${S.reviewedAt} is not null and ${S.reviewFact} = 'correct')::int`,
  incorrect: sql<number>`count(*) filter (where ${RANDOM} and ${S.reviewedAt} is not null and ${S.reviewFact} = 'incorrect')::int`,
  noBasis: sql<number>`count(*) filter (where ${S.reviewedAt} is not null and ${S.reviewFact} = 'no_basis')::int`,
};
type Counts = { [K in keyof typeof COUNTS]: number };

const rate = (correct: number, incorrect: number) => (correct + incorrect > 0 ? correct / (correct + incorrect) : null);
const weekKey = (col: typeof S.day | typeof H.day | typeof J.day) => sql<string>`to_char(date_trunc('week', ${col}::timestamp), 'YYYY-MM-DD')`;

/** 一段日子里每个成员随机抽样的答对、答错段数（复核过、有依据能判的） */
export async function memberCorrect(ctx: MemberContext, from: string, to: string) {
  requireReviewer(ctx);
  return db()
    .select({ memberId: S.memberId, correct: COUNTS.correct, incorrect: COUNTS.incorrect })
    .from(S)
    .where(and(scopeWhere(ctx), eq(S.subject, "member"), gte(S.day, from), lte(S.day, to)))
    .groupBy(S.memberId);
}

export async function qualityOverview(ctx: MemberContext, week?: string): Promise<QualityOverview> {
  requireReviewer(ctx);
  const tz = ctx.merchant.timezone;
  const now = new Date();
  await ensureQualityWeeks({ id: ctx.merchant.id, timezone: tz }, now);
  const weekRows = await db().select({ week: QW.weekStart, cap: QW.cap }).from(QW).where(eq(QW.merchantId, ctx.merchant.id)).orderBy(desc(QW.weekStart)).limit(12);
  const fallback = shiftDay(localWeekStart(now, tz), -7);
  if (week !== undefined && shiftDay(week, 0) !== week) throw new Problem("validation", { detail: "周写成某一周的周一，如 2026-12-14。" });
  const from = week ?? weekRows[0]?.week ?? fallback;
  if (new Date(`${from}T00:00:00Z`).getUTCDay() !== 1) throw new Problem("validation", { detail: "周写成某一周的周一，如 2026-12-14。" });
  const to = shiftDay(from, 6);
  const trendFrom = shiftDay(from, -7 * (QUALITY_COMPARE_WEEKS - 1));
  const inWeek = and(scopeWhere(ctx), gte(S.day, from), lte(S.day, to));
  const hitScope = scopeOf(ctx, { merchantId: H.merchantId, shopId: H.shopId });
  const hitsInWeek = and(hitScope, gte(H.day, from), lte(H.day, to), sql`${H.status} <> 'dismissed'`);

  const [byMember, attrRows, hitRows, hitsByMember, trendSamples, trendHits, compare, [issues], trendUnsampled] = await Promise.all([
    db()
      .select({ memberId: S.memberId, name: U.name, subject: S.subject, ...COUNTS })
      .from(S)
      .leftJoin(M, eq(M.id, S.memberId))
      .leftJoin(U, eq(U.id, M.userId))
      .where(inWeek)
      .groupBy(S.memberId, U.name, S.subject),
    db()
      .select({ attribution: S.reviewAttribution, n: count() })
      .from(S)
      .where(and(inWeek, isNotNull(S.reviewedAt), eq(S.reviewFact, "incorrect")))
      .groupBy(S.reviewAttribution),
    db()
      .select({ side: H.side, open: sql<number>`count(*) filter (where ${H.status} = 'open')::int`, n: count() })
      .from(H)
      .where(hitsInWeek)
      .groupBy(H.side),
    db()
      .select({ memberId: H.memberId, name: U.name, n: count() })
      .from(H)
      .leftJoin(M, eq(M.id, H.memberId))
      .leftJoin(U, eq(U.id, M.userId))
      .where(and(hitsInWeek, eq(H.side, "agent"), isNotNull(H.memberId)))
      .groupBy(H.memberId, U.name),
    db()
      .select({ week: weekKey(S.day), correct: COUNTS.correct, incorrect: COUNTS.incorrect })
      .from(S)
      .where(and(scopeWhere(ctx), gte(S.day, trendFrom), lte(S.day, to)))
      .groupBy(weekKey(S.day)),
    db()
      .select({ week: weekKey(H.day), n: count() })
      .from(H)
      .where(and(hitScope, gte(H.day, trendFrom), lte(H.day, to), sql`${H.status} <> 'dismissed'`))
      .groupBy(weekKey(H.day)),
    // AI 对人工：被检查的回复是 AI 自动发送或原样发出的 AI 草稿算 AI，人工撰写算人工，改后发出的不进对比；被抽对象是 AI 的一律算 AI
    db()
      .select({
        side: sql<string>`case when ${S.subject} = 'ai' or ${MSG.senderRole} = 'ai' or (${MSG.senderRole} = 'agent' and ${D.status} = 'sent') then 'ai' when ${MSG.senderRole} = 'agent' and ${D.status} = 'edited_sent' then 'skip' else 'human' end`,
        pass: sql<number>`count(*) filter (where ${S.reviewFact} = 'correct')::int`,
        total: sql<number>`count(*)::int`,
      })
      .from(S)
      .leftJoin(MSG, eq(MSG.id, S.factMessageId))
      .leftJoin(D, and(eq(D.conversationId, MSG.conversationId), eq(D.sentMessageId, MSG.id)))
      .where(and(scopeWhere(ctx), gte(S.day, trendFrom), lte(S.day, to), RANDOM, JUDGED))
      .groupBy(sql`1`),
    db()
      .select({ n: count() })
      .from(AI)
      .where(and(scopeOf(ctx, { merchantId: AI.merchantId, shopId: AI.shopId }), eq(AI.status, "open"))),
    // 没抽到的不合格初判：全量初判判了不合格、没被抽中的段，按段结束的那一周
    db()
      .select({ week: weekKey(J.day), n: count() })
      .from(J)
      .where(and(unsampledFailWhere(ctx), gte(J.day, trendFrom), lte(J.day, to)))
      .groupBy(weekKey(J.day)),
  ]);

  const keys = Object.keys(COUNTS) as Array<keyof typeof COUNTS>;
  const sum = Object.fromEntries(keys.map((k) => [k, byMember.reduce((n, r) => n + r[k], 0)])) as Counts;

  // 成员被移除后样本的 memberId 置空：计入合计，不单列一行；有命中没抽到的成员也列出来
  const hitsOf = new Map(hitsByMember.map((r) => [r.memberId!, r]));
  const rows = new Map<string, QualityMemberRow>();
  for (const r of byMember) {
    if (r.subject !== "member" || r.memberId === null) continue;
    rows.set(r.memberId, { memberId: r.memberId, name: r.name ?? "", sampled: r.sampled, reviewed: r.reviewed, correct: r.correct, incorrect: r.incorrect, noBasis: r.noBasis, ruleHits: hitsOf.get(r.memberId)?.n ?? 0 });
  }
  for (const h of hitsByMember) {
    if (!rows.has(h.memberId!)) rows.set(h.memberId!, { memberId: h.memberId!, name: h.name ?? "", sampled: 0, reviewed: 0, correct: 0, incorrect: 0, noBasis: 0, ruleHits: h.n });
  }
  const members = [...rows.values()].sort((a, b) => a.name.localeCompare(b.name, "zh"));

  const side = (k: string) => hitRows.find((r) => r.side === k);
  const attribution = Object.fromEntries(ATTRIBUTIONS.map((a) => [a, attrRows.find((r) => r.attribution === a)?.n ?? 0])) as Record<QualityAttribution, number>;
  const weekly: QualityOverview["weekly"] = [];
  for (let k = QUALITY_COMPARE_WEEKS - 1; k >= 0; k--) {
    const w = shiftDay(from, -7 * k);
    const s = trendSamples.find((r) => r.week === w);
    weekly.push({
      week: w,
      ruleHits: trendHits.find((r) => r.week === w)?.n ?? 0,
      correct: s?.correct ?? 0,
      judged: (s?.correct ?? 0) + (s?.incorrect ?? 0),
      unsampledFails: trendUnsampled.find((r) => r.week === w)?.n ?? 0,
    });
  }
  const band = (k: string) => {
    const r = compare.find((x) => x.side === k);
    return rateBand(r?.pass ?? 0, r?.total ?? 0);
  };
  const ai = band("ai");
  const human = band("human");
  const cap = weekRows.find((r) => r.week === from)?.cap ?? QUALITY_REVIEWER_CAP;

  return {
    week: from,
    weekEnd: to,
    weeksAvailable: weekRows.map((r) => r.week),
    scopeLabel: ctx.shopIds === null ? "全部店铺" : `负责的 ${ctx.shopIds.length} 家店`,
    totals: {
      sampled: sum.sampled,
      reviewed: sum.reviewed,
      pending: sum.sampled - sum.reviewed,
      pendingRandom: sum.pendingRandom,
      pendingFocus: sum.pendingFocus,
      correct: sum.correct,
      incorrect: sum.incorrect,
      noBasis: sum.noBasis,
      ruleHits: hitRows.reduce((n, r) => n + r.n, 0),
      ruleHitsAgent: side("agent")?.n ?? 0,
      ruleHitsAi: side("ai")?.n ?? 0,
      ruleHitsNone: side("none")?.n ?? 0,
      ruleHitsOpen: hitRows.reduce((n, r) => n + r.open, 0),
    },
    correctRate: rate(sum.correct, sum.incorrect),
    progress: { sampled: sum.sampled, reviewed: sum.reviewed, cap, minutes: Math.round(sum.sampled * QUALITY_REVIEW_MINUTES) },
    attribution,
    aiVsHuman: { weeks: QUALITY_COMPARE_WEEKS, ai, human, overlap: bandsOverlap(ai, human) },
    members,
    weekly,
    aiIssuesOpen: issues?.n ?? 0,
    unsampledFails: trendUnsampled.find((r) => r.week === from)?.n ?? 0,
    sampling: { perPerson: QUALITY_PER_PERSON, aiPerShop: QUALITY_AI_PER_SHOP, reviewerCap: QUALITY_REVIEWER_CAP, settleHours: QUALITY_SETTLE_HOURS },
  };
}

/* ---------- 本人结果 ---------- */

const NEEDS_ATTENTION = sql`(${S.reviewRule} = 'confirmed' or (${S.reviewFact} = 'incorrect' and ${S.reviewAttribution} = 'person'))`;

/** 任何角色都能看自己被抽中、已复核的样本与本人的平台规则命中；同样只限当前负责的店铺，调岗后原店铺的不再给 */
export async function myQuality(ctx: MemberContext): Promise<QualityMine> {
  const since = localDay(ctx.merchant.timezone, -7 * MINE_WEEKS);
  const mine = and(scopeWhere(ctx), eq(S.memberId, ctx.membership.id), gte(S.day, since));
  const where = and(mine, isNotNull(S.reviewedAt));
  const [rows, [t], hits] = await Promise.all([
    itemRows(where, [desc(S.reviewedAt), desc(S.id)], MINE_LIMIT),
    db()
      .select({
        sampled: sql<number>`count(*) filter (where ${RANDOM})::int`,
        reviewed: COUNTS.reviewed,
        correct: COUNTS.correct,
        incorrect: COUNTS.incorrect,
        noBasis: COUNTS.noBasis,
        needsAttention: sql<number>`count(*) filter (where ${S.reviewedAt} is not null and ${NEEDS_ATTENTION})::int`,
        unread: sql<number>`count(*) filter (where ${S.reviewedAt} is not null and ${S.readAt} is null and (${NEEDS_ATTENTION} or ${S.reviewFact} = 'incorrect'))::int`,
      })
      .from(S)
      .where(mine),
    myHits(ctx, MINE_WEEKS),
  ]);
  const factIds = rows.flatMap((r) => (r.s.factMessageId ? [r.s.factMessageId] : []));
  const sources = factIds.length
    ? await db()
        .select({ id: MSG.id, role: MSG.senderRole, draftStatus: D.status })
        .from(MSG)
        .leftJoin(D, and(eq(D.conversationId, MSG.conversationId), eq(D.sentMessageId, MSG.id)))
        .where(and(eq(MSG.merchantId, ctx.merchant.id), inArray(MSG.id, factIds)))
    : [];
  const sourceOf = new Map(sources.map((r) => [r.id, replySource(r.role, r.draftStatus)]));
  const totals = {
    sampled: t?.sampled ?? 0,
    reviewed: t?.reviewed ?? 0,
    correct: t?.correct ?? 0,
    incorrect: t?.incorrect ?? 0,
    noBasis: t?.noBasis ?? 0,
    ruleHits: hits.length,
    needsAttention: t?.needsAttention ?? 0,
    unread: t?.unread ?? 0,
  };
  return {
    weeks: MINE_WEEKS,
    totals,
    correctRate: rate(totals.correct, totals.incorrect),
    hits,
    items: rows.flatMap((r) => {
      const review = reviewOf(r.s);
      if (!review) return [];
      return [
        {
          id: r.s.id,
          day: r.s.day,
          shop: { id: r.s.shopId, name: r.shopName, platform: r.platform, market: r.market },
          buyerName: r.buyerName,
          source: r.s.source,
          segmentEndedAt: r.s.segmentEndedAt.toISOString(),
          review,
          rules: r.s.ruleHits,
          evidence: r.s.factEvidence,
          factReason: r.s.factReason,
          replySource: r.s.factMessageId ? (sourceOf.get(r.s.factMessageId) ?? null) : null,
          needsAttention: review.rule === "confirmed" || (review.fact === "incorrect" && review.attribution === "person"),
          readAt: r.s.readAt ? r.s.readAt.toISOString() : null,
        },
      ];
    }),
  };
}

/** 客服点「我知道了」：只记第一次的时间；不是本人的、还没复核的 404 */
export async function markSampleRead(ctx: MemberContext, id: string): Promise<{ readAt: string }> {
  if (!isUuid(id)) throw notFound();
  const own = and(scopeWhere(ctx), eq(S.id, id), eq(S.memberId, ctx.membership.id), isNotNull(S.reviewedAt));
  await db().update(S).set({ readAt: new Date() }).where(and(own, isNull(S.readAt)));
  const [r] = await db().select({ readAt: S.readAt }).from(S).where(own).limit(1);
  if (!r?.readAt) throw notFound();
  return { readAt: r.readAt.toISOString() };
}

/* ---------- AI 问题清单 ---------- */

const issueScope = (ctx: MemberContext) => scopeOf(ctx, { merchantId: AI.merchantId, shopId: AI.shopId });

async function issueRows(where: SQL | undefined, limit: number) {
  return db()
    .select({ i: AI, shopName: SH.name, platform: SH.platform, market: SH.market, buyerName: C.buyerName })
    .from(AI)
    .innerJoin(SH, eq(SH.id, AI.shopId))
    .innerJoin(C, eq(C.id, AI.conversationId))
    .where(where)
    .orderBy(desc(AI.createdAt), desc(AI.id))
    .limit(limit);
}

function toIssue(r: Awaited<ReturnType<typeof issueRows>>[number]): QualityAiIssue {
  const i = r.i;
  return {
    id: i.id,
    sampleId: i.sampleId,
    shop: { id: i.shopId, name: r.shopName, platform: r.platform, market: r.market },
    buyerName: r.buyerName,
    question: i.question,
    reply: i.reply,
    replySource: (i.replySource as QualityReplySource | null) ?? null,
    note: i.note,
    status: i.status,
    createdByName: i.createdByName,
    createdAt: i.createdAt.toISOString(),
    resolvedByName: i.resolvedByName,
    resolvedAt: i.resolvedAt ? i.resolvedAt.toISOString() : null,
  };
}

export async function listAiIssues(ctx: MemberContext, status: "open" | "resolved"): Promise<QualityAiIssueList> {
  requireReviewer(ctx);
  const [rows, [counts]] = await Promise.all([
    issueRows(and(issueScope(ctx), eq(AI.status, status)), LIST_LIMIT),
    db()
      .select({ open: sql<number>`count(*) filter (where ${AI.status} = 'open')::int`, resolved: sql<number>`count(*) filter (where ${AI.status} = 'resolved')::int` })
      .from(AI)
      .where(issueScope(ctx)),
  ]);
  return { status, items: rows.map(toIssue), counts: { open: counts?.open ?? 0, resolved: counts?.resolved ?? 0 } };
}

export async function resolveAiIssue(ctx: MemberContext, id: string): Promise<QualityAiIssue> {
  requireReviewer(ctx);
  if (!isUuid(id)) throw new Problem("not-found", { detail: "找不到这条 AI 问题。" });
  const [row] = await issueRows(and(issueScope(ctx), eq(AI.id, id)), 1);
  if (!row) throw new Problem("not-found", { detail: "找不到这条 AI 问题。" });
  const done = await db()
    .update(AI)
    .set({ status: "resolved", resolvedBy: ctx.membership.id, resolvedByName: ctx.user.name, resolvedAt: new Date() })
    .where(and(eq(AI.id, id), eq(AI.status, "open")))
    .returning({ id: AI.id });
  if (!done.length) throw new Problem("not-allowed", { detail: "这条已经处理过了。" });
  await audit(ctx.actor, { module: "team", action: "quality.ai_issue_resolved", summary: `处理 AI 问题：${row.shopName} 的买家 ${row.buyerName}`, targetType: "quality_ai_issue", targetId: id });
  return toIssue((await issueRows(eq(AI.id, id), 1))[0]);
}

/* ---------- 待复核数 ---------- */

/** 底栏与页签的数字：近 4 周抽到、还没复核的样本与未关闭的命中；员工都是 0 */
export async function qualitySummary(ctx: MemberContext): Promise<QualitySummary> {
  if (!isReviewer(ctx)) return { todo: 0, openHits: 0 };
  const [[todo], openHits] = await Promise.all([
    db()
      .select({ n: count() })
      .from(S)
      .where(and(scopeWhere(ctx), isNull(S.reviewedAt), gte(S.createdAt, new Date(Date.now() - 4 * WEEK_MS)))),
    openHitCount(ctx),
  ]);
  return { todo: todo?.n ?? 0, openHits };
}
