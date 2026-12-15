import { z } from "zod";
import type { StatusGroup } from "./orders";
import type { PlatformKey } from "./shops";
import type { TicketStatus, TicketType, WaitingOn } from "./tickets";

// 全局搜索契约（DESIGN §8.10 API-SEARCH-001、REQ-SEARCH-001）：前后端共用。

export const SEARCH_TYPES = ["all", "conversation", "buyer", "message", "order", "ticket"] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

/** 每类最多返回的条数 */
export const SEARCH_LIMIT = 20;
/** 关键词最少字数（按字符计，不按 UTF-16 码元） */
export const SEARCH_MIN_CHARS = 2;
export const SEARCH_MAX_CHARS = 100;

export const searchQuery = z.object({
  q: z
    .string()
    .trim()
    .refine((s) => Array.from(s).length >= SEARCH_MIN_CHARS, `至少输入 ${SEARCH_MIN_CHARS} 个字`)
    .refine((s) => Array.from(s).length <= SEARCH_MAX_CHARS, "关键词最多 100 个字"),
  type: z.enum(SEARCH_TYPES).default("all"),
  platform: z.enum(["shopee", "tiktok"]).optional(),
  shopId: z.string().uuid().optional(),
}).refine((v) => v.type === "buyer" || (!v.platform && !v.shopId), "平台和店铺仅用于买家查询");
export type SearchQuery = z.infer<typeof searchQuery>;

type ShopFields = { platform: PlatformKey; market: string; shopName: string };

/** 买家名、买家 ID、平台会话 ID 或同店订单命中可见会话。消息命中只计正文。 */
export type SearchConversationHit = ShopFields & {
  conversationId: string;
  match: "buyer" | "message";
  buyerName: string;
  buyerExternalId: string;
  /** 买家在该店的订单数（买家命中时给） */
  orderCount: number | null;
  matchedOrder?: { id: string; externalOrderId: string };
  message: { id: string; snippet: string; sentAt: string; fromBuyer: boolean } | null;
  lastMessageAt: string | null;
};

/** 订单中有这位买家，但没有可打开的会话。只提供订单入口。 */
export type SearchOrderBuyerHit = ShopFields & {
  /** 在合并后的买家列表中的位置，从 0 开始。 */
  position: number;
  orderId: string;
  externalOrderId: string;
  buyerName: string | null;
};

export type SearchOrderHit = ShopFields & {
  id: string;
  externalOrderId: string;
  buyerName: string | null;
  statusGroup: StatusGroup;
  total: string;
  currency: string;
  itemsText: string;
  createdAt: string;
};

export type SearchTicketHit = ShopFields & {
  id: string;
  number: string;
  type: TicketType;
  status: TicketStatus;
  waitingOn: WaitingOn | null;
  phase: string | null;
  buyerName: string | null;
  externalOrderId: string | null;
  dueAt: string | null;
};

export type SearchResponse = {
  q: string;
  conversations: SearchConversationHit[];
  orderBuyers: SearchOrderBuyerHit[];
  orders: SearchOrderHit[];
  tickets: SearchTicketHit[];
  /** 买家含仅有订单的买家，conversations 只计可见会话和消息命中。 */
  counts: { buyers: number; messages: number; conversations: number; orders: number; tickets: number; all: number };
};

/** 沿用会话数组的对外格式，按服务端给出的顺序插回仅有订单的买家。 */
export function buyerMatches({ conversations, orderBuyers = [] }: Pick<SearchResponse, "conversations" | "orderBuyers">) {
  const buyers: (SearchConversationHit | SearchOrderBuyerHit)[] = conversations.filter((x) => x.match === "buyer");
  for (const hit of orderBuyers) buyers.splice(hit.position, 0, hit);
  return buyers;
}
