// 测试台「测 AI」（FLOW-KB-TEST、API-KB-070 至 073）：抽题 → 每题走模拟出稿（和线上同一条链路，不存草稿、不计出稿用量）→ 按标准答案判对错。
// 带试用提示词时每题答两版，线上版不变。费用护栏：每商户每天最多 BENCH_LIMIT.answersPerDay 次作答，同时只跑一次。
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { BENCH_LIMIT, BENCH_SET_INFO, BENCH_STAGES, BENCH_VERDICTS, benchTally, type BenchAnswer, type BenchHome, type BenchItem, type BenchRunBody, type BenchRunDetail, type BenchRunView, type BenchStage } from "@/contracts/bench";
import type { KnowledgeMarket } from "@/contracts/knowledge";
import { AiError, chat, parseJson } from "@/server/ai/client";
import { isChinese } from "@/server/ai/translate";
import { replyLang, replyLanguageName } from "@/server/ai/language";
import { DEFAULT_PROMPTS } from "@/server/ai/prompts";
import { simulateDraft } from "@/server/ai/simulate";
import { inScope, type MemberContext } from "@/server/auth/context";
import { audit } from "@/server/core/audit";
import { db, schema } from "@/server/db/client";
import { conflict, notFound, Problem, validation } from "@/server/http/problem";
import { enqueue } from "@/server/jobs/boss";
import { identifyProducts } from "@/server/products/dictionary";
import { productsPayload } from "@/server/products/profile";
import { dayIn, daySpan } from "@/server/voc/date-period";
import { ASK_PROMPT, PRODUCT_PROMPT, VERDICT_PROMPT } from "./prompts";

const R = schema.benchRun;
const I = schema.benchItem;
const Q = schema.knowledgeQa;
const G = schema.segment;
const C = schema.conversation;
const M = schema.message;
type Run = typeof R.$inferSelect;
type Item = typeof I.$inferSelect;
type Case = Pick<Item, "question" | "questionZh" | "standard" | "stage" | "shopId" | "productIds" | "conversationId">;
type Shop = { id: string; name: string; market: string };

const CONCURRENCY = 4;
const REWRITE_BATCH = 10;
/** 每商户留最近几次，更早的连题目一起删 */
const KEEP_RUNS = 30;
/** 这么久没有进展就是断了（部署重启、任务超时） */
const STALE_MS = 5 * 60_000;
const TEXT_MAX = 1000;

const stalled = (r: Run, now = Date.now()) => r.status === "running" && now - r.updatedAt.getTime() > STALE_MS;
const clip = (s: string) => [...s.trim()].slice(0, TEXT_MAX).join("");

/** 本人看得到的店；断开的不算 */
export async function benchShops(ctx: MemberContext): Promise<Shop[]> {
  const s = schema.shop;
  const rows = await db().select({ id: s.id, name: s.name, market: s.market, status: s.status }).from(s).where(eq(s.merchantId, ctx.merchant.id)).orderBy(asc(s.createdAt));
  return rows.filter((r) => r.status !== "disconnected" && inScope(ctx, r.id));
}

/** 真实提问里有买家原话，只给看得到全部涉及店铺的人 */
const canSee = (ctx: MemberContext, r: Run) => r.merchantId === ctx.merchant.id && (r.set !== "real" || r.shopIds.every((id) => inScope(ctx, id)));

/** 今天（商户时区）还能让 AI 答几次 */
async function leftToday(merchant: { id: string; timezone: string }, tx: Pick<ReturnType<typeof db>, "select"> = db()): Promise<number> {
  const today = dayIn(merchant.timezone, new Date());
  const [row] = await tx
    .select({ n: sql<number>`coalesce(sum(${R.planned}), 0)::int` })
    .from(R)
    .where(and(eq(R.merchantId, merchant.id), gte(R.createdAt, daySpan(today, today, merchant.timezone).start)));
  return Math.max(0, BENCH_LIMIT.answersPerDay - row.n);
}

