// 平台规则全量检查与命中（FLOW-QUALITY、REQ-OPS-001）：对所有结束满 12 小时的会话段跑四条平台规则，不论是否被抽中；
// 命中即记一条 quality_rule_hit、立即生效，不用复核。客服发出的通知本人和该店组长，AI 发出的通知管理员，没人回复的通知组长。
// 组长、管理员可标「已一对一辅导」关闭客服的命中，或报「规则判错」改成误判（写审计）；客服可对本人的命中提出异议，通知组长。
// 检查进度按商户记在 quality_rule_scan：每轮从上次查到的结束时间起，按结束时间往后查至多 QUALITY_RULE_SCAN_BATCH 段；同一结束时间的段下轮会再查一次，
// 命中按「段 + 消息 + 规则」唯一，重复查不会重复记、不会重复通知。
import { and, asc, count, desc, eq, gte, inArray, isNotNull, lt, sql, type SQL } from "drizzle-orm";
import {
  QUALITY_RULE_INFO,
  QUALITY_RULE_SCAN_BATCH,
  QUALITY_RULE_SCAN_START_DAYS,
  QUALITY_SETTLE_HOURS,
  type QualityHitDetail,
  type QualityHitItem,
  type QualityHitList,
  type QualityHitsQuery,
  type QualityHitSide,
} from "@/contracts/quality";
import type { MemberContext } from "@/server/auth/context";
import { audit } from "@/server/core/audit";
import { admins, notify, shopLeads } from "@/server/core/notify";
import { db, schema } from "@/server/db/client";
import { Problem } from "@/server/http/problem";
import { isReviewer, isUuid, localDay, requireReviewer, scopeOf } from "./access";
import { checkRules } from "./rules";
import { loadRuleMessages, localDayOf, primaryMembers } from "./sampling";
import { loadTranscript, NOT_FAILED } from "./transcript";

const H = schema.qualityRuleHit;
const RS = schema.qualityRuleScan;
const G = schema.segment;
const C = schema.conversation;
const MSG = schema.message;
const SH = schema.shop;
const M = schema.membership;
const U = schema.user;

const HOUR = 3600_000;
const LIST_LIMIT = 200;

/* ---------- 全量检查 ---------- */

type ScanSegment = { segmentId: string; conversationId: string; shopId: string; startedAt: Date; endedAt: Date; endReason: string | null };

/** 这一段的命中算谁的：文字类规则按发出那条消息的人；「12 小时未回复」按段内回复最多的成员，没有成员回复时有 AI 回复算 AI，都没有算没人回复 */
async function hitRows(merchant: { id: string; timezone: string }, seg: ScanSegment) {
  const messages = await loadRuleMessages(seg);
  const hits = checkRules({ segmentId: seg.segmentId, endReason: seg.endReason, messages });
  if (!hits.length) return [];
  const ours = await db()
    .select({ id: MSG.id, role: MSG.senderRole, sentBy: MSG.sentBy })
    .from(MSG)
    .where(and(eq(MSG.segmentId, seg.segmentId), inArray(MSG.senderRole, ["agent", "ai"]), NOT_FAILED));
  const sentBy = new Map(ours.map((m) => [m.id, m.sentBy]));
  const counts = new Map<string, number>();
  for (const m of ours) if (m.role === "agent" && m.sentBy) counts.set(m.sentBy, (counts.get(m.sentBy) ?? 0) + 1);
  const owner = primaryMembers([...counts].map(([memberId, n]) => ({ segmentId: seg.segmentId, memberId, n }))).get(seg.segmentId) ?? null;
  const day = localDayOf(seg.endedAt, merchant.timezone);
  return hits.map((h) => {
    let side: QualityHitSide;
    let memberId: string | null;
    if (h.rule === "no_reply_12h") {
      side = owner ? "agent" : ours.some((m) => m.role === "ai") ? "ai" : "none";
      memberId = owner;
    } else {
      side = h.senderRole === "ai" ? "ai" : "agent";
      memberId = h.senderRole === "agent" ? (sentBy.get(h.messageId) ?? null) : null;
    }
    return {
      merchantId: merchant.id,
      shopId: seg.shopId,
      conversationId: seg.conversationId,
      segmentId: seg.segmentId,
      messageId: h.messageId,
      rule: h.rule,
      senderRole: h.senderRole,
      side,
      memberId,
      excerpt: h.excerpt,
      at: new Date(h.at),
      day,
      segmentEndedAt: seg.endedAt,
    } satisfies typeof H.$inferInsert;
  });
}

