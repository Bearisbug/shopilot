// 重复内容（REQ-KB-021）：每周与手动比对。候选按向量相似度找，建议逐对问模型、问完一对就落库；
// 两条内容的指纹没变就沿用上次的建议与「不是重复」标记，任务失败重跑只问还没有建议的。永不自动合并。
import { and, count, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { DUP_MIN, SIMILAR_MAX, SIMILAR_MIN, type DupItem, type DupKind, type DupList, type DupPair, type DupScan, type DupScanStats, type KbSimilar, type KbSimilarBody, type KbSimilarItem } from "@/contracts/kb-check";
import { liveVariant, type KnowledgeMarket } from "@/contracts/knowledge";
import { AiError } from "@/server/ai/client";
import type { MemberContext } from "@/server/auth/context";
import { audit } from "@/server/core/audit";
import { db, schema } from "@/server/db/client";
import { conflict } from "@/server/http/problem";
import { enqueue } from "@/server/jobs/boss";
import { labelsOf, productLabels } from "@/server/products/family";
import { cardContentOf, cardEmbedText, type CardRow } from "./card-store";
import { statsFor } from "./cards";
import { cardHash, qaHash } from "./changes";
import { cardsUsingQa, qaHits } from "./check";
import { advise, type AdviceSide } from "./dup-advice";
import { embedTexts, qaEmbedText } from "./embed";
import { serviceScope } from "./library";
import type { QaRow } from "./qa";
import { assertChecker, inView } from "./scope";
import { kbLevel } from "./access";

const Q = schema.knowledgeQa;
const C = schema.experienceCard;
const P = schema.knowledgePair;
const R = schema.knowledgeScan;
type PairRow = typeof P.$inferSelect;

/** 一次最多比对多少对（相似度高的在前）：防止整库导入了两遍时一次花太多 */
export const SCAN_PAIRS_MAX = 500;
const ADVISE_PARALLEL = 3;
/** 认领后这么久没写回就当作断了，可以重新问 */
const CLAIM_MS = 5 * 60_000;
/** 连着这么多对失败就停下，等任务重试 */
const FAIL_STOP = 5;
const RUNNING_MS = 70 * 60_000;

// ── 比对 ──

type Candidate = { kind: DupKind; a: string; b: string; similarity: number };

/** 两条都已发布、有向量、适用国家有重叠的；原卡和它另存的那份不算重复 */
async function candidates(merchantId: string, kind: DupKind): Promise<Candidate[]> {
  const table = kind === "qa" ? Q : C;
  const notFork = kind === "card" ? sql`and a.forked_from is distinct from b.id and b.forked_from is distinct from a.id and (a.forked_from is null or a.forked_from is distinct from b.forked_from)` : sql``;
  const r = await db().execute<{ a: string; b: string; s: number }>(sql`
    select a.id as a, b.id as b, 1 - (a.embedding <=> b.embedding) as s
      from ${table} a join ${table} b on b.merchant_id = a.merchant_id and a.id < b.id
     where a.merchant_id = ${merchantId} and a.status = 'published' and b.status = 'published'
       and a.embedding is not null and b.embedding is not null
       and (a.markets @> '["ALL"]'::jsonb or b.markets @> '["ALL"]'::jsonb or exists (select 1 from jsonb_array_elements(a.markets) m where b.markets @> jsonb_build_array(m)))
       ${notFork}
       and 1 - (a.embedding <=> b.embedding) >= ${DUP_MIN[kind]}
     order by s desc limit ${SCAN_PAIRS_MAX + 1}`);
  return r.rows.map((x) => ({ kind, a: x.a, b: x.b, similarity: Number(Number(x.s).toFixed(4)) }));
}

const pairKey = (k: DupKind, a: string, b: string) => `${k}:${a}:${b}`;

async function contents(merchantId: string, kind: DupKind, ids: string[]): Promise<Map<string, { hash: string; side: AdviceSide }>> {
  const out = new Map<string, { hash: string; side: AdviceSide }>();
  if (ids.length === 0) return out;
  if (kind === "qa") {
    const rows = await db().select().from(Q).where(and(eq(Q.merchantId, merchantId), inArray(Q.id, ids)));
    const [hits, products] = await Promise.all([qaHits(merchantId), productLabels([...new Set(rows.flatMap((r) => r.productIds))])]);
    for (const r of rows) out.set(r.id, { hash: qaHash(r), side: { questions: r.questions, name: r.questions[0] ?? "", answer: r.answer, conditions: [], steps: [], products: labelsOf(r.productIds, products).map((p) => p.name), stage: r.stage, markets: r.markets, hits: hits.get(r.id) ?? 0 } });
    return out;
  }
  const rows = await db().select().from(C).where(and(eq(C.merchantId, merchantId), inArray(C.id, ids)));
  const [stats, products] = await Promise.all([statsFor(merchantId, rows.map((r) => r.id)), productLabels([...new Set(rows.flatMap((r) => r.productIds))])]);
  for (const r of rows) {
    const c = cardContentOf(r);
    out.set(r.id, { hash: cardHash(r), side: { questions: [], name: r.title, answer: "", conditions: c.conditions, conditionMode: c.conditionMode, steps: c.steps.map((s) => s.text), products: labelsOf(r.productIds, products).map((p) => p.name), stage: r.stage, markets: r.markets, hits: stats.get(r.id)?.calls ?? 0 } });
  }
  return out;
}

/** 比对一个商户。返回统计；有没问成的就抛错，交给队列重试 */
export async function scanMerchant(merchantId: string, trigger: "weekly" | "manual" = "weekly", requestedBy: string | null = null): Promise<DupScanStats> {
  // 上一轮断掉的（Worker 重启）标失败，再开这一轮；重试接着用同一行
  await db().update(R).set({ status: "failed", error: "任务中断", finishedAt: new Date() }).where(and(eq(R.merchantId, merchantId), eq(R.status, "running"), lt(sql`coalesce(${R.updatedAt}, ${R.createdAt})`, new Date(Date.now() - RUNNING_MS))));
  const [created] = await db().insert(R).values({ merchantId, trigger, requestedBy }).onConflictDoNothing().returning();
  const [run] = created ? [created] : await db().update(R).set({ updatedAt: new Date() }).where(and(eq(R.merchantId, merchantId), eq(R.status, "running"))).returning();
  if (!run) throw new Error("重复比对：没有拿到运行记录");
  const stats: DupScanStats = { candidates: 0, advised: 0, reused: 0, failed: 0, unembedded: 0, truncated: 0 };
  try {
    const [uq, uc] = await Promise.all([Q, C].map((t) => db().select({ n: count() }).from(t).where(and(eq(t.merchantId, merchantId), eq(t.status, "published"), isNull(t.embedding)))));
    stats.unembedded = (uq[0]?.n ?? 0) + (uc[0]?.n ?? 0);
    const todo: PairRow[] = [];
    const content = new Map<string, { hash: string; side: AdviceSide }>();
    for (const kind of ["qa", "card"] as const) {
      const found = await candidates(merchantId, kind);
      const list = found.slice(0, SCAN_PAIRS_MAX);
      stats.truncated += found.length - list.length;
      stats.candidates += list.length;
      const known = await db().select().from(P).where(and(eq(P.merchantId, merchantId), eq(P.kind, kind)));
      for (const [id, x] of await contents(merchantId, kind, [...new Set([...list.flatMap((c) => [c.a, c.b]), ...known.flatMap((p) => [p.aId, p.bId])])])) content.set(id, x);
      const byKey = new Map(known.map((p) => [pairKey(p.kind, p.aId, p.bId), p]));
      for (const c of list) {
        const [ha, hb] = [content.get(c.a)?.hash, content.get(c.b)?.hash];
        if (!ha || !hb) continue;
        const old = byKey.get(pairKey(kind, c.a, c.b));
        const fresh = !!old && old.aHash === ha && old.bHash === hb;
        if (fresh && old.similarity === c.similarity) {
          if (old.status === "distinct" || old.advice) stats.reused += 1;
          else todo.push(old);
          continue;
        }
        // 只在行还是刚才读到的样子时改：期间有人标了「不是重复」就不覆盖
        const reset = fresh ? {} : { aHash: ha, bHash: hb, status: "open" as const, advice: null, adviceError: null, claimedAt: null, advisedAt: null, markedBy: null, markedAt: null };
        const [row] = old
          ? await db().update(P).set({ similarity: c.similarity, updatedAt: new Date(), ...reset }).where(and(eq(P.id, old.id), eq(P.status, old.status), eq(P.aHash, old.aHash), eq(P.bHash, old.bHash))).returning()
          : await db().insert(P).values({ merchantId, kind, aId: c.a, bId: c.b, similarity: c.similarity, aHash: ha, bHash: hb }).onConflictDoNothing().returning();
        if (!row) continue;
        if (row.status === "distinct" || row.advice) stats.reused += 1;
        else todo.push(row);
      }
      // 改过之后不再相像的去掉；有一条下架或删除的留着，恢复时接着用
      if (stats.truncated === 0) {
        const now = new Set(list.map((c) => pairKey(kind, c.a, c.b)));
        const live = new Set((await db().select({ id: kind === "qa" ? Q.id : C.id }).from(kind === "qa" ? Q : C).where(and(eq((kind === "qa" ? Q : C).merchantId, merchantId), eq((kind === "qa" ? Q : C).status, "published"), sql`embedding is not null`))).map((x) => x.id));
        const gone = known.filter((p) => p.status === "open" && !now.has(pairKey(kind, p.aId, p.bId)) && live.has(p.aId) && live.has(p.bId));
        if (gone.length) await db().delete(P).where(and(inArray(P.id, gone.map((p) => p.id)), eq(P.status, "open")));
      }
    }
    let streak = 0;
    let lastError = "";
    const queue = [...todo];
    const worker = async () => {
      for (let p = queue.shift(); p && streak < FAIL_STOP; p = queue.shift()) {
        // 先认领：重试与重叠的任务不会为同一对付两次钱
        const [mine] = await db().update(P).set({ claimedAt: new Date() }).where(and(eq(P.id, p.id), eq(P.status, "open"), isNull(P.advice), or(isNull(P.claimedAt), lt(P.claimedAt, new Date(Date.now() - CLAIM_MS))))).returning();
        if (!mine) continue;
        const [a, b] = [content.get(p.aId)!, content.get(p.bId)!];
        try {
          const { advice } = await advise(p.kind, a.side, b.side);
          await db().update(P).set({ advice, adviceError: null, advisedAt: new Date(), claimedAt: null, updatedAt: new Date() }).where(and(eq(P.id, p.id), eq(P.aHash, a.hash), eq(P.bHash, b.hash)));
          stats.advised += 1;
          streak = 0;
        } catch (e) {
          if (!(e instanceof AiError)) throw e;
          lastError = e.kind === "timeout" ? "AI 超时" : e.kind === "invalid_json" ? "AI 的回答格式不对" : "AI 出错";
          await db().update(P).set({ adviceError: lastError, claimedAt: null, updatedAt: new Date() }).where(eq(P.id, p.id));
          stats.failed += 1;
          streak += 1;
        }
      }
    };
    await Promise.all(Array.from({ length: ADVISE_PARALLEL }, worker));
    stats.failed += queue.length;
    if (stats.failed > 0) throw new Error(`有 ${stats.failed} 对没给出建议（${lastError || "没轮到"}）`);
    await db().update(R).set({ status: "done", stats, error: null, finishedAt: new Date(), updatedAt: new Date() }).where(eq(R.id, run.id));
    return stats;
  } catch (e) {
    await db().update(R).set({ status: "failed", stats, error: (e instanceof Error && stats.failed > 0 ? e.message : "比对没有跑完").slice(0, 300), finishedAt: new Date(), updatedAt: new Date() }).where(eq(R.id, run.id));
    throw e;
  }
}

/** knowledge.dup_scan：不带商户时给有内容的商户各排一个 */
export async function dupScanJob(data: Record<string, unknown> = {}): Promise<void> {
  if (typeof data.merchantId === "string") {
    const stats = await scanMerchant(data.merchantId, data.trigger === "manual" ? "manual" : "weekly", typeof data.by === "string" ? data.by : null);
    console.log(JSON.stringify({ t: new Date().toISOString(), level: "info", msg: "dup scan", merchantId: data.merchantId, ...stats }));
    return;
  }
  const rows = await db().selectDistinct({ id: Q.merchantId }).from(Q).innerJoin(schema.merchant, eq(schema.merchant.id, Q.merchantId)).where(and(eq(Q.status, "published"), eq(schema.merchant.status, "active")));
  const cards = await db().selectDistinct({ id: C.merchantId }).from(C).innerJoin(schema.merchant, eq(schema.merchant.id, C.merchantId)).where(and(eq(C.status, "published"), eq(schema.merchant.status, "active")));
  for (const id of new Set([...rows, ...cards].map((r) => r.id))) await enqueue("knowledge.dup_scan", { merchantId: id, trigger: "weekly" }, { singletonKey: id });
}

/** API-KB-069：手动重新比对。内容没变的不重复问模型，连着点也不多花钱 */
export async function requestScan(ctx: MemberContext): Promise<{ scan: DupScan | null }> {
  assertChecker(ctx);
  const last = await lastScan(ctx.merchant.id);
  if (last?.status === "running") throw conflict("正在比对，完成后会自动刷新。", undefined, "scan_running");
  const id = await enqueue("knowledge.dup_scan", { merchantId: ctx.merchant.id, trigger: "manual", by: ctx.membership.id }, { singletonKey: ctx.merchant.id });
  if (id) await audit(ctx.actor, { module: "reception", action: "knowledge_dup_scan", summary: "重新比对知识库的重复内容", targetType: "merchant", targetId: ctx.merchant.id });
  return { scan: last };
}

async function lastScan(merchantId: string): Promise<DupScan | null> {
  const [r] = await db().select().from(R).where(eq(R.merchantId, merchantId)).orderBy(desc(R.createdAt)).limit(1);
  if (!r) return null;
  const dead = r.status === "running" && Date.now() - (r.updatedAt ?? r.createdAt).getTime() > RUNNING_MS;
  return { status: dead ? "failed" : r.status, trigger: r.trigger, at: r.createdAt.toISOString(), finishedAt: r.finishedAt?.toISOString() ?? null, error: dead ? "任务中断" : r.error, stats: r.stats };
}

// ── 列表 ──

const RANK = { merge: 0, check: 1, distinct: 2 } as const;

/** API-KB-066：只列两条都还在发布、本人看得到的；内容在比对之后改过的不给旧建议 */
export async function listDuplicates(ctx: MemberContext, kind?: DupKind): Promise<DupList> {
  assertChecker(ctx);
  const merchantId = ctx.merchant.id;
  const [{ markets }, pairs, scan] = await Promise.all([serviceScope(ctx), db().select().from(P).where(and(eq(P.merchantId, merchantId), eq(P.status, "open"))), lastScan(merchantId)]);
  const idsOf = (k: DupKind) => [...new Set(pairs.filter((p) => p.kind === k).flatMap((p) => [p.aId, p.bId]))];
  const [qaIds, cardIds] = [idsOf("qa"), idsOf("card")];
  const [qa, cards, hits, used, stats] = await Promise.all([
    qaIds.length ? db().select().from(Q).where(and(eq(Q.merchantId, merchantId), eq(Q.status, "published"), inArray(Q.id, qaIds))) : ([] as QaRow[]),
    cardIds.length ? db().select().from(C).where(and(eq(C.merchantId, merchantId), eq(C.status, "published"), inArray(C.id, cardIds))) : ([] as CardRow[]),
    qaHits(merchantId),
    cardsUsingQa(merchantId, qaIds),
    statsFor(merchantId, cardIds),
  ]);
  const products = await productLabels([...new Set([...qa, ...cards].flatMap((r) => r.productIds))]);
  const items = new Map<string, { hash: string; item: DupItem }>();
  const names = (ids: string[]) => labelsOf(ids, products).map((p) => p.name);
  for (const r of qa)
    if (inView(r.markets, markets))
      items.set(r.id, { hash: qaHash(r), item: { id: r.id, version: r.version, name: r.questions[0] ?? "", questions: r.questions, answer: r.answer, conditions: [], conditionMode: "any", steps: 0, stage: r.stage, markets: r.markets, products: names(r.productIds), langs: r.answerVariants.filter((v) => v.lang !== "zh" && liveVariant(v)).map((v) => v.lang), hits: hits.get(r.id) ?? 0, publishedAt: r.publishedAt?.toISOString() ?? null, usedByCards: used.get(r.id) ?? 0 } });
  for (const r of cards)
    if (inView(r.markets, markets)) {
      const c = cardContentOf(r);
      items.set(r.id, { hash: cardHash(r), item: { id: r.id, version: r.version, name: r.title, questions: [], answer: "", conditions: c.conditions, conditionMode: c.conditionMode, steps: c.steps.length, stage: r.stage, markets: r.markets, products: names(r.productIds), langs: [], hits: stats.get(r.id)?.calls ?? 0, publishedAt: r.publishedAt?.toISOString() ?? null, usedByCards: 0 } });
    }
  const shared = kbLevel(ctx) === "shared";
  const all: DupPair[] = pairs.flatMap((p) => {
    const [a, b] = [items.get(p.aId), items.get(p.bId)];
    if (!a || !b) return [];
    const changed = a.hash !== p.aHash || b.hash !== p.bHash;
    return [{ id: p.id, kind: p.kind, similarity: p.similarity, a: a.item, b: b.item, advice: changed ? null : (p.advice ?? null), adviceState: changed ? ("changed" as const) : p.advice ? ("ready" as const) : p.adviceError ? ("failed" as const) : ("pending" as const), direct: shared }];
  });
  if (!shared) {
    const own = markets ?? null;
    for (const x of all) x.direct = [...x.a.markets, ...x.b.markets].every((m) => m !== "ALL" && (own === null || own.includes(m)));
  }
  // 按建议排：合并、先核对、不是重复，没有建议的最后；同一种里相似度高的在前
  const rank = (x: DupPair) => (x.advice ? RANK[x.advice.do] : 3);
  all.sort((x, y) => rank(x) - rank(y) || y.similarity - x.similarity || x.id.localeCompare(y.id));
  return { items: kind ? all.filter((x) => x.kind === kind) : all, counts: { qa: all.filter((x) => x.kind === "qa").length, card: all.filter((x) => x.kind === "card").length }, scan };
}

// ── 保存前查重 ──

const dot = (a: number[], b: number[]) => {
  let [s, x, y] = [0, 0, 0];
  for (let i = 0; i < a.length; i++) {
    s += a[i] * b[i];
    x += a[i] * a[i];
    y += b[i] * b[i];
  }
  return x && y ? s / Math.sqrt(x * y) : 0;
};

/** 待审核的新卡（会话学习拟的、还没发布）里最像的；拟稿没有存向量，现算，最多看最近 50 张 */
export async function pendingCardsLike(merchantId: string, vec: number[], opts: { excludeTaskId?: string; shopIds?: string[] | null } = {}): Promise<Array<{ taskId: string; title: string; conditions: string[]; productIds: string[]; stage: string; markets: KnowledgeMarket[]; similarity: number }>> {
  const T = schema.learningTask;
  const rows = await db()
    .select({ id: T.id, proposal: T.proposal })
    .from(T)
    .where(and(eq(T.merchantId, merchantId), eq(T.status, "pending_review"), isNull(T.targetCardId), sql`${T.proposal} is not null and jsonb_typeof(${T.proposal}) = 'object'`, ...(opts.excludeTaskId ? [sql`${T.id} <> ${opts.excludeTaskId}`] : []), ...(opts.shopIds ? [opts.shopIds.length ? inArray(T.shopId, opts.shopIds) : sql`false`] : [])))
    .orderBy(desc(T.createdAt))
    .limit(50);
  const list = rows.flatMap((r) => (r.proposal ? [{ id: r.id, p: r.proposal }] : []));
  if (list.length === 0) return [];
  const vecs = await embedTexts(list.map((x) => cardEmbedText(x.p)));
  return list
    .map((x, i) => ({ taskId: x.id, title: x.p.title, conditions: x.p.conditions, productIds: x.p.productIds, stage: x.p.stage, markets: x.p.markets, similarity: dot(vec, vecs[i]) }))
    .sort((a, b) => b.similarity - a.similarity);
}

/** API-KB-068：手写新内容保存前列出最像的几条，可以改成改原有的。向量服务没响应时不挡保存 */
export async function similarTo(ctx: MemberContext, body: KbSimilarBody): Promise<KbSimilar> {
  assertChecker(ctx);
  const { markets } = await serviceScope(ctx);
  const min = SIMILAR_MIN[body.kind];
  try {
    const [vec] = await embedTexts([body.kind === "qa" ? qaEmbedText(body.questions!.filter(Boolean)) : cardEmbedText({ title: body.title!, conditions: (body.conditions ?? []).filter(Boolean) })]);
    const literal = `[${vec.join(",")}]`;
    const items: KbSimilarItem[] = [];
    if (body.kind === "qa") {
      const s = sql<number>`1 - (${Q.embedding} <=> ${literal}::vector)`;
      const rows = await db().select({ id: Q.id, questions: Q.questions, answer: Q.answer, status: Q.status, markets: Q.markets, s }).from(Q).where(and(eq(Q.merchantId, ctx.merchant.id), inArray(Q.status, ["published", "pending"]), sql`${Q.embedding} is not null`, sql`${s} >= ${min}`)).orderBy(desc(s)).limit(20);
      for (const r of rows) if (inView(r.markets, markets)) items.push({ kind: "qa", id: r.id, name: r.questions[0] ?? "", detail: r.answer, similarity: Number(r.s), status: r.status });
    } else {
      const s = sql<number>`1 - (${C.embedding} <=> ${literal}::vector)`;
      const rows = await db().select({ id: C.id, title: C.title, conditions: C.conditions, status: C.status, markets: C.markets, s }).from(C).where(and(eq(C.merchantId, ctx.merchant.id), eq(C.status, "published"), sql`${C.embedding} is not null`, sql`${s} >= ${min}`)).orderBy(desc(s)).limit(20);
      for (const r of rows) if (inView(r.markets, markets)) items.push({ kind: "card", id: r.id, name: r.title, detail: r.conditions.join("；"), similarity: Number(r.s), status: r.status });
      for (const p of await pendingCardsLike(ctx.merchant.id, vec, { shopIds: ctx.shopIds })) if (p.similarity >= min) items.push({ kind: "card", id: p.taskId, name: p.title, detail: p.conditions.join("；"), similarity: p.similarity, status: "learning" });
    }
    return { items: items.sort((a, b) => b.similarity - a.similarity).slice(0, SIMILAR_MAX), checked: true };
  } catch {
    return { items: [], checked: false };
  }
}
