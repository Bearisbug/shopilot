// 市场页「可以直接用的说法」（FLOW-VOC、REQ-OPS-002，API-VOC-043 至 045）：每个场景一份标题、首图、短视频。
// AI 起草只给模型看这个场景的统计、常问的事和产品档案里的参数；写了载荷里没有的数字就退回重写一次，再不过或模型不可用时按规则起草。
// 改过、重新起草都会清掉「市场确认过」；页面只有确认过的才能复制，分享网页只带确认过的。
import { and, eq, inArray, sql } from "drizzle-orm";
import { VOC_SAY_PER_DAY, vocSayBody, type VocSayText, type VocSceneSay } from "@/contracts/voc-pages";
import { VOC_CONCERNS, VOC_SCENES, type VocSceneCode } from "@/contracts/voc-insights";
import type { MemberContext } from "@/server/auth/context";
import { AiError, chat, parseJson, type ChatMessage } from "@/server/ai/client";
import { audit } from "@/server/core/audit";
import { db, schema } from "@/server/db/client";
import { conflict, notFound, Problem } from "@/server/http/problem";
import { recordAiUsage } from "./ai-usage";
import { completeWeeks } from "./calc";
import { datesRange, dayIn, plusDays } from "./date-period";
import { vocScope, type VocScope } from "./service";

const Y = schema.vocSceneSay;
type Row = typeof Y.$inferSelect;
const AVOID_MAX = 5;

/** 全部产品档案里登记的「不能说的话」，去重 */
async function avoidOf(merchantId: string, productIds?: string[]): Promise<string[]> {
  const P = schema.product;
  const rows = await db().select({ dontSay: P.dontSay }).from(P).where(and(eq(P.merchantId, merchantId), productIds?.length ? inArray(P.id, productIds) : undefined));
  return [...new Set(rows.flatMap((r) => r.dontSay.map((x) => x.bad.trim())))].filter(Boolean).slice(0, AVOID_MAX);
}

async function toSay(rows: Row[], merchantId: string): Promise<Map<VocSceneCode, VocSceneSay>> {
  const ids = [...new Set(rows.flatMap((r) => (r.confirmedBy ? [r.confirmedBy] : [])))];
  const names = ids.length
    ? await db().select({ id: schema.membership.id, name: schema.user.name }).from(schema.membership).innerJoin(schema.user, eq(schema.user.id, schema.membership.userId)).where(inArray(schema.membership.id, ids))
    : [];
  const nameOf = new Map(names.map((n) => [n.id, n.name]));
  const avoid = rows.length ? await avoidOf(merchantId) : [];
  return new Map(
    rows.map((r) => [
      r.scene as VocSceneCode,
      { title: r.title, image: r.image, video: r.video, source: r.source, avoid, updatedAt: r.updatedAt.toISOString(), confirmed: r.confirmedAt ? { by: (r.confirmedBy && nameOf.get(r.confirmedBy)) || "已移除的成员", at: r.confirmedAt.toISOString() } : null },
    ]),
  );
}

export async function saysOf(merchantId: string): Promise<Map<VocSceneCode, VocSceneSay>> {
  return toSay(await db().select().from(Y).where(eq(Y.merchantId, merchantId)), merchantId);
}

export type SayFacts = { scene: string; asks: string[]; concerns: string[]; products: Array<{ name: string; params: string[] }>; avoid: string[] };

/** 模型不可用时的起草：只用统计里有的词，不写任何参数 */
export function sayByRule(f: SayFacts): VocSayText {
  const product = f.products[0]?.name ?? "这款产品";
  const ask = f.asks[0];
  return {
    title: `${f.scene}，用 ${product}`,
    image: `${f.scene}的真实使用画面，一眼看清产品放在哪、怎么连${f.concerns[0] ? `；旁边一行字回答「${f.concerns[0]}」` : ""}`,
    video: ask ? `开头直接回答买家最常问的「${ask}」，再从开箱拍到用起来` : `从开箱拍到在${f.scene}里用起来，一步不跳`,
  };
}

const NUMBER = /\d+(?:[.,]\d+)?/g;
/** 起草稿校验：结构、长度合格；写到的数字都在事实里出现过 */
export function checkSay(raw: unknown, f: SayFacts): { ok: true; value: VocSayText } | { ok: false; errors: string[] } {
  const parsed = vocSayBody.safeParse(raw);
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.map((i) => i.message) };
  const known = new Set(JSON.stringify(f).match(NUMBER) ?? []);
  const text = Object.values(parsed.data).join("\n");
  const extra = [...new Set(text.match(NUMBER) ?? [])].filter((n) => !known.has(n));
  const banned = f.avoid.filter((a) => text.includes(a));
  const errors = [...extra.map((n) => `数字「${n}」不在给的资料里`), ...banned.map((a) => `写了不能说的话「${a}」`)];
  return errors.length ? { ok: false, errors } : { ok: true, value: parsed.data };
}

const SYSTEM = [
  "你给电商商品写场景内容的中文初稿，给市场同事改。资料是这个使用场景里买家常问的事、下单前在意的事和产品参数。",
  "只用资料里有的信息；参数和数字必须照抄资料，资料里没有就不写数字；不夸大，不和竞品比，不写 avoid 里的话。",
  '只输出 JSON：{"title": "商品标题里的场景卖点，60 字以内", "image": "首图拍什么，200 字以内", "video": "短视频拍什么，200 字以内"}',
].join("\n");

