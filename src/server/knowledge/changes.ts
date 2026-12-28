// 检查页的改动（REQ-KB-021、REQ-KB-022，RULE-KB-013 至 RULE-KB-015）：直接改、提交修改、审核、撤销都走这里。
// 每次改动在一个事务里锁住涉及的内容、核对版本与状态，再写内容和操作记录；撤销只在内容仍是改完那一版时还原，不盖掉别人之后的改动。
import { createHash } from "node:crypto";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { CARD_CONDITION_MAX, CONDITION_MODE_LABEL, normalizeCardContent, zCardContent, type CardContent } from "@/contracts/cards";
import { answerFits, appendAnswer, KB_CHECK_DAYS, type CardForkBody, type KbChange, type KbChangeBase, type KbChangeLine, type KbChangeList, type KbChangeView, type KbOp, type KbOpList, type KbOpResult, type KbReviewBody, type KbSubmitBody, type KbUndo, type KbUndoItem, type KbVersions, type DupKind } from "@/contracts/kb-check";
import { liveVariant, QA_ANSWER_MAX, qaBody, QA_STAGE_LABEL, type KnowledgeMarket, type QaBody, type QaVariant } from "@/contracts/knowledge";
import { charCount } from "@/contracts/reception";
import { countries, mergeConditions, uniqText } from "@/lib/kb-diff";
import type { MemberContext } from "@/server/auth/context";
import { audit } from "@/server/core/audit";
import { notify } from "@/server/core/notify";
import { db, schema, type Executor } from "@/server/db/client";
import { conflict, notFound, Problem, validation } from "@/server/http/problem";
import { enqueue } from "@/server/jobs/boss";
import { labelsOf, productLabels } from "@/server/products/family";
import { cardContentOf, checkCardRefs, insertCard, needsEmbed, sameCardContent, tryEmbedCard, writeCardVersion, type CardRow } from "./card-store";
import { fillScriptMeanings } from "./card-scripts";
import { notifyWithdrawn, withExistingRefs } from "./cards";
import { qaEmbedText } from "./embed";
import { serviceScope } from "./library";
import { checkProducts, keepVariantMeta, tryEmbed, type QaRow } from "./qa";
import { assertWrite, canWrite, checkLangs, denyWrite, inView, writeScope } from "./scope";

const Q = schema.knowledgeQa;
const C = schema.experienceCard;
const P = schema.knowledgePair;
const S = schema.knowledgeChange;
const O = schema.knowledgeOp;
const J = schema.knowledgeVariantJob;
const UUID = /^[0-9a-f-]{36}$/i;

type Row = { kind: "qa"; row: QaRow } | { kind: "card"; row: CardRow };
type Rows = Map<string, Row>;

const cut = (s: string, n = 24) => ([...s].length > n ? `${[...s].slice(0, n).join("")}…` : s);
const nameOf = (r: Row) => (r.kind === "qa" ? (r.row.questions[0] ?? "") : r.row.title);
const marketsOf = (r: Row) => r.row.markets;
const unit = (k: DupKind) => (k === "qa" ? "条问答" : "张经验卡");

/** 内容指纹：参与比对的字段变了才重新问模型，外语版的变化不算 */
export function qaHash(r: Pick<QaRow, "questions" | "answer" | "productIds" | "stage" | "markets">): string {
  return createHash("sha256").update(JSON.stringify([r.questions, r.answer, [...r.productIds].sort(), r.stage, [...r.markets].sort()])).digest("hex").slice(0, 32);
}
export function cardHash(r: CardRow): string {
  const c = cardContentOf(r);
  return createHash("sha256").update(JSON.stringify([c.title, c.conditions, c.conditionMode, c.steps.map((s) => [s.text, s.branches.map((b) => [b.when, b.action, b.goto ?? 0])]), c.tips, [...c.productIds].sort(), c.stage, [...c.markets].sort()])).digest("hex").slice(0, 32);
}
export const answerHash = (answer: string) => createHash("sha256").update(answer).digest("hex").slice(0, 16);

const targetsOf = (c: KbChange): Array<{ kind: DupKind; id: string }> => {
  if (c.t === "merge" || c.t === "keep" || c.t === "distinct") return [{ kind: c.kind, id: c.a }, { kind: c.kind, id: c.b }];
  if (c.t === "archive") return [{ kind: c.kind, id: c.id }];
  return [{ kind: c.t === "card_edit" ? "card" : "qa", id: c.id }];
};

/** 按 ID 顺序取（lock 时逐行上锁，两个人同时合并同一对也不会互相等死） */
async function loadRows(merchantId: string, targets: Array<{ kind: DupKind; id: string }>, ex: Executor = db(), lock = false): Promise<Rows> {
  const out: Rows = new Map();
  for (const kind of ["qa", "card"] as const) {
    const ids = targets.filter((t) => t.kind === kind).map((t) => t.id).sort();
    if (ids.length === 0) continue;
    if (kind === "qa") {
      const q = ex.select().from(Q).where(and(eq(Q.merchantId, merchantId), inArray(Q.id, ids))).orderBy(Q.id);
      for (const row of lock ? await q.for("update") : await q) out.set(row.id, { kind, row });
    } else {
      const q = ex.select().from(C).where(and(eq(C.merchantId, merchantId), inArray(C.id, ids))).orderBy(C.id);
      for (const row of lock ? await q.for("update") : await q) out.set(row.id, { kind, row });
    }
  }
  return out;
}

/** 内容都还在、都已发布、版本和看到的一样 */
function checkRows(rows: Rows, targets: Array<{ kind: DupKind; id: string }>, versions: KbVersions) {
  for (const t of targets) {
    const r = rows.get(t.id);
    if (!r) throw notFound(`有一${unit(t.kind)}已被删除，请刷新后再看。`);
    if (r.row.status !== "published") throw conflict(`「${cut(nameOf(r))}」已经不在发布状态，可能刚被别人处理过，请刷新后再看。`, { id: t.id, status: r.row.status }, "invalid_state");
    if (versions[t.id] !== r.row.version) throw conflict(`「${cut(nameOf(r))}」刚被别人改过，请刷新后再操作。`, { id: t.id, version: r.row.version }, "version_conflict");
  }
}

// ── 合并规则 ──

const union = <T>(a: T[], b: T[]) => [...new Set([...a, ...b])];
/** 空 = 适用全部产品：有一边不限，合并后也不限 */
const unionProducts = (a: string[], b: string[]) => (a.length === 0 || b.length === 0 ? [] : union(a, b));
const unionMarkets = (a: KnowledgeMarket[], b: KnowledgeMarket[]): KnowledgeMarket[] => (a.includes("ALL") || b.includes("ALL") ? ["ALL"] : union(a, b));

