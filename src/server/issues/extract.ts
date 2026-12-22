// 看板「问题提取」：会话段里买家停止发言 30 分钟后，由 DeepSeek 写一句中文问题总结并归到商户的一个问题类别；
// 同一次调用里还抽出二级类别、客户诉求，以及买家之声用的功能口碑、买家要的功能、竞品（FLOW-VOC、REQ-OPS-002）。
// 买家之后又发言，再停 30 分钟会重新提取。与飞书卡片的 AI 总结一样不计入商户的出稿用量。
import { and, asc, eq, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { charCount } from "@/contracts/reception";
import {
  EMPTY_FACETS,
  ISSUE_APPEALS,
  ISSUE_APPEAL_CODES,
  ISSUE_EXTRACT_VERSION,
  ISSUE_OTHER,
  ISSUE_PAINS,
  ISSUE_RETURN_REASONS,
  ISSUE_SUMMARY_MAX,
  type CompetitorLean,
  type FeatureAttitude,
  type IssueAppeal,
  type IssueCategory,
  type IssueFacets,
  type IssueSubcategory,
  type NeedVerdict,
} from "@/contracts/issues";
import { VOC_FACET_LIMITS } from "@/contracts/voc-facets";
import { chat, parseJson, type AiUsage, type ChatMessage } from "@/server/ai/client";
import { db, schema } from "@/server/db/client";
import { transcript } from "@/server/feishu/content";
import { keywordTerms } from "@/server/knowledge/retrieve";
import { identifyProducts } from "@/server/products/dictionary";
import { productsPayload } from "@/server/products/profile";
import { getRecentCorrectionsForPrompt, type VocPromptCorrection } from "@/server/voc/corrections";
import { categoriesOf, otherCategoryId } from "./categories";
import { conditionOf, verbatim } from "./verbatim";
import { facetKey, featuresOf, recentCompetitors, recentNeeds, resolveCompetitors, resolveNeeds, subcategoriesOf, type FeatureRef } from "./catalog";

const G = schema.segment;
const M = schema.message;

/** 买家停止发言多久后提取 */
const ISSUE_QUIET_MS = 30 * 60_000;
/** 定时补扫每轮最多处理的段数、并发数，只看最近几天开始的段（更早的用补算脚本） */
const SWEEP_LIMIT = 50;
const SWEEP_CONCURRENCY = 4;
const SWEEP_DAYS = 8;
/** 给 AI 看的最近消息条数 */
const TRANSCRIPT_MESSAGES = 30;
/** 提示词里带的人工纠错示例、已有需求与竞品、问答参考的条数 */
const PROMPT_EXAMPLES = 8;
const PROMPT_NEEDS = 40;
const PROMPT_COMPETITORS = 40;
const PROMPT_QA = 3;
/** 问答参考：买家原话切出的关键词最多取几个，一条问答至少命中几个才算相关 */
const QA_TERMS = 16;
const QA_MIN_HITS = 2;
/** 模型输出上限：总结、类别之外还有功能、需求、竞品、痛点、出现条件与原话 */
const MAX_TOKENS = 1100;
const NAME_MAX = 40;
const QUOTE_MAX = 200;
/** 买家原词最多几个字：要的是短语，不是整句 */
const WORD_MAX = 40;

const squash = (s: string) => s.replace(/[\s（）()、，,]/g, "");

/** 模型输出 → 总结与类别：类别名先按原样、再忽略空白与括号标点匹配，匹配不上归「其他」；总结压成一行并截到上限 */
export function parseIssue(content: string, categories: IssueCategory[]): { summary: string | null; categoryId: string } {
  const j = parseJson(content);
  const name = typeof j.category === "string" ? j.category.trim() : "";
  const other = categories.find((c) => c.builtin);
  const hit = categories.find((c) => c.name === name) ?? (name ? categories.find((c) => squash(c.name) === squash(name)) : undefined);
  const raw = typeof j.summary === "string" ? j.summary.replace(/\s+/g, " ").trim() : "";
  const summary = raw ? (charCount(raw) > ISSUE_SUMMARY_MAX ? `${[...raw].slice(0, ISSUE_SUMMARY_MAX - 1).join("")}…` : raw) : null;
  return { summary, categoryId: (hit ?? other)!.id };
}

/** 一次提取要给 AI 的清单 */
export type PromptContext = {
  categories: IssueCategory[];
  subcategories: IssueSubcategory[];
  features: FeatureRef[];
  needs: Array<{ id: string; name: string }>;
  competitors: Array<{ id: string; name: string; aliases: string[] }>;
  examples: VocPromptCorrection[];
  /** 问答库里和买家原话相关的几条（问：… 答：…） */
  qa: string[];
  /** 买家在问的产品（最多 3 个）的档案，一个产品一行：参数、不能说的话与应该怎么说、卖点 */
  profiles: string[];
};

/** 模型输出里需求、竞品还只是名字，写库前再换成条目 id */
export type ParsedExtraction = {
  summary: string | null;
  categoryId: string;
  subcategoryId: string | null;
  appeal: IssueAppeal;
  features: IssueFacets["features"];
  needs: Array<{ name: string; verdict: NeedVerdict; quote: string | null; quoteZh: string | null }>;
  competitors: Array<{ name: string; aspects: string[]; lean: CompetitorLean; quote: string | null; quoteZh: string | null }>;
} & Required<Pick<IssueFacets, "pains" | "words" | "conditions" | "returnReason">>;

const str = (v: unknown, max: number) => {
  const t = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  return t ? [...t].slice(0, max).join("") : null;
};
const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);
const oneOf = <T extends string>(v: unknown, xs: readonly T[], fallback: T): T => (typeof v === "string" && (xs as readonly string[]).includes(v) ? (v as T) : fallback);

