// 买家之声周简报（voc2 §7.1，API-VOC-036、037）：每周一 voc.weekly 那一轮为「全部店铺」生成并存表；组长的范围、团队版在第一次打开那一周时
// 先存规则版、入队 voc.brief 生成 AI 版（页面轮询）；同一商户同一周最多 VOC_BRIEF.scopesPerWeek 个范围版本，超出的只给规则版。
// 带了市场、店铺、产品、类别筛选时现算规则版，不存、不生成。AI 输出过 brief-check 才用，不过重试一次，再不过或调用失败都用规则版。
// 事实包里的原话是遮蔽过的（发给模型、进分享网页都用它）；登录后的页面按消息编号换回原文，事项的状态、负责人和跟进进度换成现在的。
import { and, count, eq, inArray, sql } from "drizzle-orm";
import { VOC_SHARE_TO_LABEL, VOC_TEAM_LABEL, productsOf, type VocShareTo, type VocShareView, type VocTeam } from "@/contracts/voc";
import { VOC_BRIEF, type VocBrief, type VocBriefFacts, type VocBriefQuery, type VocBriefText } from "@/contracts/voc-ai";
import type { MemberContext } from "@/server/auth/context";
import { AiError, chat, parseJson, type ChatMessage } from "@/server/ai/client";
import { sha256 } from "@/server/core/crypto";
import { db, schema } from "@/server/db/client";
import { forbidden, notFound, Problem, validation } from "@/server/http/problem";
import { enqueue } from "@/server/jobs/boss";
import { recordAiUsage } from "./ai-usage";
import { checkBrief } from "./brief-check";
import { briefNames, weekFacts, weeksWithData, type WeekFilter } from "./brief-facts";
import { briefMessages, briefPayload } from "./brief-prompt";
import { briefByRule } from "./brief-rule";
import { completeWeeks, toShareView } from "./calc";
import { followOf, liveItems } from "./items";
import { plusDays } from "./date-period";
import { clip } from "./quotes";
import { vocScope, type VocScope } from "./service";

const B = schema.vocBrief;
/** AI 版排队超过这么久还没回来（任务超时 120 秒）就不再显示「正在生成」 */
const PENDING_MS = 150_000;
/** 周切换能往前翻几周 */
const WEEKS_BACK = 26;

/** 全部店铺是 *，否则是排序后店铺编号的 sha256 前 16 位 */
export const scopeKeyOf = (shopIds: string[] | null) => (shopIds === null ? "*" : sha256([...shopIds].sort().join(",")).slice(0, 16));

/** 那周周一；缺省最近一个完整周。不是周一、那周还没过完 422 */
export function briefWeek(tz: string, week: string | undefined, now = new Date()): string {
  const last = completeWeeks(tz, 1, now)[0].start;
  if (week === undefined) return last;
  const [y, m, d] = week.split("-").map(Number);
  if (new Date(Date.UTC(y, m - 1, d)).getUTCDay() !== 1) throw validation("周简报按周看，请选那周的周一。", { week: "不是周一" });
  if (week > last) throw validation("那周还没过完，周简报在下周一生成。", { week: "那周还没过完" });
  return week;
}

/** 用模型写一份：先校验，不过把不合格的地方告诉模型重写一次，再不过或调用失败用规则版。每次调用都记用量 */
export async function composeBrief(facts: VocBriefFacts, names: string[], merchant: { id: string; tz: string }, now = new Date()): Promise<{ text: VocBriefText; attempts: number }> {
  const payload = briefPayload(facts);
  const rule = (): VocBriefText => ({ ...briefByRule(facts), source: "rule", model: null, generatedAt: new Date().toISOString() });
  if (payload.empty) return { text: rule(), attempts: 0 };
  let attempts = 0;
  let messages: ChatMessage[] = briefMessages(payload);
  for (let i = 0; i < 2; i++) {
    attempts += 1;
    try {
      const r = await chat("voc_brief", messages, { json: true, maxTokens: 700 });
      await recordAiUsage(merchant.id, merchant.tz, "brief", r.usage, now);
      const c = checkBrief(parseJson(r.content), payload, names);
      if (c.ok) return { text: { ...c.value, source: "ai", model: r.model, generatedAt: new Date().toISOString() }, attempts };
      messages = [...briefMessages(payload), { role: "assistant", content: r.content }, { role: "user", content: `这份不合格：${c.errors.slice(0, 10).join("；")}。按同样的 JSON 格式整份重写。` }];
      console.warn(JSON.stringify({ t: new Date().toISOString(), level: "warn", msg: "voc brief rejected", merchantId: merchant.id, week: facts.week.start, errors: c.errors.slice(0, 10) }));
    } catch (e) {
      if (e instanceof AiError && e.kind !== "invalid_json") await recordAiUsage(merchant.id, merchant.tz, "brief", null, now);
      console.warn(JSON.stringify({ t: new Date().toISOString(), level: "warn", msg: "voc brief failed", merchantId: merchant.id, week: facts.week.start, err: e instanceof Error ? e.message : String(e) }));
    }
  }
  return { text: rule(), attempts };
}

