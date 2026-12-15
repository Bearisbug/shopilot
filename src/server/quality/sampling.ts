// 质检抽样（FLOW-QUALITY、REQ-OPS-001）：按商户时区逐天抽真实会话段，每人每天最多 QUALITY_PER_PERSON 段、全队每天最多 QUALITY_TEAM_CAP 段。
// 某天结束满 QUALITY_SETTLE_HOURS 小时才抽（给「12 小时未回复」留足时间），只补最近 QUALITY_LOOKBACK_DAYS 天；
// 抽中时就跑平台规则检查并写进样本，事实初判留给 fact-check 另行处理（factStatus = pending）。
// 同一天只抽一次：quality_day 有那一行就跳过；并发由按「商户 + 日子」的事务级咨询锁兜住，可重复调用。
// 可抽的段：结束在那天、不是回补段、买家会话（达人会话不算）、段内至少一条成员发出且没发送失败的客服消息；被抽的人是段内发客服消息最多的成员。
import { TZDate } from "@date-fns/tz";
import { addDays, format } from "date-fns";
import { and, asc, count, eq, gte, inArray, isNotNull, lt, lte, sql } from "drizzle-orm";
import { QUALITY_LOOKBACK_DAYS, QUALITY_PER_PERSON, QUALITY_SETTLE_HOURS, QUALITY_TEAM_CAP } from "@/contracts/quality";
import { db, schema, type Executor, type Tx } from "@/server/db/client";
import { checkRules, NO_REPLY_MS, type RuleMessage } from "./rules";

const G = schema.segment;
const C = schema.conversation;
const M = schema.message;
const QD = schema.qualityDay;
const QS = schema.qualitySample;

const HOUR = 3600_000;

/** 到期可抽的日子（商户时区，yyyy-MM-dd，旧的在前）：最近 lookback 天里，那天结束后已过 settleHours 小时的 */
export function dueDays(now: Date, tz: string, lookback = QUALITY_LOOKBACK_DAYS, settleHours = QUALITY_SETTLE_HOURS): string[] {
  const local = new TZDate(now.getTime(), tz);
  const today = new TZDate(local.getFullYear(), local.getMonth(), local.getDate(), 0, 0, 0, tz);
  const days: string[] = [];
  for (let k = lookback; k >= 1; k--) {
    const start = addDays(today, -k);
    const end = addDays(start, 1);
    if (now.getTime() >= end.getTime() + settleHours * HOUR) days.push(format(start, "yyyy-MM-dd"));
  }
  return days;
}

/** 那天在商户时区的起止 [start, end) */
export function dayBounds(day: string, tz: string): { start: Date; end: Date } {
  const [y, m, d] = day.split("-").map(Number);
  const start = new TZDate(y, m - 1, d, 0, 0, 0, tz);
  return { start: new Date(start.getTime()), end: new Date(addDays(start, 1).getTime()) };
}

/** 每段被抽的人：发客服消息条数 n 最多的成员，并列取成员 id 字典序最小的 */
export function primaryMembers(rows: Array<{ segmentId: string; memberId: string; n: number }>): Map<string, string> {
  const best = new Map<string, { memberId: string; n: number }>();
  for (const r of rows) {
    const cur = best.get(r.segmentId);
    if (!cur || r.n > cur.n || (r.n === cur.n && r.memberId < cur.memberId)) best.set(r.segmentId, { memberId: r.memberId, n: r.n });
  }
  return new Map([...best].map(([segmentId, v]) => [segmentId, v.memberId]));
}

