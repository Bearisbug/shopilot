// draft.generate（DESIGN §11.2 create / create_shadow，§12.2、§12.3、§12.8）：等买家停手 → 转人工判定 → 额度 → 检索知识库与经验卡 → 出稿 → assist 存草稿 / auto 直接发 / shadow 存影子。
// 店铺开了「AI 读图片和卡片」时（REQ-AI-004），买家最后一条是商品卡、订单卡、图片先等 NON_TEXT_QUIET_MS，等完仍没有文字就把卡片转成文字、图片交给模型出稿。
// 用到经验卡时（REQ-KB-012）草稿记下卡与第几步，本段下一份草稿从这一步接着走；卡上的分支可转人工（原因 card）或建工单（自动模式由 AI 建「内部确认」工单后转人工）。
import { randomUUID } from "node:crypto";
import { and, desc, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { audit, systemActor } from "@/server/core/audit";
import { notify, shopMembers } from "@/server/core/notify";
import { currentPeriod } from "@/server/billing/periods";
import { reserveDraft } from "@/server/billing/usage";
import { faqRecordOf, waitForBundles } from "@/server/conversations/bundle";
import { hitKeyword, receptionContext } from "@/server/conversations/hours";
import { DRAFT_QUIET_MS, enqueueDraft, hasShadowDraft, systemEvent, type ConversationRow } from "@/server/conversations/ingest";
import { sendOutbound } from "@/server/conversations/send";
import { db, schema } from "@/server/db/client";
import { enqueue } from "@/server/jobs/boss";
import { inTzText } from "@/server/settings/data";
import { queueFeishuCard } from "@/server/feishu/deliver";
import { cardsPayload, cardUsed, type CardOutcome } from "@/server/knowledge/card-retrieve";
import { citationsFrom, knowledgePayload, retrievalSnapshot, retrieveForDraft, type RetrievalOutcome } from "@/server/knowledge/retrieve";
import { createTicket } from "@/server/tickets/engine";
import { identifyProducts } from "@/server/products/dictionary";
import { productsPayload } from "@/server/products/profile";
import { CARD_ACTIONS, type CardAction, type CardStep } from "@/contracts/cards";
import { NON_TEXT_QUIET_MS } from "@/contracts/reception";
import { MARKET_TIMEZONE } from "@/contracts/shops";
import { faqItemText } from "@/lib/faq-record";
import { AiError, chat, modelSeesImages, parseJson, STUB_MODEL, type ChatMessage } from "./client";
import { foreignText, replyLang, replyLanguageName, type ReplyLang } from "./language";
import { buyerImage, cardText, DRAFT_IMAGES_MAX, IMAGE_ONLY_TEXT, messageBeforeSticker, READABLE_TYPES, shopReadsNonText } from "./non-text";
import { composePrompt, DEFAULT_PROMPTS, NON_TEXT_RULES, REWRITE_REPLY_PROMPT, STRAY_CARD_HANDOFF, UNKNOWN_STAGE_PROMPT, type PromptStage } from "./prompts";

const MODEL_REASONS = new Set(["human_request", "policy", "keyword", "low_confidence", "card"]);

export type HandoffReason = "keyword" | "low_confidence" | "non_text" | "model_error" | "timeout" | "send_failed" | "human_request" | "policy" | "quota" | "manual" | "card";

export async function generateDraft(data: Record<string, unknown>): Promise<void> {
  const conversationId = String(data.conversationId ?? "");
  const mode = String(data.mode ?? "assist") as "shadow" | "assist" | "auto";
  const [conv] = await db().select().from(schema.conversation).where(eq(schema.conversation.id, conversationId)).limit(1);
  if (!conv || conv.buyerKind !== "buyer") return;
  if (mode === "shadow" ? conv.handlingState !== "awaiting_human" : conv.handlingState !== "bot") return;
  const [shop] = await db().select().from(schema.shop).where(eq(schema.shop.id, conv.shopId)).limit(1);
  const [latest] = await db()
    .select()
    .from(schema.message)
    .where(and(eq(schema.message.conversationId, conv.id), eq(schema.message.senderRole, "buyer")))
    .orderBy(desc(schema.message.sentAt), desc(schema.message.createdAt))
    .limit(1);
  if (!shop || !latest) return;
  // 店铺开了「AI 读图片和卡片」：影子模式不受它影响
  const reads = mode !== "shadow" && (await shopReadsNonText(shop.id));
  // 表情不出稿也不转人工：它之前还有没回的消息就按那条出稿，没有就等买家下一句
  const trigger = reads && latest.type === "sticker" ? await messageBeforeSticker(conv) : latest;
  if (!trigger) return;
  // 防抖：最近一条买家消息到达不满 6 秒就延到满 6 秒再看；同会话排队中的任务只有一个，期间的新消息都并进来，按最后一条出稿。
  // 要读的非文字消息（没配文字）等满 NON_TEXT_QUIET_MS；等待期间每 6 秒回来看一次，买家补了文字就按文字的 6 秒出稿，期间不发任何消息
  const quiet = reads && READABLE_TYPES.has(trigger.type) && !trigger.text?.trim() ? NON_TEXT_QUIET_MS : DRAFT_QUIET_MS;
  const wait = quiet - (Date.now() - latest.createdAt.getTime());
  if (wait > 0) {
    await enqueueDraft(conv.id, mode, Math.min(wait, DRAFT_QUIET_MS));
    return;
  }
  // 影子模式：买家停手时最后一条不是文字（只发了图片、商品卡等）就不出影子回复；每段只出一份影子回复
  if (mode === "shadow" && (trigger.type !== "text" || (await hasShadowDraft(db(), conv.currentSegmentId)))) return;
  // 同一条买家消息只出一次稿
  const [dup] = await db()
    .select({ id: schema.draft.id })
    .from(schema.draft)
    .where(and(eq(schema.draft.conversationId, conv.id), eq(schema.draft.triggerMessageId, trigger.id), inArray(schema.draft.status, ["generated", "shadow", "sent", "edited_sent", "failed"])))
    .limit(1);
  if (dup) return;

  const rc = await receptionContext(conv.merchantId);
  // 给模型的时间一律换成店铺站点当地时间（模型会照抄时间回复买家）；站点不在表里用商户时区
  const tz = MARKET_TIMEZONE[shop.market ?? ""] ?? rc.timezone;
  // 触发消息是卡片时的文字说明、是图片时的 data URL
  let triggerCard: string | null = null;
  let triggerImage: string | null = null;
  if (mode !== "shadow") {
    // 非文本按 non_text 转人工（REQ-AI-004、§12.3）；店铺开了「AI 读图片和卡片」时商品卡、订单卡、图片除外
    if (trigger.type !== "text" && !(reads && READABLE_TYPES.has(trigger.type))) return handoff(conv, "non_text", mode);
    const kw = hitKeyword(trigger.text, rc.keywords);
    if (kw) return handoff(conv, "keyword", mode, undefined, { keyword: kw });
    // 卡片上的商品或订单查不到、图片取不回来、当前模型不收图片：照旧转人工
    if (trigger.type === "image") {
      triggerImage = modelSeesImages() ? await buyerImage(trigger) : null;
      if (!triggerImage) return handoff(conv, "non_text", mode);
    } else if (trigger.type !== "text") {
      triggerCard = await cardText(shop, trigger, tz);
      if (!triggerCard) return handoff(conv, "non_text", mode);
    }
  }
  // 买家这次说了什么：文字原话；只发卡片时是卡片说明，只发图片时是固定说明
  const said = trigger.text?.trim() ? trigger.text : (triggerCard ?? (triggerImage ? IMAGE_ONLY_TEXT : (trigger.text ?? `[${trigger.type}]`)));

  const reservation = await reserveDraft(conv.merchantId);
  if (!reservation.allowed) {
    if (mode !== "shadow") await handoff(conv, "quota", mode);
    return;
  }

  const [seg] = conv.currentSegmentId ? await db().select().from(schema.segment).where(eq(schema.segment.id, conv.currentSegmentId)).limit(1) : [];
  const [merchant] = await db().select({ name: schema.merchant.name }).from(schema.merchant).where(eq(schema.merchant.id, conv.merchantId)).limit(1);
  const stage = (seg?.stage ?? "unknown") as PromptStage | "unknown";
  let body = UNKNOWN_STAGE_PROMPT;
  if (stage !== "unknown") {
    const [tpl] = await db()
      .select({ text: schema.promptTemplate.text })
      .from(schema.promptTemplate)
      .where(and(eq(schema.promptTemplate.merchantId, conv.merchantId), eq(schema.promptTemplate.stage, stage)))
      .limit(1);
    body = tpl?.text.trim() ? tpl.text : DEFAULT_PROMPTS[stage];
  }
  // 买家先和 Shopee 商店 AI 助手聊过再转人工时，常见问题记录刚收到还在拉取：稍等，让模型看得到买家原话
  await waitForBundles(conv.id);
  const history = await db()
    .select()
    .from(schema.message)
    .where(eq(schema.message.conversationId, conv.id))
    .orderBy(desc(schema.message.sentAt))
    .limit(20);
  const local = (d: Date | string) => inTzText(new Date(d), tz, "yyyy-MM-dd HH:mm");
  const facts = await orderFacts(conv, local);
  // 上一条我方回复之后买家发的消息（新的在前）：其中的商品卡、订单卡补成文字说明，图片一起交给模型看。
  // 平台机器人不算我方回复：TikTok 买家发图或卡片后，机器人会先回一句「已收到图片」
  const lastOut = history.findIndex((m) => m.direction === "out" && m.senderRole !== "platform_bot");
  const pending = reads ? (lastOut < 0 ? history : history.slice(0, lastOut)).filter((m) => m.senderRole === "buyer" && m.id !== trigger.id) : [];
  const notes = new Map<string, string>(triggerCard ? [[trigger.id, triggerCard]] : []);
  for (const m of pending.filter((x) => x.type === "product_card" || x.type === "order_card").slice(0, 3)) {
    const note = await cardText(shop, m, tz);
    if (note) notes.set(m.id, note);
  }
  const earlier = reads && modelSeesImages() ? pending.filter((m) => m.type === "image").slice(0, DRAFT_IMAGES_MAX - (triggerImage ? 1 : 0)).reverse() : [];
  const images = [...(await Promise.all(earlier.map(buyerImage))), triggerImage].filter((x): x is string => !!x);
  const conversation = history
    .reverse()
    .flatMap((m) => {
      // 常见问题记录展开成买家与 Shopee 商店 AI 助手的逐条对话；成员早于记录本身，下面按时间重排
      const faq = faqRecordOf(m);
      if (faq?.status === "ok" && faq.items?.length)
        return faq.items.map((x) => ({ t: new Date(x.sentAt), from: x.role === "buyer" ? "buyer" : "shopee_ai_assistant", type: x.kind === "product_rcmd" ? "product_recommendation" : x.kind, text: x.kind === "text" || x.kind === "image" ? (x.text ?? "") : faqItemText(x), card: undefined }));
      if (faq) return [{ t: m.sentAt, from: "system", type: "other", text: "买家转人工前和 Shopee 商店 AI 助手聊过，记录内容没有取到", card: undefined }];
      return [{ t: m.sentAt, from: m.senderRole === "buyer" ? "buyer" : m.senderRole === "system" ? "system" : "seller", type: m.type as string, text: m.text?.trim() ? m.text : (notes.get(m.id) ?? m.text ?? ""), card: m.type.endsWith("_card") ? m.payload : undefined }];
    })
    .sort((a, b) => a.t.getTime() - b.t.getTime())
    .map(({ t, ...e }) => ({ ...e, at: local(t) }));
  // 识别买家在问的产品（商品卡 → 订单商品 → 文字里的编码或名称），只用于问答检索的产品过滤
  const productIds = await identifyProducts({
    merchantId: conv.merchantId,
    shopId: conv.shopId,
    buyerExternalId: conv.buyerExternalId,
    productCardIds: history.filter((m) => m.senderRole === "buyer" && m.type === "product_card").map((m) => String((m.payload as { productId?: unknown } | null)?.productId ?? "")),
    buyerTexts: history.filter((m) => m.senderRole === "buyer" && m.type === "text" && m.text).slice(-5).map((m) => m.text!),
  });
  // 有对该店站点可用的资料或已发布问答时，用最近 10 条消息与订单事实改写问题，再检索（§12.8）；检索失败只降级、不转人工（RULE-KB-002）
  // 本段正在用的经验卡：从它记下的那一步接着走
  const active = await activeCard(conv.currentSegmentId);
  const retrieval = await retrieveForDraft({ merchantId: conv.merchantId, market: shop.market, original: triggerImage ? (trigger.text ?? "") : said, conversation: conversation.slice(-10), orderFacts: facts, stage, productIds, active });
  // 回复语言按买家最近的文字消息判定，不受品牌语气、提示词与资料的语言影响（§12.8）；问答有这个语言的版本就用它
  const buyerTexts = conversation.filter((m) => m.from === "buyer" && m.type === "text" && m.text).map((m) => m.text).reverse();
  const replyCode = replyLang(buyerTexts, shop.market);
  const lang = replyLanguageName(replyCode);
  const knowledge = knowledgePayload(retrieval, replyCode);
  const cards = await cardsPayload(retrieval?.cards ?? null, conv.merchantId);
  const products = await productsPayload(conv.merchantId, productIds);
  const system = composePrompt(body, { merchantName: merchant?.name ?? "", shopName: shop.name, platform: shop.platform === "shopee" ? "Shopee" : "TikTok Shop", market: shop.market, replyLanguage: lang }, notes.size || images.length ? NON_TEXT_RULES : undefined);
  const userPayload = {
    reply_language: lang,
    sent_by: mode === "auto" ? "ai" : "staff",
    brand_voice: rc.brandVoice ?? "",
    timezone: tz,
    order_facts: facts,
    conversation,
    latest_buyer_message: said,
    ...(knowledge ? { knowledge } : {}),
    ...cards,
    ...products,
  };
  const messages: ChatMessage[] = [
    { role: "system", content: system },
    { role: "user", content: JSON.stringify(userPayload) },
  ];

  let parsed: ModelOutput;
  let model = "";
  let latencyMs = 0;
  let mixed = false;
  try {
    const res = await chatReply("draft", messages, { json: true, stubHint: said, ...(images.length ? { images } : {}) }, retrieval?.cards ?? null);
    model = res.model;
    latencyMs = res.latencyMs;
    parsed = res.parsed;
    // 替身的回复是固定中文，不查
    if (res.model !== STUB_MODEL) ({ reply: parsed.reply, mixed } = await singleLanguage(parsed.reply, replyCode, facts.flatMap((o) => o.items)));
  } catch (e) {
    await releaseDraft(conv.merchantId);
    const reason: HandoffReason = e instanceof AiError && e.kind === "timeout" ? "timeout" : "model_error";
    logRetrieval(conv, retrieval, null);
    if (mode !== "shadow") await handoff(conv, reason, mode);
    return;
  }
  logRetrieval(conv, retrieval, parsed.insufficient);
  const citations = citationsFrom(retrieval, parsed.usedSources);
  const used = cardUsed(retrieval?.cards ?? null, parsed.card);
  // 出稿里不会有拟发布的卡（"proposal"）；保险起见只认真实的卡 ID
  const card = used && UUID.test(used.cardId) ? used : null;
  const knowledgeFields = {
    insufficient: parsed.insufficient,
    retrieval: retrieval ? retrievalSnapshot(retrieval) : null,
    citations: citations.length ? citations : null,
    cardId: card?.cardId ?? null,
    card: card ? { version: card.version, title: card.title, step: card.step, action: card.action, reason: card.reason, ticketSummary: card.ticketSummary } : null,
  };
  // §20 card_used：草稿事件带用到的卡、第几步与动作
  const cardEvt = card ? { card_id: card.cardId, card_step: card.step, card_action: card.action } : {};
  const evt = { mode, confidence: parsed.confidence, latency_ms: latencyMs, stage, ...retrievalEvent(retrieval, parsed.insufficient), sources_used: citations.length, ...cardEvt };

  if (mode === "shadow") {
    const [d] = await db()
      .insert(schema.draft)
      .values({ merchantId: conv.merchantId, conversationId: conv.id, segmentId: conv.currentSegmentId, triggerMessageId: trigger.id, mode, text: parsed.reply || "（空回复）", confidence: parsed.confidence, handoff: parsed.handoff, reason: parsed.reason, status: "shadow", model, latencyMs, ...knowledgeFields })
      .returning();
    await audit(systemActor(conv.merchantId), { module: "workbench", action: "draft_generated", summary: `影子回复 ${conv.buyerName}`, targetType: "draft", targetId: d.id, data: evt });
    // 不是商户语言时由 draft.translate 补一份译文（REQ-AI-007）；翻译失败不影响影子回复
    await enqueue("draft.translate", { draftId: d.id });
    return;
  }

  // 会话在出稿期间可能已被认领或结束
  const [now] = await db().select().from(schema.conversation).where(eq(schema.conversation.id, conv.id)).limit(1);
  if (!now || now.handlingState !== "bot") {
    await releaseDraft(conv.merchantId);
    return;
  }

  // 卡上的分支要求转人工时，模型给的回复作安抚句
  const verdict: HandoffReason | null = card?.action === "handoff" ? "card" : (handoffVerdict(parsed, rc.confidenceThreshold) ?? (mixed ? "model_error" : null));
  if (verdict) {
    await releaseDraft(conv.merchantId);
    return handoff(now, verdict, mode, (parsed.handoff || verdict === "card") && parsed.reply && !mixed ? parsed.reply : undefined, { ...retrievalEvent(retrieval, parsed.insufficient), ...cardEvt, ...(mixed ? { mixed_language: true } : {}) });
  }

  const [draft] = await db()
    .insert(schema.draft)
    .values({ merchantId: conv.merchantId, conversationId: conv.id, segmentId: conv.currentSegmentId, triggerMessageId: trigger.id, mode, text: parsed.reply, confidence: parsed.confidence, handoff: false, reason: parsed.reason, status: "generated", model, latencyMs, ...knowledgeFields })
    .returning();
  await audit(systemActor(conv.merchantId), { module: "workbench", action: "draft_generated", summary: `草稿 ${conv.buyerName}`, targetType: "draft", targetId: draft.id, data: evt });
  if (mode !== "auto") return;

  // auto：立即发送（11.2 send；11.1 ai_reply）
  const out = await sendOutbound({ conversation: now, senderRole: "ai", sentBy: null, clientRequestId: `draft:${draft.id}`, type: "text", text: parsed.reply });
  if (out.error) {
    await db().update(schema.draft).set({ status: "failed", disposedAt: new Date(), sentMessageId: out.message.id }).where(eq(schema.draft.id, draft.id));
    return handoff(now, "send_failed", "assist");
  }
  await db().update(schema.draft).set({ status: "sent", sentMessageId: out.message.id, disposedAt: new Date() }).where(eq(schema.draft.id, draft.id));
  await audit(systemActor(conv.merchantId), { module: "workbench", action: "draft_disposed", summary: `AI 自动回复 ${conv.buyerName}`, targetType: "draft", targetId: draft.id, data: { disposition: "sent", mode } });
  // 卡上的分支要求建工单：回复已发出，再建「内部确认」工单并转人工；建单失败也要转人工（回复里已告诉买家会有同事跟进）
  if (card?.action === "ticket") {
    const ticket = {
      merchantId: conv.merchantId,
      type: "internal" as const,
      origin: "rule" as const,
      ignoreAutoCreate: true,
      dedupeKey: `card:${conv.currentSegmentId ?? conv.id}:${card.cardId}`,
      shopId: conv.shopId,
      platform: conv.platform,
      conversationId: conv.id,
      buyerName: conv.buyerName,
      description: card.ticketSummary ? `${card.title}：${card.ticketSummary}` : card.title,
    };
    try {
      await db().transaction((tx) => createTicket(tx, ticket));
    } catch (err) {
      console.error(JSON.stringify({ t: new Date().toISOString(), level: "error", job: "draft.generate", conversationId: conv.id, msg: "card ticket failed", err: err instanceof Error ? err.message : String(err) }));
    }
    // 按 assist 转人工以免再发一句安抚；审计里的模式仍记 auto
    await handoff(now, "card", "assist", undefined, { ...cardEvt, mode: "auto" });
  }
}

/** 回复夹了别的语言就让模型重写一次（§12.8「回复语言」）；重写出错或仍然夹杂时 mixed 为 true，由调用方转人工 */
async function singleLanguage(reply: string, lang: ReplyLang, quoted: string[]): Promise<{ reply: string; mixed: boolean }> {
  const foreign = foreignText(reply, lang, quoted);
  if (!foreign.length) return { reply, mixed: false };
  try {
    const res = await chat(
      "translate",
      [
        { role: "system", content: REWRITE_REPLY_PROMPT },
        { role: "user", content: JSON.stringify({ reply_language: replyLanguageName(lang), foreign, reply }) },
      ],
      { json: true },
    );
    const fixed = String(parseJson(res.content).reply ?? "").trim();
    if (fixed && !foreignText(fixed, lang, quoted).length) return { reply: fixed, mixed: false };
  } catch (e) {
    if (!(e instanceof AiError)) throw e;
  }
  return { reply, mixed: true };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 本段最近一份用了经验卡的草稿，动作是「继续处理」时返回它的卡与步骤；卡下架或删除由检索时过滤 */
async function activeCard(segmentId: string | null): Promise<{ cardId: string; step: number } | null> {
  if (!segmentId) return null;
  const [d] = await db()
    .select({ cardId: schema.draft.cardId, card: schema.draft.card })
    .from(schema.draft)
    .where(and(eq(schema.draft.segmentId, segmentId), isNotNull(schema.draft.cardId)))
    .orderBy(desc(schema.draft.createdAt))
    .limit(1);
  return d?.cardId && d.card?.action === "continue" ? { cardId: d.cardId, step: d.card.step } : null;
}

/**
 * 11.1 handoff：bot → awaiting_human，记原因，审计 EVT:handoff，通知负责该店的启用成员，推飞书待认领卡；auto 模式先发安抚句。
 * mode = shadow 时会话已在待认领，不再处理。
 */
export async function handoff(conv: ConversationRow, reason: HandoffReason, mode: "shadow" | "assist" | "auto", soothing?: string, data: Record<string, unknown> = {}): Promise<void> {
  const [updated] = await db()
    .update(schema.conversation)
    .set({ handlingState: "awaiting_human", handoffReason: reason, version: sql`${schema.conversation.version} + 1`, updatedAt: new Date() })
    .where(and(eq(schema.conversation.id, conv.id), eq(schema.conversation.handlingState, "bot")))
    .returning();
  if (!updated) return;
  if (conv.currentSegmentId) await db().update(schema.segment).set({ handedOff: true, handedOffAt: new Date() }).where(eq(schema.segment.id, conv.currentSegmentId));
  if (mode === "auto" && reason !== "send_failed") {
    const text = soothing ?? fixedSoothing(await lastBuyerText(conv.id));
    await sendOutbound({ conversation: updated, senderRole: "ai", sentBy: null, clientRequestId: `soothe:${randomUUID()}`, type: "text", text, payload: { soothing: true } });
  }
  await systemEvent(db(), updated, `转人工：${HANDOFF_LABEL[reason]}`, { handoff: reason });
  await audit(systemActor(conv.merchantId), { module: "workbench", action: "handoff", summary: `${conv.buyerName} 转人工（${HANDOFF_LABEL[reason]}）`, targetType: "conversation", targetId: conv.id, data: { reason, mode, ...data } });
  await notify({
    merchantId: conv.merchantId,
    membershipIds: await shopMembers(conv.merchantId, conv.shopId),
    event: "handoff",
    title: `${conv.buyerName} 需要人工接待`,
    body: `原因：${HANDOFF_LABEL[reason]}`,
    link: `/wb/${conv.id}`,
    dedupeKey: `handoff:${conv.id}`,
  });
  await queueFeishuCard(conv.id, "unclaimed");
}

export const HANDOFF_LABEL: Record<string, string> = {
  keyword: "命中转人工关键词",
  low_confidence: "置信度低于阈值",
  non_text: "非文本消息",
  model_error: "模型出错",
  timeout: "模型超时",
  send_failed: "发送失败",
  human_request: "买家要求人工",
  policy: "超出 AI 可处理范围",
  quota: "用量上限",
  manual: "人工转交",
  shop_off: "店铺未开 AI",
  shadow: "影子模式",
  platform_human: "平台侧已有人处理",
  card: "经验卡要求转人工",
};

async function lastBuyerText(conversationId: string): Promise<string> {
  const [m] = await db()
    .select({ text: schema.message.text })
    .from(schema.message)
    .where(and(eq(schema.message.conversationId, conversationId), eq(schema.message.senderRole, "buyer")))
    .orderBy(desc(schema.message.sentAt))
    .limit(1);
  return m?.text ?? "";
}

/** 固定安抚句：按买家文字的书写系统选语言，其余用英文 */
export function fixedSoothing(buyerText: string): string {
  if (/[฀-๿]/.test(buyerText)) return "ขอบคุณสำหรับข้อความค่ะ เจ้าหน้าที่จะติดต่อกลับโดยเร็วที่สุด";
  if (/[一-鿿]/.test(buyerText)) return "感谢您的留言，客服同事会尽快为您处理。";
  if (/[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i.test(buyerText)) return "Cảm ơn bạn đã nhắn tin, nhân viên sẽ phản hồi bạn sớm nhất.";
  return "Thanks for your message! A team member will get back to you shortly.";
}

/** 买家近 180 天在本店的订单与售后（只读镜像），作为 order_facts */
async function orderFacts(conv: ConversationRow, local: (d: Date | string) => string) {
  const orders = await db()
    .select()
    .from(schema.order)
    .where(and(eq(schema.order.shopId, conv.shopId), eq(schema.order.buyerExternalId, conv.buyerExternalId), gte(schema.order.platformCreatedAt, new Date(Date.now() - 180 * 86400_000))))
    .orderBy(desc(schema.order.platformCreatedAt))
    .limit(10);
  if (orders.length === 0) return [];
  const sales = await db()
    .select()
    .from(schema.afterSale)
    .where(and(eq(schema.afterSale.shopId, conv.shopId), inArray(schema.afterSale.externalOrderId, orders.map((o) => o.externalOrderId))));
  return orders.map((o) => ({
    order_id: o.externalOrderId,
    status: o.platformStatus,
    created_at: local(o.platformCreatedAt),
    total: `${o.totalAmount} ${o.currency}`,
    items: o.items.map((i) => `${i.name}${i.sku ? ` (${i.sku})` : ""} × ${i.qty}`),
    ship_by: o.shipByAt ? local(o.shipByAt) : null,
    tracking: o.tracking ? { number: o.tracking.trackingNo ?? null, carrier: o.tracking.carrier ?? null, latest: o.tracking.events[0] ? { at: local(o.tracking.events[0].at), text: o.tracking.events[0].text } : null } : null,
    after_sales: sales.filter((s) => s.externalOrderId === o.externalOrderId).map((s) => ({ kind: s.kind, id: s.externalId, status: s.platformStatus, reason: s.reason })),
  }));
}

/** 没有生成草稿时退回预占的 1 次用量（每份草稿计 1 次） */
async function releaseDraft(merchantId: string) {
  const period = await currentPeriod(merchantId);
  if (!period) return;
  await db()
    .update(schema.usagePeriod)
    .set({ draftsUsed: sql`greatest(${schema.usagePeriod.draftsUsed} - 1, 0)` })
    .where(eq(schema.usagePeriod.id, period.id));
}

const clamp = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0);

/** 模型声明用到的经验卡：key 是载荷里的卡编号（K1…），不在候选里的由 cardUsed 丢掉 */
export type ModelCard = { key: string; step: number; reason: string; action: CardAction; ticketSummary: string | null };
export type ModelOutput = { reply: string; confidence: number; handoff: boolean; reason: string; insufficient: boolean; usedSources: number[]; card: ModelCard | null };

/** 模型 JSON 输出（§12.8）：{ reply, confidence, handoff, reason, insufficient, used_sources, card } */
export function parseModelOutput(j: Record<string, unknown>): ModelOutput {
  const used = Array.isArray(j.used_sources) ? j.used_sources.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
  return {
    reply: String(j.reply ?? "").trim(),
    confidence: clamp(Number(j.confidence ?? 0)),
    handoff: j.handoff === true,
    reason: String(j.reason ?? "none"),
    insufficient: j.insufficient === true,
    usedSources: [...new Set(used)],
    card: parseCard(j.card),
  };
}

function parseCard(v: unknown): ModelCard | null {
  if (!v || typeof v !== "object") return null;
  const c = v as Record<string, unknown>;
  const key = typeof c.id === "string" ? c.id.trim() : "";
  const step = Number(c.step);
  if (!key || !Number.isInteger(step) || step < 1) return null;
  const action = (CARD_ACTIONS as readonly string[]).includes(String(c.action)) ? (c.action as CardAction) : "continue";
  const summary = typeof c.ticket_summary === "string" && c.ticket_summary.trim() ? c.ticket_summary.trim().slice(0, 200) : null;
  return { key, step, reason: String(c.reason ?? "").trim().slice(0, 300), action, ticketSummary: action === "ticket" ? summary : null };
}

/** 卡的这一步写没写转人工：分支里有，或正文让转（「不要转人工」「系统已转人工」这类不算） */
export const stepHandsOff = (step: CardStep): boolean => step.branches.some((b) => b.action === "handoff") || step.text.replace(/(?:不要|不因|不只|不必|不用|无需|别|勿)[^。；，]{0,40}转人工|(?:已|自动)转人工/g, "").includes("转人工");

/** 模型说按卡转人工，但没用到候选里的卡，或那一步没写转人工 */
function strayCardHandoff(p: ModelOutput, cards: CardOutcome | null): boolean {
  if (p.card?.action !== "handoff" && !(p.handoff && p.reason === "card")) return false;
  const steps = cards?.candidates.find((x) => x.key === p.card?.key)?.content.steps;
  return !steps || !stepHandsOff(steps[Math.min(p.card!.step, steps.length) - 1]);
}

/**
 * 请模型出稿并解析（出稿、测试问答、模拟共用）。模型按卡转人工、而那一步没写转人工时，指出来让它重答一次；
 * 重答仍这样就转人工，原因记「超出 AI 可处理范围」：回复里多半已经说了会有同事跟进，不能当普通回复发出去。
 */
export async function chatReply(kind: "draft" | "simulate", messages: ChatMessage[], opts: Parameters<typeof chat>[2], cards: CardOutcome | null): Promise<{ parsed: ModelOutput; model: string; latencyMs: number }> {
  const first = await chat(kind, messages, opts);
  const parsed = parseModelOutput(parseJson(first.content));
  if (!strayCardHandoff(parsed, cards)) return { parsed, model: first.model, latencyMs: first.latencyMs };
  const second = await chat(kind, [...messages, { role: "assistant", content: first.content }, { role: "user", content: STRAY_CARD_HANDOFF }], opts);
  const again = parseModelOutput(parseJson(second.content));
  const latencyMs = first.latencyMs + second.latencyMs;
  if (!strayCardHandoff(again, cards)) return { parsed: again, model: second.model, latencyMs };
  return { parsed: { ...again, handoff: true, reason: "policy", card: again.card && { ...again.card, action: "continue" } }, model: second.model, latencyMs };
}

/**
 * 出稿后要不要转人工、原因是什么；null 表示可以出稿。
 * 资料不足时不论阈值一律转人工，原因记「置信度低于阈值」（RULE-KB-003）。测试问答（API-KB-012）用同一个判定。
 */
export function handoffVerdict(p: ModelOutput, threshold: number): HandoffReason | null {
  if (p.handoff) return (MODEL_REASONS.has(p.reason) ? p.reason : "policy") as HandoffReason;
  if (!p.reply) return "model_error";
  if (p.insufficient || p.confidence < threshold) return "low_confidence";
  return null;
}

/** EVT:draft_generated、EVT:handoff 的检索属性（§20）；没检索时不带 */
function retrievalEvent(r: RetrievalOutcome | null, insufficient: boolean) {
  if (!r) return { insufficient };
  return { insufficient, retrieval_ms: r.latencyMs, retrieval_degraded: r.degraded, keyword_only: keywordOnly(r), qa_hits: r.qa?.merged.length ?? 0 };
}

/** 资料检索有一路因向量化失败只用了关键词 */
const keywordOnly = (r: RetrievalOutcome) => r.routes.some((a) => a.mode === "keyword_only");

/** §21 日志字段：job=draft.generate 的 retrievalMs、retrievalDegraded、keywordOnly、insufficient，问答检索的 qaRetrievalMs、qaHits、qaError，经验卡的 cardHits（两路命中数）与 cardKeys（交给模型的卡编号=卡 ID） */
function logRetrieval(conv: ConversationRow, r: RetrievalOutcome | null, insufficient: boolean | null) {
  if (!r) return;
  console.log(
    JSON.stringify({
      t: new Date().toISOString(),
      level: "info",
      job: "draft.generate",
      merchantId: conv.merchantId,
      conversationId: conv.id,
      retrievalMs: r.latencyMs,
      retrievalDegraded: r.degraded,
      keywordOnly: keywordOnly(r),
      insufficient,
      qaRetrievalMs: r.qa?.latencyMs ?? null,
      qaHits: r.qa ? r.qa.merged.length : null,
      qaError: r.qa?.error ?? null,
      cardHits: r.cards ? r.cards.hits.length : null,
      cardKeys: r.cards ? r.cards.candidates.map((x) => `${x.key}=${x.cardId}`) : null,
    }),
  );
}