/** 新命中的通知：同一段合成一条，按算谁的分别发给本人与组长、管理员或组长 */
async function notifyHits(merchantId: string, rows: Array<typeof H.$inferInsert>) {
  const bySegment = new Map<string, Array<typeof H.$inferInsert>>();
  for (const r of rows) bySegment.set(r.segmentId, [...(bySegment.get(r.segmentId) ?? []), r]);
  for (const [segmentId, hs] of bySegment) {
    const shopId = hs[0].shopId;
    const [conv] = await db().select({ buyerName: C.buyerName, shopName: SH.name }).from(C).innerJoin(SH, eq(SH.id, C.shopId)).where(eq(C.id, hs[0].conversationId)).limit(1);
    const where = conv ? `${conv.shopName} 的买家 ${conv.buyerName}` : "一段会话";
    const dedupeKey = `quality-hit:${segmentId}`;
    const names = (list: typeof hs) => [...new Set(list.map((h) => QUALITY_RULE_INFO[h.rule].name))].join("、");
    const agentHits = hs.filter((h) => h.side === "agent");
    const aiHits = hs.filter((h) => h.side === "ai");
    const noneHits = hs.filter((h) => h.side === "none");
    for (const memberId of new Set(agentHits.flatMap((h) => (h.memberId ? [h.memberId] : [])))) {
      const mine = agentHits.filter((h) => h.memberId === memberId);
      await notify({ merchantId, membershipIds: [memberId], event: "quality_rule_hit", title: `质检：你的回复命中平台规则「${names(mine)}」`, body: `${where}：${mine[0].excerpt}`, link: "/quality", dedupeKey });
    }
    const leadHits = [...agentHits, ...noneHits];
    if (leadHits.length) {
      const leads = (await shopLeads(merchantId, shopId, "dashboard.view")).filter((id) => !agentHits.some((h) => h.memberId === id));
      await notify({ merchantId, membershipIds: leads, event: "quality_rule_hit", title: `质检：${where}命中平台规则「${names(leadHits)}」`, body: leadHits[0].excerpt, link: "/quality?tab=hits", dedupeKey });
    }
    if (aiHits.length) {
      await notify({
        merchantId,
        membershipIds: await admins(merchantId),
        event: "quality_rule_hit",
        title: `质检：AI 回复命中平台规则「${names(aiHits)}」`,
        body: `${where}。请检查这家店这类问题的接待设置。`,
        link: "/quality?tab=hits",
        dedupeKey,
      });
    }
  }
}

/** 查一轮：从上次查到的结束时间起（第一次从 QUALITY_RULE_SCAN_START_DAYS 天前起），到现在往前 12 小时，至多 batch 段 */
export async function scanRuleHits(merchant: { id: string; timezone: string }, now = new Date(), batch = QUALITY_RULE_SCAN_BATCH): Promise<{ segments: number; hits: number }> {
  const [cursor] = await db().select({ scannedTo: RS.scannedTo }).from(RS).where(eq(RS.merchantId, merchant.id)).limit(1);
  const from = cursor?.scannedTo ?? new Date(now.getTime() - QUALITY_RULE_SCAN_START_DAYS * 24 * HOUR);
  const until = new Date(now.getTime() - QUALITY_SETTLE_HOURS * HOUR);
  if (from >= until) return { segments: 0, hits: 0 };
  const segs = await db()
    .select({ segmentId: G.id, conversationId: G.conversationId, shopId: C.shopId, startedAt: G.startedAt, endedAt: G.endedAt, endReason: G.endReason })
    .from(G)
    .innerJoin(C, eq(C.id, G.conversationId))
    .where(and(eq(G.merchantId, merchant.id), isNotNull(G.endedAt), gte(G.endedAt, from), lt(G.endedAt, until), eq(G.backfilled, false), eq(C.buyerKind, "buyer")))
    .orderBy(asc(G.endedAt), asc(G.id))
    .limit(batch);

  const rows: Array<typeof H.$inferInsert> = [];
  for (const s of segs) rows.push(...(await hitRows(merchant, { ...s, endedAt: s.endedAt! })));
  const inserted = rows.length ? await db().insert(H).values(rows).onConflictDoNothing().returning() : [];
  // 查满一批时只推进到这批最后一段的结束时间（同一时刻的段下轮再查一次），没满说明查到头了
  const scannedTo = segs.length < batch ? until : segs[segs.length - 1].endedAt!;
  await db()
    .insert(RS)
    .values({ merchantId: merchant.id, scannedTo })
    .onConflictDoUpdate({ target: RS.merchantId, set: { scannedTo, updatedAt: new Date() } });
  if (inserted.length) await notifyHits(merchant.id, inserted);
  return { segments: segs.length, hits: inserted.length };
}

