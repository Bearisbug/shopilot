// 买家之声中文提问的接口服务（voc2 §7.4、API-VOC-038/039）：解析（1 次模型调用，不合格或组合不允许时带着原因重试 1 次）→ 校验 → ask-run 执行 → ask-say 成文。
// 限额按商户时区的当天数：每人 50 次、每商户 300 次，「这次没查出来」的不算。问题和意图存进 voc_question；
// 回答里的数和原话不存，打开时按打开人的店铺范围用存下的意图重算（同事打开同一个链接看到的是自己范围里的数）。
import { randomUUID } from "node:crypto";
import { and, count, desc, eq, gte, ne } from "drizzle-orm";
import { ofName } from "@/contracts/voc";
import { VOC_ASK_EXAMPLES, VOC_ASK_LIMIT, VOC_ASK_SHAPES, vocAskIntent, type VocAskAnswer, type VocAskHistory, type VocAskIntent } from "@/contracts/voc-ai";
import type { MemberContext } from "@/server/auth/context";
import { AiError, chat, parseJson } from "@/server/ai/client";
import { db, schema } from "@/server/db/client";
import { notFound, Problem } from "@/server/http/problem";
import { recordAiUsage } from "./ai-usage";
import { askCatalog, type AskCatalog } from "./ask-catalog";
import { askMessages, askModelIntent, resolveIntent, shapeProblem } from "./ask-prompt";
import { runAsk, type AskResult } from "./ask-run";
import { chipsOf, exploreLink, sentenceOf, tableOf, viewOf } from "./ask-say";
import { dayIn, daySpan, monthFirst, monthLast } from "./date-period";
import { currentSpikes, vocScope, type VocScope } from "./service";

const Q = schema.vocQuestion;
const FAILED = "这次没查出来，再试一次，或直接用分析页的筛选";
const LIMITED = "今天的提问次数用完了，明天再来，或直接用分析页的筛选";
/** 存进 voc_question.answer 的部分：不含原话文本 */
type StoredAnswer = { sentence: string; dropped: string[]; segments: number; quoteSegments: string[] };

type Context = { weeks?: number; from?: string; to?: string; productId?: string; productIds?: string[]; market?: string; categoryId?: string; shopId?: string; team?: string };

async function usedToday(ctx: MemberContext, now: Date): Promise<{ member: number; merchant: number }> {
  const tz = ctx.merchant.timezone;
  const today = dayIn(tz, now);
  const since = daySpan(today, today, tz).start;
  const base = and(eq(Q.merchantId, ctx.merchant.id), gte(Q.createdAt, since), ne(Q.status, "failed"));
  const [[m], [all]] = await Promise.all([
    db().select({ n: count() }).from(Q).where(and(base, eq(Q.membershipId, ctx.membership.id))),
    db().select({ n: count() }).from(Q).where(base),
  ]);
  return { member: m.n, merchant: all.n };
}

const leftOf = (used: { member: number; merchant: number }) => ({ member: Math.max(0, VOC_ASK_LIMIT.perMemberDay - used.member), merchant: Math.max(0, VOC_ASK_LIMIT.perMerchantDay - used.merchant) });

type Period = NonNullable<VocAskIntent["period"]>;
/** 结束日不晚于今天：起止日截到今天；还没过完的月份换成这个月 1 日到今天 */
function clampPeriod(p: Period, today: string): Period {
  const at = (from: string, to: string): Period => (to > today ? { from: from > today ? today : from, to: today } : { from, to });
  if ("from" in p) return p.to > today ? at(p.from, p.to) : p;
  if ("month" in p) return monthLast(p.month) > today ? at(monthFirst(p.month), monthLast(p.month)) : p;
  return p;
}

/** 补齐意图：分组缺省取该指标允许的第一个；时段没说就用页面的；本期和对比的那段结束日都不晚于今天 */
function settle(i: VocAskIntent, ctx: Context | null, tz: string, now: Date): VocAskIntent {
  const today = dayIn(tz, now);
  let period = i.period;
  if (!period && ctx) period = ctx.from && ctx.to ? { from: ctx.from, to: ctx.to } : ctx.weeks ? { weeks: ctx.weeks } : null;
  const compare = i.compare && i.compare !== "prev" ? clampPeriod(i.compare, today) : (i.compare ?? null);
  return { ...i, period: period && clampPeriod(period, today), compare, group: i.metric ? (i.group ?? VOC_ASK_SHAPES[i.metric][0]) : i.group };
}

/** 改过标签重算时传回来的意图：名称表里没有的编号、范围外的店铺丢掉 */
function checkIds(i: VocAskIntent, cat: AskCatalog): { intent: VocAskIntent; dropped: string[] } {
  const dropped: string[] = [];
  const keep = (what: string, list: Array<{ id: string }>, ids: string[]) =>
    ids.filter((id) => {
      const ok = list.some((x) => x.id === id);
      if (!ok) dropped.push(`${what}不在你的名称表或店铺范围里`);
      return ok;
    });
  const f = i.filters;
  return {
    intent: {
      ...i,
      filters: {
        ...f,
        productIds: keep("产品", cat.products, f.productIds),
        categoryIds: keep("问题类别", cat.categories, f.categoryIds),
        subcategoryIds: keep("二级", cat.subcategories, f.subcategoryIds),
        shopIds: keep("店铺", cat.shops, f.shopIds),
        markets: f.markets.filter((m) => {
          const ok = cat.markets.some((x) => x.code === m);
          if (!ok) dropped.push(`你负责的店铺里没有这个市场（${m}）`);
          return ok;
        }),
      },
    },
    dropped,
  };
}

