// 质检原文（FLOW-QUALITY、REQ-OPS-001）：一段会话的消息与每条本方消息的来源，样本详情与命中详情共用。
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { QualityMessage, QualityReplySource } from "@/contracts/quality";
import { db, schema } from "@/server/db/client";

const MSG = schema.message;
const D = schema.draft;
const M = schema.membership;
const U = schema.user;

/** 一段原文最多给几条 */
export const TRANSCRIPT_LIMIT = 300;

/** 本方消息里发出去了的（发送失败的买家没收到，不算） */
export const NOT_FAILED = sql`coalesce(${MSG.sendStatus}, 'sent') <> 'failed'`;

/** AI 自动发出、平台后台发出按发送方定；客服发出的看是不是由 AI 草稿发出（原样或改后） */
export function replySource(role: QualityMessage["from"], draftStatus: string | null | undefined): QualityReplySource | null {
  if (role === "ai") return "ai_auto";
  if (role === "platform_human") return "platform_human";
  if (role !== "agent") return null;
  if (draftStatus === "sent") return "ai_draft_as_is";
  if (draftStatus === "edited_sent") return "ai_draft_edited";
  return "human";
}

/** 单条消息的来源（不在原文里时用） */
export async function messageSource(merchantId: string, messageId: string): Promise<QualityReplySource | null> {
  const [r] = await db()
    .select({ role: MSG.senderRole, draftStatus: D.status })
    .from(MSG)
    .leftJoin(D, and(eq(D.conversationId, MSG.conversationId), eq(D.sentMessageId, MSG.id)))
    .where(and(eq(MSG.merchantId, merchantId), eq(MSG.id, messageId)))
    .limit(1);
  return r ? replySource(r.role, r.draftStatus) : null;
}

/** 一段会话的原文：发送失败的不给，按时间排；超过上限只给前面的 */
export async function loadTranscript(seg: { merchantId: string; conversationId: string; segmentId: string; buyerName: string }): Promise<{ transcript: QualityMessage[]; truncated: boolean }> {
  const msgs = await db()
    .select({ id: MSG.id, role: MSG.senderRole, type: MSG.type, text: MSG.text, translation: MSG.translation, sentAt: MSG.sentAt, senderName: U.name })
    .from(MSG)
    .leftJoin(M, eq(M.id, MSG.sentBy))
    .leftJoin(U, eq(U.id, M.userId))
    .where(and(eq(MSG.merchantId, seg.merchantId), eq(MSG.segmentId, seg.segmentId), NOT_FAILED))
    .orderBy(asc(MSG.sentAt), asc(MSG.createdAt), asc(MSG.id))
    .limit(TRANSCRIPT_LIMIT + 1);
  const shown = msgs.slice(0, TRANSCRIPT_LIMIT);
  const agentIds = shown.filter((m) => m.role === "agent").map((m) => m.id);
  const drafts = agentIds.length
    ? await db()
        .select({ sentMessageId: D.sentMessageId, status: D.status })
        .from(D)
        .where(and(eq(D.merchantId, seg.merchantId), eq(D.conversationId, seg.conversationId), inArray(D.sentMessageId, agentIds)))
    : [];
  const draftStatus = new Map(drafts.map((d) => [d.sentMessageId, d.status]));
  return {
    truncated: msgs.length > TRANSCRIPT_LIMIT,
    transcript: shown.map((m) => ({
      id: m.id,
      from: m.role,
      senderName: m.role === "agent" ? m.senderName : m.role === "ai" ? "AI" : m.role === "buyer" ? seg.buyerName : m.role === "platform_human" ? "平台后台" : null,
      type: m.type,
      text: m.text,
      translation: m.translation,
      at: m.sentAt.toISOString(),
      source: replySource(m.role, draftStatus.get(m.id)),
    })),
  };
}
