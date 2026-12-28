// 入站消息落库与会话状态（DESIGN §11.1 open / open_to_queue / record_only / reopen / platform_human，§11.2 supersede）。
import { and, desc, eq, gt, gte, inArray, or, sql } from "drizzle-orm";
import { enqueueTranslation } from "@/server/ai/translate";
import { db, schema, type Executor } from "@/server/db/client";
import { queueFeishuCard } from "@/server/feishu/deliver";
import { enqueue } from "@/server/jobs/boss";
import type { ShopRow } from "@/server/platforms/clients";
import type { NormalizedMessage } from "@/server/platforms/types";
import { prefetchProducts } from "@/server/products/info";
import { enqueueBundle, faqRecordOf } from "./bundle";
import { currentMode, receptionContext, type ReceptionMode } from "./hours";
import { judgeStage } from "./stage";

export type ConversationRow = typeof schema.conversation.$inferSelect;
export type MessageRow = typeof schema.message.$inferSelect;

export type IngestResult = { status: "done" | "ignored"; reason?: string; conversationId?: string; messageId?: string; followUp?: FollowUp };

/** 写一条系统事件到会话时间线（sender_role = system） */
export async function systemEvent(ex: Executor, conv: Pick<ConversationRow, "id" | "merchantId" | "currentSegmentId">, text: string, payload: Record<string, unknown> = {}) {
  await ex.insert(schema.message).values({
    merchantId: conv.merchantId,
    conversationId: conv.id,
    segmentId: conv.currentSegmentId,
    direction: "in",
    senderRole: "system",
    type: "other",
    text,
    payload: { event: true, ...payload },
    sentAt: new Date(),
  });
}

/** 作废会话里未处置的草稿（generated → superseded） */
export async function supersedeDrafts(ex: Executor, conversationId: string) {
  await ex
    .update(schema.draft)
    .set({ status: "superseded", disposedAt: new Date() })
    .where(and(eq(schema.draft.conversationId, conversationId), eq(schema.draft.status, "generated")));
}

/** 买家停手多久才出稿：常见先发商品卡、图片，1–2 秒后补一句文字，按最后一条出稿 */
export const DRAFT_QUIET_MS = 6_000;

/** 出稿任务延后执行（默认 6 秒）；同一会话最多一个排队、一个执行中，排队期间再投递的并进排队中的那个 */
export function enqueueDraft(conversationId: string, mode: "shadow" | "assist" | "auto", delayMs = DRAFT_QUIET_MS) {
  return enqueue("draft.generate", { conversationId, mode }, { singletonKey: conversationId, startAfter: Math.ceil(delayMs / 1000) });
}

const OUT_ROLES = new Set(["agent", "platform_human", "platform_bot"]);

/** 会话时间只往后推：补拉到的卖家侧消息可能早于已入库的买家消息（inbound.refetch） */
const later = (prev: Date | null, next: Date) => (prev && prev > next ? prev : next);

/** 实时入站和回补在读会话前按同一唯一键串行，覆盖首条消息到达时还没有行可锁的情况。 */
function lockConversation(ex: Executor, shopId: string, externalConversationId: string) {
  return ex.execute(sql`select pg_advisory_xact_lock(hashtext(${`conversation:${shopId}:${externalConversationId}`}))`);
}

/**
 * 卖家侧消息是不是本方刚发出的回声：同平台消息 ID，或 2 分钟内同类型同文本、还在 sending 的出站消息。
 * 视频从入队到发出要经过上传（TikTok 100 MB 最长约 5 分钟），按 10 分钟找
 */
async function matchEcho(ex: Executor, conv: ConversationRow, m: NormalizedMessage): Promise<boolean> {
  const [byId] = await ex
    .select({ id: schema.message.id })
    .from(schema.message)
    .where(and(eq(schema.message.conversationId, conv.id), eq(schema.message.externalMessageId, m.externalMessageId)))
    .limit(1);
  if (byId) return true;
  const recent = await ex
    .select()
    .from(schema.message)
    .where(and(eq(schema.message.conversationId, conv.id), eq(schema.message.direction, "out"), inArray(schema.message.sendStatus, ["sending", "sent"]), gt(schema.message.createdAt, new Date(Date.now() - (m.type === "video" ? 600_000 : 120_000)))))
    .orderBy(desc(schema.message.createdAt));
  const hit = recent.find((r) => !r.externalMessageId && r.type === m.type && (m.type !== "text" || r.text === m.text));
  if (!hit) return false;
  await ex.update(schema.message).set({ externalMessageId: m.externalMessageId }).where(eq(schema.message.id, hit.id));
  return true;
}