async function compose(f: SayFacts, merchant: { id: string; tz: string }, now: Date): Promise<{ text: VocSayText; source: "ai" | "rule"; model: string | null }> {
  let messages: ChatMessage[] = [{ role: "system", content: SYSTEM }, { role: "user", content: JSON.stringify(f) }];
  for (let i = 0; i < 2; i++) {
    try {
      const r = await chat("voc_say", messages, { json: true, maxTokens: 600 });
      await recordAiUsage(merchant.id, merchant.tz, "say", r.usage, now);
      const c = checkSay(parseJson(r.content), f);
      if (c.ok) return { text: c.value, source: "ai", model: r.model };
      messages = [...messages.slice(0, 2), { role: "assistant", content: r.content }, { role: "user", content: `不合格：${c.errors.slice(0, 5).join("；")}。按同样的 JSON 格式重写。` }];
    } catch (e) {
      if (!(e instanceof AiError)) throw e;
      if (e.kind !== "invalid_json") await recordAiUsage(merchant.id, merchant.tz, "say", null, now);
      break;
    }
  }
  return { text: sayByRule(f), source: "rule", model: null };
}

async function sayFacts(scope: VocScope, scene: VocSceneCode, now: Date): Promise<SayFacts> {
  const { pageOf } = await import("./pages");
  const monday = completeWeeks(scope.tz, 1, now)[0].start;
  const p = await pageOf(scope, "market", datesRange(scope.tz, plusDays(monday, -21), plusDays(monday, 6), now), {}, now);
  const row = p.scenes.find((s) => s.scene === scene);
  const ids = row?.products.map((x) => x.id) ?? [];
  const P = schema.product;
  const products = ids.length ? await db().select({ id: P.id, name: P.name, params: P.params }).from(P).where(and(eq(P.merchantId, scope.merchantId), inArray(P.id, ids))) : [];
  return {
    scene: VOC_SCENES[scene],
    asks: row?.asks.map((a) => a.summary) ?? [],
    concerns: row?.concerns.map((c) => VOC_CONCERNS[c.code as keyof typeof VOC_CONCERNS].name) ?? [],
    products: ids.flatMap((id) => products.filter((x) => x.id === id).map((x) => ({ name: x.name, params: x.params.map((q) => `${q.k}：${q.v}`) }))),
    avoid: await avoidOf(scope.merchantId, ids),
  };
}

const one = async (merchantId: string, scene: VocSceneCode) => {
  const say = (await saysOf(merchantId)).get(scene);
  if (!say) throw notFound("这个场景还没有说法，先让 AI 起草或自己写一份。");
  return say;
};

async function save(ctx: MemberContext, scene: VocSceneCode, set: VocSayText & { source: Row["source"]; model: string | null }): Promise<VocSceneSay> {
  const now = new Date();
  await db().transaction(async (tx) => {
    const values = { title: set.title, image: set.image, video: set.video, source: set.source, model: set.model, confirmedBy: null, confirmedAt: null, updatedBy: ctx.membership.id, updatedAt: now };
    await tx.insert(Y).values({ merchantId: ctx.merchant.id, scene, ...values }).onConflictDoUpdate({ target: [Y.merchantId, Y.scene], set: values });
    await audit(ctx.actor, { module: "reception", action: "voc_say_save", summary: `买家之声：${set.source === "edited" ? "改了" : "起草了"}「${VOC_SCENES[scene]}」的说法`, targetType: "voc_scene_say", targetId: ctx.merchant.id, data: { scene, source: set.source } }, tx);
  });
  return one(ctx.merchant.id, scene);
}

/** API-VOC-043：让 AI 起草；每个商户每天最多 VOC_SAY_PER_DAY 次 */
export async function draftSay(ctx: MemberContext, scene: VocSceneCode, now = new Date()): Promise<VocSceneSay> {
  const scope = vocScope(ctx);
  const U = schema.vocAiUsage;
  const [used] = await db().select({ calls: U.calls }).from(U).where(and(eq(U.merchantId, scope.merchantId), eq(U.day, dayIn(scope.tz, now)), eq(U.kind, "say")));
  if ((used?.calls ?? 0) >= VOC_SAY_PER_DAY) throw new Problem("rate-limited", { detail: "今天起草的次数用完了，明天再来，或点「改一下」自己写。", code: "voc_say_limit" });
  const { text, source, model } = await compose(await sayFacts(scope, scene, now), { id: scope.merchantId, tz: scope.tz }, now);
  return save(ctx, scene, { ...text, source, model });
}

/** API-VOC-044：改说法；改完要重新确认 */
export async function editSay(ctx: MemberContext, scene: VocSceneCode, body: VocSayText): Promise<VocSceneSay> {
  vocScope(ctx);
  return save(ctx, scene, { ...body, source: "edited", model: null });
}

/** API-VOC-045：记下市场确认过；确认的是页面上那一版，别人刚改过就 409 */
export async function confirmSay(ctx: MemberContext, scene: VocSceneCode, updatedAt: string): Promise<VocSceneSay> {
  vocScope(ctx);
  await one(ctx.merchant.id, scene);
  await db().transaction(async (tx) => {
    const [u] = await tx
      .update(Y)
      .set({ confirmedBy: ctx.membership.id, confirmedAt: new Date() })
      .where(and(eq(Y.merchantId, ctx.merchant.id), eq(Y.scene, scene), sql`date_trunc('milliseconds', ${Y.updatedAt}) = ${updatedAt}::timestamptz`))
      .returning({ id: Y.id });
    if (!u) throw conflict("这份说法刚被别人改过，请刷新后再确认。", undefined, "voc_say_changed");
    await audit(ctx.actor, { module: "reception", action: "voc_say_confirm", summary: `买家之声：市场确认过「${VOC_SCENES[scene]}」的说法`, targetType: "voc_scene_say", targetId: u.id, data: { scene } }, tx);
  });
  return one(ctx.merchant.id, scene);
}