async function views(rows: Run[]): Promise<BenchRunView[]> {
  if (!rows.length) return [];
  const pick = (xs: Array<string | null>) => [...new Set(xs.filter((x): x is string => !!x))];
  const [items, products, people] = await Promise.all([
    db().select({ runId: I.runId, live: sql<BenchAnswer["verdict"] | null>`${I.live}->>'verdict'`, trial: sql<BenchAnswer["verdict"] | null>`${I.trial}->>'verdict'`, overruled: I.overruled }).from(I).where(inArray(I.runId, rows.map((r) => r.id))),
    db().select({ id: schema.product.id, name: schema.product.name }).from(schema.product).where(inArray(schema.product.id, pick(rows.map((r) => r.productId)))),
    db().select({ id: schema.membership.id, name: schema.user.name }).from(schema.membership).innerJoin(schema.user, eq(schema.user.id, schema.membership.userId)).where(inArray(schema.membership.id, pick(rows.map((r) => r.createdBy)))),
  ]);
  return rows.map((r) => {
    const own = items.filter((i) => i.runId === r.id);
    const answered = own.filter((i) => i.live && (!r.trial || i.trial));
    const dead = stalled(r);
    return {
      id: r.id,
      set: r.set,
      product: products.find((p) => p.id === r.productId) ?? null,
      status: dead ? "failed" : r.status,
      done: answered.length,
      total: r.total,
      error: dead ? "跑到一半中断了，已答的题还能看，可以重新开始。" : r.error,
      trialStage: r.trial?.stage ?? null,
      live: benchTally(answered.map((i) => (i.overruled ? "right" : i.live!))),
      trial: r.trial ? benchTally(answered.map((i) => i.trial!)) : null,
      by: people.find((p) => p.id === r.createdBy)?.name ?? "已移除的成员",
      createdAt: r.createdAt.toISOString(),
    };
  });
}

/** API-KB-070：最近几次测试、今天还剩多少次、线上版提示词 */
export async function benchHome(ctx: MemberContext): Promise<BenchHome> {
  const T = schema.promptTemplate;
  const [rows, left, tpls] = await Promise.all([
    db().select().from(R).where(eq(R.merchantId, ctx.merchant.id)).orderBy(desc(R.createdAt)).limit(KEEP_RUNS),
    leftToday(ctx.merchant),
    db().select({ stage: T.stage, text: T.text }).from(T).where(eq(T.merchantId, ctx.merchant.id)),
  ]);
  const prompts = Object.fromEntries(BENCH_STAGES.map((s) => [s, tpls.find((t) => t.stage === s)?.text.trim() || DEFAULT_PROMPTS[s]])) as BenchHome["prompts"];
  return { left, runs: await views(rows.filter((r) => canSee(ctx, r))), prompts };
}

async function loadRun(ctx: MemberContext, id: string): Promise<Run> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound("没有这次测试。");
  const [r] = await db().select().from(R).where(eq(R.id, id)).limit(1);
  if (!r || !canSee(ctx, r)) throw notFound("没有这次测试，或里面有你看不到的店铺。");
  return r;
}

/** API-KB-072：一次测试的逐题结果 */
export async function getBench(ctx: MemberContext, id: string): Promise<BenchRunDetail> {
  const r = await loadRun(ctx, id);
  const [[run], rows] = await Promise.all([
    views([r]),
    db().select({ i: I, shopName: schema.shop.name }).from(I).leftJoin(schema.shop, eq(schema.shop.id, I.shopId)).where(eq(I.runId, id)).orderBy(asc(I.seq)),
  ]);
  const items = rows.map(({ i, shopName }): BenchItem => ({ id: i.id, question: i.question, questionZh: i.questionZh, standard: i.standard, stage: i.stage, shopName, conversationId: i.conversationId, live: i.live, trial: i.trial, overruled: i.overruled }));
  return { run, trialText: r.trial?.text ?? null, items };
}

