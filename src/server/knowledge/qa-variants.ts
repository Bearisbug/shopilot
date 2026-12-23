// 客服补问答的语言版本（REQ-KB-017，RULE-KB-011）：客服只能补自己负责店铺站点的语言（待定 3）；AI 比对和主回复意思是否一致并回译成中文，
// 一致就生效、标「还没人看过」（待定 4），不一致带说明交组长；组长看过、通过、退回或撤回。元数据存在 knowledge_qa.answer_variants 里。
import { and, eq, sql } from "drizzle-orm";
import { KB_VARIANT_AUTO_APPLY, KB_VARIANT_LANG_SCOPE } from "@/contracts/kb-policy";
import type { KnowledgeQaResult, QaVariant, QaVariantCompare, QaVariantReviewBody, QaVariantSubmitBody } from "@/contracts/knowledge";
import { liveVariant } from "@/contracts/knowledge";
import { ownLangs, versionLangs, type QuickReplyLang } from "@/contracts/reception";
import { AiError, chat, parseJson } from "@/server/ai/client";
import { LANG_NAME } from "@/server/ai/translate";
import type { MemberContext } from "@/server/auth/context";
import { audit } from "@/server/core/audit";
import { notify } from "@/server/core/notify";
import { db, schema, type Executor } from "@/server/db/client";
import { env } from "@/server/env";
import { conflict, notFound, Problem, validation } from "@/server/http/problem";
import { EMBED_MODEL, embedTexts, qaEmbedText } from "./embed";
import { answerHash, LANG_LABEL, recordOp } from "./changes";
import { serviceScope } from "./library";
import { qaViewOf } from "./qa";
import { kbLevel } from "./access";
import { denyWrite } from "./scope";

const q = schema.knowledgeQa;
const UUID = /^[0-9a-f-]{36}$/i;
type QaRow = typeof q.$inferSelect;

/** 本人能补的语言：负责店铺站点的本地语言；待定 3 改成 all 时，商户已接入站点的语言都能补 */
export async function contributableLangs(ctx: MemberContext): Promise<QuickReplyLang[]> {
  if (KB_VARIANT_LANG_SCOPE === "all") {
    const rows = await db().selectDistinct({ market: schema.shop.market }).from(schema.shop).where(eq(schema.shop.merchantId, ctx.merchant.id));
    return versionLangs(rows.map((r) => r.market));
  }
  const { markets } = await serviceScope(ctx);
  if (markets === null) {
    const rows = await db().selectDistinct({ market: schema.shop.market }).from(schema.shop).where(eq(schema.shop.merchantId, ctx.merchant.id));
    return ownLangs(rows.map((r) => r.market));
  }
  return ownLangs(markets);
}

/** 文字里的数字（金额、天数、时限），用来比对 */
const numbersOf = (s: string) => new Set(s.match(/\d+(?:[.,]\d+)?/g) ?? []);

/** stub：比对两段文字里的数字，主回复有而这版没有、这版有而主回复没有的各列一条；回译 = 「【回译】」+ 原文 */
export function stubCompare(answer: string, text: string): QaVariantCompare {
  const a = numbersOf(answer);
  const b = numbersOf(text);
  const diffs = [...[...a].filter((n) => !b.has(n)).map((n) => `主回复里有「${n}」，这一版没有`), ...[...b].filter((n) => !a.has(n)).map((n) => `这一版写了「${n}」，主回复里没有`)];
  return { consistent: diffs.length === 0, diffs, back: `【回译】${text}` };
}

const COMPARE_PROMPT = `你在核对跨境电商客服知识库里一条问答的外语版本。主回复是中文，外语版本应与它意思一致。
逐项比对数字、金额、时限、承诺、条件和操作步骤：外语版本少了、多了、改了的地方各写一条中文差异（≤60 字），措辞和语气不同不算差异。
再把外语版本忠实回译成简体中文。只输出 JSON：{"diffs": ["…"], "back": "回译"}。`;

/** AI 比对客服写的这一版与主回复；AI 不可用时 503 */
export async function compareVariant(answer: string, lang: string, text: string): Promise<QaVariantCompare> {
  if (env().AI_MODE === "stub") return stubCompare(answer, text);
  try {
    const res = await chat(
      "judge",
      [
        { role: "system", content: COMPARE_PROMPT },
        { role: "user", content: JSON.stringify({ main_answer_zh: answer, version_language: LANG_NAME[lang] ?? lang, version_text: text }) },
      ],
      { json: true, maxTokens: 1200 },
    );
    const out = parseJson(res.content) as { diffs?: unknown; back?: unknown };
    const diffs = Array.isArray(out.diffs) ? out.diffs.map((d) => String(d).slice(0, 120)).filter(Boolean).slice(0, 10) : [];
    return { consistent: diffs.length === 0, diffs, back: typeof out.back === "string" ? out.back.slice(0, 4000) : "" };
  } catch (e) {
    if (e instanceof AiError) throw new Problem("ai-unavailable", { detail: "AI 比对暂时不可用，请稍后再试。", code: e.kind });
    throw e;
  }
}