type QaFields = Pick<QaRow, "questions" | "answer" | "answerVariants" | "productIds" | "stage" | "markets" | "tags">;

/**
 * 合并两条问答（RULE-KB-015）：回复用 keep 的；问法、产品、站点、标签取并集；两边都有的语言用 keep 的版本、问法并进来；
 * 只有另一条有的语言带过来先待审，因为它译的是另一条回复
 */
export function mergeQaFields(keep: QaFields, other: QaFields): { fields: QaFields; carried: string[] } {
  const variants: QaVariant[] = keep.answerVariants.map((v) => {
    const o = other.answerVariants.find((x) => x.lang === v.lang && liveVariant(x));
    const questions = o && liveVariant(v) ? uniqText([...(v.questions ?? []), ...(o.questions ?? [])]) : v.questions;
    return questions?.length ? { ...v, questions } : v;
  });
  const carried: string[] = [];
  for (const o of other.answerVariants) {
    if (o.status === "returned") continue;
    const at = variants.findIndex((v) => v.lang === o.lang);
    if (at >= 0 && variants[at].status !== "returned") continue;
    const next: QaVariant = { lang: o.lang, text: o.text, ...(o.questions?.length ? { questions: o.questions } : {}), by: o.by ?? null, byName: o.byName ?? null, at: new Date().toISOString(), status: "review", seen: false, from: "merge", of: answerHash(other.answer), note: o.note ?? null };
    if (at >= 0) variants[at] = next;
    else variants.push(next);
    carried.push(o.lang);
  }
  return {
    fields: {
      questions: uniqText([...keep.questions, ...other.questions]),
      answer: keep.answer,
      answerVariants: variants,
      productIds: unionProducts(keep.productIds, other.productIds),
      stage: keep.stage,
      markets: unionMarkets(keep.markets, other.markets),
      tags: union(keep.tags, other.tags).slice(0, 10),
    },
    carried,
  };
}

/** 合并两张卡：标题、步骤、提示用 keep 的；调用条件、产品、站点、标签取并集 */
export function mergeCardContent(keep: CardContent, other: CardContent): CardContent {
  return {
    ...keep,
    conditions: mergeConditions(keep, other),
    conditionMode: "any",
    productIds: unionProducts(keep.productIds, other.productIds),
    markets: unionMarkets(keep.markets, other.markets),
    tags: union(keep.tags, other.tags).slice(0, 10),
  };
}

const plainVariants = (list: QaVariant[]) => list.map((v) => ({ lang: v.lang, text: v.text, ...(v.questions?.length ? { questions: v.questions } : {}) }));
const qaSnapshot = (r: QaFields) => ({ questions: r.questions, answer: r.answer, answerVariants: r.answerVariants, productIds: r.productIds, stage: r.stage, markets: r.markets, tags: r.tags });
const qaPlain = (r: QaFields): QaBody => ({ ...qaSnapshot(r), answerVariants: plainVariants(r.answerVariants) });

/** 合并结果仍要过平时保存的那套上限；超了说清楚是哪一项 */
function checkQa(f: QaFields) {
  const p = qaBody.safeParse(qaPlain(f));
  if (!p.success) throw validation(`合并后放不下：${p.error.issues[0].message}。先删掉几条不需要的再合并。`);
}
function checkCard(c: CardContent) {
  const p = zCardContent.safeParse(c);
  if (p.success) return;
  const long = c.conditions.some((x) => charCount(x) > CARD_CONDITION_MAX);
  throw validation(long ? `有一张卡的调用条件要「全部满足」，并成一条后超过 ${CARD_CONDITION_MAX} 个字。先把那张卡的条件改短再合并。` : `合并后放不下：${p.error.issues[0].message}。先删掉几条不需要的再合并。`);
}

// ── 逐项合并：提交之后原内容又变过时，只把提交人改过的那几项写上去 ──

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const bare = (c: CardContent): CardContent => {
  const p = zCardContent.safeParse(c);
  const n = p.success ? p.data : c;
  return { ...n, steps: n.steps.map((s) => ({ ...s, ...(s.scripts ? { scripts: s.scripts.map(({ lang, text }) => ({ lang, text })) } : {}) })) };
};
const CARD_KEYS = ["title", "conditions", "conditionMode", "steps", "tips", "productIds", "stage", "markets", "tags"] as const;
const QA_KEYS = ["questions", "answer", "productIds", "stage", "markets", "tags"] as const;

type Touched<K> = Array<{ key: K; changed: boolean }>;

function resolveCard(base: CardContent, want: CardContent, now: CardContent): { content: CardContent; touched: Touched<(typeof CARD_KEYS)[number]> } {
  const [b, w, n] = [bare(base), bare(want), bare(now)];
  const touched = CARD_KEYS.filter((k) => !same(b[k], w[k])).map((key) => ({ key, changed: !same(n[key], b[key]) }));
  const content = normalizeCardContent({ ...now, ...Object.fromEntries(touched.map(({ key }) => [key, want[key]])), qaIds: [] });
  return { content, touched };
}

function resolveQa(base: QaBody, want: QaBody, now: QaFields): { fields: QaFields; touched: Touched<string> } {
  const touched: Touched<string> = QA_KEYS.filter((k) => !same(base[k], want[k])).map((key) => ({ key, changed: !same(now[key], base[key]) }));
  const fields: QaFields = { ...qaSnapshot(now), ...Object.fromEntries(touched.map(({ key }) => [key, want[key as (typeof QA_KEYS)[number]]])) };
  const pick = (list: QaVariant[], lang: string) => plainVariants(list).find((v) => v.lang === lang);
  for (const lang of union(base.answerVariants.map((v) => v.lang), want.answerVariants.map((v) => v.lang))) {
    const [b, w, n] = [pick(base.answerVariants, lang), pick(want.answerVariants, lang), pick(now.answerVariants, lang)];
    if (same(b, w)) continue;
    touched.push({ key: `lang:${lang}`, changed: !same(n, b) });
    fields.answerVariants = w ? (n ? fields.answerVariants.map((v) => (v.lang === lang ? w : v)) : [...fields.answerVariants, w]) : fields.answerVariants.filter((v) => v.lang !== lang);
  }
  fields.answerVariants = keepVariantMeta(now.answerVariants, fields.answerVariants);
  return { fields, touched };
}

// ── 执行 ──

type Applied = { title: string; undo: KbUndo; archivedCards: string[]; carried: { qaId: string; langs: string[] } | null; markets: KnowledgeMarket[][] };

