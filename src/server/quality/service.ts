// 质检复核服务（FLOW-QUALITY、REQ-OPS-001）：样本列表、样本详情（整段对话、平台规则命中、事实初判）、保存复核、手动触发初判、概览、本人结果。
// 角色在这里校验（lib/permissions 没有质检行）：列表、详情、复核、初判、概览只给管理员与组长；员工只能看本人被抽中且已复核的样本与 /mine。
// 范围：管理员当前商户全部店铺，组长与员工限当前负责的店铺（本人结果与详情也一样，调岗后原店铺的看不到）；自己被抽到的样本不能自己复核。
// 口径：首版用于辅导，不计入考核；没初判、初判失败、没有依据的样本不算合格，正确率只算复核为「答对」「答错」的样本。
import { TZDate } from "@date-fns/tz";
import { addDays, format } from "date-fns";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import {
  ATTRIBUTIONS,
  QUALITY_PER_PERSON,
  QUALITY_SETTLE_HOURS,
  QUALITY_TEAM_CAP,
  REVIEW_FACT_LABEL,
  REVIEW_RULE_LABEL,
  type QualityAttribution,
  type QualityListQuery,
  type QualityMemberRow,
  type QualityMessage,
  type QualityMine,
  type QualityOverview,
  type QualityReplySource,
  type QualityReview,
  type QualityReviewBody,
  type QualitySampleDetail,
  type QualitySampleItem,
  type QualitySampleList,
} from "@/contracts/quality";
import type { MemberContext } from "@/server/auth/context";
import { audit } from "@/server/core/audit";
import { db, schema } from "@/server/db/client";
import { Problem } from "@/server/http/problem";
import { factCheckSample } from "./fact-check";
import { ensureQualityDays } from "./sampling";

const S = schema.qualitySample;
const SH = schema.shop;
const C = schema.conversation;
const G = schema.segment;
const M = schema.membership;
const U = schema.user;
const MSG = schema.message;
const D = schema.draft;

/** 列表每个视图最多给几条 */
const LIST_LIMIT = 200;
/** 详情里整段对话最多给几条 */
const TRANSCRIPT_LIMIT = 300;
/** 本人结果看最近几天、最多几条 */
const MINE_DAYS = 30;
const MINE_LIMIT = 100;

/** 本方消息里发出去了的（发送失败的买家没收到，不算） */
const NOT_FAILED = sql`coalesce(${MSG.sendStatus}, 'sent') <> 'failed'`;

/* ---------- 角色与范围 ---------- */

const isReviewer = (ctx: MemberContext) => ctx.membership.role === "admin" || ctx.membership.role === "lead";

function requireReviewer(ctx: MemberContext) {
  if (!isReviewer(ctx)) throw new Problem("forbidden", { detail: "质检复核只对管理员和组长开放。" });
}

/** 当前商户；组长、员工再收窄到当前负责的店铺，没有负责店铺时什么都看不到 */
function scopeWhere(ctx: MemberContext): SQL {
  const conds: SQL[] = [eq(S.merchantId, ctx.merchant.id)];
  if (ctx.shopIds !== null) conds.push(ctx.shopIds.length ? inArray(S.shopId, ctx.shopIds) : sql`false`);
  return and(...conds)!;
}

/** 商户时区的某一天：offset = 0 是今天，-1 是昨天 */
function localDay(tz: string, offset: number, now = new Date()): string {
  return format(addDays(new TZDate(now.getTime(), tz), offset), "yyyy-MM-dd");
}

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
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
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
    memberId: s.memberId,
    memberName: r.memberName,
    segmentEndedAt: s.segmentEndedAt.toISOString(),
    ruleHits: s.ruleHits.length,
    fact: { status: s.factStatus, verdict: s.factStatus === "checked" ? s.factVerdict : null },
    review: reviewOf(s),
  };
}

/* ---------- 回复来源 ---------- */

/** AI 自动发出、平台后台发出按发送方定；客服发出的看是不是由 AI 草稿发出（原样或改后） */
function replySource(role: QualityMessage["from"], draftStatus: string | null | undefined): QualityReplySource | null {
  if (role === "ai") return "ai_auto";
  if (role === "platform_human") return "platform_human";
  if (role !== "agent") return null;
  if (draftStatus === "sent") return "ai_draft_as_is";
  if (draftStatus === "edited_sent") return "ai_draft_edited";
  return "human";
}