type BriefRow = typeof B.$inferSelect;

async function findRow(merchantId: string, week: string, scopeKey: string, team: string): Promise<BriefRow | undefined> {
  const [row] = await db()
    .select()
    .from(B)
    .where(and(eq(B.merchantId, merchantId), eq(B.week, week), eq(B.scopeKey, scopeKey), eq(B.team, team)))
    .limit(1);
  return row;
}

export async function enqueueBrief(merchantId: string, week: string, scopeKey: string, team: VocTeam | null = null): Promise<void> {
  const t = team ?? "";
  await enqueue("voc.brief", { merchantId, week, scopeKey, team: t }, { singletonKey: `${merchantId}:${week}:${scopeKey}:${t}` });
}

/** 这个范围这一周没有就先存规则版；还没到范围上限就入队生成 AI 版 */
async function ensureRow(scope: VocScope, week: string, team: VocTeam | null, now: Date): Promise<BriefRow> {
  const key = scopeKeyOf(scope.shopIds);
  const t = team ?? "";
  const found = await findRow(scope.merchantId, week, key, t);
  if (found) return found;
  const facts = await weekFacts(scope, week, team, now);
  const [{ n }] = await db()
    .select({ n: count() })
    .from(B)
    .where(and(eq(B.merchantId, scope.merchantId), eq(B.week, week)));
  const ai = n < VOC_BRIEF.scopesPerWeek && facts.totals.segments.count > 0;
  const text: VocBriefText = { ...briefByRule(facts), source: "rule", model: null, generatedAt: now.toISOString() };
  const [row] = await db()
    .insert(B)
    .values({ merchantId: scope.merchantId, week, scopeKey: key, team: t, facts, text, source: "rule", pendingAt: ai ? now : null, updatedAt: now })
    .onConflictDoNothing()
    .returning();
  if (!row) return (await findRow(scope.merchantId, week, key, t))!;
  if (ai) await enqueueBrief(scope.merchantId, week, key, team);
  return row;
}

/** 登录后的页面：原话按消息编号换回没遮蔽的原文 */
async function unmask(merchantId: string, facts: VocBriefFacts): Promise<VocBriefFacts> {
  const ids = facts.top.flatMap((x) => x.quotes.flatMap((q) => (q.messageId ? [q.messageId] : [])));
  if (!ids.length) return facts;
  const rows = await db()
    .select({ id: schema.message.id, text: schema.message.text, translation: schema.message.translation })
    .from(schema.message)
    .where(and(eq(schema.message.merchantId, merchantId), inArray(schema.message.id, ids)));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const swap = <T extends { messageId: string | null; text: string; translation: string | null }>(q: T): T => {
    const m = q.messageId ? byId.get(q.messageId) : undefined;
    if (!m?.text?.trim()) return q;
    const translation = m.translation?.trim() && m.translation.trim() !== m.text.trim() ? clip(m.translation.trim()) : null;
    return { ...q, text: clip(m.text.trim()), translation };
  };
  return { ...facts, top: facts.top.map((x) => ({ ...x, quotes: x.quotes.map(swap) })) };
}

/** 登录后的页面：存下的事项换成现在的状态与查看人的权限，跟进进度现查（数字仍是生成那一刻的） */
async function live(ctx: MemberContext, scope: VocScope, facts: VocBriefFacts): Promise<VocBriefFacts> {
  const [items, follow] = await Promise.all([liveItems(scope, facts.top.map((t) => t.item), { id: ctx.membership.id, role: ctx.membership.role }), followOf(scope, facts.team)]);
  return { ...facts, top: facts.top.map((t) => ({ ...t, item: items.get(t.item.id) ?? t.item })), follow };
}