/** 员工能看到的已发布问答（同只读视图的范围）；组长、管理员看全部 */
async function loadVisibleQa(ctx: MemberContext, id: string): Promise<QaRow> {
  if (!UUID.test(id)) throw notFound();
  const [row] = await db().select().from(q).where(and(eq(q.id, id), eq(q.merchantId, ctx.merchant.id))).limit(1);
  if (!row || row.status !== "published") throw notFound("问答不存在或没有发布。");
  if (ctx.permissions.includes("knowledge.manage")) return row;
  const { hasShops, markets } = await serviceScope(ctx);
  const ok = hasShops && (markets === null || row.markets.includes("ALL") || row.markets.some((m) => markets.includes(m)));
  if (!ok) throw notFound("问答不存在或没有发布。");
  return row;
}

async function checkLang(ctx: MemberContext, lang: string) {
  const langs = await contributableLangs(ctx);
  if (!langs.includes(lang as QuickReplyLang)) throw validation("只能补你负责店铺站点的语言。", { lang: "不能补这种语言" });
}

/** 写回整组语言版本（带版本号乐观锁）；生效的问法变了就重新向量化 */
export async function saveVariants(row: QaRow, variants: QaVariant[], ex: Executor = db()) {
  const set: Partial<typeof q.$inferInsert> = { answerVariants: variants, updatedAt: new Date(), version: row.version + 1 };
  const text = qaEmbedText(row.questions, variants);
  if (text !== qaEmbedText(row.questions, row.answerVariants)) {
    try {
      const [v] = await embedTexts([text]);
      Object.assign(set, { embedding: v, embeddingModel: EMBED_MODEL });
    } catch {
      Object.assign(set, { embedding: null, embeddingModel: null });
    }
  }
  const [u] = await ex
    .update(q)
    .set(set)
    .where(and(eq(q.id, row.id), eq(q.version, row.version)))
    .returning();
  if (!u) throw conflict("这条问答刚被别人改过，请刷新后再试。", undefined, "version_conflict");
  return u;
}

/** API-KB-051 */
export async function compareQaVariant(ctx: MemberContext, id: string, body: { lang: string; text: string }): Promise<QaVariantCompare> {
  const row = await loadVisibleQa(ctx, id);
  if (!ctx.permissions.includes("knowledge.manage")) await checkLang(ctx, body.lang);
  return compareVariant(row.answer, body.lang, body.text);
}

/** API-KB-052：客服提交自己补的语言版本 */
export async function submitQaVariant(ctx: MemberContext, id: string, lang: string, body: QaVariantSubmitBody): Promise<KnowledgeQaResult> {
  const row = await loadVisibleQa(ctx, id);
  await checkLang(ctx, lang);
  const existing = row.answerVariants.find((v) => v.lang === lang);
  // 组长、管理员写的版本（没有 by）和别的客服已生效的版本不能覆盖
  if (existing?.from && !liveVariant(existing)) throw conflict("这个语言已经有一版在等组长看。", undefined, "not_yours");
  if (existing && !existing.by) throw conflict("这个语言的版本是组长写的，要改请找组长。", undefined, "not_yours");
  if (existing && existing.by !== ctx.membership.id && liveVariant(existing)) throw conflict("这个语言已经有同事补的版本在用了。", undefined, "not_yours");
  const cmp = await compareVariant(row.answer, lang, body.text);
  if (!cmp.consistent && !body.note) throw validation("AI 判断和主回复意思对不上，改一改，或者写明说明再交给组长。", { note: "请写给组长的说明" }, );
  const live = cmp.consistent && KB_VARIANT_AUTO_APPLY;
  const next: QaVariant = {
    lang: lang as QaVariant["lang"],
    text: body.text,
    ...(body.questions?.length ? { questions: body.questions } : {}),
    by: ctx.membership.id,
    byName: ctx.user.name,
    at: new Date().toISOString(),
    status: live ? "live" : "review",
    seen: false,
    diffs: cmp.diffs,
    back: cmp.back,
    note: body.note || null,
    returnReason: null,
  };
  const variants = existing ? row.answerVariants.map((v) => (v.lang === lang ? next : v)) : [...row.answerVariants, next];
  const u = await saveVariants(row, variants);
  await audit(ctx.actor, {
    module: "reception",
    action: "knowledge_qa_variant_submitted",
    summary: `补问答「${row.questions[0]}」的${LANG_NAME[lang] ?? lang}版本：${live ? "意思一致，已生效" : "交组长审"}`,
    targetType: "knowledge_qa",
    targetId: row.id,
    data: { lang, live, diffs: cmp.diffs.length },
  });
  return { qa: await qaViewOf(u) };
}