/**
 * 完整输出 → 写库的结果。二级只认所选一级下的；诉求不在清单里记 other；功能名按清单（忽略空白、标点、大小写）认，认不出记清单外；
 * 需求的 verdict 只有在 basis 是 agent（客服在会话里明确说了）、qa（问答库写了）或 profile（产品档案写了）时才算 cannot，否则一律 unknown（买家问有没有）；
 * 各项超过上限的截掉，同名的只留第一个。痛点、买家原词、出现条件、退换原因的原话必须在 buyerTexts（买家消息原文）里逐字找得到，找不到的整项丢掉
 */
export function parseExtraction(content: string, ctx: PromptContext, buyerTexts: string[] = []): ParsedExtraction {
  const base = parseIssue(content, ctx.categories);
  const j = parseJson(content);
  const subName = str(j.subcategory, NAME_MAX);
  const sub = subName ? ctx.subcategories.find((s) => s.categoryId === base.categoryId && facetKey(s.name) === facetKey(subName)) : undefined;
  const byKey = new Map(ctx.features.map((f) => [facetKey(f.name), f]));
  const seen = new Set<string>();
  const once = (k: string) => (k && !seen.has(k) ? (seen.add(k), true) : false);
  const features = list(j.features).flatMap((f) => {
    const name = str(f.name, NAME_MAX);
    if (!name) return [];
    const hit = byKey.get(facetKey(name));
    if (!once(`f:${hit?.id ?? facetKey(name)}`)) return [];
    return [{ id: hit?.id ?? null, name: hit?.name ?? name, attitude: oneOf<FeatureAttitude>(f.attitude, ["ask", "praise", "complain"], "ask") }];
  });
  const needs = list(j.needs).flatMap((n) => {
    const name = str(n.name, NAME_MAX);
    if (!name || !once(`n:${facetKey(name)}`)) return [];
    const basis = oneOf(n.basis, ["agent", "qa", "profile", "none"], "none");
    const verdict: NeedVerdict = n.verdict === "cannot" && basis !== "none" ? "cannot" : "unknown";
    return [{ name, verdict, quote: str(n.quote, QUOTE_MAX), quoteZh: str(n.quote_zh, QUOTE_MAX) }];
  });
  const competitors = list(j.competitors).flatMap((c) => {
    const name = str(c.name, NAME_MAX);
    if (!name || !once(`c:${facetKey(name)}`)) return [];
    const aspects = (Array.isArray(c.aspects) ? c.aspects : []).map((a) => str(a, 10)).filter((a): a is string => !!a).slice(0, 3);
    return [{ name, aspects, lean: oneOf<CompetitorLean>(c.lean, ["us", "them", "none"], "none"), quote: str(c.quote, QUOTE_MAX), quoteZh: str(c.quote_zh, QUOTE_MAX) }];
  });
  const said = (v: unknown, max = QUOTE_MAX) => (typeof v === "string" ? verbatim(v, buyerTexts, max) : null);
  const pains = list(j.pains).flatMap((p) => {
    const code = ISSUE_PAINS.find((x) => x.code === p.code)?.code;
    const quote = said(p.quote);
    return code && quote && once(`p:${code}`) ? [{ code, quote }] : [];
  });
  const words = list(j.words).flatMap((w) => {
    const text = said(w.text, WORD_MAX);
    return text && once(`w:${text.toLowerCase()}`) ? [{ text, zh: str(w.zh, QUOTE_MAX) }] : [];
  });
  const conditions = list(j.conditions).flatMap((c) => {
    const quote = said(c.quote);
    const hit = quote && conditionOf(c.kind, quote);
    return hit && once(`d:${hit.kind}:${hit.name}`) ? [{ ...hit, quote }] : [];
  });
  const why = j.return_reason && typeof j.return_reason === "object" ? (j.return_reason as Record<string, unknown>) : null;
  const reason = ISSUE_RETURN_REASONS.find((x) => x.code === why?.code)?.code;
  const reasonQuote = said(why?.quote);
  return {
    ...base,
    subcategoryId: sub?.id ?? null,
    appeal: oneOf<IssueAppeal>(j.appeal, ISSUE_APPEAL_CODES, "other"),
    features: features.slice(0, VOC_FACET_LIMITS.features),
    needs: needs.slice(0, VOC_FACET_LIMITS.needs),
    competitors: competitors.slice(0, VOC_FACET_LIMITS.competitors),
    pains: pains.slice(0, VOC_FACET_LIMITS.pains),
    words: words.slice(0, VOC_FACET_LIMITS.words),
    conditions: conditions.slice(0, VOC_FACET_LIMITS.conditions),
    returnReason: reason && reasonQuote ? { code: reason, quote: reasonQuote } : null,
  };
}