/** 写之前算好结果（合并、改内容）；同一份算法在事务里按锁住的行再算一次 */
function outcome(change: KbChange, rows: Rows, base?: KbChangeBase[]): { qa?: { id: string; fields: QaFields; carried: string[] }; card?: { id: string; content: CardContent }; archive?: string } {
  if (change.t === "distinct") return {};
  if (change.t === "archive") return { archive: change.id };
  if (change.t === "keep") return { archive: change.keep === "a" ? change.b : change.a };
  if (change.t === "merge") {
    const [k, o] = change.keep === "a" ? [change.a, change.b] : [change.b, change.a];
    const [keep, other] = [rows.get(k)!, rows.get(o)!];
    if (keep.kind === "qa" && other.kind === "qa") return { qa: { id: k, ...mergeQaFields(keep.row, other.row) }, archive: o };
    if (keep.kind === "card" && other.kind === "card") return { card: { id: k, content: mergeCardContent(cardContentOf(keep.row), cardContentOf(other.row)) }, archive: o };
    throw notFound();
  }
  const r = rows.get(change.id)!;
  if (change.t === "append" && r.kind === "qa") return { qa: { id: change.id, fields: { ...qaSnapshot(r.row), answer: appendAnswer(r.row.answer, change.text) }, carried: [] } };
  if (change.t === "qa_edit" && r.kind === "qa") return { qa: { id: change.id, fields: resolveQa(base?.[0].qa ?? qaPlain(r.row), change.qa, r.row).fields, carried: [] } };
  if (change.t === "card_edit" && r.kind === "card") return { card: { id: change.id, content: resolveCard(base?.[0].card ?? cardContentOf(r.row), change.card, cardContentOf(r.row)).content } };
  throw notFound();
}

function opTitle(change: KbChange, rows: Rows): string {
  const n = (id: string) => cut(rows.has(id) ? nameOf(rows.get(id)!) : "");
  if (change.t === "distinct") return `标为不是重复：「${n(change.a)}」和「${n(change.b)}」`;
  if (change.t === "archive") return `下架${change.kind === "qa" ? "问答" : "经验卡"}「${n(change.id)}」`;
  if (change.t === "append") return `给问答「${n(change.id)}」补充回复`;
  if (change.t === "qa_edit") return `改问答「${n(change.id)}」`;
  if (change.t === "card_edit") return `改经验卡「${n(change.id)}」`;
  const [k, o] = change.keep === "a" ? [change.a, change.b] : [change.b, change.a];
  return change.t === "merge" ? `把${change.kind === "qa" ? "问答" : "经验卡"}「${n(o)}」合并到「${n(k)}」` : `留下「${n(k)}」，下架「${n(o)}」`;
}

/** 影响哪些国家：标「不是重复」不改内容，按全部共用算（RULE-KB-013） */
function touchedMarkets(change: KbChange, rows: Rows, out: ReturnType<typeof outcome>): KnowledgeMarket[][] {
  if (change.t === "distinct") return [["ALL"]];
  return [...[...rows.values()].map(marketsOf), ...(out.qa ? [out.qa.fields.markets] : []), ...(out.card ? [out.card.content.markets] : [])];
}

async function setQa(tx: Executor, row: QaRow, set: Partial<typeof Q.$inferInsert>): Promise<QaRow> {
  const [u] = await tx.update(Q).set({ ...set, version: row.version + 1, updatedAt: new Date() }).where(and(eq(Q.id, row.id), eq(Q.version, row.version))).returning();
  if (!u) throw conflict("内容刚被别人改过，请刷新后再操作。", undefined, "version_conflict");
  return u;
}

async function setCardStatus(tx: Executor, row: CardRow, status: "published" | "archived"): Promise<void> {
  const [u] = await tx.update(C).set({ status, updatedAt: new Date() }).where(and(eq(C.id, row.id), eq(C.version, row.version), eq(C.status, row.status))).returning({ id: C.id });
  if (!u) throw conflict("内容刚被别人改过，请刷新后再操作。", undefined, "version_conflict");
}

/** 把挂着 from 的经验卡步骤、从 from 加的快捷回复改到 to；返回撤销时要还原的 */
async function repoint(tx: Executor, ctx: MemberContext, from: string, to: string): Promise<{ items: KbUndoItem[]; quick?: KbUndo["quick"] }> {
  const items: KbUndoItem[] = [];
  const cards = await tx.select().from(C).where(and(eq(C.merchantId, ctx.merchant.id), sql`(${from}::uuid = any(${C.qaIds}) or ${C.steps} @> ${JSON.stringify([{ qaIds: [from] }])}::jsonb)`)).orderBy(C.id).for("update");
  for (const row of cards) {
    const before = cardContentOf(row);
    const content = normalizeCardContent({ ...before, steps: before.steps.map((s) => ({ ...s, qaIds: union(s.qaIds.map((x) => (x === from ? to : x)), []) })), qaIds: [] });
    const u = await writeCardVersion(tx, { row, content, author: { kind: "member", memberId: ctx.membership.id }, note: "关联的问答合并了，改挂到保留的那条" });
    if (row.agentUnseen) await tx.update(C).set({ agentUnseen: true }).where(eq(C.id, row.id));
    items.push({ kind: "card", id: row.id, version: u.version, status: row.status, ref: true, before: { status: row.status, card: before } });
  }
  const moved = await tx.update(schema.quickReply).set({ sourceQaId: to }).where(and(eq(schema.quickReply.merchantId, ctx.merchant.id), eq(schema.quickReply.sourceQaId, from))).returning({ id: schema.quickReply.id });
  return { items, quick: moved.length ? { from, to, ids: moved.map((m) => m.id) } : undefined };
}

async function insertOp(tx: Executor, ctx: MemberContext, input: { kind: string; title: string; undo: KbUndo; changeId?: string | null }) {
  const [op] = await tx.insert(O).values({ merchantId: ctx.merchant.id, memberId: ctx.membership.id, kind: input.kind, title: input.title, undo: input.undo, changeId: input.changeId ?? null }).returning();
  await audit(ctx.actor, { module: "reception", action: `knowledge_check_${input.kind}`, summary: input.title, targetType: "knowledge_op", targetId: op.id, data: { changeId: input.changeId ?? null } }, tx);
  return op;
}
export const recordOp = insertOp;

const pairWhere = (merchantId: string, kind: DupKind, a: string, b: string) => {
  const [x, y] = [a, b].sort();
  return and(eq(P.merchantId, merchantId), eq(P.kind, kind), eq(P.aId, x), eq(P.bId, y));
};

