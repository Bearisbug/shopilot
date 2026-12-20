// 质检抽样（FLOW-QUALITY、REQ-OPS-001）：按商户时区逐周抽真实会话段。每周一中午抽上一周（周一至周日）结束的段：
// 每名客服 QUALITY_PER_PERSON 段、每家店的 AI QUALITY_AI_PER_SHOP 段随机抽，按组轮转；复核上限 = QUALITY_REVIEWER_CAP × 复核人数，
// 随机抽样先占名额，剩下的最多补 QUALITY_FOCUS_PER_WEEK 段重点抽查（订单金额高、转过人工、AI 初判拿不准，三种轮流取），重点抽查不进合格率。
// 「AI 初判拿不准」看全量初判（judge.ts）：当前判分版本判过、结论是拿不准或置信度低于 QUALITY_JUDGE_UNSURE_BELOW 的段；抽样时还没初判的段不算。
// 一周结束满 QUALITY_SETTLE_HOURS 小时才抽（「12 小时未回复」要等买家最后一句之后 12 小时才判得了），只补最近 QUALITY_LOOKBACK_WEEKS 周；
// 抽中时就跑平台规则检查写进样本（全量检查另见 hits.ts），事实初判留给 fact-check（factStatus = pending）。
// 同一周只抽一次：quality_week 有那一行就跳过；并发由按「商户 + 周」的事务级咨询锁兜住，可重复调用。按天抽样时期已抽的段不重抽，也占当周名额。
// 可抽的段：结束在那周、不是回补段、买家会话（达人会话不算），段内有成员发出的客服消息（被抽对象是发得最多的成员），
// 或没有成员消息但有 AI 自动回复（被抽对象是这家店的 AI）；发送失败的消息不算。
// addFocusSamples 给买家之声的突增加抽，每商户每周最多 QUALITY_VOC_FOCUS_PER_WEEK 段。
import { TZDate } from "@date-fns/tz";
import { addDays, addWeeks, format, startOfWeek } from "date-fns";
import { and, asc, count, eq, gte, inArray, isNotNull, lt, lte, sql, type SQL } from "drizzle-orm";
import {
  FACT_VERDICT_LABEL,
  QUALITY_AI_PER_SHOP,
  QUALITY_FOCUS_AMOUNT,
  QUALITY_FOCUS_ORDER_DAYS,
  QUALITY_FOCUS_PER_WEEK,
  QUALITY_JUDGE_UNSURE_BELOW,
  QUALITY_JUDGE_VERSION,
  QUALITY_LOOKBACK_WEEKS,
  QUALITY_PER_PERSON,
  QUALITY_REVIEWER_CAP,
  QUALITY_SETTLE_HOURS,
  QUALITY_VOC_FOCUS_PER_WEEK,
  type QualityFocusReason,
} from "@/contracts/quality";
import { db, schema, type Executor, type Tx } from "@/server/db/client";
import { checkRules, NO_REPLY_MS, type RuleMessage } from "./rules";

const G = schema.segment;
const C = schema.conversation;
const M = schema.message;
const O = schema.order;
const QW = schema.qualityWeek;
const QS = schema.qualitySample;

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const NOT_FAILED = sql`coalesce(${M.sendStatus}, 'sent') <> 'failed'`;

/* ---------- 日期 ---------- */

/** 某个时刻在商户时区的日子 yyyy-MM-dd */
export const localDayOf = (at: Date, tz: string) => format(new TZDate(at.getTime(), tz), "yyyy-MM-dd");

/** 某个时刻所在周的周一（商户时区） */
export function localWeekStart(at: Date, tz: string): string {
  return format(startOfWeek(new TZDate(at.getTime(), tz), { weekStartsOn: 1 }), "yyyy-MM-dd");
}