/** 系统提示词。每一节以固定的「标题：」开头，替身按它认清单（client.ts stubIssue） */
export function prompt(ctx: PromptContext): string {
  const subsOf = (c: IssueCategory) => ctx.subcategories.filter((s) => s.categoryId === c.id).map((s) => s.name);
  const featureCats = [...new Set(ctx.features.map((f) => f.category))];
  const lines = [
    "你是电商客服数据分析助手。阅读一段买家与店铺的对话，找出买家这次来咨询的主要问题，并按下面的清单打标。",
    '只输出 JSON：{"summary": "…", "category": "…", "subcategory": "…或 null", "appeal": "…", "features": [{"name": "…", "attitude": "ask|praise|complain"}], "needs": [{"name": "…", "verdict": "cannot|unknown", "basis": "agent|qa|profile|none", "quote": "…", "quote_zh": "…或 null"}], "competitors": [{"name": "…", "aspects": ["…"], "lean": "us|them|none", "quote": "…", "quote_zh": "…或 null"}], "pains": [{"code": "…", "quote": "…"}], "words": [{"text": "…", "zh": "…或 null"}], "conditions": [{"kind": "system|firmware|connection", "quote": "…"}], "return_reason": {"code": "…", "quote": "…"} 或 null}。',
    "summary：一句简体中文，不超过 40 个字，写买家想要什么或遇到了什么问题，例如「买家询问 Tiny 3 是否有现货」；不写买家姓名、订单号、电话、地址。",
    `category：从下面的类别里选一个最贴切的，原样照抄类别名；都不贴切时选「${ISSUE_OTHER}」。`,
    `类别：${ctx.categories.map((c) => c.name).join("、")}`,
    "subcategory：所选类别下面列了二级时，从中选一个原样照抄；没列二级或都不贴切时填 null。",
    ...ctx.categories.filter((c) => subsOf(c).length).map((c) => `二级：${c.name}：${subsOf(c).join("、")}`),
    "appeal：买家想要店铺做什么（和 category 分开判断），从下面选一个代码；都不是时填 other。",
    `诉求：${ISSUE_APPEALS.map((a) => `${a.code}=${a.name}`).join("、")}`,
    "features：买家提到的产品功能，最多 6 个，没提到就是空数组。name 优先照抄下面功能清单里的名字，清单里没有时写一个简短的中文功能名；attitude：ask 问有没有或怎么用，praise 夸，complain 抱怨。",
    ...featureCats.map((cat) => `功能清单：${cat}：${ctx.features.filter((f) => f.category === cat).map((f) => f.name).join("、")}`),
    "needs：买家想要、但不确定产品有没有的功能或用法（如「能不能竖屏直播」），最多 3 个，没有就是空数组。name 是一个简短的中文需求名；和下面已有需求是同一件事时原样照抄已有的名字。",
    "verdict 填 cannot 只限三种依据：客服或 AI 在对话里明确说做不到（basis 填 agent），下面的问答参考写了不支持（basis 填 qa），或下面的产品档案（参数、不能说的话）写明没有这个功能或做不到（basis 填 profile）；档案里没写到的不算做不到，其余拿不准的一律填 unknown，basis 填 none。",
    "quote：买家说这件事的原话（保留原文语言，去掉姓名、电话、订单号）；quote_zh：原话不是中文时的中文翻译，是中文时填 null。",
    "pains：买家说自己遇到了、或担心会遇到的麻烦，从下面选代码，最多 3 个；一段里说了几种就都记，没有贴切的代码就不记；只是问规格、问价格不算，没说就是空数组。",
    "compat 只用于电脑、手机或软件找不到、连不上设备；画面卡住、延迟用 lag；没画面、突然不工作、开不了机用 dead。",
    `痛点：${ISSUE_PAINS.map((p) => `${p.code}=${p.name}`).join("、")}`,
    "words：买家说自己拿它做什么、想要什么效果时用的短语（如「live seorang diri」「no cameraman」），最多 3 个，每个不超过 6 个词或 20 个字；zh 是中文翻译，原文是中文时填 null。抱怨和故障（归 pains）、问价、问物流、客套话不算，单独一个「直播」「录制」这样的泛词也不算，没有就是空数组。",
    "conditions：出问题时买家提到的电脑或手机系统（system）、带版本号的固件（firmware）、连接方式（connection），最多 4 个；quote 只抄那几个字，如「Windows 11」「firmware 2.2.0」「usb hub」。只是下单前问兼不兼容不算，没说就是空数组。",
    `return_reason：买家要退款或换货，并且自己说了为什么时填，code 从下面选；没要退换、没说原因或对不上时填 null；quote 必须是说原因的那句，只说要退、要换或催进度的话不算。退换原因：${ISSUE_RETURN_REASONS.map((r) => `${r.code}=${r.name}`).join("、")}`,
    "这四项的 quote、text 只能从买家消息的原文里逐字抄一段（保留原文语言，不抄译文、不改写、不拼接），抄不出来就不填这一项；买家没说的不猜。",
    ...(ctx.needs.length ? [`已有需求：${ctx.needs.map((n) => n.name).join("、")}`] : []),
    "competitors：买家明确说出名字、拿来和我们的产品比的竞品，最多 3 个，没说出竞品名就是空数组。name 写品牌加型号；和下面已有竞品是同一个时原样照抄。aspects 是比的方面（如画质、价格），每个不超过 6 个字；lean：买家觉得我们好填 us，觉得对方好填 them，没说倾向填 none。quote、quote_zh 同 needs。",
    ...(ctx.competitors.length ? [`已有竞品：${ctx.competitors.map((c) => c.name).join("、")}`] : []),
  ];
  if (ctx.qa.length || ctx.profiles.length) lines.push("判断产品能不能做到时，只认下面的问答参考、产品档案和对话里客服说的。");
  if (ctx.qa.length) lines.push("问答参考：", ...ctx.qa.map((x, i) => `${i + 1}. ${x}`));
  if (ctx.profiles.length) lines.push("产品档案：", ...ctx.profiles.map((x, i) => `${i + 1}. ${x}`));
  if (ctx.examples.length) {
    lines.push("人工改过的例子（之前 AI 归错、组长改对的，同类情况照改后的归）：");
    for (const e of ctx.examples) {
      const to = e.notBuyer ? "不是买家的问题，category 选「其他」" : `应归「${e.to ?? e.from ?? ISSUE_OTHER}${e.subcategory ? ` / ${e.subcategory}` : ""}」`;
      lines.push(`- 「${e.summary}」：AI 归了「${e.from ?? ISSUE_OTHER}」，${to}`);
    }
  }
  return lines.join("\n");
}