/**
 * 执行一次改动。after 在同一事务里跑（审核通过时改提交的状态）；向量在事务外先算，事务里核对版本没变才用。
 * 权限按锁住的行再判一次，避免判断之后适用国家被改
 */
async function execute(ctx: MemberContext, change: KbChange, versions: KbVersions, opts: { base?: KbChangeBase[]; changeId?: string; after?: (tx: Executor) => Promise<void> } = {}): Promise<typeof O.$inferSelect> {
  const targets = targetsOf(change);
  if (new Set(targets.map((t) => t.id)).size !== targets.length) throw validation("两边是同一条内容。");
  const scope = await writeScope(ctx);
  const rows = await loadRows(ctx.merchant.id, targets);
  checkRows(rows, targets, versions);
  const plan = outcome(change, rows, opts.base);
  if (!canWrite(scope, touchedMarkets(change, rows, plan))) throw denyWrite(scope.level);
  let qaVec: Awaited<ReturnType<typeof tryEmbed>> | undefined;
  let cardVec: Awaited<ReturnType<typeof tryEmbedCard>> | undefined;
  let filled: CardContent | undefined;
  if (plan.qa) {
    const row = (rows.get(plan.qa.id) as { row: QaRow }).row;
    checkQa(plan.qa.fields);
    await checkProducts(ctx.merchant.id, change.t === "qa_edit" ? plan.qa.fields.productIds : undefined);
    const text = qaEmbedText(plan.qa.fields.questions, plan.qa.fields.answerVariants);
    if (row.embedding === null || text !== qaEmbedText(row.questions, row.answerVariants)) qaVec = await tryEmbed(text);
  }
  if (plan.card) {
    const row = (rows.get(plan.card.id) as { row: CardRow }).row;
    checkCard(plan.card.content);
    if (change.t === "card_edit") {
      if (sameCardContent(cardContentOf(row), plan.card.content)) throw validation("内容和现在的一样，没有要改的。");
      await checkCardRefs(ctx.merchant.id, plan.card.content);
      filled = await fillScriptMeanings(cardContentOf(row), plan.card.content);
    }
    if (needsEmbed(row, plan.card.content)) cardVec = await tryEmbedCard(plan.card.content);
  }
  const done = await db().transaction(async (tx) => {
    const locked = await loadRows(ctx.merchant.id, targets, tx, true);
    checkRows(locked, targets, versions);
    const out = outcome(change, locked, opts.base);
    if (!canWrite(scope, touchedMarkets(change, locked, out))) throw denyWrite(scope.level);
    const undo: KbUndo = { items: [] };
    const applied: Applied = { title: opTitle(change, locked), undo, archivedCards: [], carried: null, markets: [] };
    if (out.qa) {
      const row = (locked.get(out.qa.id) as { row: QaRow }).row;
      const u = await setQa(tx, row, { ...out.qa.fields, ...(qaVec ?? {}) });
      undo.items!.push({ kind: "qa", id: row.id, version: u.version, status: u.status, before: { status: row.status, qa: qaSnapshot(row) } });
      if (out.qa.carried.length) applied.carried = { qaId: row.id, langs: out.qa.carried };
    }
    if (out.card) {
      const row = (locked.get(out.card.id) as { row: CardRow }).row;
      const u = await writeCardVersion(tx, { row, content: filled ?? out.card.content, author: { kind: "member", memberId: ctx.membership.id }, vec: cardVec, note: change.t === "merge" ? "合并了另一张卡的调用条件" : opts.changeId ? "采纳提交来的修改" : null });
      undo.items!.push({ kind: "card", id: row.id, version: u.version, status: u.status, before: { status: row.status, card: cardContentOf(row) } });
    }
    if (out.archive) {
      const r = locked.get(out.archive)!;
      if (r.kind === "qa") {
        const u = await setQa(tx, r.row, { status: "archived" });
        undo.items!.push({ kind: "qa", id: r.row.id, version: u.version, status: "archived", before: { status: r.row.status } });
        if (change.t === "merge" && out.qa) {
          const moved = await repoint(tx, ctx, r.row.id, out.qa.id);
          undo.items!.push(...moved.items);
          undo.quick = moved.quick;
        }
      } else {
        await setCardStatus(tx, r.row, "archived");
        undo.items!.push({ kind: "card", id: r.row.id, version: r.row.version, status: "archived", before: { status: r.row.status } });
        applied.archivedCards.push(r.row.id);
      }
    }
    if (change.t === "distinct") {
      const [x, y] = [change.a, change.b].sort();
      const hash = (id: string) => {
        const r = locked.get(id)!;
        return r.kind === "qa" ? qaHash(r.row) : cardHash(r.row);
      };
      const [u] = await tx.update(P).set({ status: "distinct", aHash: hash(x), bHash: hash(y), markedBy: ctx.membership.id, markedAt: new Date(), updatedAt: new Date() }).where(and(pairWhere(ctx.merchant.id, change.kind, change.a, change.b), eq(P.status, "open"))).returning({ id: P.id });
      if (!u) throw conflict("这一对已经处理过了，请刷新后再看。", undefined, "invalid_state");
      undo.distinct = { pairId: u.id };
    }
    await opts.after?.(tx);
    const op = await insertOp(tx, ctx, { kind: change.t, title: applied.title, undo, changeId: opts.changeId });
    if (applied.carried) await tx.insert(J).values(applied.carried.langs.map((lang) => ({ merchantId: ctx.merchant.id, qaId: applied.carried!.qaId, lang, kind: "compare" as const, opId: op.id }))).onConflictDoNothing();
    return { op, applied };
  });
  for (const id of done.applied.archivedCards) await notifyWithdrawn(ctx, id).catch(() => undefined);
  for (const lang of done.applied.carried?.langs ?? []) await enqueue("knowledge.variant_draft", { qaId: done.applied.carried!.qaId, lang }, { singletonKey: `${done.applied.carried!.qaId}:${lang}` });
  return done.op;
}

const opView = (ctx: MemberContext, op: typeof O.$inferSelect, name: string | null): KbOp => ({ id: op.id, title: op.title, memberName: name, mine: op.memberId === ctx.membership.id, at: op.createdAt.toISOString(), undoneAt: op.undoneAt?.toISOString() ?? null });
export const opResult = (ctx: MemberContext, op: typeof O.$inferSelect): KbOpResult => ({ op: opView(ctx, op, ctx.user.name) });

/** API-KB-062：直接改；改不了的 403，页面改走提交 */
export async function applyChange(ctx: MemberContext, body: { change: KbChange; versions: KbVersions }): Promise<KbOpResult> {
  return opResult(ctx, await execute(ctx, body.change, body.versions));
}

