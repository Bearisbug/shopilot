// 测试台「练客服」（FLOW-KB-TEST、API-KB-074 至 079）：AI 按提示词扮演买家，练完按商户自己的知识库逐句点评。
// 对话只存在 practice_session，不进会话、不发给真实买家、不进考核；本人能练，组长看得到负责店铺的组员练得怎样。
import { and, asc, desc, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
  BENCH_LIMIT,
  PRACTICE_CUSTOM_GOALS,
  PRACTICE_DIMS,
  PRACTICE_SCENARIOS,
  scenarioOf,
  type PracticeBrief,
  type PracticeDim,
  type PracticeHome,
  type PracticeLine,
  type PracticeMember,
  type PracticeReview,
  type PracticeSession,
  type PracticeStartBody,
} from "@/contracts/bench";
import { AiError, chat, parseJson } from "@/server/ai/client";
import { replyLang, replyLanguageName } from "@/server/ai/language";
import type { MemberContext } from "@/server/auth/context";
import { notify } from "@/server/core/notify";
import { db, schema } from "@/server/db/client";
import { conflict, notFound, Problem } from "@/server/http/problem";
import { cardsPayload } from "@/server/knowledge/card-retrieve";
import { knowledgePayload, retrieveForDraft } from "@/server/knowledge/retrieve";
import { productsPayload } from "@/server/products/profile";
import { dayIn, daySpan } from "@/server/voc/date-period";
import { BUYER_PROMPT, REVIEW_PROMPT } from "./prompts";
import { benchShops } from "./run";

const S = schema.practiceSession;
type Row = typeof S.$inferSelect;
const MINE_MAX = 20;
const MUST = PRACTICE_SCENARIOS.filter((s) => s.group === "must");

const unavailable = (e: unknown): never => {
  if (e instanceof AiError || e instanceof z.ZodError) throw new Problem("ai-unavailable", { detail: "AI 这次没有回应，内容已保留，再试一次。" });
  throw e;
};

const LEFT_WHERE = (m: MemberContext["merchant"]) => {
  const today = dayIn(m.timezone, new Date());
  return and(eq(S.merchantId, m.id), gte(S.createdAt, daySpan(today, today, m.timezone).start));
};

// ── 组长看组员 ──

/** 负责店铺和本人有交集的员工；管理员是全部员工 */
async function teamOf(ctx: MemberContext): Promise<Array<{ id: string; name: string }>> {
  const m = schema.membership;
  const ms = schema.membershipShop;
  if (ctx.shopIds?.length === 0) return [];
  return db()
    .select({ id: m.id, name: schema.user.name })
    .from(m)
    .innerJoin(schema.user, eq(schema.user.id, m.userId))
    .where(and(eq(m.merchantId, ctx.merchant.id), eq(m.role, "agent"), eq(m.status, "active"), ctx.shopIds ? sql`exists (select 1 from ${ms} where ${ms.membershipId} = ${m.id} and ${inArray(ms.shopId, ctx.shopIds)})` : undefined))
    .orderBy(asc(schema.user.name));
}

type Done = Pick<Row, "id" | "scenarioId" | "score" | "review" | "createdAt">;
/** rows 从旧到新，都是点评过的 */
export function memberStats(member: { id: string; name: string }, rows: Done[]): PracticeMember {
  const latest = MUST.flatMap((s) => rows.findLast((r) => r.scenarioId === s.id) ?? []);
  const avg = latest.length ? Math.round(latest.reduce((a, r) => a + r.score!, 0) / latest.length) : null;
  const bad = new Map<PracticeDim, number>();
  for (const r of rows.slice(-5)) for (const n of r.review!.notes) if (!n.good) bad.set(n.dim, (bad.get(n.dim) ?? 0) + 1);
  const last = rows.at(-1);
  return {
    membershipId: member.id,
    name: member.name,
    times: rows.length,
    must: { done: latest.length, total: MUST.length },
    avg,
    trend: rows.length > 1 ? { from: rows[0].score!, to: last!.score! } : null,
    weak: [...bad].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
    last: last ? { id: last.id, at: last.createdAt.toISOString() } : null,
    ready: latest.length === MUST.length && avg! >= BENCH_LIMIT.passScore,
  };
}