/** 问答库里和买家原话相关的几条已发布问答：按命中的关键词数排，至少命中 QA_MIN_HITS 个 */
async function qaReference(merchantId: string, buyerText: string): Promise<string[]> {
  const terms = keywordTerms(buyerText).slice(0, QA_TERMS);
  if (terms.length < QA_MIN_HITS) return [];
  const Q = schema.knowledgeQa;
  const doc = sql`(array_to_string(${Q.questions}, ' ') || ' ' || ${Q.answer})`;
  const score = sql<number>`(${sql.join(
    terms.map((t) => sql`(case when ${doc} ilike ${`%${t.replace(/[\\%_]/g, (x) => `\\${x}`)}%`} then 1 else 0 end)`),
    sql` + `,
  )})`;
  const rows = await db()
    .select({ questions: Q.questions, answer: Q.answer, score })
    .from(Q)
    .where(and(eq(Q.merchantId, merchantId), eq(Q.status, "published"), sql`${score} >= ${QA_MIN_HITS}`))
    .orderBy(sql`${score} desc`)
    .limit(PROMPT_QA);
  return rows.map((r) => `问：${r.questions.join(" / ")} 答：${r.answer.replace(/\s+/g, " ").slice(0, 300)}`);
}

/** 买家在问的产品的档案，一个产品一行；都没填档案时为空。产品按出稿同一套认法（商品卡 → 订单商品 → 买家文字） */
async function profileReference(merchantId: string, shopId: string, buyerExternalId: string, msgs: Array<typeof M.$inferSelect>): Promise<string[]> {
  const buyer = msgs.filter((m) => m.senderRole === "buyer");
  const ids = await identifyProducts({
    merchantId,
    shopId,
    buyerExternalId,
    productCardIds: buyer.filter((m) => m.type === "product_card").map((m) => String((m.payload as { productId?: unknown } | null)?.productId ?? "")),
    buyerTexts: buyer.filter((m) => m.type === "text" && m.text).slice(-5).map((m) => m.text!),
  });
  const { products = [] } = await productsPayload(merchantId, ids);
  return products.map((p) =>
    [
      p.name,
      p.params.length ? `参数：${p.params.map((x) => `${x.name} ${x.value}`).join("；")}` : "",
      p.dont_say.length ? `不能说的话：${p.dont_say.map((x) => `「${x.bad}」应说「${x.say_instead}」`).join("；")}` : "",
      p.points.length ? `卖点：${p.points.join("；")}` : "",
    ]
      .filter(Boolean)
      .join("。"),
  );
}