type OpenPlan = { state: "bot" | "awaiting_human"; handoffReason: string | null; draftMode: "shadow" | "assist" | "auto" | null };

function planFor(mode: ReceptionMode): OpenPlan {
  if (mode === "assist" || mode === "auto") return { state: "bot", handoffReason: null, draftMode: mode };
  if (mode === "shadow") return { state: "awaiting_human", handoffReason: "shadow", draftMode: "shadow" };
  return { state: "awaiting_human", handoffReason: "shop_off", draftMode: null };
}

async function openSegment(ex: Executor, shop: ShopRow, conv: Pick<ConversationRow, "id" | "merchantId" | "buyerExternalId">, m: Pick<NormalizedMessage, "payload" | "text" | "sentAt">, mode: ReceptionMode) {
  const stage = await judgeStage(ex, {
    shopId: shop.id,
    platform: shop.platform,
    buyerExternalId: conv.buyerExternalId,
    referencedOrderId: typeof m.payload.orderId === "string" ? m.payload.orderId : null,
    buyerText: m.text,
    backfillDone: shop.backfill.state === "done",
  });
  const [seg] = await ex
    .insert(schema.segment)
    .values({ merchantId: conv.merchantId, conversationId: conv.id, stage: stage.stage, stageSource: stage.source, stageBasis: stage.basis, startedAt: m.sentAt, firstBuyerAt: m.sentAt, openMode: mode })
    .returning();
  return seg;
}

/**
 * 推送来的一条消息落库并推进会话状态。
 * buyer 为 TikTok 时由调用方先查出订单侧 user_id 与是否达人会话（会话列表的 participants）。
 */