/** API-KB-063：共用的卡另存一份只给本国用（RULE-KB-014）；原卡不动，这几个国家改用新的这份 */
export async function forkCard(ctx: MemberContext, id: string, body: CardForkBody): Promise<KbOpResult & { cardId: string }> {
  await assertWrite(ctx, body.markets);
  if (!UUID.test(id)) throw notFound();
  const [row] = await db().select().from(C).where(and(eq(C.id, id), eq(C.merchantId, ctx.merchant.id))).limit(1);
  if (!row) throw notFound("经验卡不存在或已删除。");
  if (!body.markets.every((m) => row.markets.includes("ALL") || row.markets.includes(m))) throw validation("这张卡不适用你选的国家。", { markets: "这张卡不适用" });
  const content: CardContent = { ...cardContentOf(row), markets: body.markets, ...(body.conditions ? { conditions: body.conditions } : {}), ...(body.conditionMode ? { conditionMode: body.conditionMode } : {}) };
  const vec = needsEmbed(row, content) ? await tryEmbedCard(content) : { embedding: row.embedding, embeddingModel: row.embeddingModel };
  const { op, copy } = await db().transaction(async (tx) => {
    const locked = (await loadRows(ctx.merchant.id, [{ kind: "card", id }], tx, true)).get(id);
    if (!locked) throw notFound("经验卡不存在或已删除。");
    checkRows(new Map([[id, locked]]), [{ kind: "card", id }], { [id]: body.version });
    const others = await tx.select({ markets: C.markets }).from(C).where(and(eq(C.forkedFrom, id), eq(C.status, "published")));
    const taken = body.markets.filter((m) => others.some((o) => o.markets.includes(m)));
    if (taken.length) throw conflict(`${taken.join("、")} 已经有自己另存的一份，直接改那一份就行。`, { markets: taken }, "already_forked");
    const card = await insertCard(tx, { merchantId: ctx.merchant.id, content, author: { kind: "member", memberId: ctx.membership.id }, vec, note: `从「${cut(row.title, 40)}」另存，只给 ${countries(body.markets)}用` });
    await tx.update(C).set({ forkedFrom: id }).where(eq(C.id, card.id));
    const undo: KbUndo = { items: [{ kind: "card", id: card.id, version: card.version, status: "published", before: { status: "archived" } }] };
    return { copy: card, op: await insertOp(tx, ctx, { kind: "fork", title: `把经验卡「${cut(row.title)}」另存一份只给${countries(body.markets)}用`, undo }) };
  });
  return { ...opResult(ctx, op), cardId: copy.id };
}

// ── 提交修改 ──

const baseOf = (r: Row): KbChangeBase => ({ kind: r.kind, id: r.row.id, version: r.row.version, status: r.row.status, name: nameOf(r), ...(r.kind === "qa" ? { qa: qaPlain(r.row) } : { card: cardContentOf(r.row) }) });

