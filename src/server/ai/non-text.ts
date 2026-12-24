// 非文字消息交给模型前的准备（REQ-AI-004，店铺开了「AI 读图片和卡片」时用）：
// 商品卡、订单卡转成一句文字说明；买家图片取回来转成 data URL；买家最后一条是表情时找它之前该回的那条。
import { and, desc, eq } from "drizzle-orm";
import type { ConversationRow, MessageRow } from "@/server/conversations/ingest";
import { db, schema } from "@/server/db/client";
import type { ShopRow } from "@/server/platforms/clients";
import { productCards } from "@/server/products/info";
import { inTzText } from "@/server/settings/data";

/** 开关打开后由 AI 接的非文字类型；视频、退货卡、物流卡、优惠券卡与其他类型照旧转人工，表情不出稿也不转人工 */
export const READABLE_TYPES: ReadonlySet<string> = new Set(["product_card", "order_card", "image"]);
/** 一次出稿最多带几张买家图片（deepseek-flash 每张最多计 1,024 token） */
export const DRAFT_IMAGES_MAX = 3;
/** 买家只发图片、没配文字时写进 latest_buyer_message 的说明 */
export const IMAGE_ONLY_TEXT = "[图片] 买家发来图片，没有配文字，见附图";

const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
/** 出稿时商品信息还没缓存的当场取，最多等这么久 */
const PRODUCT_BUDGET_MS = 5_000;

export async function shopReadsNonText(shopId: string): Promise<boolean> {
  const [r] = await db().select({ on: schema.shopReception.readNonText }).from(schema.shopReception).where(eq(schema.shopReception.shopId, shopId)).limit(1);
  return r?.on ?? false;
}

/**
 * 买家最后一条是表情时该回哪条：本段里上一条我方回复（平台机器人不算）之后、最近一条不是表情的买家消息。
 * 没有（买家只发了表情，或之前的都回过了）返回 null，等买家下一句
 */
export async function messageBeforeSticker(conv: Pick<ConversationRow, "id" | "currentSegmentId">): Promise<MessageRow | null> {
  if (!conv.currentSegmentId) return null;
  const recent = await db()
    .select()
    .from(schema.message)
    .where(and(eq(schema.message.conversationId, conv.id), eq(schema.message.segmentId, conv.currentSegmentId)))
    .orderBy(desc(schema.message.sentAt), desc(schema.message.createdAt))
    .limit(20);
  for (const m of recent) {
    if (m.senderRole === "platform_bot") continue;
    if (m.direction === "out") return null;
    if (m.senderRole === "buyer" && m.type !== "sticker") return m;
  }
  return null;
}

/** 商品卡、订单卡转成给模型看的一句说明；商品名取不到、订单不在本店订单里时返回 null（调用方转人工） */
export async function cardText(shop: ShopRow, m: Pick<MessageRow, "type" | "payload">, tz: string): Promise<string | null> {
  const p = (m.payload ?? {}) as { productId?: unknown; orderId?: unknown };
  if (m.type === "product_card") {
    const id = String(p.productId ?? "");
    const info = id ? (await productCards(shop, [id], PRODUCT_BUDGET_MS))[id] : undefined;
    if (!info?.name) return null;
    const range = info.priceMin ? `${info.priceMin}${info.priceMax && info.priceMax !== info.priceMin ? `–${info.priceMax}` : ""}${info.currency ? ` ${info.currency}` : ""}` : "";
    return `[商品卡] 买家发来本店商品：${info.name}${range ? `；价格 ${range}` : ""}`;
  }
  if (m.type === "order_card") {
    const id = String(p.orderId ?? "");
    const [o] = id ? await db().select().from(schema.order).where(and(eq(schema.order.shopId, shop.id), eq(schema.order.externalOrderId, id))).limit(1) : [];
    if (!o) return null;
    const at = (d: Date | string) => inTzText(new Date(d), tz, "yyyy-MM-dd HH:mm");
    const latest = o.tracking?.events[0];
    const parts = [
      `订单号 ${o.externalOrderId}`,
      `状态 ${o.platformStatus}`,
      `下单时间 ${at(o.platformCreatedAt)}`,
      `金额 ${o.totalAmount} ${o.currency}`,
      `商品 ${o.items.map((i) => `${i.name}${i.sku ? ` (${i.sku})` : ""} × ${i.qty}`).join("、")}`,
      ...(o.shipByAt ? [`最晚发货 ${at(o.shipByAt)}`] : []),
      ...(o.tracking?.trackingNo ? [`运单 ${o.tracking.trackingNo}${o.tracking.carrier ? `（${o.tracking.carrier}）` : ""}`] : []),
      ...(latest ? [`最新物流 ${at(latest.at)} ${latest.text}`] : []),
    ];
    return `[订单卡] 买家发来订单：${parts.join("；")}`;
  }
  return null;
}

/** 买家图片取回来转成 data URL；地址不是 http(s)、8 秒内取不到、不是 JPEG / PNG / WebP / GIF 或超过 10 MB 时返回 null */
export async function buyerImage(m: Pick<MessageRow, "payload">): Promise<string | null> {
  const url = typeof m.payload?.url === "string" && /^https?:\/\//i.test(m.payload.url) ? m.payload.url : null;
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
    const mime = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!res.ok || !IMAGE_MIMES.has(mime)) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length === 0 || bytes.length > IMAGE_MAX_BYTES) return null;
    return `data:${mime};base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}