export async function ingestMessage(
  ex: Executor,
  shop: ShopRow,
  m: NormalizedMessage,
  buyer: { externalId: string; name: string | null; affiliate: boolean; avatarUrl?: string | null } | null,
): Promise<IngestResult> {
  if (m.type === "product_card") await prefetchProducts(shop.id, [String(m.payload.productId ?? "")]);
  await lockConversation(ex, shop.id, m.externalConversationId);
  const [existing] = await ex
    .select()
    .from(schema.conversation)
    .where(and(eq(schema.conversation.shopId, shop.id), eq(schema.conversation.externalConversationId, m.externalConversationId)))
    .limit(1);

  // 卖家侧、平台侧消息
  if (!m.fromBuyer) {
    if (!existing) return { status: "ignored", reason: "会话不存在的卖家侧消息" };
    if (OUT_ROLES.has(m.senderRole) && (await matchEcho(ex, existing, m))) return { status: "ignored", reason: "本方出站回声", conversationId: existing.id };
    const role = m.senderRole === "agent" ? "platform_human" : m.senderRole;
    const [msg] = await ex
      .insert(schema.message)
      .values({
        merchantId: shop.merchantId,
        conversationId: existing.id,
        segmentId: existing.currentSegmentId,
        externalMessageId: m.externalMessageId,
        direction: role === "system" ? "in" : "out",
        senderRole: role,
        type: m.type,
        text: m.text,
        payload: m.payload,
        sentAt: m.sentAt,
      })
      .onConflictDoNothing()
      .returning();
    if (!msg) return { status: "ignored", reason: "重复消息", conversationId: existing.id };
    if (role === "platform_human") {
      const patch: Partial<ConversationRow> = { lastAgentAt: later(existing.lastAgentAt, m.sentAt), lastMessageAt: later(existing.lastMessageAt, m.sentAt), updatedAt: new Date() };
      if (existing.handlingState === "bot" || existing.handlingState === "awaiting_human") {
        Object.assign(patch, { handlingState: "human", claimedBy: null, claimedAt: null, handoffReason: "platform_human", version: existing.version + 1 });
        await supersedeDrafts(ex, existing.id);
        await systemEvent(ex, existing, "平台侧已有人处理");
      }
      await ex.update(schema.conversation).set(patch).where(eq(schema.conversation.id, existing.id));
      if (existing.currentSegmentId) await ex.update(schema.segment).set({ humanReplied: true }).where(eq(schema.segment.id, existing.currentSegmentId));
    } else {
      await ex.update(schema.conversation).set({ lastMessageAt: later(existing.lastMessageAt, m.sentAt), updatedAt: new Date() }).where(eq(schema.conversation.id, existing.id));
    }
    // 常见问题记录：提交后排任务拉成员（shopee.bundle）
    const bundle = m.payload.platformType === "bundle_message";
    return { status: "done", conversationId: existing.id, messageId: msg.id, ...(bundle ? { followUp: { conversationId: existing.id, messageId: msg.id, draftMode: null, translate: false, unclaimed: false, bundle: true } } : {}) };
  }

  const rc = await receptionContext(shop.merchantId, ex);
  const { mode } = await currentMode(shop.id, shop.platform, rc, m.sentAt, ex);
  const buyerId = buyer?.externalId ?? m.buyerExternalId ?? "";
  const buyerName = buyer?.name || m.buyerName || existing?.buyerName || buyerId;
  const affiliate = Boolean(buyer?.affiliate || m.affiliate);
  // 头像只在平台给了时写：不拿空值覆盖已有的
  const avatar = buyer?.avatarUrl || m.buyerAvatarUrl || null;

  // 新会话
  if (!existing) {
    if (affiliate) {
      const [conv] = await ex
        .insert(schema.conversation)
        .values({ merchantId: shop.merchantId, shopId: shop.id, platform: shop.platform, externalConversationId: m.externalConversationId, buyerExternalId: buyerId, buyerName, buyerAvatarUrl: avatar, buyerKind: "affiliate", handlingState: "closed", lastMessageAt: m.sentAt, lastBuyerAt: m.sentAt })
        .returning();
      const [msg] = await ex
        .insert(schema.message)
        .values({ merchantId: shop.merchantId, conversationId: conv.id, externalMessageId: m.externalMessageId, direction: "in", senderRole: "buyer", type: m.type, text: m.text, payload: m.payload, sentAt: m.sentAt })
        .returning();
      return { status: "done", reason: "达人会话只记录", conversationId: conv.id, messageId: msg.id };
    }
    const plan = planFor(mode);
    const [conv] = await ex
      .insert(schema.conversation)
      .values({
        merchantId: shop.merchantId,
        shopId: shop.id,
        platform: shop.platform,
        externalConversationId: m.externalConversationId,
        buyerExternalId: buyerId,
        buyerName,
        buyerAvatarUrl: avatar,
        handlingState: plan.state,
        handoffReason: plan.handoffReason,
        lastMessageAt: m.sentAt,
        lastBuyerAt: m.sentAt,
      })
      .returning();
    const seg = await openSegment(ex, shop, conv, m, mode);
    await ex.update(schema.conversation).set({ currentSegmentId: seg.id }).where(eq(schema.conversation.id, conv.id));
    const [msg] = await ex
      .insert(schema.message)
      .values({ merchantId: shop.merchantId, conversationId: conv.id, segmentId: seg.id, externalMessageId: m.externalMessageId, direction: "in", senderRole: "buyer", type: m.type, text: m.text, translation: m.translation, translationSource: m.translation ? "platform" : null, payload: m.payload, sentAt: m.sentAt })
      .returning();
    return { status: "done", conversationId: conv.id, messageId: msg.id, ...afterCommit(conv.id, msg.id, plan.draftMode, m, plan.state === "awaiting_human") };
  }

  // 已有会话：先落消息（重复推送在这里挡住）
  const [msg] = await ex
    .insert(schema.message)
    .values({
      merchantId: shop.merchantId,
      conversationId: existing.id,
      segmentId: existing.currentSegmentId,
      externalMessageId: m.externalMessageId,
      direction: "in",
      senderRole: "buyer",
      type: m.type,
      text: m.text,
      translation: m.translation,
      translationSource: m.translation ? "platform" : null,
      payload: m.payload,
      sentAt: m.sentAt,
    })
    .onConflictDoNothing()
    .returning();
  if (!msg) return { status: "ignored", reason: "重复消息", conversationId: existing.id };

  const base = { lastMessageAt: later(existing.lastMessageAt, m.sentAt), lastBuyerAt: later(existing.lastBuyerAt, m.sentAt), buyerName, ...(avatar ? { buyerAvatarUrl: avatar } : {}), updatedAt: new Date() };
  if (existing.buyerKind === "affiliate") {
    await ex.update(schema.conversation).set(base).where(eq(schema.conversation.id, existing.id));
    return { status: "done", reason: "达人会话只记录", conversationId: existing.id, messageId: msg.id };
  }

  if (existing.handlingState === "closed") {
    // reopen / reopen_to_queue：开新段
    const plan = planFor(mode);
    const seg = await openSegment(ex, shop, existing, m, mode);
    await ex.update(schema.message).set({ segmentId: seg.id }).where(eq(schema.message.id, msg.id));
    await ex
      .update(schema.conversation)
      .set({ ...base, handlingState: plan.state, handoffReason: plan.handoffReason, claimedBy: null, claimedAt: null, currentSegmentId: seg.id, version: existing.version + 1 })
      .where(eq(schema.conversation.id, existing.id));
    return { status: "done", conversationId: existing.id, messageId: msg.id, ...afterCommit(existing.id, msg.id, plan.draftMode, m, plan.state === "awaiting_human") };
  }

  await ex.update(schema.conversation).set(base).where(eq(schema.conversation.id, existing.id));
  if (existing.handlingState === "bot") {
    // 新买家消息：旧草稿作废并重新出稿（模式按当下）
    await supersedeDrafts(ex, existing.id);
    const draftMode = mode === "assist" || mode === "auto" ? mode : null;
    return { status: "done", conversationId: existing.id, messageId: msg.id, ...afterCommit(existing.id, msg.id, draftMode, m) };
  }
  // 影子模式的段还没有影子回复（开段那条是图片、商品卡等）：买家后到的第一句文字照常出影子回复
  const shadowFirstText = existing.handlingState === "awaiting_human" && existing.handoffReason === "shadow" && mode === "shadow" && m.type === "text" && !!m.text?.trim() && !(await hasShadowDraft(ex, existing.currentSegmentId));
  return { status: "done", conversationId: existing.id, messageId: msg.id, ...afterCommit(existing.id, msg.id, shadowFirstText ? "shadow" : null, m) };
}