/** Fisher–Yates 原地洗牌 */
function shuffle<T>(items: T[], random: () => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

/**
 * 抽样：成员顺序与每人的候选各自洗牌，每人只留前 perPerson 段，再按成员轮转每轮各取一段，直到满 cap 或取完。
 * 洗牌前先按 id 排序，所以同样的候选、同一个 random 序列，结果与候选的传入顺序无关。
 */
export function pickSamples<T extends { segmentId: string; memberId: string }>(cands: T[], opts: { perPerson: number; cap: number; random?: () => number }): T[] {
  const random = opts.random ?? Math.random;
  const byMember = new Map<string, T[]>();
  for (const c of cands) {
    const list = byMember.get(c.memberId);
    if (list) list.push(c);
    else byMember.set(c.memberId, [c]);
  }
  const members = shuffle([...byMember.keys()].sort(), random);
  const bySegment = (a: T, b: T) => (a.segmentId < b.segmentId ? -1 : a.segmentId > b.segmentId ? 1 : 0);
  const queues = members.map((m) => shuffle(byMember.get(m)!.sort(bySegment), random).slice(0, opts.perPerson));
  const picked: T[] = [];
  for (let round = 0; picked.length < opts.cap; round++) {
    let took = false;
    for (const q of queues) {
      if (picked.length >= opts.cap) break;
      if (round < q.length) {
        picked.push(q[round]);
        took = true;
      }
    }
    if (!took) break;
  }
  return picked;
}

/** 规则检查要看的消息：这段开始到结束后 12 小时内该会话的全部消息（含后续段，用来判断有没有人回复），按发送时间排序 */
export async function loadRuleMessages(seg: { conversationId: string; startedAt: Date; endedAt: Date }, exec: Executor = db()): Promise<RuleMessage[]> {
  const rows = await exec
    .select({ id: M.id, segmentId: M.segmentId, role: M.senderRole, type: M.type, text: M.text, sentAt: M.sentAt, sendStatus: M.sendStatus })
    .from(M)
    .where(and(eq(M.conversationId, seg.conversationId), gte(M.sentAt, seg.startedAt), lte(M.sentAt, new Date(seg.endedAt.getTime() + NO_REPLY_MS))))
    .orderBy(asc(M.sentAt), asc(M.createdAt));
  return rows.map((r) => ({ id: r.id, segmentId: r.segmentId, role: r.role, type: r.type, text: r.text, sentAt: r.sentAt, failed: r.sendStatus === "failed" }));
}

/** 抽一天：选候选、定人、抽样、跑规则、写样本与 quality_day；调用方已持有这一天的咨询锁 */
async function sampleDay(tx: Tx, merchant: { id: string; timezone: string }, day: string, now: Date) {
  const { start, end } = dayBounds(day, merchant.timezone);
  const rows = await tx
    .select({
      segmentId: G.id,
      conversationId: G.conversationId,
      shopId: C.shopId,
      startedAt: G.startedAt,
      endedAt: G.endedAt,
      endReason: G.endReason,
      memberId: M.sentBy,
      n: count(),
    })
    .from(G)
    .innerJoin(C, eq(C.id, G.conversationId))
    .innerJoin(M, eq(M.segmentId, G.id))
    .where(
      and(
        eq(G.merchantId, merchant.id),
        gte(G.endedAt, start),
        lt(G.endedAt, end),
        eq(G.backfilled, false),
        eq(C.buyerKind, "buyer"),
        eq(M.senderRole, "agent"),
        isNotNull(M.sentBy),
        sql`coalesce(${M.sendStatus}, 'sent') <> 'failed'`,
      ),
    )
    .groupBy(G.id, C.shopId, M.sentBy);

  const owner = primaryMembers(rows.map((r) => ({ segmentId: r.segmentId, memberId: r.memberId!, n: r.n })));
  const segments = new Map(rows.map((r) => [r.segmentId, r]));
  const candidates = [...segments.values()].map((s) => ({
    segmentId: s.segmentId,
    conversationId: s.conversationId,
    shopId: s.shopId,
    startedAt: s.startedAt,
    endedAt: s.endedAt!,
    endReason: s.endReason,
    memberId: owner.get(s.segmentId)!,
  }));
  const picked = pickSamples(candidates, { perPerson: QUALITY_PER_PERSON, cap: QUALITY_TEAM_CAP });

  const values: Array<typeof QS.$inferInsert> = [];
  for (const s of picked) {
    const messages = await loadRuleMessages(s, tx);
    values.push({
      merchantId: merchant.id,
      shopId: s.shopId,
      conversationId: s.conversationId,
      segmentId: s.segmentId,
      memberId: s.memberId,
      day,
      segmentEndedAt: s.endedAt,
      ruleHits: checkRules({ segmentId: s.segmentId, endReason: s.endReason, messages }),
      ruleCheckedAt: now,
      factStatus: "pending",
    });
  }
  const inserted = values.length ? await tx.insert(QS).values(values).onConflictDoNothing({ target: QS.segmentId }).returning({ id: QS.id }) : [];
  await tx.insert(QD).values({ merchantId: merchant.id, day, eligible: candidates.length, sampled: inserted.length });
}

/** 把到期还没抽的日子逐天抽掉（旧的先抽），返回本次新抽的日子；已抽过的日子不重抽 */
export async function ensureQualityDays(merchant: { id: string; timezone: string }, now = new Date()): Promise<string[]> {
  const due = dueDays(now, merchant.timezone);
  if (!due.length) return [];
  const have = await db()
    .select({ day: QD.day })
    .from(QD)
    .where(and(eq(QD.merchantId, merchant.id), inArray(QD.day, due)));
  const done = new Set(have.map((r) => r.day));
  const fresh: string[] = [];
  for (const day of due) {
    if (done.has(day)) continue;
    const sampled = await db().transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`quality:${merchant.id}:${day}`}))`);
      const [exists] = await tx
        .select({ day: QD.day })
        .from(QD)
        .where(and(eq(QD.merchantId, merchant.id), eq(QD.day, day)))
        .limit(1);
      if (exists) return false;
      await sampleDay(tx, merchant, day, now);
      return true;
    });
    if (sampled) fresh.push(day);
  }
  return fresh;
}