async function messageSource(merchantId: string, messageId: string): Promise<QualityReplySource | null> {
  const [r] = await db()
    .select({ role: MSG.senderRole, draftStatus: D.status })
    .from(MSG)
    .leftJoin(D, and(eq(D.conversationId, MSG.conversationId), eq(D.sentMessageId, MSG.id)))
    .where(and(eq(MSG.merchantId, merchantId), eq(MSG.id, messageId)))
    .limit(1);
  return r ? replySource(r.role, r.draftStatus) : null;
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

/* ---------- 列表 ---------- */

export async function listSamples(ctx: MemberContext, query: QualityListQuery): Promise<QualitySampleList> {
  requireReviewer(ctx);
  const now = new Date();
  await ensureQualityDays({ id: ctx.merchant.id, timezone: ctx.merchant.timezone }, now);
  const base = and(scopeWhere(ctx), gte(S.day, localDay(ctx.merchant.timezone, -query.days, now)));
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
  return { days: query.days, view: query.view, items: rows.map(toItem), counts: { todo: counts?.todo ?? 0, done: counts?.done ?? 0 } };
}

/* ---------- 详情 ---------- */

export async function getSample(ctx: MemberContext, id: string): Promise<QualitySampleDetail> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const reviewer = isReviewer(ctx);
  const row = reviewer
    ? await loadScoped(ctx, id)
    : await loadOne(and(scopeWhere(ctx), eq(S.id, id), eq(S.memberId, ctx.membership.id), isNotNull(S.reviewedAt)));
  const s = row.s;

  const msgs = await db()
    .select({ id: MSG.id, role: MSG.senderRole, type: MSG.type, text: MSG.text, translation: MSG.translation, sentAt: MSG.sentAt, senderName: U.name })
    .from(MSG)
    .leftJoin(M, eq(M.id, MSG.sentBy))
    .leftJoin(U, eq(U.id, M.userId))
    .where(and(eq(MSG.merchantId, ctx.merchant.id), eq(MSG.segmentId, s.segmentId), NOT_FAILED))
    .orderBy(asc(MSG.sentAt), asc(MSG.createdAt), asc(MSG.id))
    .limit(TRANSCRIPT_LIMIT + 1);
  const transcriptTruncated = msgs.length > TRANSCRIPT_LIMIT;
  const shown = msgs.slice(0, TRANSCRIPT_LIMIT);

  const agentIds = shown.filter((m) => m.role === "agent").map((m) => m.id);
  const drafts = agentIds.length
    ? await db()
        .select({ sentMessageId: D.sentMessageId, status: D.status })
        .from(D)
        .where(and(eq(D.merchantId, ctx.merchant.id), eq(D.conversationId, s.conversationId), inArray(D.sentMessageId, agentIds)))
    : [];
  const draftStatus = new Map(drafts.map((d) => [d.sentMessageId, d.status]));

  const transcript: QualityMessage[] = shown.map((m) => ({
    id: m.id,
    from: m.role,
    senderName: m.role === "agent" ? m.senderName : m.role === "ai" ? "AI" : m.role === "buyer" ? row.buyerName : m.role === "platform_human" ? "平台后台" : null,
    type: m.type,
    text: m.text,
    translation: m.translation,
    at: m.sentAt.toISOString(),
    source: replySource(m.role, draftStatus.get(m.id)),
  }));

  const attributions: QualityAttribution[] = (await aiInvolved(ctx.merchant.id, s.segmentId)) ? [...ATTRIBUTIONS] : ATTRIBUTIONS.filter((a) => a !== "ai");
  let factSource: QualityReplySource | null = null;
  if (s.factMessageId) {
    const inTranscript = transcript.find((m) => m.id === s.factMessageId);
    factSource = inTranscript ? inTranscript.source : await messageSource(ctx.merchant.id, s.factMessageId);
  }
  const suggestedAttribution: QualityAttribution = (factSource === "ai_auto" || factSource === "ai_draft_as_is") && attributions.includes("ai") ? "ai" : "person";

  const self = s.memberId === ctx.membership.id;
  const canReview = reviewer && !self;
  return {
    ...toItem(row),
    conversationId: s.conversationId,
    segmentStartedAt: row.segmentStartedAt.toISOString(),
    segmentEndReason: row.segmentEndReason,
    transcript,
    transcriptTruncated,
    rules: s.ruleHits,
    factDetail: {
      status: s.factStatus,
      verdict: s.factStatus === "checked" ? s.factVerdict : null,
      reason: s.factReason,
      evidence: s.factEvidence,
      messageId: s.factMessageId,
      checkedAt: s.factCheckedAt ? s.factCheckedAt.toISOString() : null,
      error: s.factError,
    },
    attributions,
    suggestedAttribution,
    version: s.version,
    canReview,
    cannotReviewReason: canReview ? null : !reviewer ? "员工只能查看结果" : "自己被抽到的会话由其他组长或管理员复核",
  };
}