/** 常见问题记录前后这么久内有买家消息，就算买家自己也发了话（线上同时发出的相差 1 秒左右） */
const TURN_SLACK_MS = 120_000;
/** 超过这么久才拉到的记录是历史补拉，不再动会话 */
const TURN_MAX_AGE_MS = 3600_000;

/**
 * 买家只跟 Shopee 商店 AI 助手说话、由它转人工时，推送里只有常见问题记录，没有单独的买家消息。
 * 这条记录按买家发言处理：已结束的会话重新打开进待认领，AI 接待中的转人工，人工处理中的重新置顶。
 * 买家另外发了消息、已经有人回复、或会话在记录之后才结束的，不处理。返回是否动了会话。
 */
export async function applyBuyerTurn(messageId: string, now = Date.now()): Promise<boolean> {
  const M = schema.message;
  const [found] = await db().select({ conversationId: M.conversationId }).from(M).where(eq(M.id, messageId)).limit(1);
  if (!found) return false;
  const [target] = await db()
    .select({ shop: schema.shop, externalConversationId: schema.conversation.externalConversationId })
    .from(schema.conversation)
    .innerJoin(schema.shop, eq(schema.shop.id, schema.conversation.shopId))
    .where(eq(schema.conversation.id, found.conversationId))
    .limit(1);
  const { shop } = target;
  const unclaimed = await db().transaction(async (ex): Promise<boolean | null> => {
    await lockConversation(ex, shop.id, target.externalConversationId);
    const [row] = await ex.select().from(M).where(eq(M.id, messageId)).limit(1);
    const [conv] = await ex.select().from(schema.conversation).where(eq(schema.conversation.id, found.conversationId)).limit(1);
    const said = (row && faqRecordOf(row)?.items?.filter((x) => x.role === "buyer")) || [];
    if (!said.length || conv.buyerKind !== "buyer" || now - row.sentAt.getTime() > TURN_MAX_AGE_MS) return null;
    const [answered] = await ex
      .select({ id: M.id })
      .from(M)
      .where(
        and(
          eq(M.conversationId, conv.id),
          or(
            and(eq(M.senderRole, "buyer"), gte(M.sentAt, new Date(row.sentAt.getTime() - TURN_SLACK_MS))),
            and(inArray(M.senderRole, ["agent", "platform_human"]), gt(M.sentAt, row.sentAt)),
          ),
        ),
      )
      .limit(1);
    if (answered) return null;

    const base = { lastBuyerAt: later(conv.lastBuyerAt, row.sentAt), updatedAt: new Date() };
    if (conv.handlingState === "human" || conv.handlingState === "awaiting_human") {
      await ex.update(schema.conversation).set(base).where(eq(schema.conversation.id, conv.id));
      return false;
    }
    let segmentId = conv.currentSegmentId;
    if (conv.handlingState === "closed") {
      const [last] = segmentId ? await ex.select({ endedAt: schema.segment.endedAt }).from(schema.segment).where(eq(schema.segment.id, segmentId)).limit(1) : [];
      if (last?.endedAt && last.endedAt > row.sentAt) return null;
      const rc = await receptionContext(shop.merchantId, ex);
      const { mode } = await currentMode(shop.id, shop.platform, rc, row.sentAt, ex);
      const text = said.map((x) => x.text).filter(Boolean).join("\n") || null;
      const orderId = said.findLast((x) => x.orderId)?.orderId;
      segmentId = (await openSegment(ex, shop, conv, { payload: orderId ? { orderId } : {}, text, sentAt: row.sentAt }, mode)).id;
      await ex.update(M).set({ segmentId }).where(eq(M.id, row.id));
    } else await supersedeDrafts(ex, conv.id);
    if (segmentId) await ex.update(schema.segment).set({ handedOff: true, handedOffAt: new Date() }).where(eq(schema.segment.id, segmentId));
    await ex
      .update(schema.conversation)
      .set({ ...base, handlingState: "awaiting_human", handoffReason: "human_request", claimedBy: null, claimedAt: null, currentSegmentId: segmentId, version: conv.version + 1 })
      .where(eq(schema.conversation.id, conv.id));
    await systemEvent(ex, { ...conv, currentSegmentId: segmentId }, "转人工：买家在 Shopee 商店 AI 助手里要求人工", { handoff: "human_request" });
    return true;
  });
  if (unclaimed) await queueFeishuCard(found.conversationId, "unclaimed");
  return unclaimed !== null;
}