/** 组长在样本复核里判了「规则误判」：这段还开着的命中一并改成误判 */
export async function dismissSegmentHits(ctx: MemberContext, segmentId: string) {
  await db()
    .update(H)
    .set({ status: "dismissed", closedBy: ctx.membership.id, closedByName: ctx.user.name, closedAt: new Date() })
    .where(and(eq(H.merchantId, ctx.merchant.id), eq(H.segmentId, segmentId), eq(H.status, "open")));
}

/* ---------- 列表与详情 ---------- */

async function hitRowsWhere(where: SQL | undefined, limit: number) {
  return db()
    .select({ h: H, shopName: SH.name, platform: SH.platform, market: SH.market, buyerName: C.buyerName, memberName: U.name })
    .from(H)
    .innerJoin(SH, eq(SH.id, H.shopId))
    .innerJoin(C, eq(C.id, H.conversationId))
    .leftJoin(M, eq(M.id, H.memberId))
    .leftJoin(U, eq(U.id, M.userId))
    .where(where)
    .orderBy(desc(H.at), desc(H.id))
    .limit(limit);
}
type HitRow = Awaited<ReturnType<typeof hitRowsWhere>>[number];

function toHit(ctx: MemberContext, r: HitRow): QualityHitItem {
  const h = r.h;
  const reviewer = isReviewer(ctx);
  const open = h.status === "open";
  const self = h.memberId === ctx.membership.id;
  return {
    id: h.id,
    rule: h.rule,
    shop: { id: h.shopId, name: r.shopName, platform: r.platform, market: r.market },
    buyerName: r.buyerName,
    side: h.side,
    memberId: h.memberId,
    memberName: r.memberName,
    excerpt: h.excerpt,
    at: h.at.toISOString(),
    messageId: h.messageId,
    segmentEndedAt: h.segmentEndedAt.toISOString(),
    status: h.status,
    closedByName: h.closedByName,
    closedAt: h.closedAt ? h.closedAt.toISOString() : null,
    disputedAt: h.disputedAt ? h.disputedAt.toISOString() : null,
    canCoach: reviewer && open && h.side === "agent" && !self,
    canReport: reviewer && open && !self,
  };
}

const hitScope = (ctx: MemberContext) => scopeOf(ctx, { merchantId: H.merchantId, shopId: H.shopId });
const sinceWeeks = (ctx: MemberContext, weeks: number, now = new Date()) => gte(H.day, localDay(ctx.merchant.timezone, -7 * weeks, now));

export async function listHits(ctx: MemberContext, query: QualityHitsQuery): Promise<QualityHitList> {
  requireReviewer(ctx);
  const base = and(hitScope(ctx), sinceWeeks(ctx, query.weeks));
  const [rows, [counts]] = await Promise.all([
    hitRowsWhere(and(base, query.status === "open" ? eq(H.status, "open") : undefined), LIST_LIMIT),
    db()
      .select({ open: sql<number>`count(*) filter (where ${H.status} = 'open')::int`, total: sql<number>`count(*) filter (where ${H.status} <> 'dismissed')::int` })
      .from(H)
      .where(base),
  ]);
  return { weeks: query.weeks, status: query.status, items: rows.map((r) => toHit(ctx, r)), counts: { open: counts?.open ?? 0, total: counts?.total ?? 0 } };
}

/** 本人的命中（「我的质检」）：不含已判误判的 */
export async function myHits(ctx: MemberContext, weeks: number): Promise<QualityHitItem[]> {
  const rows = await hitRowsWhere(and(hitScope(ctx), eq(H.memberId, ctx.membership.id), eq(H.side, "agent"), sql`${H.status} <> 'dismissed'`, sinceWeeks(ctx, weeks)), LIST_LIMIT);
  return rows.map((r) => toHit(ctx, r));
}

/** 管理员、组长看范围内的；员工只看本人的 */
async function loadHit(ctx: MemberContext, id: string): Promise<HitRow> {
  if (!isUuid(id)) throw notFound();
  const own = isReviewer(ctx) ? undefined : and(eq(H.memberId, ctx.membership.id), eq(H.side, "agent"));
  const [row] = await hitRowsWhere(and(hitScope(ctx), eq(H.id, id), own), 1);
  if (!row) throw notFound();
  return row;
}

const notFound = () => new Problem("not-found", { detail: "找不到这条命中，或它不在你的可见范围内。" });