/* ---------- 保存复核 ---------- */

export async function reviewSample(ctx: MemberContext, id: string, body: QualityReviewBody): Promise<QualitySampleDetail> {
  requireReviewer(ctx);
  const row = await loadScoped(ctx, id);
  const s = row.s;
  if (s.memberId === ctx.membership.id) throw new Problem("forbidden", { detail: "自己被抽到的会话由其他组长或管理员复核。" });
  if (s.ruleHits.length > 0 && body.rule === null) {
    throw new Problem("validation", { detail: "有平台规则命中，要选确认违规还是规则误判。", extra: { fields: { rule: "要选一项" } } });
  }
  if (s.ruleHits.length === 0 && body.rule !== null) {
    throw new Problem("validation", { detail: "没有平台规则命中，不用判。", extra: { fields: { rule: "没有平台规则命中，不用判。" } } });
  }
  if (body.attribution === "ai" && !(await aiInvolved(ctx.merchant.id, s.segmentId))) {
    throw new Problem("validation", { detail: "这段没有 AI 发出的回复，不能归给 AI。", extra: { fields: { attribution: "这段没有 AI 发出的回复，不能归给 AI。" } } });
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
  return getSample(ctx, id);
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

/** 各项计数；正确率的分子分母只来自复核为答对、答错的样本 */
const COUNTS = {
  sampled: sql<number>`count(*)::int`,
  reviewed: sql<number>`count(*) filter (where ${S.reviewedAt} is not null)::int`,
  correct: sql<number>`count(*) filter (where ${S.reviewedAt} is not null and ${S.reviewFact} = 'correct')::int`,
  incorrect: sql<number>`count(*) filter (where ${S.reviewedAt} is not null and ${S.reviewFact} = 'incorrect')::int`,
  noBasis: sql<number>`count(*) filter (where ${S.reviewedAt} is not null and ${S.reviewFact} = 'no_basis')::int`,
  ruleHitSamples: sql<number>`count(*) filter (where jsonb_array_length(${S.ruleHits}) > 0)::int`,
  ruleConfirmed: sql<number>`count(*) filter (where ${S.reviewedAt} is not null and ${S.reviewRule} = 'confirmed')::int`,
  ruleDismissed: sql<number>`count(*) filter (where ${S.reviewedAt} is not null and ${S.reviewRule} = 'dismissed')::int`,
  pendingAiFail: sql<number>`count(*) filter (where ${S.reviewedAt} is null and ${S.factStatus} = 'checked' and ${S.factVerdict} = 'fail')::int`,
  pendingUnchecked: sql<number>`count(*) filter (where ${S.reviewedAt} is null and ${S.factStatus} in ('pending', 'failed'))::int`,
};

const rate = (correct: number, incorrect: number) => (correct + incorrect > 0 ? correct / (correct + incorrect) : null);

export async function qualityOverview(ctx: MemberContext, days: number): Promise<QualityOverview> {
  requireReviewer(ctx);
  const tz = ctx.merchant.timezone;
  const now = new Date();
  await ensureQualityDays({ id: ctx.merchant.id, timezone: tz }, now);
  const from = localDay(tz, -days, now);
  const to = localDay(tz, -1, now);
  const where = and(scopeWhere(ctx), gte(S.day, from));

  const [byMember, byDay] = await Promise.all([
    db()
      .select({ memberId: S.memberId, name: U.name, ...COUNTS })
      .from(S)
      .leftJoin(M, eq(M.id, S.memberId))
      .leftJoin(U, eq(U.id, M.userId))
      .where(where)
      .groupBy(S.memberId, U.name),
    db()
      .select({ day: S.day, sampled: COUNTS.sampled, reviewed: COUNTS.reviewed })
      .from(S)
      .where(where)
      .groupBy(S.day),
  ]);

  const keys = Object.keys(COUNTS) as Array<keyof typeof COUNTS>;
  const sum = Object.fromEntries(keys.map((k) => [k, byMember.reduce((n, r) => n + r[k], 0)])) as Record<keyof typeof COUNTS, number>;

  // 成员被移除后样本的 memberId 置空：计入合计，不单列一行
  const members: QualityMemberRow[] = byMember
    .flatMap((r) =>
      r.memberId === null
        ? []
        : [{ memberId: r.memberId, name: r.name ?? "", sampled: r.sampled, reviewed: r.reviewed, correct: r.correct, incorrect: r.incorrect, noBasis: r.noBasis, ruleConfirmed: r.ruleConfirmed }],
    )
    .sort((a, b) => a.name.localeCompare(b.name, "zh"));

  const perDay = new Map(byDay.map((r) => [r.day, r]));
  const daily: QualityOverview["daily"] = [];
  for (let offset = -days; offset <= -1; offset += 1) {
    const day = localDay(tz, offset, now);
    const r = perDay.get(day);
    daily.push({ day, sampled: r?.sampled ?? 0, reviewed: r?.reviewed ?? 0 });
  }

  return {
    days,
    from,
    to,
    scopeLabel: ctx.shopIds === null ? "全部店铺" : `负责的 ${ctx.shopIds.length} 家店`,
    totals: {
      sampled: sum.sampled,
      reviewed: sum.reviewed,
      pending: sum.sampled - sum.reviewed,
      correct: sum.correct,
      incorrect: sum.incorrect,
      noBasis: sum.noBasis,
      ruleHitSamples: sum.ruleHitSamples,
      ruleConfirmed: sum.ruleConfirmed,
      ruleDismissed: sum.ruleDismissed,
      pendingAiFail: sum.pendingAiFail,
      pendingUnchecked: sum.pendingUnchecked,
    },
    correctRate: rate(sum.correct, sum.incorrect),
    members,
    daily,
    sampling: { perPerson: QUALITY_PER_PERSON, teamCap: QUALITY_TEAM_CAP, settleHours: QUALITY_SETTLE_HOURS },
  };
}

/* ---------- 本人结果 ---------- */

const NEEDS_ATTENTION = sql`(${S.reviewRule} = 'confirmed' or (${S.reviewFact} = 'incorrect' and ${S.reviewAttribution} = 'person'))`;

/** 任何角色都能看自己被抽中、已复核的样本；结果里带会话原文，同样只限当前负责的店铺，调岗后原店铺的不再给 */
export async function myQuality(ctx: MemberContext): Promise<QualityMine> {
  const where = and(
    scopeWhere(ctx),
    eq(S.memberId, ctx.membership.id),
    isNotNull(S.reviewedAt),
    gte(S.day, localDay(ctx.merchant.timezone, -MINE_DAYS)),
  );
  const [rows, [t]] = await Promise.all([
    itemRows(where, [desc(S.reviewedAt), desc(S.id)], MINE_LIMIT),
    db()
      .select({
        reviewed: COUNTS.reviewed,
        correct: COUNTS.correct,
        incorrect: COUNTS.incorrect,
        noBasis: COUNTS.noBasis,
        ruleConfirmed: COUNTS.ruleConfirmed,
        needsAttention: sql<number>`count(*) filter (where ${NEEDS_ATTENTION})::int`,
      })
      .from(S)
      .where(where),
  ]);
  const totals = {
    reviewed: t?.reviewed ?? 0,
    correct: t?.correct ?? 0,
    incorrect: t?.incorrect ?? 0,
    noBasis: t?.noBasis ?? 0,
    ruleConfirmed: t?.ruleConfirmed ?? 0,
    needsAttention: t?.needsAttention ?? 0,
  };
  return {
    days: MINE_DAYS,
    totals,
    correctRate: rate(totals.correct, totals.incorrect),
    items: rows.flatMap((r) => {
      const review = reviewOf(r.s);
      if (!review) return [];
      return [
        {
          id: r.s.id,
          day: r.s.day,
          shop: { id: r.s.shopId, name: r.shopName, platform: r.platform, market: r.market },
          buyerName: r.buyerName,
          segmentEndedAt: r.s.segmentEndedAt.toISOString(),
          review,
          rules: r.s.ruleHits,
          evidence: r.s.factEvidence,
          needsAttention: review.rule === "confirmed" || (review.fact === "incorrect" && review.attribution === "person"),
        },
      ];
    }),
  };
}