/** 本段有没有影子回复 */
export async function hasShadowDraft(ex: Executor, segmentId: string | null): Promise<boolean> {
  if (!segmentId) return false;
  const [d] = await ex.select({ id: schema.draft.id }).from(schema.draft).where(and(eq(schema.draft.segmentId, segmentId), eq(schema.draft.mode, "shadow"))).limit(1);
  return !!d;
}

/** 事务提交后要做的事（出稿、翻译、会话进入待认领时的飞书卡片、拉常见问题记录），由调用方在提交后执行 */
export type FollowUp = { conversationId: string; messageId: string; draftMode: "shadow" | "assist" | "auto" | null; translate: boolean; unclaimed: boolean; bundle?: boolean };

function afterCommit(conversationId: string, messageId: string, draftMode: "shadow" | "assist" | "auto" | null, m: NormalizedMessage, unclaimed = false): { followUp: FollowUp } {
  return { followUp: { conversationId, messageId, draftMode, translate: m.type === "text" && !!m.text?.trim(), unclaimed } };
}

export async function runFollowUp(f: FollowUp | undefined) {
  if (!f) return;
  if (f.bundle) await enqueueBundle(f.messageId);
  if (f.translate) await enqueueTranslation(f.messageId);
  if (f.unclaimed) await queueFeishuCard(f.conversationId, "unclaimed");
  if (f.draftMode) await enqueueDraft(f.conversationId, f.draftMode);
}

/**
 * 历史回补（record_only）：会话以已结束入库、无处理人；段标 backfilled、不判阶段、不出稿、不计统计。
 * 已存在的会话只补缺失的消息并推进时间，不改接待状态和处理人。
 */