/** 意图 → 回答卡；查不了、没数据、查到了三种 */
async function answerOf(scope: VocScope, cat: AskCatalog, row: { id: string; question: string; createdAt: Date }, intent: VocAskIntent, dropped: string[], now: Date): Promise<{ answer: VocAskAnswer; result: AskResult | null }> {
  const base = { id: row.id, question: row.question, intent, dropped, createdAt: row.createdAt.toISOString() };
  const problem = shapeProblem(intent);
  if (problem) {
    const suggestions = intent.suggestions.length ? intent.suggestions : [...VOC_ASK_EXAMPLES];
    return {
      answer: { ...base, status: "unsupported", sentence: `这个问题查不了：${problem.replace(/[。.]+$/, "")}。可以这样问：`, chips: [], view: null, table: null, quotes: [], sample: { segments: 0, reliability: "none", note: null }, metrics: [], links: { explore: null, evidence: null }, suggestions },
      result: null,
    };
  }
  const r = await runAsk(scope, intent, now);
  const empty = intent.metric === "quotes" ? !r.quotes.length : !r.rows.length || r.rows.every((x) => x.value === 0 && !x.other);
  const explore = exploreLink(intent, r);
  return {
    answer: {
      ...base,
      status: empty ? "empty" : "ok",
      sentence: sentenceOf(intent, r, cat),
      chips: chipsOf(intent, r, cat),
      view: viewOf(intent, r),
      table: tableOf(intent, r),
      quotes: r.quotes,
      sample: r.sample,
      metrics: r.metrics,
      links: { explore, evidence: r.rows[0]?.href ?? explore },
      suggestions: [],
    },
    result: r,
  };
}

const stored = (a: VocAskAnswer): StoredAnswer => ({ sentence: a.sentence, dropped: a.dropped, segments: a.sample.segments, quoteSegments: a.quotes.map((q) => q.segmentId) });

function failedAnswer(row: { id: string; question: string; createdAt: Date }): VocAskAnswer {
  return { id: row.id, question: row.question, status: "failed", sentence: FAILED, intent: null, chips: [], dropped: [], view: null, table: null, quotes: [], sample: { segments: 0, reliability: "none", note: null }, metrics: [], links: { explore: null, evidence: null }, suggestions: [...VOC_ASK_EXAMPLES], createdAt: row.createdAt.toISOString() };
}

/** POST /voc/ask */
export async function askVoc(ctx: MemberContext, body: { question: string; context: Context }, now = new Date()): Promise<VocAskAnswer> {
  const scope = vocScope(ctx);
  const used = await usedToday(ctx, now);
  if (used.member >= VOC_ASK_LIMIT.perMemberDay || used.merchant >= VOC_ASK_LIMIT.perMerchantDay) throw new Problem("rate-limited", { detail: LIMITED, code: "voc_ask_limit" });
  const tz = ctx.merchant.timezone;
  const cat = await askCatalog(scope);
  const first = askMessages(cat, { today: dayIn(tz, now), tz, context: body.context, question: body.question });
  let messages = first;
  let resolved: ReturnType<typeof resolveIntent> | null = null;
  for (let i = 0; i < 2 && !resolved; i++) {
    try {
      const r = await chat("voc_ask", messages, { json: true, maxTokens: 400 });
      await recordAiUsage(ctx.merchant.id, tz, "ask", r.usage, now);
      const parsed = askModelIntent.safeParse(parseJson(r.content));
      if (parsed.success) {
        const x = resolveIntent(parsed.data, cat);
        // 模型以为能查、但指标和分组的组合不允许（或时段太长）：第一次把原因告诉它重选；它自己说查不了的不重问
        if (x.unsupported && parsed.data.supported && i === 0) {
          messages = [...first, { role: "assistant", content: r.content }, { role: "user", content: `这份意图查不了：${x.unsupported}。按说明里允许的指标与分组组合重新选，整份重新输出；确实查不了再填 supported=false。` }];
          console.warn(JSON.stringify({ t: new Date().toISOString(), level: "warn", msg: "voc ask shape rejected", merchantId: ctx.merchant.id, problem: x.unsupported }));
        } else resolved = x;
      } else {
        const issues = parsed.error.issues.slice(0, 5).map((x) => `${x.path.join(".")}: ${x.message}`);
        // 第二次把不合格的字段告诉模型，让它按说明里的取值改正（同周简报的重写）
        messages = [...first, { role: "assistant", content: r.content }, { role: "user", content: `这份 JSON 没通过校验：${issues.join("；")}。只能用说明里列出的取值，问题没提到的填 null 或 []，整份重新输出。` }];
        console.warn(JSON.stringify({ t: new Date().toISOString(), level: "warn", msg: "voc ask intent rejected", merchantId: ctx.merchant.id, issues }));
      }
    } catch (e) {
      if (e instanceof AiError && e.kind !== "invalid_json") await recordAiUsage(ctx.merchant.id, tz, "ask", null, now);
      console.warn(JSON.stringify({ t: new Date().toISOString(), level: "warn", msg: "voc ask failed", merchantId: ctx.merchant.id, err: e instanceof Error ? e.message : String(e) }));
    }
  }
  if (!resolved) {
    const [row] = await db().insert(Q).values({ merchantId: ctx.merchant.id, membershipId: ctx.membership.id, question: body.question, status: "failed" }).returning();
    return failedAnswer(row);
  }
  const intent = settle(resolved.intent, body.context, tz, now);
  const row = { id: randomUUID(), question: body.question, createdAt: new Date() };
  const { answer } = await answerOf(scope, cat, row, intent, resolved.dropped, now);
  await db().insert(Q).values({ ...row, merchantId: ctx.merchant.id, membershipId: ctx.membership.id, intent, status: answer.status, answer: stored(answer) });
  return answer;
}