/** 某个日子所在周的周一（纯日期运算，不涉时区） */
export function weekOf(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

/** 日子加减天数（纯日期运算） */
export function shiftDay(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** 那周在商户时区的起止 [周一 0 点, 下周一 0 点) */
export function weekBounds(weekStart: string, tz: string): { start: Date; end: Date } {
  const [y, m, d] = weekStart.split("-").map(Number);
  const start = new TZDate(y, m - 1, d, 0, 0, 0, tz);
  return { start: new Date(start.getTime()), end: new Date(addWeeks(start, 1).getTime()) };
}

/** 到期可抽的周（周一，旧的在前）：最近 lookback 个已过完的周里，那周结束后已过 settleHours 小时的 */
export function dueWeeks(now: Date, tz: string, lookback = QUALITY_LOOKBACK_WEEKS, settleHours = QUALITY_SETTLE_HOURS): string[] {
  const thisWeek = startOfWeek(new TZDate(now.getTime(), tz), { weekStartsOn: 1 });
  const weeks: string[] = [];
  for (let k = lookback; k >= 1; k--) {
    const start = addWeeks(thisWeek, -k);
    const end = addDays(start, 7);
    if (now.getTime() >= end.getTime() + settleHours * HOUR) weeks.push(format(start, "yyyy-MM-dd"));
  }
  return weeks;
}

/* ---------- 抽样的纯函数 ---------- */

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
 * 抽样：组（成员，或某家店的 AI）的顺序与每组的候选各自洗牌，每组只留前 quota(组) 段，再按组轮转每轮各取一段，直到满 cap 或取完。
 * 洗牌前先按 id 排序，所以同样的候选、同一个 random 序列，结果与候选的传入顺序无关。
 */
export function pickSamples<T extends { segmentId: string; group: string }>(cands: T[], opts: { quota: number | ((group: string) => number); cap: number; random?: () => number }): T[] {
  const random = opts.random ?? Math.random;
  const quota = typeof opts.quota === "number" ? () => opts.quota as number : opts.quota;
  const byGroup = new Map<string, T[]>();
  for (const c of cands) {
    const list = byGroup.get(c.group);
    if (list) list.push(c);
    else byGroup.set(c.group, [c]);
  }
  const groups = shuffle([...byGroup.keys()].sort(), random);
  const bySegment = (a: T, b: T) => (a.segmentId < b.segmentId ? -1 : a.segmentId > b.segmentId ? 1 : 0);
  const queues = groups.map((g) => shuffle(byGroup.get(g)!.sort(bySegment), random).slice(0, Math.max(0, quota(g))));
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

/** 重点抽查的原因按这个顺序轮流取 */
const FOCUS_ORDER: QualityFocusReason[] = ["high_amount", "handed_off", "ai_unsure"];

/** 重点抽查：同一原因内洗牌，再按金额高、转过人工、AI 初判拿不准轮流各取一段，最多 limit 段 */
export function pickFocus<T extends { segmentId: string; focus: QualityFocusReason | null }>(cands: T[], limit: number, random: () => number = Math.random): T[] {
  if (limit <= 0) return [];
  const bySegment = (a: T, b: T) => (a.segmentId < b.segmentId ? -1 : 1);
  const tiers = FOCUS_ORDER.map((r) => shuffle(cands.filter((c) => c.focus === r).sort(bySegment), random));
  const picked: T[] = [];
  for (let round = 0; picked.length < limit && tiers.some((t) => round < t.length); round++) {
    for (const t of tiers) if (round < t.length && picked.length < limit) picked.push(t[round]);
  }
  return picked;
}

/** 候选里全量初判「拿不准」的段：当前判分版本、已判，结论是拿不准或置信度低于门槛；值是给组长看的一句说明 */
async function unsureSegments(exec: Executor, segmentIds: string[]): Promise<Map<string, string>> {
  if (!segmentIds.length) return new Map();
  const J = schema.qualityJudgement;
  const rows = await exec
    .select({ segmentId: J.segmentId, verdict: J.verdict, confidence: J.confidence })
    .from(J)
    .where(
      and(
        inArray(J.segmentId, segmentIds),
        eq(J.version, QUALITY_JUDGE_VERSION),
        eq(J.status, "checked"),
        sql`(${J.verdict} = 'unsure' or ${J.confidence} < ${QUALITY_JUDGE_UNSURE_BELOW})`,
      ),
    );
  return new Map(rows.map((r) => [r.segmentId, `初判${r.verdict ? FACT_VERDICT_LABEL[r.verdict] : ""}${r.confidence === null ? "" : `，置信度 ${Math.round(r.confidence * 100)}%`}`]));
}

/** 金额门槛：按币种查表，表里没有的币种不按金额抽 */
export function overFocusAmount(amount: string | number, currency: string): boolean {
  const limit = QUALITY_FOCUS_AMOUNT[currency.toUpperCase()];
  return limit !== undefined && Number(amount) >= limit;
}

/** 复核上限：QUALITY_REVIEWER_CAP × 复核人数（启用的组长；没有组长时按管理员），至少 1 人 */
export async function reviewerCap(merchantId: string, exec: Executor = db()): Promise<number> {
  const rows = await exec
    .select({ role: schema.membership.role, n: count() })
    .from(schema.membership)
    .where(and(eq(schema.membership.merchantId, merchantId), eq(schema.membership.status, "active"), inArray(schema.membership.role, ["lead", "admin"])))
    .groupBy(schema.membership.role);
  const leads = rows.find((r) => r.role === "lead")?.n ?? 0;
  const admins = rows.find((r) => r.role === "admin")?.n ?? 0;
  return QUALITY_REVIEWER_CAP * Math.max(1, leads || admins);
}

/* ---------- 候选 ---------- */

/** 规则检查要看的消息：这段开始到结束后 12 小时内该会话的全部消息（含后续段，用来判断有没有人回复），按发送时间排序 */
export async function loadRuleMessages(seg: { conversationId: string; startedAt: Date; endedAt: Date }, exec: Executor = db()): Promise<RuleMessage[]> {
  const rows = await exec
    .select({ id: M.id, segmentId: M.segmentId, role: M.senderRole, type: M.type, text: M.text, sentAt: M.sentAt, sendStatus: M.sendStatus })
    .from(M)
    .where(and(eq(M.conversationId, seg.conversationId), gte(M.sentAt, seg.startedAt), lte(M.sentAt, new Date(seg.endedAt.getTime() + NO_REPLY_MS))))
    .orderBy(asc(M.sentAt), asc(M.createdAt));
  return rows.map((r) => ({ id: r.id, segmentId: r.segmentId, role: r.role, type: r.type, text: r.text, sentAt: r.sentAt, failed: r.sendStatus === "failed" }));
}

export type Candidate = {
  segmentId: string;
  conversationId: string;
  shopId: string;
  startedAt: Date;
  endedAt: Date;
  endReason: string | null;
  handedOff: boolean;
  subject: "member" | "ai";
  memberId: string | null;
  /** 抽样分组：成员 id，或 ai:店铺 id */
  group: string;
};

/** 已结束、非回补、买家会话的段，再按段内本方消息定被抽对象；段内既没有成员消息、也没有 AI 消息的不是候选 */
export async function loadCandidates(exec: Executor, merchantId: string, segmentWhere: SQL): Promise<Candidate[]> {
  const base = and(eq(G.merchantId, merchantId), isNotNull(G.endedAt), eq(G.backfilled, false), eq(C.buyerKind, "buyer"), segmentWhere);
  const segCols = { segmentId: G.id, conversationId: G.conversationId, shopId: C.shopId, startedAt: G.startedAt, endedAt: G.endedAt, endReason: G.endReason, handedOff: G.handedOff };
  const [byMember, byAi] = await Promise.all([
    exec
      .select({ ...segCols, memberId: M.sentBy, n: count() })
      .from(G)
      .innerJoin(C, eq(C.id, G.conversationId))
      .innerJoin(M, eq(M.segmentId, G.id))
      .where(and(base, eq(M.senderRole, "agent"), isNotNull(M.sentBy), NOT_FAILED))
      .groupBy(G.id, C.shopId, M.sentBy),
    exec
      .select(segCols)
      .from(G)
      .innerJoin(C, eq(C.id, G.conversationId))
      .innerJoin(M, eq(M.segmentId, G.id))
      .where(and(base, eq(M.senderRole, "ai"), NOT_FAILED))
      .groupBy(G.id, C.shopId),
  ]);
  const owner = primaryMembers(byMember.map((r) => ({ segmentId: r.segmentId, memberId: r.memberId!, n: r.n })));
  const out = new Map<string, Candidate>();
  for (const r of byMember) {
    if (out.has(r.segmentId)) continue;
    const memberId = owner.get(r.segmentId)!;
    out.set(r.segmentId, { ...r, endedAt: r.endedAt!, subject: "member", memberId, group: memberId });
  }
  for (const r of byAi) {
    if (out.has(r.segmentId)) continue;
    out.set(r.segmentId, { ...r, endedAt: r.endedAt!, subject: "ai", memberId: null, group: `ai:${r.shopId}` });
  }
  return [...out.values()];
}

/** 候选里哪些段买家在本店 30 天内有一笔达到金额门槛的有效订单；值是给组长看的一句说明 */
async function highAmountSegments(exec: Executor, cands: Candidate[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!cands.length) return out;
  const convs = await exec
    .select({ id: C.id, shopId: C.shopId, buyer: C.buyerExternalId })
    .from(C)
    .where(inArray(C.id, [...new Set(cands.map((c) => c.conversationId))]));
  const earliest = new Date(Math.min(...cands.map((c) => c.endedAt.getTime())) - QUALITY_FOCUS_ORDER_DAYS * DAY);
  const latest = new Date(Math.max(...cands.map((c) => c.endedAt.getTime())));
  const orders = await exec
    .select({ shopId: O.shopId, buyer: O.buyerExternalId, amount: O.totalAmount, currency: O.currency, at: O.platformCreatedAt })
    .from(O)
    .where(
      and(
        inArray(O.shopId, [...new Set(convs.map((c) => c.shopId))]),
        inArray(O.buyerExternalId, [...new Set(convs.map((c) => c.buyer))]),
        gte(O.platformCreatedAt, earliest),
        lte(O.platformCreatedAt, latest),
        sql`${O.statusGroup} not in ('unpaid', 'cancelled')`,
      ),
    );
  const convOf = new Map(convs.map((c) => [c.id, c]));
  for (const cand of cands) {
    const conv = convOf.get(cand.conversationId);
    if (!conv) continue;
    const from = cand.endedAt.getTime() - QUALITY_FOCUS_ORDER_DAYS * DAY;
    const hit = orders
      .filter((o) => o.shopId === conv.shopId && o.buyer === conv.buyer && o.at.getTime() >= from && o.at.getTime() <= cand.endedAt.getTime() && overFocusAmount(o.amount, o.currency))
      .sort((a, b) => Number(b.amount) - Number(a.amount))[0];
    if (hit) out.set(cand.segmentId, `订单金额 ${hit.currency.toUpperCase()} ${Number(hit.amount).toLocaleString("en-US", { minimumFractionDigits: 2 })}`);
  }
  return out;
}

async function sampleValues(
  exec: Executor,
  merchant: { id: string; timezone: string },
  c: Candidate,
  now: Date,
  extra: { source: "random" | "focus"; focusReason?: QualityFocusReason; focusDetail?: string | null },
): Promise<typeof QS.$inferInsert> {
  const messages = await loadRuleMessages(c, exec);
  return {
    merchantId: merchant.id,
    shopId: c.shopId,
    conversationId: c.conversationId,
    segmentId: c.segmentId,
    memberId: c.memberId,
    subject: c.subject,
    source: extra.source,
    focusReason: extra.focusReason ?? null,
    focusDetail: extra.focusDetail ?? null,
    day: localDayOf(c.endedAt, merchant.timezone),
    segmentEndedAt: c.endedAt,
    ruleHits: checkRules({ segmentId: c.segmentId, endReason: c.endReason, messages }),
    ruleCheckedAt: now,
    factStatus: "pending",
  };
}

/* ---------- 按周抽 ---------- */

/** 抽一周：选候选、随机抽样、补重点抽查、跑规则、写样本与 quality_week；调用方已持有这一周的咨询锁 */
async function sampleWeek(tx: Tx, merchant: { id: string; timezone: string }, weekStart: string, now: Date, random: () => number) {
  const { start, end } = weekBounds(weekStart, merchant.timezone);
  const all = await loadCandidates(tx, merchant.id, and(gte(G.endedAt, start), lt(G.endedAt, end))!);

  // 按天抽样时期已抽到的段：不重抽，随机的占各组名额，全部占复核上限
  const existing = all.length
    ? await tx
        .select({ segmentId: QS.segmentId, source: QS.source })
        .from(QS)
        .where(and(eq(QS.merchantId, merchant.id), inArray(QS.segmentId, all.map((c) => c.segmentId))))
    : [];
  const taken = new Set(existing.map((e) => e.segmentId));
  const used = new Map<string, number>();
  for (const e of existing) {
    if (e.source !== "random") continue;
    const g = all.find((c) => c.segmentId === e.segmentId)!.group;
    used.set(g, (used.get(g) ?? 0) + 1);
  }
  const free = all.filter((c) => !taken.has(c.segmentId));
  const cap = await reviewerCap(merchant.id, tx);
  const room = Math.max(0, cap - existing.length);

  const randomPicked = pickSamples(free, {
    quota: (g) => (g.startsWith("ai:") ? QUALITY_AI_PER_SHOP : QUALITY_PER_PERSON) - (used.get(g) ?? 0),
    cap: room,
    random,
  });
  const pickedIds = new Set(randomPicked.map((c) => c.segmentId));
  const rest = free.filter((c) => !pickedIds.has(c.segmentId));
  const amounts = await highAmountSegments(tx, rest);
  const unsure = await unsureSegments(tx, rest.map((c) => c.segmentId));
  const focusOf = (c: Candidate): QualityFocusReason | null =>
    amounts.has(c.segmentId) ? "high_amount" : c.handedOff ? "handed_off" : unsure.has(c.segmentId) ? "ai_unsure" : null;
  const focusPicked = pickFocus(
    rest.map((c) => ({ ...c, focus: focusOf(c) })),
    Math.min(QUALITY_FOCUS_PER_WEEK, room - randomPicked.length),
    random,
  );

  const values: Array<typeof QS.$inferInsert> = [];
  for (const c of randomPicked) values.push(await sampleValues(tx, merchant, c, now, { source: "random" }));
  for (const c of focusPicked)
    values.push(await sampleValues(tx, merchant, c, now, { source: "focus", focusReason: c.focus!, focusDetail: amounts.get(c.segmentId) ?? (c.focus === "ai_unsure" ? unsure.get(c.segmentId) : null) ?? null }));
  const inserted = values.length ? await tx.insert(QS).values(values).onConflictDoNothing({ target: QS.segmentId }).returning({ source: QS.source }) : [];
  await tx.insert(QW).values({
    merchantId: merchant.id,
    weekStart,
    eligible: all.length,
    randomSampled: inserted.filter((r) => r.source === "random").length,
    focusSampled: inserted.filter((r) => r.source === "focus").length,
    cap,
  });
}

/** 把到期还没抽的周逐周抽掉（旧的先抽），返回本次新抽的周；已抽过的周不重抽 */
export async function ensureQualityWeeks(merchant: { id: string; timezone: string }, now = new Date(), random: () => number = Math.random): Promise<string[]> {
  const due = dueWeeks(now, merchant.timezone);
  if (!due.length) return [];
  const have = await db()
    .select({ week: QW.weekStart })
    .from(QW)
    .where(and(eq(QW.merchantId, merchant.id), inArray(QW.weekStart, due)));
  const done = new Set(have.map((r) => r.week));
  const fresh: string[] = [];
  for (const week of due) {
    if (done.has(week)) continue;
    const sampled = await db().transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`quality-week:${merchant.id}:${week}`}))`);
      const [exists] = await tx
        .select({ week: QW.weekStart })
        .from(QW)
        .where(and(eq(QW.merchantId, merchant.id), eq(QW.weekStart, week)))
        .limit(1);
      if (exists) return false;
      await sampleWeek(tx, merchant, week, now, random);
      return true;
    });
    if (sampled) fresh.push(week);
  }
  return fresh;
}

/* ---------- 买家之声突增加抽 ---------- */

export type FocusSkipReason = "not_found" | "not_eligible" | "already_sampled" | "over_limit";
export type AddFocusResult = { added: string[]; skipped: Array<{ segmentId: string; reason: FocusSkipReason }> };

const UUID = /^[0-9a-f-]{36}$/i;
const REASON_MAX = 100;

/**
 * 给买家之声突增加抽质检（重点抽查，原因 voc_spike，reason 写进 focusDetail，最多 100 字）。
 * 只收这个商户已结束、非回补、买家会话里有本方回复的段；已抽中的跳过；每商户每周（商户时区）最多加 QUALITY_VOC_FOCUS_PER_WEEK 段，超出的跳过。
 * 加上的段照常跑平台规则、等定时事实初判，不进合格率。按商户加咨询锁，并发调用不会超额。
 */
export async function addFocusSamples(merchantId: string, segmentIds: string[], reason: string, now = new Date()): Promise<AddFocusResult> {
  const ids = [...new Set(segmentIds)];
  const skipped: AddFocusResult["skipped"] = ids.filter((id) => !UUID.test(id)).map((segmentId) => ({ segmentId, reason: "not_found" as const }));
  const valid = ids.filter((id) => UUID.test(id));
  const [merchant] = await db().select({ id: schema.merchant.id, timezone: schema.merchant.timezone }).from(schema.merchant).where(eq(schema.merchant.id, merchantId)).limit(1);
  if (!merchant || !valid.length) return { added: [], skipped: [...skipped, ...valid.map((segmentId) => ({ segmentId, reason: "not_found" as const }))] };

  return db().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`quality-voc:${merchantId}`}))`);
    const known = await tx.select({ id: G.id }).from(G).where(and(eq(G.merchantId, merchantId), inArray(G.id, valid)));
    const knownIds = new Set(known.map((r) => r.id));
    for (const id of valid) if (!knownIds.has(id)) skipped.push({ segmentId: id, reason: "not_found" });

    const cands = await loadCandidates(tx, merchantId, inArray(G.id, [...knownIds]));
    const candOf = new Map(cands.map((c) => [c.segmentId, c]));
    const sampled = new Set(
      (knownIds.size ? await tx.select({ id: QS.segmentId }).from(QS).where(inArray(QS.segmentId, [...knownIds])) : []).map((r) => r.id),
    );
    const { start } = weekBounds(localWeekStart(now, merchant.timezone), merchant.timezone);
    const [{ n }] = await tx
      .select({ n: count() })
      .from(QS)
      .where(and(eq(QS.merchantId, merchantId), eq(QS.focusReason, "voc_spike"), gte(QS.createdAt, start)));
    let room = QUALITY_VOC_FOCUS_PER_WEEK - n;

    const detail = [...reason.trim()].slice(0, REASON_MAX).join("") || null;
    const values: Array<typeof QS.$inferInsert> = [];
    for (const id of valid) {
      if (!knownIds.has(id)) continue;
      const c = candOf.get(id);
      if (!c) skipped.push({ segmentId: id, reason: "not_eligible" });
      else if (sampled.has(id)) skipped.push({ segmentId: id, reason: "already_sampled" });
      else if (room <= 0) skipped.push({ segmentId: id, reason: "over_limit" });
      else {
        values.push(await sampleValues(tx, merchant, c, now, { source: "focus", focusReason: "voc_spike", focusDetail: detail }));
        room -= 1;
      }
    }
    const inserted = values.length ? await tx.insert(QS).values(values).onConflictDoNothing({ target: QS.segmentId }).returning({ segmentId: QS.segmentId }) : [];
    return { added: inserted.map((r) => r.segmentId), skipped };
  });
}