export async function getHit(ctx: MemberContext, id: string): Promise<QualityHitDetail> {
  const row = await loadHit(ctx, id);
  const { transcript, truncated } = await loadTranscript({ merchantId: ctx.merchant.id, conversationId: row.h.conversationId, segmentId: row.h.segmentId, buyerName: row.buyerName });
  return { hit: toHit(ctx, row), transcript, transcriptTruncated: truncated };
}

/** 未关闭的命中改成已辅导或误判；只在还开着时写，并发时后到的 409 */
async function closeHit(ctx: MemberContext, id: string, to: "coached" | "dismissed"): Promise<QualityHitItem> {
  requireReviewer(ctx);
  const row = await loadHit(ctx, id);
  const h = row.h;
  if (h.memberId === ctx.membership.id) throw new Problem("forbidden", { detail: "自己的命中由其他能复核的人或管理员处理。" });
  if (to === "coached" && h.side !== "agent") throw new Problem("not-allowed", { detail: "只有客服发出的命中能标一对一辅导。" });
  await db().transaction(async (tx) => {
    const done = await tx
      .update(H)
      .set({ status: to, closedBy: ctx.membership.id, closedByName: ctx.user.name, closedAt: new Date() })
      .where(and(eq(H.id, h.id), eq(H.status, "open")))
      .returning({ id: H.id });
    if (!done.length) throw new Problem("not-allowed", { detail: "这条命中已经关闭了。" });
    const rule = QUALITY_RULE_INFO[h.rule].name;
    await audit(
      ctx.actor,
      {
        module: "team",
        action: to === "coached" ? "quality.rule_coached" : "quality.rule_reported",
        summary: to === "coached" ? `质检命中已一对一辅导：${row.memberName ?? "客服"}，${rule}` : `报告平台规则判错：${row.shopName} 的买家 ${row.buyerName}，${rule}`,
        targetType: "quality_rule_hit",
        targetId: h.id,
        data: { rule: h.rule, side: h.side, excerpt: h.excerpt },
      },
      tx,
    );
  });
  return toHit(ctx, (await hitRowsWhere(eq(H.id, h.id), 1))[0]);
}

export const coachHit = (ctx: MemberContext, id: string) => closeHit(ctx, id, "coached");
export const reportHit = (ctx: MemberContext, id: string) => closeHit(ctx, id, "dismissed");

/** 客服对本人的命中提出异议：记时间并通知负责该店的组长；已提过、已关闭的不再提 */
export async function disputeHit(ctx: MemberContext, id: string): Promise<QualityHitItem> {
  if (!isUuid(id)) throw notFound();
  const [row] = await hitRowsWhere(and(hitScope(ctx), eq(H.id, id), eq(H.memberId, ctx.membership.id), eq(H.side, "agent")), 1);
  if (!row) throw notFound();
  if (row.h.status !== "open") throw new Problem("not-allowed", { detail: "这条命中已经关闭了。" });
  if (!row.h.disputedAt) {
    const done = await db()
      .update(H)
      .set({ disputedAt: new Date() })
      .where(and(eq(H.id, row.h.id), sql`${H.disputedAt} is null`))
      .returning({ id: H.id });
    if (done.length) {
      const leads = (await shopLeads(ctx.merchant.id, row.h.shopId, "dashboard.view")).filter((m) => m !== ctx.membership.id);
      await notify({
        merchantId: ctx.merchant.id,
        membershipIds: leads,
        event: "quality_result",
        title: `质检：${ctx.user.name} 觉得「${QUALITY_RULE_INFO[row.h.rule].name}」判错了`,
        body: `${row.shopName} 的买家 ${row.buyerName}：${row.h.excerpt}`,
        link: "/quality?tab=hits",
        dedupeKey: `quality-dispute:${row.h.id}`,
      });
    }
  }
  return toHit(ctx, (await hitRowsWhere(eq(H.id, row.h.id), 1))[0]);
}

/** 页签、底栏数字看的周数：和待复核数一样取近 4 周，点进页签把时间切到近 4 周就能看到这些命中 */
const HIT_BADGE_WEEKS = 4;

/** 近 4 周未关闭的命中数（页签、底栏用）；员工为 0 */
export async function openHitCount(ctx: MemberContext): Promise<number> {
  if (!isReviewer(ctx)) return 0;
  const [r] = await db().select({ n: count() }).from(H).where(and(hitScope(ctx), eq(H.status, "open"), sinceWeeks(ctx, HIT_BADGE_WEEKS)));
  return r?.n ?? 0;
}