async function questionRow(ctx: MemberContext, id: string) {
  vocScope(ctx);
  const [row] = await db()
    .select()
    .from(Q)
    .where(and(eq(Q.id, id), eq(Q.merchantId, ctx.merchant.id)))
    .limit(1);
  if (!row) throw notFound("没有这个问题。");
  return row;
}

/** GET /voc/ask/{id}：按打开人的店铺范围用存下的意图重算；没查出来的原样给说明 */
export async function getAsk(ctx: MemberContext, id: string, now = new Date()): Promise<VocAskAnswer> {
  const row = await questionRow(ctx, id);
  if (!row.intent || row.status === "failed") return failedAnswer(row);
  const scope = vocScope(ctx);
  const cat = await askCatalog(scope);
  const checked = checkIds(row.intent, cat);
  const prev = (row.answer as StoredAnswer | null)?.dropped ?? [];
  return (await answerOf(scope, cat, row, checked.intent, [...new Set([...prev, ...checked.dropped])], now)).answer;
}

/** POST /voc/ask/{id}/rerun：改了标签后重算，不调模型、不扣限额；提问人自己改的才更新存下的意图 */
export async function rerunAsk(ctx: MemberContext, id: string, body: { intent: VocAskIntent }, now = new Date()): Promise<VocAskAnswer> {
  const row = await questionRow(ctx, id);
  const scope = vocScope(ctx);
  const cat = await askCatalog(scope);
  const checked = checkIds(settle(vocAskIntent.parse(body.intent), null, ctx.merchant.timezone, now), cat);
  const { answer } = await answerOf(scope, cat, row, checked.intent, checked.dropped, now);
  if (row.membershipId === ctx.membership.id) await db().update(Q).set({ intent: checked.intent, status: answer.status, answer: stored(answer) }).where(eq(Q.id, id));
  return answer;
}

/** POST /voc/ask/{id}/feedback：这个回答有用 / 没用；只记提问人自己的 */
export async function askFeedback(ctx: MemberContext, id: string, feedback: "up" | "down"): Promise<void> {
  const row = await questionRow(ctx, id);
  if (row.membershipId !== ctx.membership.id) throw notFound("没有这个问题。");
  await db().update(Q).set({ feedback }).where(eq(Q.id, id));
}

/** GET /voc/ask/history：本人最近 5 个问题、5 个推荐问题（有突增时先问突增）、今天还剩几次 */
export async function askHistory(ctx: MemberContext, now = new Date()): Promise<VocAskHistory> {
  const scope = vocScope(ctx);
  const [items, used, cur] = await Promise.all([
    db()
      .select({ id: Q.id, question: Q.question, status: Q.status, createdAt: Q.createdAt })
      .from(Q)
      .where(and(eq(Q.merchantId, ctx.merchant.id), eq(Q.membershipId, ctx.membership.id)))
      .orderBy(desc(Q.createdAt))
      .limit(5),
    usedToday(ctx, now),
    currentSpikes(scope, now),
  ]);
  const product = new Map(cur.products.map((p) => [p.id, p.name]));
  const category = new Map(cur.categories.map((c) => [c.id, c.name]));
  const fromSpikes = cur.spikes
    .filter((s) => s.state === "confirm")
    .slice(0, 2)
    .map((s) => `${s.productId ? ofName(product.get(s.productId) ?? "", category.get(s.categoryId) ?? "") : (category.get(s.categoryId) ?? "")}最近升了，买家都说什么`);
  return {
    items: items.map((x) => ({ id: x.id, question: x.question, status: x.status, createdAt: x.createdAt.toISOString() })),
    suggested: [...new Set([...fromSpikes, ...VOC_ASK_EXAMPLES, "近 8 周的问题率", "近 4 周涉及多少订单和金额"])].slice(0, 5),
    left: leftOf(used),
  };
}