/** API-KB-075：我练过的；有「管知识库」权限的另给组员情况 */
export async function practiceHome(ctx: MemberContext): Promise<PracticeHome> {
  const [mine, team, [{ n }]] = await Promise.all([
    db().select({ id: S.id, scenarioId: S.scenarioId, title: S.title, score: S.score, at: S.createdAt }).from(S).where(eq(S.membershipId, ctx.membership.id)).orderBy(desc(S.createdAt)).limit(MINE_MAX),
    ctx.can("knowledge.manage") ? teamOf(ctx) : null,
    db().select({ n: sql<number>`count(*)::int` }).from(S).where(LEFT_WHERE(ctx.merchant)),
  ]);
  const rows = team?.length ? await db().select().from(S).where(and(inArray(S.membershipId, team.map((t) => t.id)), isNotNull(S.score))).orderBy(asc(S.createdAt)) : [];
  const byMember = Map.groupBy(rows, (r) => r.membershipId);
  return {
    mine: mine.map((m): PracticeBrief => ({ ...m, at: m.at.toISOString() })),
    team: team?.map((t) => memberStats(t, byMember.get(t.id) ?? [])) ?? null,
    left: Math.max(0, BENCH_LIMIT.practicePerDay - n),
  };
}

/** API-KB-079：提醒组员去练必练场景（站内通知） */
export async function remindPractice(ctx: MemberContext, membershipId: string): Promise<{ ok: true }> {
  const who = (await teamOf(ctx)).find((t) => t.id === membershipId);
  if (!who) throw notFound("这位成员不在你负责的范围里。");
  await notify({ merchantId: ctx.merchant.id, membershipIds: [who.id], event: "knowledge_review", title: `${ctx.user.name}请你练一下新人必练场景`, body: `一共 ${MUST.length} 个，AI 扮演买家，练完有逐句点评，不进考核。`, link: "/knowledge?tab=practice", dedupeKey: `practice_remind:${who.id}` });
  return { ok: true };
}

// ── 一次练习 ──

async function load(ctx: MemberContext, id: string, own = false): Promise<Row> {
  const [r] = /^[0-9a-f-]{36}$/i.test(id) ? await db().select().from(S).where(and(eq(S.id, id), eq(S.merchantId, ctx.merchant.id))).limit(1) : [];
  if (r?.membershipId === ctx.membership.id) return r;
  if (r && !own && ctx.can("knowledge.manage") && (await teamOf(ctx)).some((t) => t.id === r.membershipId)) return r;
  throw notFound("没有这次练习。");
}

async function view(ctx: MemberContext, r: Row): Promise<PracticeSession> {
  const [[shop], [product], [who]] = await Promise.all([
    db().select({ id: schema.shop.id, name: schema.shop.name }).from(schema.shop).where(eq(schema.shop.id, r.shopId)).limit(1),
    r.productId ? db().select({ id: schema.product.id, name: schema.product.name }).from(schema.product).where(eq(schema.product.id, r.productId)).limit(1) : [],
    db().select({ name: schema.user.name }).from(schema.membership).innerJoin(schema.user, eq(schema.user.id, schema.membership.userId)).where(eq(schema.membership.id, r.membershipId)).limit(1),
  ]);
  return {
    id: r.id,
    scenarioId: r.scenarioId,
    title: r.title,
    goals: scenarioOf(r.scenarioId)?.goals ?? PRACTICE_CUSTOM_GOALS,
    prompt: r.prompt,
    shop,
    product: product ?? null,
    lines: r.lines,
    over: r.over,
    status: r.review ? "done" : "talking",
    review: r.review,
    mine: r.membershipId === ctx.membership.id,
    by: who?.name ?? "已移除的成员",
    createdAt: r.createdAt.toISOString(),
  };
}

export const getPractice = async (ctx: MemberContext, id: string) => view(ctx, await load(ctx, id));

const buyerOut = z.object({ text: z.string().trim().min(1).max(2000), zh: z.string().nullish(), end: z.boolean() });