function shopScope(scope: VocScope, shopId: string | undefined): VocScope {
  if (!shopId) return scope;
  if (scope.shopIds !== null && !scope.shopIds.includes(shopId)) throw validation("这家店不在你负责的范围里。", { shopId: "不在范围内" });
  return { ...scope, shopIds: [shopId] };
}

export async function getBrief(ctx: MemberContext, q: VocBriefQuery, now = new Date()): Promise<VocBrief> {
  const scope = vocScope(ctx);
  const week = briefWeek(scope.tz, q.week, now);
  const team = q.team ?? null;
  const weeks = await weeksWithData(scope, completeWeeks(scope.tz, WEEKS_BACK, now));
  const end = plusDays(week, 6);
  const filtered = q.market !== undefined || q.shopId !== undefined || productsOf(q) !== undefined || q.categoryId !== undefined;
  if (filtered) {
    const f: WeekFilter = { market: q.market, productIds: productsOf(q), categoryId: q.categoryId };
    const facts = await weekFacts(shopScope(scope, q.shopId), week, team, now, f);
    const text: VocBriefText = { ...briefByRule(facts), source: "rule", model: null, generatedAt: now.toISOString() };
    return { week: { start: week, end }, weeks, facts: await live(ctx, scope, await unmask(scope.merchantId, facts)), text, generating: false, regenerateLeft: 0, canRegenerate: false };
  }
  const row = await ensureRow(scope, week, team, now);
  const left = Math.max(0, VOC_BRIEF.regeneratePerWeek - row.regenerated);
  return {
    week: { start: week, end },
    weeks,
    facts: await live(ctx, scope, await unmask(scope.merchantId, row.facts)),
    text: row.text,
    generating: !!row.pendingAt && now.getTime() - row.pendingAt.getTime() < PENDING_MS,
    regenerateLeft: left,
    canRegenerate: ctx.membership.role === "admin" && left > 0,
  };
}

/** 管理员重新生成：按现在的数字重算事实包，先换成规则版，再入队生成 AI 版；每个范围每周最多 VOC_BRIEF.regeneratePerWeek 次 */
export async function regenerateBrief(ctx: MemberContext, body: { week: string; team?: VocTeam }, now = new Date()): Promise<{ generating: true; regenerateLeft: number }> {
  const scope = vocScope(ctx);
  if (ctx.membership.role !== "admin") throw forbidden("只有管理员能重新生成周简报。", "voc_brief_admin");
  const week = briefWeek(scope.tz, body.week, now);
  const team = body.team ?? null;
  const row = await ensureRow(scope, week, team, now);
  if (row.regenerated >= VOC_BRIEF.regeneratePerWeek) throw new Problem("rate-limited", { detail: `这一周已经重新生成了 ${VOC_BRIEF.regeneratePerWeek} 次，下周再来。`, code: "voc_brief_limit" });
  const facts = await weekFacts(scope, week, team, now);
  const text: VocBriefText = { ...briefByRule(facts), source: "rule", model: null, generatedAt: now.toISOString() };
  await db()
    .update(B)
    .set({ facts, text, source: "rule", model: null, regenerated: sql`${B.regenerated} + 1`, pendingAt: now, updatedAt: now })
    .where(eq(B.id, row.id));
  await enqueueBrief(scope.merchantId, week, row.scopeKey, team);
  return { generating: true, regenerateLeft: VOC_BRIEF.regeneratePerWeek - row.regenerated - 1 };
}