/** 一段要发给 AI 的内容；段里没有买家消息时为 no_buyer */
export async function buildExtraction(segmentId: string): Promise<
  | { kind: "missing" }
  | { kind: "no_buyer"; merchantId: string }
  | { kind: "ok"; merchantId: string; messages: ChatMessage[]; text: string; ctx: PromptContext; /** 买家文字消息的原文（不含译文），核对原话用 */ buyerTexts: string[] }
> {
  const [row] = await db()
    .select({ seg: G, shopId: schema.conversation.shopId, buyerExternalId: schema.conversation.buyerExternalId })
    .from(G)
    .innerJoin(schema.conversation, eq(schema.conversation.id, G.conversationId))
    .where(eq(G.id, segmentId))
    .limit(1);
  if (!row) return { kind: "missing" };
  const { seg, shopId, buyerExternalId } = row;
  const msgs = await db()
    .select()
    .from(M)
    .where(and(eq(M.conversationId, seg.conversationId), eq(M.segmentId, seg.id), inArray(M.senderRole, ["buyer", "agent", "platform_human", "ai"])))
    .orderBy(sql`${M.sentAt} desc`, sql`${M.createdAt} desc`)
    .limit(TRANSCRIPT_MESSAGES * 2);
  const recent = msgs.reverse();
  if (!recent.some((m) => m.senderRole === "buyer")) return { kind: "no_buyer", merchantId: seg.merchantId };
  const buyerText = recent
    .filter((m) => m.senderRole === "buyer")
    .map((m) => [m.text, m.translation].filter(Boolean).join(" "))
    .join("\n");
  const [categories, subcategories, features, needs, competitors, examples, qa, profiles, text] = await Promise.all([
    categoriesOf(seg.merchantId),
    subcategoriesOf(seg.merchantId),
    featuresOf(seg.merchantId),
    recentNeeds(seg.merchantId, PROMPT_NEEDS),
    recentCompetitors(seg.merchantId, PROMPT_COMPETITORS),
    getRecentCorrectionsForPrompt(seg.merchantId, PROMPT_EXAMPLES),
    qaReference(seg.merchantId, buyerText),
    profileReference(seg.merchantId, shopId, buyerExternalId, recent),
    transcript(shopId, recent.slice(-TRANSCRIPT_MESSAGES)),
  ]);
  const ctx: PromptContext = { categories, subcategories, features, needs, competitors, examples, qa, profiles };
  return {
    kind: "ok",
    merchantId: seg.merchantId,
    text,
    ctx,
    buyerTexts: recent.slice(-TRANSCRIPT_MESSAGES).flatMap((m) => (m.senderRole === "buyer" && m.type === "text" && m.text ? [m.text] : [])),
    messages: [
      { role: "system", content: prompt(ctx) },
      { role: "user", content: text },
    ],
  };
}