/** API-KB-064：提交修改，通过前内容不变。只能提建议的人只能给回复补一句 */
export async function submitChange(ctx: MemberContext, body: KbSubmitBody): Promise<{ id: string }> {
  const { change } = body;
  const scope = await writeScope(ctx);
  if (scope.level === "suggest" && change.t !== "append") throw denyWrite("suggest");
  const targets = targetsOf(change);
  const rows = await loadRows(ctx.merchant.id, targets);
  const view = await serviceScope(ctx);
  // 看不到的内容当作不存在
  for (const [id, r] of rows) if (!view.hasShops || !inView(marketsOf(r), view.markets)) rows.delete(id);
  checkRows(rows, targets, body.versions);
  const out = outcome(change, rows);
  if (out.qa) {
    if (!answerFits(out.qa.fields.answer)) throw validation(`补上之后回复超过 ${QA_ANSWER_MAX.toLocaleString("en-US")} 个字。`, { text: "回复太长了" });
    checkQa(out.qa.fields);
    if (change.t === "qa_edit") {
      await checkProducts(ctx.merchant.id, change.qa.productIds);
      const r = rows.get(change.id) as { row: QaRow };
      if (resolveQa(qaPlain(r.row), change.qa, r.row).touched.length === 0) throw validation("内容和现在的一样，没有要提交的。");
    }
  }
  if (out.card) {
    checkCard(out.card.content);
    if (change.t === "card_edit") {
      await checkCardRefs(ctx.merchant.id, change.card);
      const now = cardContentOf((rows.get(change.id) as { row: CardRow }).row);
      if (resolveCard(now, change.card, now).touched.length === 0) throw validation("内容和现在的一样，没有要提交的。");
    }
  }
  if (change.t === "distinct") {
    const [p] = await db().select({ id: P.id }).from(P).where(and(pairWhere(ctx.merchant.id, change.kind, change.a, change.b), eq(P.status, "open"))).limit(1);
    if (!p) throw conflict("这一对已经处理过了，请刷新后再看。", undefined, "invalid_state");
  }
  const title = opTitle(change, rows);
  return db().transaction(async (tx) => {
    // 同一个人对同一处的同样修改只留一条，连点两下不会交两份
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`kb-change:${ctx.membership.id}`}))`);
    const [dup] = await tx.select({ id: S.id }).from(S).where(and(eq(S.submittedBy, ctx.membership.id), eq(S.status, "open"), sql`${S.change} = ${JSON.stringify(change)}::jsonb`)).limit(1);
    if (dup) throw conflict("这条修改你已经提交过，还在等审。", { id: dup.id }, "already_submitted");
    const [row] = await tx.insert(S).values({ merchantId: ctx.merchant.id, submittedBy: ctx.membership.id, title, note: body.note || null, change, base: targets.map((t) => baseOf(rows.get(t.id)!)) }).returning({ id: S.id });
    await audit(ctx.actor, { module: "reception", action: "knowledge_change_submitted", summary: `提交修改：${title}`, targetType: "knowledge_change", targetId: row.id, data: { t: change.t } }, tx);
    return row;
  });
}

const STAGE = QA_STAGE_LABEL;
const marketText = (m: KnowledgeMarket[]) => (m.includes("ALL") ? "全部站点" : m.join("、"));

/** 提交来的修改逐项写成「原来 → 改成」 */
async function changeLines(changes: Array<{ row: typeof S.$inferSelect; rows: Rows }>): Promise<Map<string, KbChangeLine[]>> {
  const pids = new Set<string>();
  for (const { row } of changes) {
    for (const b of row.base) for (const id of (b.qa ?? b.card)?.productIds ?? []) pids.add(id);
    const c = row.change;
    for (const id of c.t === "qa_edit" ? c.qa.productIds : c.t === "card_edit" ? c.card.productIds : []) pids.add(id);
  }
  const products = await productLabels([...pids]);
  const productText = (ids: string[]) => (ids.length ? labelsOf(ids, products).map((p) => p.name).join("、") : "通用");
  const text = (key: string, v: unknown): string => {
    if (key === "productIds") return productText(v as string[]);
    if (key === "markets") return marketText(v as KnowledgeMarket[]);
    if (key === "stage") return STAGE[v as keyof typeof STAGE];
    if (key === "conditionMode") return CONDITION_MODE_LABEL[v as keyof typeof CONDITION_MODE_LABEL];
    if (key === "steps") return (v as CardContent["steps"]).map((s, i) => [`${i + 1}. ${s.text}`, ...s.branches.map((b) => `   ${b.when} → ${b.action === "goto" ? `第 ${b.goto} 步` : b.action === "handoff" ? "转人工" : b.action === "ticket" ? "建工单" : "结束"}`), ...(s.scripts ?? []).map((x) => `   话术（${LANG_LABEL[x.lang] ?? x.lang}）：${x.text}`), ...(s.qaIds.length ? [`   关联 ${s.qaIds.length} 条问答`] : [])].join("\n")).join("\n");
    if (Array.isArray(v)) return v.join("\n");
    return String(v ?? "");
  };
  const LABEL: Record<string, string> = { title: "标题", conditions: "调用条件", conditionMode: "条件怎么算满足", steps: "处理步骤", tips: "沟通提示", productIds: "产品", stage: "阶段", markets: "适用站点", tags: "标签", questions: "问法", answer: "回复" };
  const out = new Map<string, KbChangeLine[]>();
  for (const { row, rows } of changes) {
    const c = row.change;
    const base = (id: string) => row.base.find((b) => b.id === id)!;
    const lines: KbChangeLine[] = [];
    if (c.t === "merge" || c.t === "keep") {
      const [k, o] = c.keep === "a" ? [base(c.a), base(c.b)] : [base(c.b), base(c.a)];
      lines.push({ label: "留下", before: null, after: k.name, changed: false }, { label: "下架", before: null, after: o.name, changed: false });
      if (c.kind === "qa") lines.push({ label: "用的回复", before: null, after: k.qa!.answer, changed: false });
      if (c.t === "merge") {
        const add = c.kind === "qa" ? uniqText([...k.qa!.questions, ...o.qa!.questions]).slice(uniqText(k.qa!.questions).length) : mergeCardContent(k.card!, o.card!).conditions.filter((x) => !k.card!.conditions.includes(x));
        if (add.length) lines.push({ label: c.kind === "qa" ? "带过来的问法" : "并过来的调用条件", before: null, after: add.join("\n"), changed: false });
      }
    } else if (c.t === "distinct") {
      lines.push({ label: "一边", before: null, after: base(c.a).name, changed: false }, { label: "另一边", before: null, after: base(c.b).name, changed: false });
    } else if (c.t === "archive") {
      lines.push({ label: "下架", before: null, after: base(c.id).name, changed: false });
    } else {
      const b = base(c.id);
      const now = rows.get(c.id);
      if (c.t === "append") {
        const cur = now?.kind === "qa" ? now.row.answer : b.qa!.answer;
        lines.push({ label: "回复", before: cur, after: appendAnswer(cur, c.text), changed: cur !== b.qa!.answer });
      } else if (c.t === "card_edit") {
        const cur = now?.kind === "card" ? cardContentOf(now.row) : b.card!;
        for (const t of resolveCard(b.card!, c.card, cur).touched) lines.push({ label: LABEL[t.key], before: text(t.key, cur[t.key]), after: text(t.key, c.card[t.key]), changed: t.changed });
      } else {
        const cur = now?.kind === "qa" ? now.row : b.qa!;
        for (const t of resolveQa(b.qa!, c.qa, cur).touched) {
          if (t.key.startsWith("lang:")) {
            const lang = t.key.slice(5);
            const v = (list: QaVariant[]) => {
              const x = list.find((y) => y.lang === lang);
              return x ? [...(x.questions?.length ? [`问法：${x.questions.join(" / ")}`] : []), x.text].join("\n") : null;
            };
            lines.push({ label: `${LANG_LABEL[lang] ?? lang}版`, before: v(cur.answerVariants), after: v(c.qa.answerVariants) ?? "（删掉这一版）", changed: t.changed });
          } else lines.push({ label: LABEL[t.key], before: text(t.key, cur[t.key as keyof QaBody]), after: text(t.key, c.qa[t.key as keyof QaBody]), changed: t.changed });
        }
      }
    }
    out.set(row.id, lines);
  }
  return out;
}
export const LANG_LABEL: Record<string, string> = { zh: "中文", en: "英语", ms: "马来语", th: "泰语", vi: "越南语", id: "印尼语", tl: "菲律宾语" };

async function changeViews(ctx: MemberContext, list: Array<typeof S.$inferSelect>): Promise<KbChangeView[]> {
  if (list.length === 0) return [];
  const scope = await writeScope(ctx);
  const all = await loadRows(ctx.merchant.id, [...new Map(list.flatMap((r) => targetsOf(r.change)).map((t) => [t.id, t])).values()]);
  const each = list.map((row) => ({ row, rows: new Map(targetsOf(row.change).flatMap((t) => (all.has(t.id) ? [[t.id, all.get(t.id)!] as const] : []))) }));
  const lines = await changeLines(each);
  const ids = [...new Set(list.flatMap((r) => [r.submittedBy, r.reviewedBy]).filter((x): x is string => !!x))];
  const names = new Map((ids.length ? await db().select({ id: schema.membership.id, name: schema.user.name }).from(schema.membership).innerJoin(schema.user, eq(schema.user.id, schema.membership.userId)).where(inArray(schema.membership.id, ids)) : []).map((x) => [x.id, x.name]));
  return each.map(({ row, rows }) => {
    const targets = targetsOf(row.change);
    const missing = targets.map((t) => (!rows.has(t.id) ? "已删除" : rows.get(t.id)!.row.status !== "published" ? "已下架" : null)).findIndex(Boolean);
    const gone = missing < 0 ? null : `「${cut(row.base[missing]?.name ?? "")}」${rows.has(targets[missing].id) ? "已下架" : "已删除"}，这条修改用不上了，请退回。`;
    let markets: KnowledgeMarket[][] = [["ALL"]];
    if (!gone) markets = touchedMarkets(row.change, rows, outcome(row.change, rows, row.base));
    else if (row.change.t !== "distinct") markets = row.base.map((b) => (b.qa ?? b.card)!.markets);
    const flat = markets.reduce<KnowledgeMarket[]>(unionMarkets, []);
    const first = targets[0];
    const pair = row.change.t === "merge" || row.change.t === "keep" || row.change.t === "distinct";
    return {
      id: row.id,
      title: row.title,
      note: row.note,
      byName: row.submittedBy ? (names.get(row.submittedBy) ?? null) : null,
      mine: row.submittedBy === ctx.membership.id,
      at: row.createdAt.toISOString(),
      status: row.status,
      reason: row.reason,
      reviewedByName: row.reviewedBy ? (names.get(row.reviewedBy) ?? null) : null,
      reviewedAt: row.reviewedAt?.toISOString() ?? null,
      version: row.version,
      t: row.change.t,
      versions: Object.fromEntries([...rows].map(([id, r]) => [id, r.row.version])),
      stale: row.status === "open" && !gone && row.base.some((b) => rows.get(b.id)?.row.version !== b.version),
      gone: row.status === "open" ? gone : null,
      lines: lines.get(row.id) ?? [],
      markets: flat.includes("ALL") ? null : flat,
      link: pair || gone ? null : `/knowledge?tab=${first.kind === "qa" ? "qa&qa" : "cards&card"}=${first.id}`,
      canReview: row.status === "open" && row.submittedBy !== ctx.membership.id && canWrite(scope, markets),
    };
  });
}

/** API-KB-065 的列表：review = 等我审的，mine = 我提交的（近 30 天处理过的也列） */
export async function listChanges(ctx: MemberContext, box: "review" | "mine"): Promise<KbChangeList> {
  const scope = await writeScope(ctx);
  if (box === "review" && scope.level === "suggest") return { items: [] };
  const since = new Date(Date.now() - KB_CHECK_DAYS * 86_400_000);
  const rows = await db()
    .select()
    .from(S)
    .where(and(eq(S.merchantId, ctx.merchant.id), box === "review" ? eq(S.status, "open") : and(eq(S.submittedBy, ctx.membership.id), sql`(${S.status} = 'open' or ${S.createdAt} >= ${since})`)))
    .orderBy(desc(S.createdAt))
    .limit(200);
  const items = await changeViews(ctx, rows);
  return { items: box === "review" ? items.filter((x) => x.canReview) : items };
}

/** 等我审的提交数（页签与底栏待办） */
export async function waitingChanges(ctx: MemberContext): Promise<number> {
  const scope = await writeScope(ctx);
  if (scope.level === "suggest") return 0;
  if (scope.level === "shared") {
    const [r] = await db().select({ n: sql<number>`count(*)::int` }).from(S).where(and(eq(S.merchantId, ctx.merchant.id), eq(S.status, "open"), sql`${S.submittedBy} is distinct from ${ctx.membership.id}`));
    return r?.n ?? 0;
  }
  return (await listChanges(ctx, "review")).items.length;
}

/** API-KB-065：通过、退回、撤回 */
export async function reviewChange(ctx: MemberContext, id: string, body: KbReviewBody): Promise<{ change: KbChangeView; op: KbOp | null }> {
  if (!UUID.test(id)) throw notFound();
  const [row] = await db().select().from(S).where(and(eq(S.id, id), eq(S.merchantId, ctx.merchant.id))).limit(1);
  if (!row) throw notFound("这条修改不存在。");
  const mine = row.submittedBy === ctx.membership.id;
  const [view] = await changeViews(ctx, [row]);
  if (body.action === "withdraw" ? !mine : !view.canReview && row.status === "open") throw mine ? new Problem("forbidden", { detail: "自己提交的修改不能自己审，可以撤回。", code: "own_change" }) : denyWrite((await writeScope(ctx)).level);
  if (row.status !== "open" || row.version !== body.version) throw conflict("这条修改刚被处理过，请刷新后再看。", { status: row.status }, "version_conflict");
  const close = async (tx: Executor, set: Partial<typeof S.$inferInsert>) => {
    const [u] = await tx.update(S).set({ ...set, version: row.version + 1, updatedAt: new Date() }).where(and(eq(S.id, row.id), eq(S.version, row.version), eq(S.status, "open"))).returning({ id: S.id });
    if (!u) throw conflict("这条修改刚被处理过，请刷新后再看。", undefined, "version_conflict");
  };
  let op: typeof O.$inferSelect | null = null;
  if (body.action === "withdraw") await close(db(), { status: "withdrawn" });
  else if (body.action === "return") {
    op = await db().transaction(async (tx) => {
      await close(tx, { status: "returned", reason: body.reason!, reviewedBy: ctx.membership.id, reviewedAt: new Date() });
      return insertOp(tx, ctx, { kind: "return", title: `退回 ${view.byName ?? "同事"} 提交的修改：${row.title}`, undo: { returned: true }, changeId: row.id });
    });
  } else {
    if (view.gone) throw conflict(view.gone, undefined, "content_gone");
    if (view.stale && !body.confirmed) throw conflict("提交之后原内容又改过，请看过现在的样子再确认通过。", { versions: view.versions }, "content_changed");
    op = await execute(ctx, row.change, body.versions!, { base: row.base, changeId: row.id, after: (tx) => close(tx, { status: "passed", reviewedBy: ctx.membership.id, reviewedAt: new Date() }) });
  }
  if (op && row.submittedBy)
    await notify({
      merchantId: ctx.merchant.id,
      membershipIds: [row.submittedBy],
      event: "knowledge_review",
      title: body.action === "pass" ? `你提交的修改通过了：${row.title}` : `你提交的修改被退回了：${row.title}`,
      body: body.reason,
      link: `/knowledge?mine=${row.id}`,
      dedupeKey: `kb_change:${row.id}:${row.version}`,
    }).catch(() => undefined);
  const [fresh] = await db().select().from(S).where(eq(S.id, row.id)).limit(1);
  return { change: (await changeViews(ctx, [fresh]))[0], op: op ? opView(ctx, op, ctx.user.name) : null };
}

// ── 操作记录与撤销 ──

/** API-KB-067：近 30 天；能改共用内容的人看全部，其他人看自己的 */
export async function listOps(ctx: MemberContext): Promise<KbOpList> {
  const scope = await writeScope(ctx);
  const rows = await db()
    .select({ op: O, name: schema.user.name })
    .from(O)
    .leftJoin(schema.membership, eq(schema.membership.id, O.memberId))
    .leftJoin(schema.user, eq(schema.user.id, schema.membership.userId))
    .where(and(eq(O.merchantId, ctx.merchant.id), gte(O.createdAt, new Date(Date.now() - KB_CHECK_DAYS * 86_400_000)), ...(scope.level === "shared" ? [] : [eq(O.memberId, ctx.membership.id)])))
    .orderBy(desc(O.createdAt))
    .limit(100);
  return { items: rows.map((r) => opView(ctx, r.op, r.name)) };
}

/** API-KB-067：撤销。涉及的内容在这之后又被改过、上下架过就不撤，免得盖掉后来的改动 */
export async function undoOp(ctx: MemberContext, id: string): Promise<KbOpResult> {
  if (!UUID.test(id)) throw notFound();
  const scope = await writeScope(ctx);
  const [op] = await db().select().from(O).where(and(eq(O.id, id), eq(O.merchantId, ctx.merchant.id))).limit(1);
  if (!op || (scope.level !== "shared" && op.memberId !== ctx.membership.id)) throw notFound("这条记录不存在。");
  if (scope.level === "suggest") throw denyWrite("suggest");
  const items = op.undo.items ?? [];
  // 通过、不用某种外语版的撤销：只看还管不管这种语言
  const langs = scope.level === "local" && op.kind.startsWith("variant_") ? await checkLangs(ctx) : null;
  // 问答恢复原来的问法要重算向量；卡的内容里后来删掉的产品、问答不带回来
  const vecs = new Map<string, Awaited<ReturnType<typeof tryEmbed>>>();
  const cards = new Map<string, CardContent>();
  const seen = await loadRows(ctx.merchant.id, items);
  for (const it of items) {
    const now = seen.get(it.id);
    if (it.before.qa && now?.kind === "qa") {
      const text = qaEmbedText(it.before.qa.questions, it.before.qa.answerVariants);
      if (text !== qaEmbedText(now.row.questions, now.row.answerVariants)) vecs.set(it.id, await tryEmbed(text));
    }
    if (it.before.card && now?.kind === "card") {
      const content = await withExistingRefs(ctx.merchant.id, it.before.card);
      cards.set(it.id, content);
      if (needsEmbed(now.row, content)) vecs.set(it.id, await tryEmbedCard(content));
    }
  }
  const done = await db().transaction(async (tx) => {
    const [cur] = await tx.select().from(O).where(eq(O.id, op.id)).for("update");
    if (!cur || cur.undoneAt) throw conflict("这一步已经撤销过了。", undefined, "already_undone");
    const locked = await loadRows(ctx.merchant.id, items, tx, true);
    for (const it of items) {
      const r = locked.get(it.id);
      if (!r) throw conflict("涉及的内容后来被删除了，不能撤销。", { id: it.id }, "undo_blocked");
      if (r.row.version !== it.version || r.row.status !== it.status) throw conflict(`「${cut(nameOf(r))}」在这之后又有改动，直接撤销会盖掉它。需要的话到「已下架」里恢复另一条，或手动改回来。`, { id: it.id }, "undo_blocked");
      if (langs && r.kind === "qa" && it.before.qa) {
        const [was, now] = [it.before.qa.answerVariants, r.row.answerVariants];
        const at = (list: QaVariant[], lang: string) => JSON.stringify(list.find((v) => v.lang === lang) ?? null);
        if ([...was, ...now].some((v) => at(was, v.lang) !== at(now, v.lang) && !(langs as string[]).includes(v.lang))) throw denyWrite(scope.level);
      }
      if (!it.ref && !canWrite(scope, [r.row.markets, (it.before.qa ?? it.before.card)?.markets ?? r.row.markets])) throw denyWrite(scope.level);
    }
    for (const it of items) {
      const r = locked.get(it.id)!;
      if (r.kind === "qa") await setQa(tx, r.row, { ...(it.before.qa ?? {}), ...(vecs.get(it.id) ?? {}), status: it.before.status as QaRow["status"] });
      else {
        const content = cards.get(it.id);
        const row = content ? await writeCardVersion(tx, { row: r.row, content, author: { kind: "member", memberId: ctx.membership.id }, vec: vecs.get(it.id), note: "撤销检查页的一次处理" }) : r.row;
        if (content && r.row.agentUnseen) await tx.update(C).set({ agentUnseen: true }).where(eq(C.id, row.id));
        if (row.status !== it.before.status) await setCardStatus(tx, row, it.before.status as CardRow["status"]);
      }
    }
    const { quick, distinct, drafts } = op.undo;
    if (quick) await tx.update(schema.quickReply).set({ sourceQaId: quick.from }).where(and(inArray(schema.quickReply.id, quick.ids), eq(schema.quickReply.sourceQaId, quick.to)));
    if (distinct) {
      if (scope.level !== "shared") throw denyWrite(scope.level);
      await tx.update(P).set({ status: "open", markedBy: null, markedAt: null, updatedAt: new Date() }).where(and(eq(P.id, distinct.pairId), eq(P.status, "distinct")));
    }
    // 还在排队、生成中的不再写；已经生成还没人看的拿掉；看过、通过了的不动
    await tx.delete(J).where(eq(J.opId, op.id));
    if (drafts) {
      const rows = await tx.select().from(Q).where(and(eq(Q.merchantId, ctx.merchant.id), inArray(Q.id, drafts.qaIds))).orderBy(Q.id).for("update");
      for (const row of rows) {
        const left = row.answerVariants.filter((v) => !(v.lang === drafts.lang && v.opId === op.id && v.status === "review"));
        if (left.length !== row.answerVariants.length) await setQa(tx, row, { answerVariants: left });
      }
    }
    if (op.changeId) await tx.update(S).set({ status: "open", reason: null, reviewedBy: null, reviewedAt: null, version: sql`${S.version} + 1`, updatedAt: new Date() }).where(and(eq(S.id, op.changeId), eq(S.status, op.undo.returned ? "returned" : "passed")));
    const [u] = await tx.update(O).set({ undoneAt: new Date(), undoneBy: ctx.membership.id }).where(eq(O.id, op.id)).returning();
    await audit(ctx.actor, { module: "reception", action: "knowledge_check_undone", summary: `撤销：${op.title}`, targetType: "knowledge_op", targetId: op.id, data: { kind: op.kind } }, tx);
    return u;
  });
  const [who] = done.memberId ? await db().select({ name: schema.user.name }).from(schema.membership).innerJoin(schema.user, eq(schema.user.id, schema.membership.userId)).where(eq(schema.membership.id, done.memberId)) : [];
  return { op: opView(ctx, done, who?.name ?? null) };
}