/** API-KB-053：组长处理客服补的语言版本 */
export async function reviewQaVariant(ctx: MemberContext, id: string, lang: string, body: QaVariantReviewBody): Promise<KnowledgeQaResult> {
  if (!UUID.test(id)) throw notFound();
  const [row] = await db().select().from(q).where(and(eq(q.id, id), eq(q.merchantId, ctx.merchant.id))).limit(1);
  if (!row) throw notFound("问答不存在或已删除。");
  const v = row.answerVariants.find((x) => x.lang === lang);
  if (!v?.by && !v?.from) throw notFound("没有要处理的这个语言版本。");
  // 外语版只影响说这种语言的国家：管本国内容的人能处理自己国家的语言，不管问答是不是共用的
  const level = kbLevel(ctx);
  if (level === "suggest" || (level === "local" && !(await contributableLangs(ctx)).includes(lang as QuickReplyLang))) throw denyWrite(level);
  if (body.version !== undefined && body.version !== row.version) throw conflict("这条问答刚被别人改过，请刷新后再看。", { version: row.version }, "version_conflict");
  const status = v.status ?? "live";
  const bad = (verb: string) => conflict(`这个版本现在不能${verb}，请刷新后再看。`, { status }, "invalid_state");
  let variants: QaVariant[];
  if (body.action === "seen") {
    if (status !== "live") throw bad("标为看过");
    variants = row.answerVariants.map((x) => (x.lang === lang ? { ...x, seen: true } : x));
  } else if (body.action === "approve") {
    if (status !== "review") throw bad("通过");
    // 改过文字的，AI 之前比对出的差异与回译对不上新文字，一起清掉
    const edited = body.text !== undefined && body.text !== v.text ? { text: body.text, diffs: [], back: null } : {};
    variants = row.answerVariants.map((x) => (x.lang === lang ? { ...x, ...edited, status: "live" as const, seen: true, of: answerHash(row.answer) } : x));
  } else if (body.action === "return") {
    if (status !== "review" || !v.by) throw bad("退回");
    variants = row.answerVariants.map((x) => (x.lang === lang ? { ...x, status: "returned" as const, returnReason: body.reason ?? null } : x));
  } else {
    variants = row.answerVariants.filter((x) => x.lang !== lang);
  }
  const who = v.from === "ai" ? "AI " : v.from === "merge" ? "合并带来的" : `客服 ${v.byName ?? ""} `;
  const title = `${body.action === "approve" ? "通过" : body.action === "withdraw" ? "不用" : ""}${v.from === "merge" ? "" : " "}${who}${v.from === "merge" ? "" : "补的"}${LANG_LABEL[lang] ?? lang}版：「${row.questions[0]}」`;
  // 通过、不用进检查页的操作记录，能撤销
  const u = await db().transaction(async (tx) => {
    const saved = await saveVariants(row, variants, tx);
    if (body.action === "approve" || body.action === "withdraw")
      await recordOp(tx, ctx, { kind: `variant_${body.action}`, title, undo: { items: [{ kind: "qa", id: row.id, version: saved.version, status: saved.status, ref: true, before: { status: row.status, qa: { questions: row.questions, answer: row.answer, answerVariants: row.answerVariants, productIds: row.productIds, stage: row.stage, markets: row.markets, tags: row.tags } } }] } });
    return saved;
  });
  const verb = { seen: "看过", approve: "通过", return: "退回", withdraw: "撤回" }[body.action];
  await audit(ctx.actor, { module: "reception", action: `knowledge_qa_variant_${body.action}`, summary: `${verb}${who}${v.from === "merge" ? "" : "补的"}${LANG_NAME[lang] ?? lang}版本：「${row.questions[0]}」`, targetType: "knowledge_qa", targetId: row.id, data: { lang, by: v.by ?? null, from: v.from ?? null, reason: body.reason ?? null } });
  if ((body.action === "return" || body.action === "withdraw") && v.by && v.by !== ctx.membership.id)
    await notify({
      merchantId: ctx.merchant.id,
      membershipIds: [v.by],
      event: "knowledge_review",
      title: `你补的问答「${row.questions[0]}」${LANG_NAME[lang] ?? lang}版本被${verb}`,
      body: body.reason ?? undefined,
      link: `/knowledge?tab=qa&qa=${row.id}`,
      dedupeKey: `qa_variant:${row.id}:${lang}:${body.action}`,
    }).catch(() => undefined);
  return { qa: await qaViewOf(u) };
}

/** 客服补的、等组长处理的语言版本数（nav 待办与「语言版本」分组）；langs：只数本人能审的语言 */
export async function variantReviewCount(merchantId: string, langs?: string[]): Promise<number> {
  const [r] = await db()
    .select({ n: sql<number>`coalesce(sum((select count(*) from jsonb_array_elements(${q.answerVariants}) v where v->>'status' = 'review'${langs ? sql` and ${JSON.stringify(langs)}::jsonb ? (v->>'lang')` : sql``})), 0)::int` })
    .from(q)
    .where(and(eq(q.merchantId, merchantId), eq(q.status, "published")));
  return r?.n ?? 0;
}
