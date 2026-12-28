// 今日看板（DESIGN API-DASH-008、FLOW-TODAY、PAGE-TODAY、REQ-DASH-004）：按调用者角色在请求时实时计算，不缓存、不推送。
// 范围：管理员全部店铺；组长负责店铺；员工负责店铺内本人首个认领的会话段，及本人的工单、本人处置的草稿。今天、本月按商户时区切日。
// 口径沿用看板（dashboard/service）：AI 接待段、人工首响（只累计工作时段）、12 小时回复率、工单按时、转人工原因；比率样本不足 MIN_SAMPLE 为 null。
import { TZDate } from "@date-fns/tz";
import { format, subDays } from "date-fns";
import { and, asc, count, desc, eq, gte, inArray, isNull, like, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { MIN_SAMPLE, type Ratio } from "@/contracts/dashboard";
import {
  AGENT_ASSESSMENT_METRICS,
  ASSESSMENT_PLATFORMS,
  SAVED_MINUTES_PER_SEGMENT,
  TODAY_RECENT_AI_LIMIT,
  type AssessmentPlatform,
  type AssessmentProgress,
  type AssessmentTarget,
  type TodayAiAction,
  type TodayAiHelp,
  type TodayAiSummary,
  type TodayKnowledge,
  type TodayLead,
  type TodayMetric,
  type TodayMetricKey,
  type TodayMetricUnit,
  type PersonFigures,
  type TodayPerson,
  type TodayQuality,
  type TodayResponse,
  type TodayShop,
  type TodayShopStatus,
  type TodayTodo,
  type TodayUsage,
  type TodayVoc,
} from "@/contracts/today";
import { ATTRIBUTION_LABEL, ATTRIBUTIONS } from "@/contracts/quality";
import type { VocMoney } from "@/contracts/voc-v2";
import { SHOPEE_KPIS, type ShopMetric } from "@/contracts/shops";
import { duration } from "@/lib/format";
import { HANDOFF_LABEL } from "@/server/ai/draft";
import type { Role } from "@/lib/permissions";
import type { MemberContext } from "@/server/auth/context";
import { ensureCurrentPeriod } from "@/server/billing/periods";
import { isInHours, receptionContext } from "@/server/conversations/hours";
import { pinnedSql, viewCounts, waitingSince } from "@/server/conversations/queries";
import { personalConversations, shopScopedConversations } from "@/server/conversations/scope";
import { AI, AI_RECEIVED, draftStats, firstReplyStats, handoffReasons, lowConfidenceIssues, people as peopleStats, platformMetrics, rangeBounds, ratio, replied12hStats, segmentWhere, ticketStats } from "@/server/dashboard/service";
import { db, schema } from "@/server/db/client";
import { knowledgeBadge } from "@/server/knowledge/badge";
import { scopedTickets, visibleShops } from "@/server/orders/scope";
import { memberCorrect, myQuality, qualityOverview, qualitySummary } from "@/server/quality/service";
import type { StoredMetrics } from "@/server/shops/jobs";
import { issuesOf } from "@/server/shops/service";
import { vocDigest, type VocDigest } from "@/server/voc/digest";
import { vocScope } from "@/server/voc/service";
import { knowledgeCredit } from "./knowledge-credit";
import { guidedSales } from "./sales";
import { assessmentTargets } from "./targets";

type Span = { start: Date; end: Date };
type Bounds = ReturnType<typeof rangeBounds>;

const G = schema.segment;
const C = schema.conversation;
const D = schema.draft;
const A = schema.auditLog;
const T = schema.ticket;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** 等回复会话的截止 = 最早未回买家消息 + 12 小时（与 12 小时回复率同一时限） */
const REPLY_DEADLINE_MS = 12 * HOUR;
/** 「快超时」：截止在 30 分钟内 */
const SOON_MS = 30 * MIN;
const KB = "/reception/knowledge";

/* ---------- 统计范围 ---------- */

/** 只看本人这一档：各项统计只算这个人的；能看负责店铺时为空 */
const ownOnly = (ctx: MemberContext) => (ctx.can("today.team") ? null : ctx.membership.id);

/**
 * 会话段的统计范围，按店铺收窄（同看板）。只看本人时只算本人首个认领的段：
 * 不套工作台的行级条件，会话转交出去后仍算本人认领的段，与看板「按人」一致。
 */
type SegScope = { ctx: MemberContext; extra?: SQL };
function segScope(ctx: MemberContext): SegScope {
  const own = ownOnly(ctx);
  return own ? { ctx, extra: eq(G.firstClaimedBy, own) } : { ctx };
}

/** 按店铺：段数与 AI 接待段的去向（AI 独立解决、转人工都只算 AI 接待段，同看板比率的分子） */
export async function segmentsByShop(s: SegScope, b: Span) {
  return db()
    .select({
      shopId: C.shopId,
      segments: sql<number>`count(*)::int`,
      aiSegments: sql<number>`count(*) filter (where ${AI_RECEIVED})::int`,
      aiEnded: sql<number>`count(*) filter (where ${AI_RECEIVED} and ${G.endedAt} is not null)::int`,
      aiResolved: sql<number>`count(*) filter (where ${AI_RECEIVED} and ${AI})::int`,
      handedOff: sql<number>`count(*) filter (where ${AI_RECEIVED} and ${G.handedOff})::int`,
    })
    .from(G)
    .innerJoin(C, eq(C.id, G.conversationId))
    .where(and(segmentWhere(s.ctx, b), s.extra))
    .groupBy(C.shopId);
}

type SegTotals = { segments: number; aiSegments: number; aiEnded: number; aiResolved: number; handedOff: number };
const totals = (rows: SegTotals[]): SegTotals =>
  rows.reduce((t, r) => ({ segments: t.segments + r.segments, aiSegments: t.aiSegments + r.aiSegments, aiEnded: t.aiEnded + r.aiEnded, aiResolved: t.aiResolved + r.aiResolved, handedOff: t.handedOff + r.handedOff }), {
    segments: 0,
    aiSegments: 0,
    aiEnded: 0,
    aiResolved: 0,
    handedOff: 0,
  });

export async function segStats(s: SegScope, b: Span) {
  const [byShop, replies, r12] = await Promise.all([segmentsByShop(s, b), firstReplyStats(s.ctx, b, s.extra), replied12hStats(s.ctx, b, s.extra)]);
  return { byShop, total: totals(byShop), replies, r12 };
}
type SegStats = Awaited<ReturnType<typeof segStats>>;

/* ---------- 我的指标 ---------- */

const METRIC_DEF: Record<TodayMetricKey, { label: string; unit: TodayMetricUnit }> = {
  gmv: { label: "引导 GMV", unit: "money" },
  net_gmv: { label: "引导净 GMV", unit: "money" },
  segments: { label: "会话段", unit: "count" },
  first_reply_avg_sec: { label: "人工首响平均", unit: "seconds" },
  replied_12h_rate: { label: "12 小时回复率", unit: "ratio" },
  transfer_rate: { label: "转交率", unit: "ratio" },
  tickets_resolved: { label: "解决工单", unit: "count" },
  tickets_on_time_rate: { label: "工单按时解决率", unit: "ratio" },
  drafts_sent: { label: "AI 草稿原样发送", unit: "count" },
  drafts_edited_sent: { label: "AI 草稿改后发送", unit: "count" },
  ai_resolution_rate: { label: "AI 独立解决率", unit: "ratio" },
  ai_share: { label: "AI 接待占比", unit: "ratio" },
  handoff_rate: { label: "转人工率", unit: "ratio" },
};

/** 只看本人时不出 AI 接待占比这类全店指标；能看负责店铺时看团队。第二项 = 首次打开时显示 */
const AGENT_METRICS: Array<[TodayMetricKey, boolean]> = [
  ["gmv", true],
  ["net_gmv", true],
  ["segments", true],
  ["first_reply_avg_sec", true],
  ["replied_12h_rate", true],
  ["tickets_on_time_rate", true],
  ["tickets_resolved", false],
  ["transfer_rate", false],
  ["drafts_sent", false],
  ["drafts_edited_sent", false],
];
const TEAM_METRICS: Array<[TodayMetricKey, boolean]> = [
  ["gmv", true],
  ["net_gmv", true],
  ["segments", true],
  ["first_reply_avg_sec", true],
  ["replied_12h_rate", true],
  ["ai_resolution_rate", true],
  ["handoff_rate", true],
  ["tickets_on_time_rate", true],
  ["ai_share", false],
  ["tickets_resolved", false],
  ["transfer_rate", false],
  ["drafts_sent", false],
  ["drafts_edited_sent", false],
];

type MetricValue = { value: number | null; sample: number | null; money?: VocMoney };
type PeriodValues = Record<TodayMetricKey, MetricValue>;

/** 转交：EVT conversation_transferred（看板「按人」同源）；员工只算本人转出的 */
async function transferCount(ctx: MemberContext, b: Span, own: string | null): Promise<number> {
  const [r] = await db()
    .select({ n: count() })
    .from(A)
    .innerJoin(C, sql`${C.id}::text = ${A.targetId}`)
    .where(and(eq(A.merchantId, ctx.merchant.id), eq(A.action, "conversation_transferred"), gte(A.createdAt, b.start), lt(A.createdAt, b.end), shopScopedConversations(ctx), own ? eq(A.actorMembershipId, own) : undefined));
  return r?.n ?? 0;
}

/** 辅助草稿按生成时间落在范围内（看板同口径）；员工只算本人处置的 */
async function draftCounts(ctx: MemberContext, b: Span, own: string | null): Promise<{ sent: number; editedSent: number }> {
  if (!own) {
    const rows = await draftStats(ctx, b);
    return { sent: rows.reduce((s, r) => s + r.sent, 0), editedSent: rows.reduce((s, r) => s + r.editedSent, 0) };
  }
  const [r] = await db()
    .select({ sent: sql<number>`count(*) filter (where ${D.status} = 'sent')::int`, editedSent: sql<number>`count(*) filter (where ${D.status} = 'edited_sent')::int` })
    .from(D)
    .innerJoin(C, eq(C.id, D.conversationId))
    .where(and(shopScopedConversations(ctx), eq(C.buyerKind, "buyer"), eq(D.mode, "assist"), eq(D.disposedBy, own), gte(D.createdAt, b.start), lt(D.createdAt, b.end)));
  return { sent: r?.sent ?? 0, editedSent: r?.editedSent ?? 0 };
}

type TicketStats = Awaited<ReturnType<typeof ticketStats>>;

async function periodValues(ctx: MemberContext, b: Bounds, seg: SegStats | Promise<SegStats>, tk: TicketStats | Promise<TicketStats> = ticketStats(ctx, b, ownOnly(ctx))): Promise<PeriodValues> {
  const own = ownOnly(ctx);
  const [st, tickets, transfers, drafts, guided] = await Promise.all([seg, tk, transferCount(ctx, b, own), draftCounts(ctx, b, own), guidedSales(ctx, b)]);
  const sales = own ? guided.of(own) : guided.total;
  const t = st.total;
  const firstReply = own ? { value: st.replies.byPersonMean.get(own) ?? null, sample: st.replies.byPersonSamples.get(own) ?? 0 } : { value: st.replies.mean, sample: st.replies.samples };
  const r12 = own ? (st.r12.byPerson.get(own) ?? { num: 0, den: 0 }) : st.r12.total;
  const resolved = tickets.res?.resolved ?? 0;
  const rate = (x: Ratio): MetricValue => ({ value: x.rate, sample: x.den });
  const n = (v: number): MetricValue => ({ value: v, sample: null });
  const m = (v: VocMoney): MetricValue => ({ value: v.cny, sample: sales.orders, money: v });
  return {
    gmv: m(sales.gmv),
    net_gmv: m(sales.net),
    segments: n(t.segments),
    first_reply_avg_sec: firstReply,
    replied_12h_rate: rate(ratio(r12.num, r12.den)),
    transfer_rate: rate(ratio(transfers, t.segments)),
    tickets_resolved: n(resolved),
    tickets_on_time_rate: rate(ratio(tickets.res?.onTime ?? 0, resolved - (tickets.res?.noDue ?? 0))),
    drafts_sent: n(drafts.sent),
    drafts_edited_sent: n(drafts.editedSent),
    ai_resolution_rate: rate(ratio(t.aiResolved, t.aiEnded)),
    ai_share: rate(ratio(t.aiSegments, t.segments)),
    handoff_rate: rate(ratio(t.handedOff, t.aiSegments)),
  };
}

const metricsOf = (list: Array<[TodayMetricKey, boolean]>, cur: PeriodValues, prev: PeriodValues): TodayMetric[] =>
  list.map(([key, defaultVisible]) => ({ key, ...METRIC_DEF[key], value: cur[key].value, sample: cur[key].sample, ...(cur[key].money && { money: cur[key].money }), previous: prev[key].value, defaultVisible }));

/* ---------- 等待回复、店铺、积压 ---------- */

type Waiting = { id: string; shopId: string; shopName: string; platform: "shopee" | "tiktok"; buyerName: string; state: string; claimedBy: string | null; since: Date; deadline: number };

/** 看板范围内正在等回复的买家会话（工作台置顶口径：待认领或处理中、买家最后发言晚于本方），带最早未回买家消息 */
async function waitingConversations(ctx: MemberContext): Promise<Waiting[]> {
  const rows = await db()
    .select({ id: C.id, shopId: C.shopId, shopName: schema.shop.name, platform: C.platform, buyerName: C.buyerName, state: C.handlingState, claimedBy: C.claimedBy, lastBuyerAt: C.lastBuyerAt })
    .from(C)
    .innerJoin(schema.shop, eq(schema.shop.id, C.shopId))
    .where(and(ownOnly(ctx) ? personalConversations(ctx) : shopScopedConversations(ctx), eq(C.buyerKind, "buyer"), pinnedSql));
  const since = await waitingSince(rows.map((r) => r.id));
  return rows.map(({ lastBuyerAt, ...r }) => {
    const at = since.get(r.id) ?? lastBuyerAt!;
    return { ...r, since: at, deadline: at.getTime() + REPLY_DEADLINE_MS };
  });
}

/** 授权或同步异常：店铺与连接页需处理项里，除「7 天没有买家消息」「平台回复率低于目标」「授权快到期」之外的都算 */
const HEALTH_ERRORS = new Set(["auth_expired", "borrowed_token_expired", "chat_unavailable", "push_unsubscribed", "backfill_failed"]);

async function scopedShops(ctx: MemberContext) {
  const rows = await db()
    .select({ shop: schema.shop, readOnly: schema.platformApp.readOnly, callbackState: schema.platformApp.callbackState })
    .from(schema.shop)
    .innerJoin(schema.platformApp, eq(schema.platformApp.id, schema.shop.platformAppId))
    .where(and(visibleShops(ctx), ne(schema.shop.status, "disconnected")))
    .orderBy(asc(schema.shop.platform), asc(schema.shop.name));
  return rows.map(({ shop, readOnly, callbackState }) => {
    const issues = issuesOf(shop, null, { readOnly, callbackState });
    const errors = issues.filter((i) => HEALTH_ERRORS.has(i.key));
    const expiring = issues.find((i) => i.key === "auth_expiring");
    const status: TodayShopStatus = errors.length ? "error" : expiring ? "expiring" : "ok";
    return { shop, status, statusDetail: errors.length ? errors.map((i) => i.text).join("；") : (expiring?.text ?? null) };
  });
}

/** 平台口径：回复率对目标、低于目标的店铺表现。取近 7 天窗口（Shopee 四个窗口都是当期值） */
function platformOf(metrics: unknown): Pick<TodayShop, "platformRate" | "kpisBelow"> {
  const m: ShopMetric | null = (metrics as StoredMetrics | null)?.["7d"] ?? null;
  const value = m?.responseRate ?? null;
  const target = m?.target ?? null;
  return {
    platformRate: value === null ? null : { value, target, below: target !== null && value < target },
    kpisBelow: SHOPEE_KPIS.filter((k) => m?.kpis?.[k.key]?.met === false).map((k) => k.label),
  };
}
const belowTarget = (s: TodayShop) => !!s.platformRate?.below || s.kpisBelow.length > 0;
const belowText = (s: TodayShop) => [...(s.platformRate?.below ? ["回复率"] : []), ...s.kpisBelow].join("、");

/* ---------- 质检、团队 ---------- */

async function todayQuality(ctx: MemberContext): Promise<TodayQuality> {
  if (ownOnly(ctx)) {
    const { weeks, totals: q } = await myQuality(ctx);
    return { kind: "mine", weeks, sampled: q.sampled, reviewed: q.reviewed, correct: q.correct, incorrect: q.incorrect, ruleHits: q.ruleHits, unread: q.unread };
  }
  const o = await qualityOverview(ctx);
  return {
    kind: "team",
    week: { start: o.week, end: o.weekEnd },
    sampled: o.totals.sampled,
    reviewed: o.totals.reviewed,
    ruleHitsAgent: o.totals.ruleHitsAgent,
    ruleHitsAi: o.totals.ruleHitsAi,
    weeks: o.aiVsHuman.weeks,
    ai: { pass: o.aiVsHuman.ai.pass, total: o.aiVsHuman.ai.total },
    human: { pass: o.aiVsHuman.human.pass, total: o.aiVsHuman.human.total },
    attribution: ATTRIBUTIONS.map((key) => ({ key, label: ATTRIBUTION_LABEL[key], count: o.attribution[key] }))
      .filter((a) => a.count > 0)
      .sort((x, y) => y.count - x.count),
  };
}

/* ---------- 考核进度 ---------- */

/** 本月按平台对照考核目标线；返回按成员取进度的函数，platforms 是要列出的平台 */
async function assessment(scope: SegScope, platforms: AssessmentPlatform[], month: Bounds) {
  const [targets, byPlatform] = await Promise.all([
    assessmentTargets(scope.ctx.merchant.id),
    Promise.all(platforms.map(async (p) => ({ p, ...(await segStats({ ...scope, extra: and(scope.extra, eq(C.platform, p)) }, month)) }))),
  ]);
  return (memberId: string, only: (p: AssessmentPlatform) => boolean = () => true): AssessmentProgress[] =>
    byPlatform
      .filter(({ p }) => only(p))
      .flatMap(({ p, replies, r12 }) =>
        AGENT_ASSESSMENT_METRICS.map((metric) => {
          const target = targets.find((x) => x.platform === p && x.metric === metric)?.targetValue ?? null;
          const own = r12.byPerson.get(memberId) ?? { num: 0, den: 0 };
          const sample = metric === "first_reply_avg_sec" ? (replies.byPersonSamples.get(memberId) ?? 0) : own.den;
          const value = metric === "first_reply_avg_sec" ? (replies.byPersonMean.get(memberId) ?? null) : own.den ? own.num / own.den : null;
          const enough = sample >= MIN_SAMPLE && value !== null;
          const status = target === null ? "no_target" : !enough ? "insufficient" : (metric === "first_reply_avg_sec" ? value <= target : value >= target) ? "met" : "missed";
          return { platform: p, metric, target, actual: enough ? value : null, sample, status };
        }),
      );
}

/** 组长考核：本月负责店铺的 AI 独立解决率按平台对照目标线，样本是已结束的 AI 接待段；两位组长共管的店两边都算 */
export function leadProgress(targets: AssessmentTarget[], shops: Array<{ id: string; platform: AssessmentPlatform }>, month: Array<SegTotals & { shopId: string }>): AssessmentProgress[] {
  return ASSESSMENT_PLATFORMS.filter((p) => shops.some((s) => s.platform === p)).map((platform) => {
    const t = totals(month.filter((r) => shops.some((s) => s.id === r.shopId && s.platform === platform)));
    const target = targets.find((x) => x.platform === platform && x.metric === "ai_resolution_rate")?.targetValue ?? null;
    const actual = ratio(t.aiResolved, t.aiEnded).rate === null ? null : t.aiResolved / t.aiEnded;
    const status = target === null ? "no_target" : actual === null ? "insufficient" : actual >= target ? "met" : "missed";
    return { platform, metric: "ai_resolution_rate", target, actual, sample: t.aiEnded, status };
  });
}

/** 管理员看的每位组长：按姓名排 */
async function leadsOf(ctx: MemberContext, targets: AssessmentTarget[], month: Array<SegTotals & { shopId: string }>): Promise<TodayLead[]> {
  const rows = await db()
    .select({ id: schema.membership.id, name: schema.user.name, shopId: schema.shop.id, platform: schema.shop.platform })
    .from(schema.membership)
    .innerJoin(schema.user, eq(schema.user.id, schema.membership.userId))
    .innerJoin(schema.membershipShop, eq(schema.membershipShop.membershipId, schema.membership.id))
    .innerJoin(schema.shop, eq(schema.shop.id, schema.membershipShop.shopId))
    .where(and(eq(schema.membership.merchantId, ctx.merchant.id), eq(schema.membership.status, "active"), eq(schema.membership.role, "lead"), ne(schema.shop.status, "disconnected")));
  return [...new Map(rows.map((r) => [r.id, r.name]))]
    .map(([id, name]) => {
      const shops = rows.filter((r) => r.id === id).map((r) => ({ id: r.shopId, platform: r.platform }));
      return { membershipId: id, name, shopCount: shops.length, assessment: leadProgress(targets, shops, month) };
    })
    .sort((x, y) => x.name.localeCompare(y.name, "zh-CN"));
}

/** 每个人在一段时间里的数（看板「团队 › 本月」与数据页「按人统计」同一套算法）；组长的考核另算，这里给 null */
export async function personFigures(ctx: MemberContext, b: Bounds, platforms: AssessmentPlatform[]) {
  const [stats, quality, progressOf, sales, credit] = await Promise.all([
    Promise.all([firstReplyStats(ctx, b), replied12hStats(ctx, b)]).then(([replies, r12]) => peopleStats(ctx, b, replies, r12)),
    ctx.can("dashboard.view") ? memberCorrect(ctx, b.days[0], b.days[b.days.length - 1]) : [],
    assessment({ ctx }, platforms, b),
    guidedSales(ctx, b),
    knowledgeCredit(ctx, b),
  ]);
  const of = (m: { id: string; role: Role; platforms: Set<AssessmentPlatform> }): PersonFigures => {
    const p = stats.find((x) => x.membershipId === m.id);
    const q = quality.find((x) => x.memberId === m.id);
    return {
      segments: p?.segments ?? 0,
      firstReplyAvgSec: p?.firstReplyAvgSec ?? null,
      replied12h: p?.replied12h ?? ratio(0, 0),
      transferRate: p?.transferRate ?? ratio(0, 0),
      ticketsOnTimeRate: p?.ticketsOnTimeRate ?? ratio(0, 0),
      quality: { pass: q?.correct ?? 0, total: (q?.correct ?? 0) + (q?.incorrect ?? 0) },
      sales: sales.of(m.id),
      knowledge: credit(m.id),
      assessment: m.role === "agent" ? progressOf(m.id, (x) => m.platforms.has(x)) : null,
    };
  };
  return { stats, of };
}

/** 负责店铺与组长有交集的启用成员（含组长本人），按手上等回复的会话从多到少 */
async function team(ctx: MemberContext, waiting: Waiting[], seg: SegStats, b: Span, month: Bounds, platforms: AssessmentPlatform[], now: number): Promise<TodayPerson[]> {
  if (!ctx.shopIds?.length) return [];
  const [rows, segs, figures] = await Promise.all([
    db()
      .select({ id: schema.membership.id, name: schema.user.name, role: schema.membership.role, platform: schema.shop.platform })
      .from(schema.membership)
      .innerJoin(schema.user, eq(schema.user.id, schema.membership.userId))
      .innerJoin(schema.membershipShop, eq(schema.membershipShop.membershipId, schema.membership.id))
      .innerJoin(schema.shop, eq(schema.shop.id, schema.membershipShop.shopId))
      .where(and(eq(schema.membership.merchantId, ctx.merchant.id), eq(schema.membership.status, "active"), inArray(schema.membership.role, ["agent", "lead"]), inArray(schema.membershipShop.shopId, ctx.shopIds))),
    db()
      .select({ id: G.firstClaimedBy, n: count() })
      .from(G)
      .innerJoin(C, eq(C.id, G.conversationId))
      .where(segmentWhere(ctx, b))
      .groupBy(G.firstClaimedBy),
    personFigures(ctx, month, platforms),
  ]);
  const members = new Map(rows.map((r) => [r.id, { ...r, platforms: new Set(rows.filter((x) => x.id === r.id).map((x) => x.platform)) }]));
  return [...members.values()]
    .map((m) => {
      const mine = waiting.filter((w) => w.state === "human" && w.claimedBy === m.id);
      const r12 = seg.r12.byPerson.get(m.id) ?? { num: 0, den: 0 };
      return {
        membershipId: m.id,
        name: m.name,
        role: m.role,
        waiting: mine.length,
        late: mine.filter((w) => w.deadline <= now).length,
        soon: mine.filter((w) => w.deadline > now && w.deadline - now <= SOON_MS).length,
        segments: segs.find((s) => s.id === m.id)?.n ?? 0,
        firstReplyAvgSec: seg.replies.byPersonMean.get(m.id) ?? null,
        replied12h: ratio(r12.num, r12.den),
        month: figures.of(m),
      };
    })
    .sort((x, y) => y.waiting - x.waiting || y.segments - x.segments || x.name.localeCompare(y.name, "zh-CN"));
}

/* ---------- 知识库 ---------- */

const KNOWLEDGE_GAPS = 5;

async function knowledgeState(ctx: MemberContext, week: Span, pending: number): Promise<TodayKnowledge> {
  const Q = schema.knowledgeQa;
  const E = schema.experienceCard;
  const [[qa], [cards], gaps] = await Promise.all([
    db()
      .select({ n: count(), added: sql<number>`count(*) filter (where ${Q.publishedAt} >= ${week.start})::int` })
      .from(Q)
      .where(and(eq(Q.merchantId, ctx.merchant.id), eq(Q.status, "published"))),
    db()
      .select({ n: count(), added: sql<number>`count(*) filter (where ${E.publishedAt} >= ${week.start})::int` })
      .from(E)
      .where(and(eq(E.merchantId, ctx.merchant.id), eq(E.status, "published"))),
    lowConfidenceIssues(ctx, week),
  ]);
  return {
    qaPublished: qa.n,
    cardsPublished: cards.n,
    added: qa.added + cards.added,
    pending,
    gaps: {
      segments: gaps.reduce((n, g) => n + g.n, 0),
      items: gaps.slice(0, KNOWLEDGE_GAPS).map((g) => ({ key: g.categoryId ?? "none", label: g.name ?? "还没归类", count: g.n })),
    },
  };
}

/* ---------- 管理员「AI 用量」 ---------- */

async function aiUsage(ctx: MemberContext, week: Span): Promise<TodayUsage> {
  const [period, [recent]] = await Promise.all([
    ensureCurrentPeriod(ctx.merchant.id),
    db().select({ n: count() }).from(D).where(and(eq(D.merchantId, ctx.merchant.id), gte(D.createdAt, week.start))),
  ]);
  const total = period.quota + period.topupQuota;
  return { used: period.draftsUsed, total, remaining: Math.max(0, total - period.draftsUsed), perDay: Math.round(recent.n / 7), periodEnd: period.periodEnd.toISOString() };
}

/* ---------- 员工「AI 帮我」 ---------- */

async function aiHelp(ctx: MemberContext, scope: SegScope, month: Bounds, drafts: Pick<TodayAiHelp, "draftsSent" | "draftsEditedSent">): Promise<TodayAiHelp> {
  const U = schema.assistantUsage;
  const me = ctx.membership.id;
  const [[first], [asked]] = await Promise.all([
    db()
      .select({ n: count() })
      .from(G)
      .innerJoin(C, eq(C.id, G.conversationId))
      .where(and(segmentWhere(scope.ctx, month), scope.extra, eq(G.aiReplied, true))),
    db()
      .select({ n: sql<number>`coalesce(sum(${U.questions}), 0)::int` })
      .from(U)
      .where(and(eq(U.merchantId, ctx.merchant.id), eq(U.membershipId, me), gte(U.day, month.days[0]))),
  ]);
  return { ...drafts, aiFirst: first.n, asked: asked.n };
}

/** 质检、买家之声算不出来时看板照常出，只是不带那一块 */
const optional = <T>(what: string, ctx: MemberContext, p: Promise<T>): Promise<T | null> =>
  p.catch((err) => {
    console.warn(JSON.stringify({ t: new Date().toISOString(), level: "warn", msg: `today ${what} failed`, merchantId: ctx.merchant.id, err: err instanceof Error ? err.message : String(err) }));
    return null;
  });

/** 知识审核积压：待审核的问答候选 + 待审核的学习任务（组长只算负责店铺的任务）；待确认产品 = 会话学习里产品没认准的 */
async function reviewBacklog(ctx: MemberContext) {
  const Q = schema.knowledgeQa;
  const L = schema.learningTask;
  const shops = ctx.shopIds === null ? undefined : ctx.shopIds.length ? inArray(L.shopId, ctx.shopIds) : sql`false`;
  const [[qa], [tasks]] = await Promise.all([
    db()
      .select({ n: count(), oldest: sql`min(${Q.createdAt})`.mapWith(Q.createdAt) })
      .from(Q)
      .where(and(eq(Q.merchantId, ctx.merchant.id), eq(Q.status, "pending"))),
    db()
      .select({ n: count(), product: sql<number>`count(*) filter (where ${L.kind} = 'conversation' and ${L.productStatus} <> 'identified')::int`, oldest: sql`min(${L.createdAt})`.mapWith(L.createdAt) })
      .from(L)
      .where(and(eq(L.merchantId, ctx.merchant.id), eq(L.status, "pending_review"), shops)),
  ]);
  const oldest = [qa?.oldest, tasks?.oldest].filter((x): x is Date => x instanceof Date).sort((x, y) => x.getTime() - y.getTime())[0] ?? null;
  return { qa: qa?.n ?? 0, tasks: tasks?.n ?? 0, product: tasks?.product ?? 0, oldest };
}

type Backlog = Awaited<ReturnType<typeof reviewBacklog>>;
const waitedText = (since: Date | null, now: number) => (since ? (now - since.getTime() < DAY ? "不到 1 天" : `${Math.floor((now - since.getTime()) / DAY)} 天`) : "—");

function backlogTodo(key: "review_backlog" | "knowledge_backlog", k: Backlog, now: number): TodayTodo {
  const total = k.qa + k.tasks;
  const parts = [`问答待审核 ${k.qa}`, `学习任务待审核 ${k.tasks}${k.product ? `（待确认产品 ${k.product}）` : ""}`];
  return {
    key,
    label: "知识审核积压",
    count: total,
    detail: total ? `${parts.join(" · ")} · 最久等了 ${waitedText(k.oldest, now)}` : "没有待审核的问答和学习任务",
    href: `${KB}?tab=review`,
  };
}

/* ---------- AI 动态 ---------- */

/** 今天 Agent 跑完（成功结束）的运行；组长只算负责店铺的学习任务 */
function agentRunWhere(ctx: MemberContext, since: Date): SQL {
  const R = schema.agentRun;
  const L = schema.learningTask;
  const shops = ctx.shopIds === null ? undefined : ctx.shopIds.length ? inArray(L.shopId, ctx.shopIds) : sql`false`;
  return and(eq(R.merchantId, ctx.merchant.id), eq(R.status, "succeeded"), gte(R.finishedAt, since), shops)!;
}

async function agentRunCount(ctx: MemberContext, since: Date): Promise<number> {
  const R = schema.agentRun;
  const [r] = await db().select({ n: count() }).from(R).leftJoin(schema.learningTask, eq(schema.learningTask.id, R.learningTaskId)).where(agentRunWhere(ctx, since));
  return r?.n ?? 0;
}

/** 最近的 AI 动作（今天起，按时间倒序最多 TODAY_RECENT_AI_LIMIT 条）：自动回复、辅助草稿、转人工、按经验卡建的工单、Agent 跑完的任务 */
async function recentAiActions(ctx: MemberContext, since: Date): Promise<TodayAiAction[]> {
  const limit = TODAY_RECENT_AI_LIMIT;
  const S = schema.shop;
  const R = schema.agentRun;
  const L = schema.learningTask;
  const [drafts, handoffs, tickets, runs] = await Promise.all([
    db()
      .select({ at: D.createdAt, mode: D.mode, conversationId: C.id, buyerName: C.buyerName, shopName: S.name })
      .from(D)
      .innerJoin(C, eq(C.id, D.conversationId))
      .innerJoin(S, eq(S.id, C.shopId))
      .where(and(eq(D.merchantId, ctx.merchant.id), shopScopedConversations(ctx), eq(C.buyerKind, "buyer"), gte(D.createdAt, since), or(eq(D.mode, "assist"), and(eq(D.mode, "auto"), eq(D.status, "sent")))))
      .orderBy(desc(D.createdAt))
      .limit(limit),
    db()
      .select({ at: A.createdAt, reason: sql<string | null>`${A.data}->>'reason'`, conversationId: C.id, buyerName: C.buyerName, shopName: S.name })
      .from(A)
      .innerJoin(C, sql`${C.id}::text = ${A.targetId}`)
      .innerJoin(S, eq(S.id, C.shopId))
      .where(and(eq(A.merchantId, ctx.merchant.id), eq(A.action, "handoff"), eq(A.targetType, "conversation"), gte(A.createdAt, since), shopScopedConversations(ctx)))
      .orderBy(desc(A.createdAt))
      .limit(limit),
    // AI 自动回复后按经验卡分支建的「内部确认」工单（dedupe_key 以 card: 开头）
    db()
      .select({ at: T.createdAt, id: T.id, number: T.number, shopName: S.name })
      .from(T)
      .innerJoin(S, eq(S.id, T.shopId))
      .where(and(scopedTickets(ctx), like(T.dedupeKey, "card:%"), gte(T.createdAt, since)))
      .orderBy(desc(T.createdAt))
      .limit(limit),
    db()
      .select({ at: R.finishedAt, purpose: R.purpose, taskId: R.learningTaskId, shopName: S.name })
      .from(R)
      .leftJoin(L, eq(L.id, R.learningTaskId))
      .leftJoin(S, eq(S.id, L.shopId))
      .where(agentRunWhere(ctx, since))
      .orderBy(desc(R.finishedAt))
      .limit(limit),
  ]);
  const items: TodayAiAction[] = [
    ...drafts.map((d) => ({
      at: d.at.toISOString(),
      kind: d.mode === "auto" ? ("sent" as const) : ("draft" as const),
      label: d.mode === "auto" ? `AI 回复了 ${d.buyerName}` : `AI 给 ${d.buyerName} 起草了回复`,
      shopName: d.shopName,
      href: `/wb/${d.conversationId}`,
    })),
    ...handoffs.map((h) => ({ at: h.at.toISOString(), kind: "handoff" as const, label: `${h.buyerName} 转人工：${h.reason ? (HANDOFF_LABEL[h.reason] ?? h.reason) : "未记录原因"}`, shopName: h.shopName, href: `/wb/${h.conversationId}` })),
    ...tickets.map((t) => ({ at: t.at.toISOString(), kind: "ticket" as const, label: `AI 按经验卡建了工单 ${t.number}`, shopName: t.shopName, href: `/tickets/${t.id}` })),
    ...runs.map((r) => ({
      at: r.at!.toISOString(),
      kind: "agent" as const,
      label: r.purpose === "card_review" ? "Agent 体检完一张经验卡" : "Agent 分析完一条学习任务",
      shopName: r.shopName,
      href: r.taskId ? `${KB}?tab=review&task=${r.taskId}` : null,
    })),
  ];
  return items.sort((x, y) => y.at.localeCompare(x.at)).slice(0, limit);
}

/* ---------- 买家之声 ---------- */

/** 今日看板的「买家之声这周的变化」：只给页面要的字段 */
function todayVoc(d: VocDigest): TodayVoc {
  return { week: d.week, spikes: d.spikes, structure: d.structure, other: d.other, href: d.href, ...(d.items && { items: d.items }), ...(d.top && { top: d.top }) };
}

/* ---------- 入口 ---------- */

export async function today(ctx: MemberContext): Promise<TodayResponse> {
  // 看哪一版：只看本人；看负责店铺；全部店铺（管理员）
  const role: Role = ownOnly(ctx) ? "agent" : ctx.shopIds === null ? "admin" : "lead";
  const me = ctx.membership.id;
  const tz = ctx.merchant.timezone;
  const nowDate = new Date();
  const now = nowDate.getTime();
  const range = (preset: "today" | "7d" | "this_month" | "last_month") => rangeBounds({ preset }, tz, nowDate);
  const day = range("today");
  const scope = segScope(ctx);
  const isAgent = role === "agent";

  const [shops, waiting, todaySeg, tickets] = await Promise.all([scopedShops(ctx), waitingConversations(ctx), segStats(scope, day), ticketStats(ctx, day, ownOnly(ctx))]);
  const due6h = tickets.snap?.due6h ?? 0;
  const overdueTickets = tickets.snap?.overdue ?? 0;

  const waitingByShop = new Map<string, number>();
  for (const w of waiting) waitingByShop.set(w.shopId, (waitingByShop.get(w.shopId) ?? 0) + 1);
  const shopCards: TodayShop[] = shops.map(({ shop, status, statusDetail }) => {
    const seg = todaySeg.byShop.find((r) => r.shopId === shop.id);
    const r12 = todaySeg.r12.byShop.get(shop.id) ?? { num: 0, den: 0 };
    return {
      shopId: shop.id,
      name: shop.name,
      platform: shop.platform,
      market: shop.market,
      status,
      statusDetail,
      segments: seg?.segments ?? 0,
      waiting: waitingByShop.get(shop.id) ?? 0,
      aiResolved: seg?.aiResolved ?? 0,
      handedOff: seg?.handedOff ?? 0,
      firstReplyAvgSec: todaySeg.replies.byShopMean.get(shop.id) ?? null,
      replied12h: ratio(r12.num, r12.den),
      ...platformOf(shop.metrics),
    };
  });
  const scopeLabel = role === "admin" ? `全部 ${shops.length} 家店` : isAgent ? `负责 ${shops.length} 家店 · 只看本人` : `负责 ${shops.length} 家店`;
  const todayTotal = todaySeg.total;
  const aiBase: Pick<TodayAiSummary, "aiShare" | "aiResolved" | "handedOff"> = { aiShare: ratio(todayTotal.aiSegments, todayTotal.segments), aiResolved: todayTotal.aiResolved, handedOff: todayTotal.handedOff };
  const platforms = ASSESSMENT_PLATFORMS.filter((p) => shops.some((s) => s.shop.platform === p));
  const common = { role, generatedAt: nowDate.toISOString(), timezone: tz, date: day.days[0], scopeLabel, shopCount: shops.length, shops: shopCards };

  if (isAgent) {
    const month = range("this_month");
    const lastMonth = range("last_month");
    const mine = waiting.filter((w) => w.state === "human" && w.claimedBy === me).sort((x, y) => x.deadline - y.deadline);
    const [cur, prev, pendingDrafts, progressOf, toConfirm, quality, credit] = await Promise.all([
      periodValues(ctx, month, segStats(scope, month)),
      periodValues(ctx, lastMonth, segStats(scope, lastMonth)),
      db()
        .select({ n: sql<number>`count(distinct ${D.conversationId})::int`, oldest: sql`min(${D.createdAt})`.mapWith(D.createdAt) })
        .from(D)
        .innerJoin(C, eq(C.id, D.conversationId))
        .where(and(personalConversations(ctx), eq(C.buyerKind, "buyer"), ne(C.handlingState, "closed"), eq(D.mode, "assist"), eq(D.status, "generated")))
        .then((r) => r[0]),
      assessment(scope, platforms, month),
      knowledgeBadge(ctx),
      ctx.can("data.own") ? optional("quality", ctx, todayQuality(ctx)) : null,
      knowledgeCredit(ctx, month),
    ]);
    const first = mine[0];
    const remaining = first ? Math.floor((first.deadline - now) / 1000) : 0;
    const todos: TodayTodo[] = [
      {
        key: "my_waiting",
        label: "等我回复",
        count: mine.length,
        detail: !first ? "没有等你回复的买家" : remaining >= 0 ? `最急一条还剩 ${duration(remaining)} 到 12 小时回复时限` : `最急一条已超过 12 小时回复时限 ${duration(-remaining)}`,
        href: "/wb?view=mine",
      },
      {
        key: "my_drafts",
        label: "待处置 AI 草稿",
        count: pendingDrafts?.n ?? 0,
        detail: pendingDrafts?.n && pendingDrafts.oldest ? `负责店铺里等人确认的 AI 草稿，最早一份等了 ${duration((now - pendingDrafts.oldest.getTime()) / 1000)}` : "没有等你确认的 AI 草稿",
        href: "/wb?view=ai",
      },
      { key: "my_tickets", label: "我的未结工单", count: tickets.snap?.open ?? 0, detail: tickets.snap?.open ? `6 小时内到期 ${due6h} · 已超时 ${overdueTickets}` : "没有未结工单", href: "/tickets" },
      { key: "my_confirm", label: "待我确认的知识", count: toConfirm, detail: toConfirm ? "AI 从你的会话里学到的，确认后才给 AI 用" : "没有要你确认的知识", href: `${KB}?tab=confirm` },
    ];

    return {
      ...common,
      todos,
      metrics: metricsOf(AGENT_METRICS, cur, prev),
      aiSummary: { ...aiBase, handoffTop: [], agentRuns: 0, recent: [], monthValue: null },
      aiHelp: await aiHelp(ctx, scope, month, { draftsSent: cur.drafts_sent.value ?? 0, draftsEditedSent: cur.drafts_edited_sent.value ?? 0 }),
      knowledgeCredit: credit(me),
      quality,
      usage: null,
      people: null,
      knowledge: null,
      platformMetrics: [],
      assessmentProgress: progressOf(me),
      leads: null,
      assessmentTargets: null,
    };
  }

  // 组长、管理员：近 7 天对再前 7 天（只看今天时比率大多样本不足）
  const week = range("7d");
  const localDate = (daysAgo: number) => format(subDays(new TZDate(now, tz), daysAgo), "yyyy-MM-dd");
  const weekBefore = rangeBounds({ from: localDate(13), to: localDate(7) }, tz, nowDate);
  const month = range("this_month");
  const [cur, prev, reasons, runs, recent, backlog, counts, rc, targets, monthByShop, monthReasons, unmapped, digest, quality, qualityTodo, people, platform] = await Promise.all([
    periodValues(ctx, week, segStats(scope, week)),
    periodValues(ctx, weekBefore, segStats(scope, weekBefore)),
    handoffReasons(ctx, day),
    agentRunCount(ctx, day.start),
    role === "lead" ? recentAiActions(ctx, day.start) : [],
    ctx.can("knowledge.manage") ? reviewBacklog(ctx) : null,
    viewCounts(ctx),
    receptionContext(ctx.merchant.id),
    assessmentTargets(ctx.merchant.id),
    segmentsByShop(scope, month),
    role === "admin" ? handoffReasons(ctx, month) : [],
    role === "admin"
      ? db()
          .select({ n: count(), shops: sql<number>`count(distinct ${schema.productListing.shopId})::int` })
          .from(schema.productListing)
          .where(and(eq(schema.productListing.merchantId, ctx.merchant.id), isNull(schema.productListing.productId)))
          .then((r) => r[0])
      : null,
    ctx.can("dashboard.view") ? optional("voc digest", ctx, vocDigest(vocScope(ctx), nowDate)) : null,
    ctx.can("dashboard.view") ? optional("quality", ctx, todayQuality(ctx)) : null,
    ctx.can("dashboard.view") ? qualitySummary(ctx) : null,
    role === "lead" ? team(ctx, waiting, todaySeg, day, month, platforms, now) : null,
    platformMetrics(ctx, "7d"),
  ]);
  const monthSeg = role === "admin" ? totals(monthByShop) : null;
  const aiSummary: TodayAiSummary = {
    ...aiBase,
    handoffTop: reasons.slice(0, 3),
    agentRuns: runs,
    recent,
    monthValue: monthSeg
      ? { aiSegments: monthSeg.aiSegments, aiShare: ratio(monthSeg.aiSegments, monthSeg.segments), aiResolved: monthSeg.aiResolved, savedMinutes: monthSeg.aiResolved * SAVED_MINUTES_PER_SEGMENT, handoffTop: monthReasons.slice(0, 5) }
      : null,
  };
  const voc = digest && todayVoc(digest);
  const base = { ...common, metrics: metricsOf(TEAM_METRICS, cur, prev), aiSummary, aiHelp: null, knowledgeCredit: null, usage: null, assessmentProgress: null, leads: null, assessmentTargets: targets, voc, quality, people, platformMetrics: platform, knowledge: null };

  if (role === "lead") {
    // 超时未回：处理中、买家已等过接待时限（工作台标红的同一判定，只在工作时间内算）
    const inHours = isInHours(rc, nowDate);
    const overdueHuman = inHours ? waiting.filter((w) => w.state === "human" && now - w.since.getTime() > rc.responseSlaMinutes * MIN).length : 0;
    const todos: TodayTodo[] = [
      { key: "unclaimed_overdue", label: "待认领与超时未回", count: counts.queue + overdueHuman, detail: `待认领 ${counts.queue} · 处理中超过 ${rc.responseSlaMinutes} 分钟未回 ${overdueHuman}`, href: "/wb?view=queue" },
      ...(backlog ? [backlogTodo("review_backlog", backlog, now)] : []),
      { key: "tickets_due", label: "即将超时与已超时工单", count: due6h + overdueTickets, detail: due6h + overdueTickets ? `6 小时内到期 ${due6h} · 已超时 ${overdueTickets}` : "6 小时内没有到期的工单", href: "/tickets" },
      ...(qualityTodo ? [{
        key: "quality_review" as const,
        label: "质检待复核",
        count: qualityTodo.todo,
        detail: [qualityTodo.todo ? "近 4 周抽到还没复核的会话" : "抽到的会话都复核完了", ...(qualityTodo.openHits ? [`另有平台规则命中 ${qualityTodo.openHits} 次未处理`] : [])].join(" · "),
        href: "/quality",
      }] : []),
      ...(ctx.can("dashboard.view") ? [{ key: "voc_unclaimed" as const, label: "买家之声待认领", count: voc?.items?.unclaimed ?? 0, detail: voc?.items?.open ? `未关闭的事项共 ${voc.items.open} 件` : "没有未关闭的事项", href: "/voc?view=follow" }] : []),
    ];
    const progress = leadProgress(targets, shops.map((s) => ({ id: s.shop.id, platform: s.shop.platform })), monthByShop);
    const withMine = people?.map((p) => (p.membershipId === me ? { ...p, month: { ...p.month, assessment: progress } } : p)) ?? null;
    return { ...base, todos, people: withMine, assessmentProgress: progress, knowledge: backlog && (await optional("knowledge", ctx, knowledgeState(ctx, week, backlog.qa + backlog.tasks))) };
  }

  const expiring = shops.filter((s) => s.status === "expiring");
  const broken = shops.filter((s) => s.status === "error");
  const unhealthy = [...broken, ...expiring];
  const below = shopCards.filter(belowTarget);
  const todos: TodayTodo[] = [
    {
      key: "shop_health",
      label: "授权与同步",
      count: unhealthy.length,
      detail: unhealthy.length ? `授权 7 天内到期 ${expiring.length} · 授权或同步异常 ${broken.length}` : `全部 ${shops.length} 家店正常`,
      href: "/shops",
    },
    {
      key: "platform_below",
      label: "平台指标没达标的店",
      count: below.length,
      detail: below.length ? below.slice(0, 2).map((s) => `${s.name} ${belowText(s)}`).join("；") + (below.length > 2 ? "；等" : "") : "取到的指标都达到平台目标",
      href: "/dashboard#shop-performance",
    },
    {
      key: "unmapped_products",
      label: "未对应产品的平台商品",
      count: unmapped?.n ?? 0,
      detail: unmapped?.n ? `涉及 ${unmapped.shops} 家店，卖家 SKU 没对应到产品清单` : "平台商品都已对应到产品清单",
      href: `${KB}?tab=products&ptab=bundles`,
    },
    ...(backlog ? [backlogTodo("knowledge_backlog", backlog, now)] : []),
  ];
  return { ...base, todos, usage: await aiUsage(ctx, week), leads: await leadsOf(ctx, targets, monthByShop) };
}