/** API-KB-071：开始一次测试，后台跑 */
export async function startBench(ctx: MemberContext, body: BenchRunBody): Promise<{ id: string }> {
  const shops = await benchShops(ctx);
  if (!shops.length) throw validation("你还没有负责的店铺，不能开始测试。");
  if (body.set === "product") {
    const [p] = await db().select({ id: schema.product.id }).from(schema.product).where(and(eq(schema.product.id, body.productId!), eq(schema.product.merchantId, ctx.merchant.id))).limit(1);
    if (!p) throw notFound("产品不存在或已删除。");
    if (!(await productsPayload(ctx.merchant.id, [p.id])).products) throw validation("这个产品的档案还没填卖点和参数，出不了题。先到「产品」里补上。", { productId: "档案是空的" });
  }
  const planned = (body.set === "product" ? BENCH_LIMIT.productSize : BENCH_LIMIT.setSize) * (body.trial ? 2 : 1);
  const run = await db().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`bench:${ctx.merchant.id}`}))`);
    const active = await tx.select().from(R).where(and(eq(R.merchantId, ctx.merchant.id), eq(R.status, "running")));
    if (active.some((r) => !stalled(r))) throw conflict("已经有一次测试在跑，等它跑完再开始。", undefined, "bench_running");
    const left = await leftToday(ctx.merchant, tx);
    if (left < planned) throw new Problem("rate-limited", { detail: `今天还能让 AI 答 ${left} 次，这次要 ${planned} 次。明天再来，或关掉试用提示词。`, code: "bench_limit" });
    const [r] = await tx
      .insert(R)
      .values({ merchantId: ctx.merchant.id, createdBy: ctx.membership.id, set: body.set, productId: body.set === "product" ? body.productId : null, shopIds: shops.map((s) => s.id), trial: body.trial ?? null, planned })
      .returning();
    const keep = await tx.select({ id: R.id }).from(R).where(eq(R.merchantId, ctx.merchant.id)).orderBy(desc(R.createdAt)).limit(KEEP_RUNS);
    // 今天的不删，当天次数从这张表算
    await tx.delete(R).where(and(eq(R.merchantId, ctx.merchant.id), notInArray(R.id, keep.map((k) => k.id)), lt(R.createdAt, sql`now() - interval '2 days'`)));
    await audit(ctx.actor, { module: "reception", action: "bench_run", summary: `测试台：开始「${BENCH_SET_INFO[body.set].name}」${body.trial ? "，带试用提示词" : ""}`, targetType: "bench_run", targetId: r.id, data: { set: body.set, planned } }, tx);
    return r;
  });
  await enqueue("bench.run", { runId: run.id }, { singletonKey: run.id });
  return { id: run.id };
}

/** API-KB-073：AI 判错了，改判为答对，或撤回改判 */
export async function overruleItem(ctx: MemberContext, id: string, overruled: boolean): Promise<{ ok: true }> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound("没有这道题。");
  const [i] = await db().select({ runId: I.runId }).from(I).where(eq(I.id, id)).limit(1);
  if (!i) throw notFound("没有这道题。");
  await loadRun(ctx, i.runId);
  await db().update(I).set({ overruled }).where(eq(I.id, id));
  return { ok: true };
}

// ── 出题 ──

const shopFor = (markets: KnowledgeMarket[], shops: Shop[], i: number): Shop | undefined => {
  const fit = markets.includes("ALL") ? shops : shops.filter((s) => (markets as string[]).includes(s.market));
  return fit[i % (fit.length || 1)];
};
const langOf = (s: Shop) => replyLanguageName(replyLang([], s.market));

async function qaCases(run: Run, shops: Shop[]): Promise<Case[]> {
  const stage = run.trial?.stage;
  const rows = await db()
    .select()
    .from(Q)
    .where(and(eq(Q.merchantId, run.merchantId), eq(Q.status, "published"), stage ? inArray(Q.stage, [stage, "any"]) : undefined))
    .orderBy(sql`random()`)
    .limit(BENCH_LIMIT.setSize * 2);
  const picked = rows.flatMap((q, i) => {
    const s = shopFor(q.markets, shops, i);
    return s ? [{ q, shop: s }] : [];
  }).slice(0, BENCH_LIMIT.setSize);
  const batches = Array.from({ length: Math.ceil(picked.length / REWRITE_BATCH) }, (_, b) => picked.slice(b * REWRITE_BATCH, (b + 1) * REWRITE_BATCH));
  const out = z.object({ items: z.array(z.object({ n: z.number().int(), text: z.string().trim().min(1) })) });
  const asked = await Promise.all(
    batches.map(async (batch) => {
      const res = await chat("bench_ask", [{ role: "system", content: ASK_PROMPT }, { role: "user", content: JSON.stringify({ items: batch.map((x, n) => ({ n, question: x.q.questions[0], lang: langOf(x.shop) })) }) }], { json: true, maxTokens: 2000 });
      return new Map(out.parse(parseJson(res.content)).items.map((i) => [i.n, i.text]));
    }),
  );
  return picked.map(({ q, shop }, i) => {
    const text = asked[Math.floor(i / REWRITE_BATCH)].get(i % REWRITE_BATCH) ?? q.questions[0];
    return { question: clip(text), questionZh: text === q.questions[0] ? null : q.questions[0], standard: q.answer, stage: stage ?? (q.stage === "any" ? "presale" : q.stage), shopId: shop.id, productIds: q.productIds.slice(0, 1), conversationId: null };
  });
}

type OpeningMsg = { role: string; type: string; text: string | null; translation: string | null; payload?: unknown };
/** 买家开场的几句和客服紧接着的回复。系统消息和平台机器人的自动回复不算；买家带的商品卡只记商品编号；夹了图片、订单卡，或客服没有用文字回的不要 */
export function openingPair(all: OpeningMsg[]): { question: string; zh: string | null; standard: string; cards: string[] } | null {
  const msgs = all.filter((m) => m.role !== "system" && m.role !== "platform_bot");
  const first = msgs.findIndex((m) => m.role !== "buyer");
  if (first < 1 || first > 4) return null;
  const opening = msgs.slice(0, first);
  const cards = opening.filter((m) => m.type === "product_card").map((m) => String((m.payload as { productId?: unknown } | null)?.productId ?? ""));
  const asks = opening.filter((m) => m.type !== "product_card");
  const rest = msgs.slice(first);
  const next = rest.findIndex((m) => m.role === "buyer");
  const replies = next < 0 ? rest : rest.slice(0, next);
  if (asks.some((m) => m.type !== "text" || !m.text?.trim()) || replies.some((m) => m.role !== "agent" || m.type !== "text" || !m.text?.trim())) return null;
  const question = asks.map((m) => m.text!.trim()).join("\n");
  const standard = replies.map((m) => m.text!.trim()).join("\n");
  if ([...question].length < 8 || [...standard].length < 8) return null;
  const zh = asks.map((m) => m.translation?.trim() || m.text!.trim()).join("\n");
  return { question, zh: zh === question ? null : zh, standard, cards };
}

async function realCases(run: Run, shops: Shop[]): Promise<Case[]> {
  const stages: BenchStage[] = run.trial ? [run.trial.stage] : ["presale", "aftersale"];
  const segs = await db()
    .select({ id: G.id, stage: G.stage, shopId: C.shopId, conversationId: C.id })
    .from(G)
    .innerJoin(C, eq(C.id, G.conversationId))
    .where(and(eq(G.merchantId, run.merchantId), inArray(C.shopId, shops.map((s) => s.id)), inArray(G.stage, stages), eq(G.humanReplied, true), eq(G.backfilled, false), eq(C.buyerKind, "buyer"), isNotNull(G.endedAt), gte(G.endedAt, new Date(Date.now() - 7 * 86400_000))))
    .orderBy(sql`random()`)
    .limit(BENCH_LIMIT.setSize * 8);
  if (!segs.length) return [];
  const msgs = await db()
    .select({ segmentId: M.segmentId, role: M.senderRole, type: M.type, text: M.text, translation: M.translation, payload: M.payload })
    .from(M)
    .where(and(inArray(M.segmentId, segs.map((s) => s.id)), or(isNull(M.sendStatus), eq(M.sendStatus, "sent"))))
    .orderBy(asc(M.sentAt), asc(M.id));
  const bySeg = Map.groupBy(msgs, (m) => m.segmentId!);
  const out: Case[] = [];
  for (const s of segs) {
    const p = openingPair(bySeg.get(s.id) ?? []);
    if (!p) continue;
    const productIds = p.cards.length ? await identifyProducts({ merchantId: run.merchantId, shopId: s.shopId, buyerExternalId: "", productCardIds: p.cards, buyerTexts: [] }) : [];
    // 商品卡对不上产品库，单看文字不知道在问哪件
    if (p.cards.length && !productIds.length) continue;
    out.push({ question: clip(p.question), questionZh: p.zh && clip(p.zh), standard: clip(p.standard), stage: s.stage as BenchStage, shopId: s.shopId, productIds, conversationId: s.conversationId });
    if (out.length >= BENCH_LIMIT.setSize) break;
  }
  return out;
}

async function productCases(run: Run, shops: Shop[]): Promise<Case[]> {
  const [product] = (run.productId && (await productsPayload(run.merchantId, [run.productId])).products) || [];
  if (!product) return [];
  const stage = run.trial?.stage ?? "presale";
  const res = await chat("bench_ask", [{ role: "system", content: PRODUCT_PROMPT }, { role: "user", content: JSON.stringify({ product, stage: { presale: "下单前", insale: "已下单、没收货", aftersale: "已收货" }[stage], langs: [...new Set(shops.map(langOf))], count: BENCH_LIMIT.productSize }) }], { json: true, maxTokens: 5000 });
  const { items } = z.object({ items: z.array(z.object({ text: z.string().trim().min(1), zh: z.string().nullish(), standard: z.string().nullable() })) }).parse(parseJson(res.content));
  return items.slice(0, BENCH_LIMIT.productSize).map((x, i) => {
    // 题目的语言对得上哪个站点就用哪家店，对不上轮着用
    const shop = shops.find((s) => replyLang([x.text], s.market) === replyLang([], s.market)) ?? shops[i % shops.length];
    return { question: clip(x.text), questionZh: x.zh && x.zh !== x.text ? clip(x.zh) : null, standard: x.standard, stage, shopId: shop.id, productIds: [run.productId!], conversationId: null };
  });
}

const AI_DOWN = "AI 服务暂时没有回应，这次没有测成，不占今天的次数。过几分钟再开始。";
const EMPTY: Record<Run["set"], string> = {
  qa: "没有可以抽的已发布问答（要适用你负责店铺的站点）。",
  real: "近 7 天没有合适的会话：要买家先用文字提问（可以带商品卡）、客服用文字回复，而且会话已经结束。",
  product: "这个产品的档案还没填卖点和参数，出不了题。",
};

// ── 作答与判对错 ──

const verdictOut = z.object({ verdict: z.enum(BENCH_VERDICTS).exclude(["error"]), reason: z.string(), answer_zh: z.string().nullish() });

async function answerOne(run: Run, c: Item, promptText?: string): Promise<BenchAnswer> {
  try {
    const sim = await simulateDraft({ merchantId: run.merchantId, shopId: c.shopId, stage: c.stage, productIds: c.productIds, conversation: [{ from: "buyer", type: "text", text: c.question, at: new Date().toISOString() }], question: c.question, promptText });
    const res = await chat("bench_judge", [{ role: "system", content: VERDICT_PROMPT }, { role: "user", content: JSON.stringify({ question: c.question, standard: c.standard, answer: sim.reply, handed_off: sim.handoff }) }], { json: true, maxTokens: 700 });
    const v = verdictOut.parse(parseJson(res.content));
    return { verdict: v.verdict, answer: sim.reply, answerZh: isChinese(sim.reply) ? null : v.answer_zh?.trim() || null, reason: v.reason.trim().slice(0, 200), qa: sim.usedQa, card: sim.card && /^[0-9a-f-]{36}$/i.test(sim.card.cardId) ? { id: sim.card.cardId, title: sim.card.title } : null };
  } catch (e) {
    if (!(e instanceof AiError) && !(e instanceof z.ZodError)) throw e;
    return { verdict: "error", answer: "", answerZh: null, reason: e instanceof AiError && e.kind === "timeout" ? "AI 超时" : "AI 这次没有给出可用的结果", qa: null, card: null };
  }
}

/** 后台任务 bench.run：出题、逐题答和判，每答完一题更新进度 */
export async function executeBench(runId: string): Promise<{ total: number; status: string } | null> {
  const [run] = await db().select().from(R).where(and(eq(R.id, runId), eq(R.status, "running"), isNull(R.total))).limit(1);
  if (!run) return null;
  const touch = (set: Partial<typeof R.$inferInsert> = {}) => db().update(R).set({ ...set, updatedAt: new Date() }).where(eq(R.id, run.id));
  try {
    const s = schema.shop;
    const shops = await db().select({ id: s.id, name: s.name, market: s.market }).from(s).where(inArray(s.id, run.shopIds)).orderBy(asc(s.createdAt));
    const cases = await (run.set === "qa" ? qaCases : run.set === "real" ? realCases : productCases)(run, shops);
    if (!cases.length) {
      await touch({ status: "failed", total: 0, planned: 0, error: EMPTY[run.set] });
      return { total: 0, status: "failed" };
    }
    const items = await db().insert(I).values(cases.map((c, seq) => ({ runId: run.id, seq, ...c }))).returning();
    await touch({ total: items.length, planned: items.length * (run.trial ? 2 : 1) });
    let next = 0;
    const lane = async () => {
      while (next < items.length) {
        const c = items[next++];
        const [live, trial] = await Promise.all([answerOne(run, c), run.trial ? answerOne(run, c, run.trial.text) : null]);
        await db().update(I).set({ live, trial }).where(eq(I.id, c.id));
        await touch();
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, lane));
    const [{ failed }] = await db().select({ failed: sql<number>`count(*) filter (where ${I.live}->>'verdict' = 'error')::int` }).from(I).where(eq(I.runId, run.id));
    const dead = failed === items.length;
    await touch({ status: dead ? "failed" : "done", error: dead ? AI_DOWN : null, ...(dead ? { planned: 0 } : {}) });
    return { total: items.length, status: dead ? "failed" : "done" };
  } catch (e) {
    console.error(JSON.stringify({ t: new Date().toISOString(), level: "error", msg: "bench run failed", runId, err: e instanceof Error ? e.stack : String(e) }));
    const noAnswer = e instanceof AiError && e.kind !== "invalid_json";
    // 还没开始答题就停下的不占当天次数
    const [now] = await db().select({ total: R.total }).from(R).where(eq(R.id, run.id));
    await touch({ status: "failed", ...(now?.total ? {} : { planned: 0 }), error: noAnswer ? AI_DOWN : e instanceof AiError || e instanceof z.ZodError ? "AI 出题没有成功，请重新开始。" : "测试中途出错了，请重新开始。" });
    return { total: 0, status: "failed" };
  }
}