/** 任务 voc.brief：读存好的事实包，写 AI 版；不论成败都清掉「正在生成」 */
export async function runBrief(data: { merchantId?: unknown; week?: unknown; scopeKey?: unknown; team?: unknown }, now = new Date()): Promise<{ source: "ai" | "rule" } | null> {
  if (typeof data.merchantId !== "string" || typeof data.week !== "string" || typeof data.scopeKey !== "string") return null;
  const row = await findRow(data.merchantId, data.week, data.scopeKey, typeof data.team === "string" ? data.team : "");
  if (!row) return null;
  const [m] = await db().select({ tz: schema.merchant.timezone }).from(schema.merchant).where(eq(schema.merchant.id, row.merchantId)).limit(1);
  try {
    const { text, attempts } = await composeBrief(row.facts, await briefNames(row.merchantId), { id: row.merchantId, tz: m.tz }, now);
    await db()
      .update(B)
      .set({ text, source: text.source, model: text.model, attempts: sql`${B.attempts} + ${attempts}`, pendingAt: null, updatedAt: new Date() })
      .where(eq(B.id, row.id));
    return { source: text.source };
  } catch (e) {
    await db().update(B).set({ pendingAt: null, updatedAt: new Date() }).where(eq(B.id, row.id));
    throw e;
  }
}

/** 每周一那一轮：为全部店铺生成上一周的周简报并存表（覆盖页面先存的规则版），返回给通知与飞书卡用 */
export async function weeklyBrief(merchant: { id: string; timezone: string }, now = new Date()): Promise<{ facts: VocBriefFacts; text: VocBriefText }> {
  const scope: VocScope = { merchantId: merchant.id, tz: merchant.timezone, shopIds: null };
  const week = briefWeek(scope.tz, undefined, now);
  const facts = await weekFacts(scope, week, null, now);
  const { text, attempts } = await composeBrief(facts, await briefNames(merchant.id), { id: merchant.id, tz: merchant.timezone }, now);
  const set = { facts, text, source: text.source, model: text.model, attempts: sql`${B.attempts} + ${attempts}`, pendingAt: null, updatedAt: now };
  await db()
    .insert(B)
    .values({ merchantId: merchant.id, week, scopeKey: "*", team: "", facts, text, source: text.source, model: text.model, attempts, updatedAt: now })
    .onConflictDoUpdate({ target: [B.merchantId, B.week, B.scopeKey, B.team], set });
  return { facts, text };
}

/** 分享网页用的事实包：去掉全部站内编号、链接与店铺名（和其他分享一样不带店铺），原话保持遮蔽 */
export function shareFacts(f: VocBriefFacts): VocBriefFacts {
  return {
    ...f,
    top: f.top.map((x) => ({
      ...x,
      item: { ...x.item, id: "", key: "", categoryId: null, productId: null, assignee: x.item.assignee ? { id: "", name: x.item.assignee.name } : null, href: "", previousId: null, reportId: null, quote: null },
      quotes: x.quotes.map((q) => ({ ...q, segmentId: "", messageId: null, shopName: "" })),
    })),
    movers: { up: f.movers.up.map((m) => ({ ...m, key: "" })), down: f.movers.down.map((m) => ({ ...m, key: "" })) },
    emerging: f.emerging.map((e) => ({ ...e, href: "" })),
    wants: f.wants.map((n) => ({ ...n, needId: "" })),
    complaints: f.complaints.map((c) => ({ ...c, featureId: null })),
    refs: f.refs.map((r) => ({ ...r, href: "" })),
  };
}

/** 分享周简报（API-VOC-008 kind = brief）：定格分享人这个范围、这个团队版已存的那一份；那周还没有周简报 404 */
export async function briefShareView(scope: VocScope, week: string, team: VocTeam | null, now = new Date(), recipients: VocShareTo[] = []): Promise<VocShareView> {
  const monday = briefWeek(scope.tz, week, now);
  const row = await findRow(scope.merchantId, monday, scopeKeyOf(scope.shopIds), team ?? "");
  if (!row) throw notFound("那周还没有周简报，先打开那一周再分享。");
  const end = plusDays(monday, 6);
  const view = toShareView({
    kind: "brief",
    periodLabel: `${monday} 至 ${end} 这周`,
    filterLabel: team ? `交给${VOC_TEAM_LABEL[team]}的` : null,
    generatedAt: now,
    weeks: [],
    total: row.facts.totals.segments.count,
    prevTotal: null,
    categories: [],
    products: [],
    markets: [],
    categoryNames: {},
    productNames: {},
    ...(recipients.length ? { to: recipients.map((x) => VOC_SHARE_TO_LABEL[x]) } : {}),
  });
  return { ...view, brief: { facts: shareFacts(row.facts), text: row.text, team: team ? VOC_TEAM_LABEL[team] : null } };
}