async function buyerSays(i: { prompt: string; shop: { name: string; market: string; platform: string }; product: string | null; lines: PracticeLine[] }): Promise<{ line: PracticeLine; end: boolean }> {
  const turn = i.lines.filter((l) => l.from === "buyer").length + 1;
  const lang = replyLanguageName(replyLang([], i.shop.market));
  const payload = { persona: i.prompt, shop: { name: i.shop.name, platform: i.shop.platform === "shopee" ? "Shopee" : "TikTok Shop", market: i.shop.market }, product: i.product, lang, conversation: i.lines.map((l) => ({ from: l.from === "me" ? "agent" : "buyer", text: l.text })), turn, max_turns: BENCH_LIMIT.practiceTurns };
  const res = await chat("practice_buyer", [{ role: "system", content: BUYER_PROMPT }, { role: "user", content: JSON.stringify(payload) }], { json: true, maxTokens: 500 });
  const o = buyerOut.parse(parseJson(res.content));
  return { line: { from: "buyer", text: o.text, zh: o.zh?.trim() && o.zh.trim() !== o.text ? o.zh.trim() : null }, end: o.end || turn >= BENCH_LIMIT.practiceTurns };
}

/** 填卡和开始共用的核对：店铺在本人范围里，产品是本商户的 */
export async function checkPractice(ctx: MemberContext, body: PracticeStartBody) {
  const shop = (await benchShops(ctx)).find((s) => s.id === body.shopId);
  if (!shop) throw notFound("店铺不存在或不在你负责的范围内。");
  const [product] = body.productId ? await db().select({ id: schema.product.id, name: schema.product.name }).from(schema.product).where(and(eq(schema.product.id, body.productId), eq(schema.product.merchantId, ctx.merchant.id))).limit(1) : [];
  if (body.productId && !product) throw notFound("产品不存在或已删除。");
  return { shop, product: product ?? null };
}