export async function backfillConversation(
  ex: Executor,
  shop: ShopRow,
  conv: { externalConversationId: string; buyerExternalId: string; buyerName: string; affiliate: boolean; avatarUrl?: string | null },
  messages: NormalizedMessage[],
): Promise<number> {
  if (messages.length === 0) return 0;
  const sorted = [...messages].sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime());
  const C = schema.conversation;
  const G = schema.segment;
  await lockConversation(ex, shop.id, conv.externalConversationId);
  const [existing] = await ex
    .select({ conversation: C, segment: { id: G.id, startedAt: G.startedAt, endedAt: G.endedAt } })
    .from(C)
    .leftJoin(G, eq(G.id, C.currentSegmentId))
    .where(and(eq(C.shopId, shop.id), eq(C.externalConversationId, conv.externalConversationId)))
    .limit(1);
  let row = existing?.conversation;
  let segment = existing?.segment;
  if (!row) {
    const last = sorted[sorted.length - 1];
    [row] = await ex
      .insert(C)
      .values({
        merchantId: shop.merchantId,
        shopId: shop.id,
        platform: shop.platform,
        externalConversationId: conv.externalConversationId,
        buyerExternalId: conv.buyerExternalId,
        buyerName: conv.buyerName || conv.buyerExternalId,
        buyerAvatarUrl: conv.avatarUrl ?? null,
        buyerKind: conv.affiliate ? "affiliate" : "buyer",
        handlingState: "closed",
      })
      .returning();
    if (!conv.affiliate) {
      [segment] = await ex
        .insert(G)
        .values({ merchantId: shop.merchantId, conversationId: row.id, stage: "unknown", stageSource: "auto", stageBasis: "历史回补", startedAt: sorted[0].sentAt, endedAt: last.sentAt, endReason: "backfill", backfilled: true, firstBuyerAt: sorted.find((x) => x.fromBuyer)?.sentAt ?? null })
        .returning();
    }
  }
  const inserted: NormalizedMessage[] = [];
  for (const m of sorted) {
    const role = m.fromBuyer ? "buyer" : m.senderRole === "agent" ? "platform_human" : m.senderRole;
    // 只把本段起止时间内的消息挂到本段。更早的历史仍可在会话时间线查看。
    const segmentId = segment && m.sentAt >= segment.startedAt && (!segment.endedAt || m.sentAt <= segment.endedAt) ? segment.id : null;
    const res = await ex
      .insert(schema.message)
      .values({
        merchantId: shop.merchantId,
        conversationId: row.id,
        segmentId,
        externalMessageId: m.externalMessageId,
        direction: m.fromBuyer || role === "system" ? "in" : "out",
        senderRole: role,
        type: m.type,
        text: m.text,
        translation: m.translation,
        translationSource: m.translation ? "platform" : null,
        payload: m.payload,
        sentAt: m.sentAt,
      })
      .onConflictDoNothing()
      .returning({ id: schema.message.id });
    if (res.length) inserted.push(m);
  }
  const avatar = conv.avatarUrl && conv.avatarUrl !== row.buyerAvatarUrl ? conv.avatarUrl : undefined;
  if (inserted.length || avatar) {
    const latest = inserted.at(-1);
    const buyer = inserted.findLast((m) => m.fromBuyer);
    const agent = inserted.findLast((m) => m.senderRole === "agent" || m.senderRole === "platform_human");
    // 在数据库里与写入时的值比较，避免覆盖客服同时发出的更新消息。
    await ex.update(C).set({
      currentSegmentId: existing ? undefined : segment?.id,
      buyerAvatarUrl: avatar,
      lastMessageAt: latest && sql`greatest(${C.lastMessageAt}, ${latest.sentAt.toISOString()}::timestamptz)`,
      lastBuyerAt: buyer && sql`greatest(${C.lastBuyerAt}, ${buyer.sentAt.toISOString()}::timestamptz)`,
      lastAgentAt: agent && sql`greatest(${C.lastAgentAt}, ${agent.sentAt.toISOString()}::timestamptz)`,
      updatedAt: latest && new Date(),
    }).where(eq(C.id, row.id));
  }
  await prefetchProducts(shop.id, inserted.filter((m) => m.type === "product_card").map((m) => String(m.payload.productId ?? "")));
  return inserted.length;
}