export type ExtractResult = "done" | "no_buyer" | "failed";

/** 提取一个会话段的问题；AI 超时、出错或输出不合规时不写库，留给下一轮。onCall 在每次调模型后收到发出的内容与接口返回的用量（没返回时为 null） */
export async function extractIssue(segmentId: string, now = new Date(), onCall?: (messages: ChatMessage[], usage: AiUsage | null) => void): Promise<ExtractResult> {
  const built = await buildExtraction(segmentId);
  if (built.kind === "missing") return "failed";
  if (built.kind === "no_buyer") {
    await db()
      .update(G)
      .set({ issueSummary: null, issueCategoryId: await otherCategoryId(built.merchantId), issueSubcategoryId: null, issueAppeal: null, issueFacets: EMPTY_FACETS, issueExtractedAt: now, issueExtractVersion: ISSUE_EXTRACT_VERSION })
      .where(eq(G.id, segmentId));
    return "no_buyer";
  }
  let usage: AiUsage | null = null;
  try {
    const res = await chat("issue", built.messages, { json: true, maxTokens: MAX_TOKENS, stubHint: built.text });
    usage = res.usage ?? null;
    const p = parseExtraction(res.content, built.ctx, built.buyerTexts);
    const [needIds, competitorIds] = await Promise.all([resolveNeeds(built.merchantId, p.needs.map((n) => n.name), now), resolveCompetitors(built.merchantId, p.competitors.map((c) => c.name), now)]);
    const facets: IssueFacets = {
      features: p.features,
      needs: p.needs.flatMap((n) => (needIds.has(n.name) ? [{ id: needIds.get(n.name)!, verdict: n.verdict, quote: n.quote, quoteZh: n.quoteZh }] : [])),
      competitors: p.competitors.flatMap((c) => (competitorIds.has(c.name) ? [{ id: competitorIds.get(c.name)!, aspects: c.aspects, lean: c.lean, quote: c.quote, quoteZh: c.quoteZh }] : [])),
      pains: p.pains,
      words: p.words,
      conditions: p.conditions,
      returnReason: p.returnReason,
    };
    await db()
      .update(G)
      .set({ issueSummary: p.summary, issueCategoryId: p.categoryId, issueSubcategoryId: p.subcategoryId, issueAppeal: p.appeal, issueFacets: facets, issueExtractedAt: now, issueExtractVersion: ISSUE_EXTRACT_VERSION })
      .where(eq(G.id, segmentId));
    return "done";
  } catch (err) {
    console.warn(JSON.stringify({ t: new Date().toISOString(), level: "warn", msg: "issue extract failed", segmentId, err: err instanceof Error ? err.message : String(err) }));
    return "failed";
  } finally {
    onCall?.(built.messages, usage);
  }
}