/** API-KB-076：开始练习，买家先开口 */
export async function startPractice(ctx: MemberContext, body: PracticeStartBody): Promise<PracticeSession> {
  const { shop, product } = await checkPractice(ctx, body);
  const [full] = await db().select().from(schema.shop).where(eq(schema.shop.id, shop.id)).limit(1);
  const row = await db().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`practice:${ctx.merchant.id}`}))`);
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(S).where(LEFT_WHERE(ctx.merchant));
    if (n >= BENCH_LIMIT.practicePerDay) throw new Problem("rate-limited", { detail: `你们今天已经练了 ${BENCH_LIMIT.practicePerDay} 次，到上限了，明天再来。`, code: "practice_limit" });
    const [r] = await tx
      .insert(S)
      .values({ merchantId: ctx.merchant.id, membershipId: ctx.membership.id, scenarioId: body.scenarioId ?? null, title: scenarioOf(body.scenarioId ?? null)?.title ?? "自己写的买家", prompt: body.prompt, shopId: shop.id, productId: product?.id ?? null })
      .returning();
    return r;
  });
  try {
    const { line } = await buyerSays({ prompt: row.prompt, shop: full, product: product?.name ?? null, lines: [] });
    const [r] = await db().update(S).set({ lines: [line] }).where(eq(S.id, row.id)).returning();
    return await view(ctx, r);
  } catch (e) {
    await db().delete(S).where(eq(S.id, row.id));
    return unavailable(e);
  }
}

/** API-KB-077：回一句，买家接着说。买家没回成时这句不留，前端保留在输入框里 */
export async function sayPractice(ctx: MemberContext, id: string, body: { text: string; seen: number }): Promise<PracticeSession> {
  const r = await load(ctx, id, true);
  if (r.review) throw conflict("这次练习已经结束了。", undefined, "practice_done");
  const stale = () => conflict("这次练习在别的窗口里已经往下聊了，请刷新。", undefined, "practice_moved");
  if (r.lines.length !== body.seen || r.lines.at(-1)?.from !== "buyer") throw stale();
  const lines: PracticeLine[] = [...r.lines, { from: "me", text: body.text }];
  let over = r.over;
  // 买家说完最后一句后，客服还可以再回一句收尾
  if (!r.over) {
    const [shop] = await db().select().from(schema.shop).where(eq(schema.shop.id, r.shopId)).limit(1);
    const [product] = r.productId ? await db().select({ name: schema.product.name }).from(schema.product).where(eq(schema.product.id, r.productId)).limit(1) : [];
    const next = await buyerSays({ prompt: r.prompt, shop, product: product?.name ?? null, lines }).catch(unavailable);
    lines.push(next.line);
    over = next.end;
  }
  const [u] = await db().update(S).set({ lines, over }).where(and(eq(S.id, r.id), sql`jsonb_array_length(${S.lines}) = ${body.seen}`)).returning();
  if (!u) throw stale();
  return view(ctx, u);
}

const zScore = z.object({ score: z.coerce.number().transform((n) => Math.max(0, Math.min(100, Math.round(n)))), note: z.string() });
const reviewOut = z.object({
  scores: z.object({ fact: zScore, promise: zScore, progress: zScore, tone: zScore }),
  notes: z.array(z.object({ line: z.number().int(), good: z.boolean(), dim: z.enum(PRACTICE_DIMS), text: z.string().trim().min(1), better: z.string().nullish(), source: z.number().int().nullish() })),
});

/** API-KB-078：结束并点评；已经点评过的原样返回。总分是四项的平均 */
export async function finishPractice(ctx: MemberContext, id: string): Promise<PracticeSession> {
  const r = await load(ctx, id, true);
  if (r.review) return view(ctx, r);
  if (!r.lines.some((l) => l.from === "me")) throw conflict("还没有回复过买家，先回一句再结束。", undefined, "practice_empty");
  const [shop] = await db().select().from(schema.shop).where(eq(schema.shop.id, r.shopId)).limit(1);
  const productIds = r.productId ? [r.productId] : [];
  const conversation = r.lines.map((l) => ({ from: l.from === "me" ? "agent" : "buyer", type: "text", text: l.text }));
  const found = await retrieveForDraft({ merchantId: r.merchantId, market: shop.market, original: r.lines.filter((l) => l.from === "buyer").map((l) => l.zh || l.text).join("\n"), conversation, orderFacts: [], productIds });
  const knowledge = knowledgePayload(found, "zh");
  const payload = {
    goals: scenarioOf(r.scenarioId)?.goals ?? PRACTICE_CUSTOM_GOALS,
    lines: r.lines.map((l, i) => ({ i, from: l.from === "me" ? "agent" : "buyer", text: l.text, ...(l.zh ? { zh: l.zh } : {}) })),
    ...(knowledge ? { knowledge } : {}),
    ...(await cardsPayload(found?.cards ?? null, r.merchantId)),
    ...(await productsPayload(r.merchantId, productIds)),
  };
  const out = await chat("practice_review", [{ role: "system", content: REVIEW_PROMPT }, { role: "user", content: JSON.stringify(payload) }], { json: true, maxTokens: 3000 })
    .then((res) => reviewOut.parse(parseJson(res.content)))
    .catch(unavailable);
  const sourceOf = (n: number | null | undefined) => {
    const qa = found?.qa?.merged.find((m) => m.n === n)?.hit;
    if (qa) return { qaId: qa.qaId, name: `问答「${qa.questions[0]}」` };
    const doc = found?.merged.find((m) => m.n === n)?.chunk;
    return doc ? { qaId: null, name: `资料《${doc.name}》` } : null;
  };
  const review: PracticeReview = {
    total: Math.round(PRACTICE_DIMS.reduce((a, d) => a + out.scores[d].score, 0) / PRACTICE_DIMS.length),
    dims: out.scores,
    // 只留对得上客服那几句的；一句最多两条
    notes: r.lines.flatMap((l, i) => (l.from === "me" ? out.notes.filter((n) => n.line === i).slice(0, 2) : [])).map((n) => ({ line: n.line, good: n.good, dim: n.dim, text: n.text, better: n.good ? null : n.better?.trim() || null, source: sourceOf(n.source) })),
  };
  const [u] = await db().update(S).set({ review, score: review.total, over: true, finishedAt: new Date() }).where(and(eq(S.id, r.id), sql`${S.review} is null`, sql`jsonb_array_length(${S.lines}) = ${r.lines.length}`)).returning();
  return view(ctx, u ?? (await load(ctx, id, true)));
}
