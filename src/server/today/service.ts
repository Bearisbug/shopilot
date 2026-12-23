// 今日看板（DESIGN API-DASH-008、FLOW-TODAY、PAGE-TODAY、REQ-DASH-004）：按调用者角色在请求时实时计算，不缓存、不推送。
// 范围：管理员全部店铺；组长负责店铺；员工负责店铺内本人首个认领的会话段，及本人的工单、本人处置的草稿。今天、本月按商户时区切日。
// 口径沿用看板（dashboard/service）：AI 接待段、人工首响（只累计工作时段）、12 小时回复率、工单按时、转人工原因；比率样本不足 MIN_SAMPLE 为 null。
import { and, asc, count, desc, eq, gte, inArray, isNull, like, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { MIN_SAMPLE, type Ratio } from "@/contracts/dashboard";
import {
  ASSESSMENT_PLATFORMS,
  SAVED_MINUTES_PER_SEGMENT,
  TODAY_RECENT_AI_LIMIT,
  type AssessmentProgress,
  type TodayAiAction,
  type TodayAiSummary,
  type TodayBriefLine,
  type TodayMetric,
  type TodayMetricKey,
  type TodayMetricUnit,
  type TodayQueueItem,
  type TodayResponse,
  type TodayShop,
  type TodayShopStatus,
  type TodayTodo,
  type TodayVoc,
} from "@/contracts/today";
import { duration } from "@/lib/format";
import { HANDOFF_LABEL } from "@/server/ai/draft";
import type { Role } from "@/lib/permissions";
import type { MemberContext } from "@/server/auth/context";
import { isInHours, receptionContext } from "@/server/conversations/hours";
import { pinnedSql, viewCounts, waitingSince } from "@/server/conversations/queries";
import { personalConversations, shopScopedConversations } from "@/server/conversations/scope";
import { AI, AI_RECEIVED, draftStats, firstReplyStats, handoffReasons, rangeBounds, ratio, replied12hStats, segmentWhere, ticketStats } from "@/server/dashboard/service";
import { db, schema } from "@/server/db/client";
import { scopedTickets, visibleShops } from "@/server/orders/scope";
import { issuesOf } from "@/server/shops/service";
import { vocDigest, type VocDigest } from "@/server/voc/digest";
import { vocScope } from "@/server/voc/service";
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
/** 待处理队列的截止 = 最早未回买家消息 + 12 小时（与 12 小时回复率同一时限） */
const REPLY_DEADLINE_MS = 12 * HOUR;
/** 组长简报的「即将超时」：截止在 30 分钟内 */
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
async function segmentsByShop(s: SegScope, b: Span) {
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

async function segStats(s: SegScope, b: Span) {
  const [byShop, replies, r12] = await Promise.all([segmentsByShop(s, b), firstReplyStats(s.ctx, b, s.extra), replied12hStats(s.ctx, b, s.extra)]);
  return { byShop, total: totals(byShop), replies, r12 };
}
type SegStats = Awaited<ReturnType<typeof segStats>>;

/* ---------- 我的指标 ---------- */

const METRIC_DEF: Record<TodayMetricKey, { label: string; unit: TodayMetricUnit }> = {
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

type MetricValue = { value: number | null; sample: number | null };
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
  const [st, tickets, transfers, drafts] = await Promise.all([seg, tk, transferCount(ctx, b, own), draftCounts(ctx, b, own)]);
  const t = st.total;
  const firstReply = own ? { value: st.replies.byPersonMean.get(own) ?? null, sample: st.replies.byPersonSamples.get(own) ?? 0 } : { value: st.replies.mean, sample: st.replies.samples };
  const r12 = own ? (st.r12.byPerson.get(own) ?? { num: 0, den: 0 }) : st.r12.total;
  const resolved = tickets.res?.resolved ?? 0;
  const rate = (x: Ratio): MetricValue => ({ value: x.rate, sample: x.den });
  const n = (v: number): MetricValue => ({ value: v, sample: null });
  return {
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
  list.map(([key, defaultVisible]) => ({ key, ...METRIC_DEF[key], value: cur[key].value, sample: cur[key].sample, previous: prev[key].value, defaultVisible }));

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

/* ---------- 简报 ---------- */

type Part = TodayBriefLine[number];
const t = (text: string): Part => ({ text });
const b = (text: string | number, tone?: "error" | "warning"): Part => ({ text: String(text), strong: true, ...(tone ? { tone } : {}) });
const pct = (r: number) => `${Number((r * 100).toFixed(1))}%`;
const rateText = (r: Ratio) => (r.rate === null ? `数据不足（n=${r.den}）` : pct(r.rate));

function noShopBriefing(role: MemberContext["membership"]["role"]): TodayBriefLine[] {
  if (role !== "admin") return [[t("你还没有负责的店铺，请联系管理员在「团队与权限」里分配。")]];
  return [
    [t("还没有接入店铺：接好 Shopee 或 TikTok Shop 店铺后，买家消息和 AI 接待会每天汇总到这里。")],
    [t("店铺接好后，系统会自动同步各店的授权状态与平台回复率。")],
    [t("可以先到「接待设置」录入常用问答，买家进线后 AI 就能起草回复。")],
  ];
}

function ticketsClause(due6h: number, overdue: number): Part[] {
  if (due6h + overdue === 0) return [t("；6 小时内没有到期的工单。")];
  const out: Part[] = [t("；你的工单 "), b(due6h), t(" 张 6 小时内到期")];
  if (overdue) out.push(t("、"), b(overdue, "error"), t(" 张已超时"));
  out.push(t("。"));
  return out;
}

/* ---------- 买家之声 ---------- */

/** 今日看板的「买家之声这周的变化」：只给页面要的字段 */
function todayVoc(d: VocDigest): TodayVoc {
  return { week: d.week, judgedToday: d.judgedToday, spikes: d.spikes, structure: d.structure, other: d.other, href: d.href, ...(d.items && { items: d.items }), ...(d.top && { top: d.top }) };
}

/** 判定那周之后的周一，日报加一行确认突增：交给谁、问题率与前 4 周（按段数判的写段数） */
function vocBriefLine(d: VocDigest): TodayBriefLine | null {
  if (!d.judgedToday) return null;
  const confirmed = d.spikes.filter((s) => s.state === "confirm");
  if (!confirmed.length) return [t("买家之声上周没有确认的突增。")];
  const parts: Part[] = [t("确认突增：")];
  confirmed.slice(0, 2).forEach((s, i) => {
    const figure = s.rate !== null && s.baseRate !== null ? `${s.rate}‰，前 4 周 ${s.baseRate}‰` : `${s.count} 段，前 4 周平均 ${s.base} 段`;
    parts.push(...(i ? [t("；")] : []), b(s.name, "warning"), t(`，已推给${s.team}（${figure}）`));
  });
  parts.push(t(confirmed.length > 2 ? `；另有 ${confirmed.length - 2} 条，见下方买家之声。` : "。"));
  return parts;
}

/* ---------- 入口 ---------- */

export async function today(ctx: MemberContext): Promise<TodayResponse> {
  // 看哪一版：只看本人；看负责店铺；全部店铺（管理员）
  const role: Role = ownOnly(ctx) ? "agent" : ctx.shopIds === null ? "admin" : "lead";
  const me = ctx.membership.id;
  const tz = ctx.merchant.timezone;
  const nowDate = new Date();
  const now = nowDate.getTime();
  const range = (preset: "today" | "yesterday" | "this_month" | "last_month") => rangeBounds({ preset }, tz, nowDate);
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
    };
  });
  const scopeLabel = role === "admin" ? `全部 ${shops.length} 家店` : isAgent ? `负责 ${shops.length} 家店 · 只看本人` : `负责 ${shops.length} 家店`;
  const todayTotal = todaySeg.total;
  const aiBase: Pick<TodayAiSummary, "aiShare" | "aiResolved" | "handedOff"> = { aiShare: ratio(todayTotal.aiSegments, todayTotal.segments), aiResolved: todayTotal.aiResolved, handedOff: todayTotal.handedOff };
  const common = { role, generatedAt: nowDate.toISOString(), timezone: tz, date: day.days[0], scopeLabel, shopCount: shops.length, shops: shopCards };

  if (isAgent) {
    const month = range("this_month");
    const lastMonth = range("last_month");
    const mine = waiting.filter((w) => w.state === "human" && w.claimedBy === me).sort((x, y) => x.deadline - y.deadline);
    const platforms = ASSESSMENT_PLATFORMS.filter((p) => shops.some((s) => s.shop.platform === p));
    const [cur, prev, pendingDrafts, targets, byPlatform] = await Promise.all([
      periodValues(ctx, month, segStats(scope, month)),
      periodValues(ctx, lastMonth, segStats(scope, lastMonth)),
      db()
        .select({ n: sql<number>`count(distinct ${D.conversationId})::int`, oldest: sql`min(${D.createdAt})`.mapWith(D.createdAt) })
        .from(D)
        .innerJoin(C, eq(C.id, D.conversationId))
        .where(and(personalConversations(ctx), eq(C.buyerKind, "buyer"), ne(C.handlingState, "closed"), eq(D.mode, "assist"), eq(D.status, "generated")))
        .then((r) => r[0]),
      assessmentTargets(ctx.merchant.id),
      Promise.all(platforms.map(async (p) => ({ p, ...(await segStats({ ...scope, extra: and(scope.extra, eq(C.platform, p)) }, month)) }))),
    ]);
    const withDraft = new Set(
      mine.length
        ? (await db().selectDistinct({ id: D.conversationId }).from(D).where(and(inArray(D.conversationId, mine.map((w) => w.id)), eq(D.status, "generated")))).map((r) => r.id)
        : [],
    );
    const pendingQueue: TodayQueueItem[] = mine.map((w) => ({
      conversationId: w.id,
      buyerName: w.buyerName,
      shopName: w.shopName,
      platform: w.platform,
      oldestUnrepliedAt: w.since.toISOString(),
      deadlineAt: new Date(w.deadline).toISOString(),
      remainingSec: Math.floor((w.deadline - now) / 1000),
      hasDraft: withDraft.has(w.id),
      href: `/wb/${w.id}`,
    }));
    const assessmentProgress: AssessmentProgress[] = byPlatform.flatMap(({ p, replies, r12 }) =>
      (["first_reply_avg_sec", "replied_12h_rate"] as const).map((metric) => {
        const target = targets.find((x) => x.platform === p && x.metric === metric)?.targetValue ?? null;
        const own = r12.byPerson.get(me) ?? { num: 0, den: 0 };
        const sample = metric === "first_reply_avg_sec" ? (replies.byPersonSamples.get(me) ?? 0) : own.den;
        const value = metric === "first_reply_avg_sec" ? (replies.byPersonMean.get(me) ?? null) : own.den ? own.num / own.den : null;
        const enough = sample >= MIN_SAMPLE && value !== null;
        const status = target === null ? "no_target" : !enough ? "insufficient" : (metric === "first_reply_avg_sec" ? value <= target : value >= target) ? "met" : "missed";
        return { platform: p, metric, target, actual: enough ? value : null, sample, status };
      }),
    );

    const first = pendingQueue[0];
    const todos: TodayTodo[] = [
      {
        key: "my_waiting",
        label: "等我回复",
        count: pendingQueue.length,
        detail: !first ? "没有等你回复的买家" : first.remainingSec >= 0 ? `最急一条还剩 ${duration(first.remainingSec)} 到 12 小时回复时限` : `最急一条已超过 12 小时回复时限 ${duration(-first.remainingSec)}`,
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
    ];

    const fr = cur.first_reply_avg_sec;
    const rr = cur.replied_12h_rate;
    const drafts = { sent: cur.drafts_sent.value ?? 0, editedSent: cur.drafts_edited_sent.value ?? 0 };
    const withTarget = assessmentProgress.filter((x) => x.status !== "no_target");
    const met = withTarget.filter((x) => x.status === "met").length;
    const missed = withTarget.filter((x) => x.status === "missed").length;
    const unsure = withTarget.filter((x) => x.status === "insufficient").length;
    const assessParts: Part[] = !withTarget.length
      ? [t("；管理员还没设考核目标线。")]
      : [t("；对照考核目标线达标 "), b(met), t(" 项"), ...(missed ? [t("、未达标 "), b(missed, "error"), t(" 项")] : []), ...(unsure ? [t(`，${unsure} 项样本不足`)] : []), t("。")];
    const briefing: TodayBriefLine[] = !shops.length
      ? noShopBriefing(role)
      : [
          [
            ...(!first
              ? [t("现在没有等你回复的买家")]
              : first.remainingSec >= 0
                ? [t("你名下最急的买家 "), b(first.buyerName), t(" 还剩 "), b(duration(first.remainingSec), first.remainingSec * 1000 <= SOON_MS ? "error" : undefined), t(" 到 12 小时回复时限")]
                : [t("你名下最急的买家 "), b(first.buyerName), t(" 已超过 12 小时回复时限 "), b(duration(-first.remainingSec), "error")]),
            ...ticketsClause(due6h, overdueTickets),
          ],
          [t("本月你的人工首响平均 "), b(fr.value === null ? "暂无" : duration(fr.value)), t("、12 小时回复率 "), b(rr.value === null ? `数据不足（n=${rr.sample ?? 0}）` : pct(rr.value)), ...assessParts],
          drafts.sent + drafts.editedSent ? [t("本月 AI 草稿帮你原样发送 "), b(drafts.sent), t(" 条、改后发送 "), b(drafts.editedSent), t(" 条。")] : [t("本月还没有用 AI 草稿发出的回复。")],
        ];

    return {
      ...common,
      todos,
      briefing,
      metrics: metricsOf(AGENT_METRICS, cur, prev),
      aiSummary: { ...aiBase, handoffTop: [], agentRuns: 0, draftsSent: drafts.sent, draftsEditedSent: drafts.editedSent, recent: [], monthValue: null },
      pendingQueue,
      assessmentProgress,
      assessmentTargets: null,
    };
  }

  // 组长、管理员：今天对昨天
  const yesterday = range("yesterday");
  const month = range("this_month");
  const [cur, prev, reasons, runs, recent, backlog, counts, rc, targets, monthSeg, unmapped, digest] = await Promise.all([
    periodValues(ctx, day, todaySeg, tickets),
    periodValues(ctx, yesterday, segStats(scope, yesterday)),
    handoffReasons(ctx, day),
    agentRunCount(ctx, day.start),
    recentAiActions(ctx, day.start),
    ctx.can("knowledge.manage") ? reviewBacklog(ctx) : null,
    viewCounts(ctx),
    receptionContext(ctx.merchant.id),
    assessmentTargets(ctx.merchant.id),
    role === "admin" ? segmentsByShop(scope, month).then(totals) : null,
    role === "admin"
      ? db()
          .select({ n: count(), shops: sql<number>`count(distinct ${schema.productListing.shopId})::int` })
          .from(schema.productListing)
          .where(and(eq(schema.productListing.merchantId, ctx.merchant.id), isNull(schema.productListing.productId)))
          .then((r) => r[0])
      : null,
    // 买家之声这周的变化算不出来时看板照常出，只是不带这一块
    ctx.can("dashboard.view")
      ? vocDigest(vocScope(ctx), nowDate).catch((err) => {
          console.warn(JSON.stringify({ t: new Date().toISOString(), level: "warn", msg: "today voc digest failed", merchantId: ctx.merchant.id, err: err instanceof Error ? err.message : String(err) }));
          return null;
        })
      : null,
  ]);
  const soon = waiting.filter((w) => w.deadline > now && w.deadline - now <= SOON_MS).length;
  const late = waiting.filter((w) => w.deadline <= now).length;
  const kbTotal = backlog ? backlog.qa + backlog.tasks : 0;
  const kbLine: TodayBriefLine | null = !backlog ? null : kbTotal ? [t("知识审核积压 "), b(kbTotal), t(" 条，最久一条等了 "), b(waitedText(backlog.oldest, now)), t("。")] : [t("知识审核没有积压。")];
  const aiSummary: TodayAiSummary = {
    ...aiBase,
    handoffTop: reasons.slice(0, 3),
    agentRuns: runs,
    draftsSent: 0,
    draftsEditedSent: 0,
    recent,
    monthValue: monthSeg
      ? { aiSegments: monthSeg.aiSegments, aiShare: ratio(monthSeg.aiSegments, monthSeg.segments), aiResolved: monthSeg.aiResolved, savedMinutes: monthSeg.aiResolved * SAVED_MINUTES_PER_SEGMENT }
      : null,
  };
  const voc = digest && todayVoc(digest);
  const base = { ...common, metrics: metricsOf(TEAM_METRICS, cur, prev), aiSummary, pendingQueue: null, assessmentProgress: null, assessmentTargets: targets, voc };
  const vocLine = digest && vocBriefLine(digest);

  if (role === "lead") {
    // 超时未回：处理中、买家已等过接待时限（工作台标红的同一判定，只在工作时间内算）
    const inHours = isInHours(rc, nowDate);
    const overdueHuman = inHours ? waiting.filter((w) => w.state === "human" && now - w.since.getTime() > rc.responseSlaMinutes * MIN).length : 0;
    const todos: TodayTodo[] = [
      { key: "unclaimed_overdue", label: "待认领与超时未回", count: counts.queue + overdueHuman, detail: `待认领 ${counts.queue} · 处理中超过 ${rc.responseSlaMinutes} 分钟未回 ${overdueHuman}`, href: "/wb?view=queue" },
      ...(backlog ? [backlogTodo("review_backlog", backlog, now)] : []),
      { key: "tickets_due", label: "即将超时与已超时工单", count: due6h + overdueTickets, detail: due6h + overdueTickets ? `6 小时内到期 ${due6h} · 已超时 ${overdueTickets}` : "6 小时内没有到期的工单", href: "/tickets" },
    ];
    const briefing: TodayBriefLine[] = !shops.length
      ? noShopBriefing(role)
      : [
          todayTotal.aiSegments ? [t("今天 AI 接待 "), b(todayTotal.aiSegments), t(" 段会话，独立解决 "), b(todayTotal.aiResolved), t(" 段，转人工 "), b(todayTotal.handedOff), t(" 段。")] : [t("今天还没有 AI 接待的会话。")],
          waiting.length
            ? [
                t("当前积压 "),
                b(waiting.length),
                t(" 条等待回复"),
                ...(soon ? [t("，"), b(soon, "error"), t(" 条 30 分钟内超过 12 小时回复时限")] : []),
                ...(late ? [t("，"), b(late, "error"), t(soon ? " 条已超过" : " 条已超过 12 小时回复时限")] : []),
                t("。"),
              ]
            : [t("当前没有等待回复的会话。")],
          ...(kbLine ? [kbLine] : []),
          ...(vocLine ? [vocLine] : []),
        ];
    return { ...base, todos, briefing };
  }

  const expiring = shops.filter((s) => s.status === "expiring");
  const broken = shops.filter((s) => s.status === "error");
  const unhealthy = [...broken, ...expiring];
  const todos: TodayTodo[] = [
    {
      key: "shop_health",
      label: "授权与同步",
      count: unhealthy.length,
      detail: unhealthy.length ? `授权 7 天内到期 ${expiring.length} · 授权或同步异常 ${broken.length}` : `全部 ${shops.length} 家店正常`,
      href: "/shops",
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
  const names = unhealthy.slice(0, 3).map((s) => s.shop.name).join("、") + (unhealthy.length > 3 ? " 等" : "");
  const saved = aiSummary.monthValue!;
  const briefing: TodayBriefLine[] = !shops.length
    ? noShopBriefing(role)
    : [
        todayTotal.segments ? [t("今天全店 "), b(todayTotal.segments), t(" 段会话，AI 接待 "), b(todayTotal.aiSegments), t(" 段，占 "), b(rateText(aiBase.aiShare)), t("。")] : [t("今天还没有会话。")],
        unhealthy.length
          ? [t("授权 7 天内到期 "), b(expiring.length, expiring.length ? "warning" : undefined), t(" 家、授权或同步异常 "), b(broken.length, broken.length ? "error" : undefined), t(` 家：${names}。`)]
          : [t("全部 "), b(shops.length), t(" 家店授权与同步正常。")],
        saved.aiResolved ? [t("本月 AI 独立解决 "), b(saved.aiResolved), t(` 段，按每段 ${SAVED_MINUTES_PER_SEGMENT} 分钟折算节省人工 `), b(duration(saved.savedMinutes * 60)), t("。")] : [t("本月还没有 AI 独立解决的会话。")],
        ...(vocLine ? [vocLine] : []),
      ];
  return { ...base, todos, briefing };
}