/** 段内最后一条买家消息的时刻 */
export const lastBuyerAt = sql<Date>`(select max(m.sent_at) from message m where m.conversation_id = ${G.conversationId} and m.segment_id = ${G.id} and m.sender_role = 'buyer')`;

/** 定时补扫：最近几天开始、买家已停 30 分钟、还没提取或提取后买家又发过言的段（回补段、达人会话不提取） */
export async function sweepIssues(now = new Date()) {
  const rows = await db()
    .select({ id: G.id })
    .from(G)
    .innerJoin(schema.conversation, eq(schema.conversation.id, G.conversationId))
    .where(
      and(
        eq(schema.conversation.buyerKind, "buyer"),
        eq(G.backfilled, false),
        gte(G.startedAt, new Date(now.getTime() - SWEEP_DAYS * 86_400_000)),
        sql`${lastBuyerAt} <= ${new Date(now.getTime() - ISSUE_QUIET_MS)}`,
        or(isNull(G.issueExtractedAt), sql`${G.issueExtractedAt} < ${lastBuyerAt}`),
      ),
    )
    .orderBy(asc(G.startedAt))
    .limit(SWEEP_LIMIT);
  const tally = { done: 0, no_buyer: 0, failed: 0 } as Record<ExtractResult, number>;
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(SWEEP_CONCURRENCY, rows.length) }, async () => {
      while (next < rows.length) tally[await extractIssue(rows[next++].id, now)] += 1;
    }),
  );
  return { picked: rows.length, ...tally };
}

/**
 * 补算历史：[from, to) 内开始、有买家消息的段；默认只算还没提取的，force 时全部重算。
 * 按 perSecond 限速逐段调用，每 200 段一批按开始时间推进。
 */
export async function backfillIssues(opts: { from: Date; to: Date; merchantId?: string; force?: boolean; perSecond: number; log?: (line: string) => void }) {
  const gap = 1000 / Math.max(0.1, opts.perSecond);
  const tally = { total: 0, done: 0, no_buyer: 0, failed: 0 };
  let after: { startedAt: Date; id: string } | null = null;
  for (;;) {
    const rows: Array<{ id: string; startedAt: Date }> = await db()
      .select({ id: G.id, startedAt: G.startedAt })
      .from(G)
      .innerJoin(schema.conversation, eq(schema.conversation.id, G.conversationId))
      .where(
        and(
          eq(schema.conversation.buyerKind, "buyer"),
          eq(G.backfilled, false),
          gte(G.startedAt, opts.from),
          lt(G.startedAt, opts.to),
          sql`${lastBuyerAt} is not null`,
          opts.merchantId ? eq(G.merchantId, opts.merchantId) : undefined,
          opts.force ? undefined : isNull(G.issueExtractedAt),
          after ? sql`(${G.startedAt}, ${G.id}) > (${after.startedAt}, ${after.id})` : undefined,
        ),
      )
      .orderBy(asc(G.startedAt), asc(G.id))
      .limit(200);
    if (rows.length === 0) break;
    for (const r of rows) {
      const t0 = Date.now();
      const res = await extractIssue(r.id);
      tally.total += 1;
      tally[res] += 1;
      if (tally.total % 50 === 0) opts.log?.(`已处理 ${tally.total} 段：成功 ${tally.done}，无买家消息 ${tally.no_buyer}，失败 ${tally.failed}`);
      const wait = gap - (Date.now() - t0);
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    }
    after = rows[rows.length - 1];
  }
  return tally;
}
