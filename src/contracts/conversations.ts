import { z } from "zod";
import type { CardAction } from "./cards";
import { zPlatform, zUuid } from "./common";

// ── 请求 ──

export const CONV_VIEWS = ["queue", "ai", "mine", "team", "done"] as const;
export type ConvView = (typeof CONV_VIEWS)[number];

export const conversationsQuery = z.object({
  view: z.enum(CONV_VIEWS).default("queue"),
  platform: zPlatform.optional(),
  shopId: zUuid.optional(),
  cursor: z.string().optional(),
});
export type ConversationsQuery = z.infer<typeof conversationsQuery>;

export const translationRequest = z.object({ messageIds: z.array(zUuid).min(1).max(50) });
export const conversationQuery = z.object({ before: zUuid.optional() });
/** API-CONV-020 会话内搜索：去掉首尾空格后 1–100 字 */
export const messageSearchQuery = z.object({ q: z.string().trim().min(1, "请输入要搜的内容").max(100, "最多 100 字") });
/** 会话内搜索最多返回的命中条数（从新到旧） */
export const MESSAGE_SEARCH_LIMIT = 500;
export type MessageSearchResult = { items: Array<{ id: string; sentAt: string }>; total: number };
/** 认领：带 version 时只在会话版本未变时认领；不带时不比对版本（飞书卡片「认领」落地时会话可能看不到，靠认领接口的 409 得知处理人） */
export const claimBody = z.object({ version: z.number().int().min(1).optional() });
/** 取消认领：只有当前处理人，版本一致才放回待认领 */
export const unclaimBody = z.object({ version: z.number().int().min(1) });
export const assignBody = z.object({ toMembershipId: zUuid, withTickets: z.boolean().default(false), version: z.number().int().min(1) });
export const closeBody = z.object({ reason: z.string().trim().max(200).optional(), version: z.number().int().min(1) });
export const stageBody = z.object({ stage: z.enum(["presale", "insale", "aftersale", "unknown"]) });

export const OUT_TYPES = ["text", "image", "video", "order_card", "logistics_card", "return_card", "coupon_card", "product_card"] as const;
export type OutType = (typeof OUT_TYPES)[number];

export const sendBody = z
  .object({
    clientRequestId: z.string().min(8).max(80),
    type: z.enum(OUT_TYPES),
    text: z.string().trim().max(2000, "文字最多 2,000 字").optional(),
    fileId: zUuid.optional(),
    orderId: z.string().max(64).optional(),
    packageId: z.string().max(64).optional(),
    skuId: z.string().max(64).optional(),
    /** 商品卡的平台商品 ID（纯数字） */
    productId: z.string().regex(/^\d{1,20}$/, "商品 ID 格式不对").optional(),
    couponId: z.string().max(64).optional(),
    /** 只用于时间线显示 */
    couponTitle: z.string().max(200).optional(),
    translateTo: z.enum(["ms", "en", "th", "vi", "id", "tl", "zh"]).optional(),
    /** 输入框停顿时预先翻好的译文：和 translateTo 一起提交时服务端直接发它，不再同步翻译 */
    translatedText: z.string().trim().min(1, "译文不能为空").max(2000, "译文最多 2,000 字").optional(),
    draftId: zUuid.optional(),
    disposition: z.enum(["sent", "edited_sent"]).optional(),
  })
  .superRefine((b, ctx) => {
    if (b.type === "text" && !b.text) ctx.addIssue({ code: "custom", path: ["text"], message: "请输入要发送的文字" });
    if (b.type === "image" && !b.fileId) ctx.addIssue({ code: "custom", path: ["fileId"], message: "请先上传图片" });
    if (b.type === "video" && !b.fileId) ctx.addIssue({ code: "custom", path: ["fileId"], message: "请先上传视频" });
    if (["order_card", "logistics_card", "return_card"].includes(b.type) && !b.orderId) ctx.addIssue({ code: "custom", path: ["orderId"], message: "请选择订单" });
    if (b.type === "return_card" && !b.skuId) ctx.addIssue({ code: "custom", path: ["skuId"], message: "请选择商品" });
    if (b.type === "coupon_card" && !b.couponId) ctx.addIssue({ code: "custom", path: ["couponId"], message: "请选择优惠券" });
    if (b.type === "product_card" && !b.productId) ctx.addIssue({ code: "custom", path: ["productId"], message: "请选择商品" });
    if (b.translatedText !== undefined && (b.type !== "text" || !b.translateTo)) ctx.addIssue({ code: "custom", path: ["translatedText"], message: "译文只能随文字消息和翻译目标语言一起提交" });
  });
export type SendBody = z.infer<typeof sendBody>;

export const TRANSLATE_TARGETS = ["ms", "en", "th", "vi", "id", "tl", "zh"] as const;
export const translateBody = z.object({ text: z.string().trim().min(1).max(2000), target: z.enum(TRANSLATE_TARGETS) });

// ── 响应 ──

export type HandlingState = "bot" | "awaiting_human" | "human" | "closed";
export type Stage = "presale" | "insale" | "aftersale" | "unknown";
export type ShopRef = { id: string; name: string; platform: "shopee" | "tiktok"; market: string };
export type MemberRef = { id: string; name: string };
export type TicketChip = { id: string; number: string; type: string; dueAt: string | null; overdue: boolean };

export type ConversationListItem = {
  id: string;
  shop: ShopRef;
  buyerName: string;
  /** 平台给的买家头像；没有或加载失败时界面按名字生成默认头像 */
  buyerAvatarUrl: string | null;
  preview: string;
  lastMessageAt: string | null;
  waitingSinceSec: number | null;
  pinned: boolean;
  overdue: boolean;
  handlingState: HandlingState;
  handoffReason: string | null;
  claimedBy: MemberRef | null;
  draftPending: boolean;
  stage: Stage;
  openTickets: TicketChip[];
};
export type ConversationCounts = Record<ConvView, number>;
export type ConversationList = { items: ConversationListItem[]; counts: ConversationCounts; nextCursor: string | null };

export type MessageItem = {
  id: string;
  direction: "in" | "out";
  senderRole: "buyer" | "agent" | "ai" | "platform_human" | "platform_bot" | "system";
  senderName: string | null;
  type: "text" | "image" | "order_card" | "product_card" | "return_card" | "logistics_card" | "coupon_card" | "sticker" | "video" | "other";
  text: string | null;
  originalText: string | null;
  translation: string | null;
  translationSource: "platform" | "shopilot" | null;
  payload: Record<string, unknown>;
  sendStatus: "sending" | "sent" | "failed" | null;
  sendError: string | null;
  sentAt: string;
  segmentId: string | null;
};

/**
 * Shopee「常见问题记录」（推送里的 bundle_message）：买家转人工前和 Shopee 商店 AI 助手的对话，存在这条系统消息的 payload.bundle。
 * ids 是平台成员消息 ID（64 位整数，按数字串保存）；pending 拉取中，ok 已拉到 items，failed 拉不到（error 写原因）。
 */
export type FaqRecord = { ids: string[]; status: "pending" | "ok" | "failed"; items?: FaqRecordItem[]; error?: string; fetchedAt?: string };
/** 成员消息：role 是买家或商店 AI 助手；product_rcmd 是助手推荐的商品（count 件）；other 是卡片等其他平台类型（rawType；商品卡带 productId，订单卡带 orderId） */
export type FaqRecordItem = {
  id: string;
  role: "buyer" | "bot";
  kind: "text" | "product_rcmd" | "image" | "other";
  text: string | null;
  translation: string | null;
  translationSource?: "platform" | "shopilot";
  count?: number;
  url?: string;
  rawType?: string;
  productId?: string;
  orderId?: string;
  sentAt: string;
};

/**
 * 商品卡片：价格为店铺币种现价，多规格时 priceMin 与 priceMax 不同；url 为平台商品页。
 * state：ok 已取到；loading 还在取（前端显示骨架、轮询 GET /api/v1/conversations/{id}/products）；unavailable 取不到，只显示商品 ID
 */
export type ProductCardInfo = {
  state: "ok" | "loading" | "unavailable";
  name: string | null;
  imageUrl: string | null;
  priceMin: string | null;
  priceMax: string | null;
  currency: string | null;
  url: string | null;
};

/** 草稿依据（REQ-KB-006）：available = false 表示资料已删除，只显示文件名、不能点开；依据不随消息发给买家 */
/**
 * 草稿依据：资料（kind = document，documentId）或问答（kind = qa，qaId，name 是第一个问法）。
 * available：资料未删除、问答仍是已发布；为 false 时只显示名字。
 */
export type DraftCitationItem = { kind: "document" | "qa"; documentId: string | null; qaId: string | null; name: string; available: boolean };

/**
 * 出稿用到的经验卡（REQ-KB-012）：标题、第几步与动作取出稿时的快照；archived = 卡已下架或删除（只显示文字、不能点开）。
 * action = ticket 的辅助草稿在工作台显示「按卡建工单」，ticketSummary 预填工单描述。
 */
export type DraftCardItem = { cardId: string | null; title: string; step: number; action: CardAction; reason: string; ticketSummary: string | null; archived: boolean };

export type DraftItem = {
  id: string;
  text: string;
  confidence: number;
  reason: string | null;
  mode: "assist" | "auto" | "shadow";
  status: string;
  triggerMessageId: string | null;
  createdAt: string;
  /** 模型判定资料不足（RULE-KB-003）；这样的出稿一律转人工，只会出现在影子回复里 */
  insufficient: boolean;
  citations: DraftCitationItem[];
  /** 影子回复的商户语言译文（REQ-AI-007）；不需要译、还没译好或翻译失败时为 null */
  translation: string | null;
  /** 用到的经验卡；没用卡时为 null */
  card: DraftCardItem | null;
};

export type ConversationDetail = {
  conversation: {
    id: string;
    /** readOnly：只读接入的店（消息从平台拉取，不能从 Shopilot 发送或操作平台）；externalShopId 与 appRegion 用来拼卖家后台的订单链接 */
    shop: ShopRef & { status: "connected" | "auth_expired" | "disconnected"; readOnly: boolean; externalShopId: string; appRegion: string | null };
    buyerName: string;
    buyerAvatarUrl: string | null;
    buyerExternalId: string;
    buyerKind: "buyer" | "affiliate";
    buyerLanguage: string | null;
    handlingState: HandlingState;
    handoffReason: string | null;
    claimedBy: MemberRef | null;
    version: number;
    pinned: boolean;
    waitingSinceSec: number | null;
    lastBuyerAt: string | null;
    responseSlaMinutes: number;
    overdue: boolean;
    /** 买家最后发言 7 天内才能发 */
    canReply: boolean;
    replyBlockedReason: string | null;
  };
  /** 只读接入的店：输入框上方的常驻提示（可以输入和试发，发送会显示失败）；普通店为 null */
  readOnlyNotice: string | null;
  segment: { id: string; stage: Stage; stageSource: "auto" | "manual" | "keyword"; stageBasis: string | null; startedAt: string } | null;
  messages: MessageItem[];
  /** 本页商品卡片涉及的商品，键为平台商品 ID；信息还没取到时 name 等为 null，链接照常给 */
  products: Record<string, ProductCardInfo>;
  /** 本页订单卡、物流卡、退货退款卡引用的订单（按平台订单号从订单镜像取，不限买家与时间）；镜像里没有的不出现 */
  cardOrders: BuyerOrder[];
  hasMore: boolean;
  draft: DraftItem | null;
  shadowDrafts: DraftItem[] | null;
  capabilities: { cards: string[]; productCard: { enabled: boolean; reason?: string }; coupons: boolean; endSession: boolean; maxTextLength: number; image: boolean };
  events: Array<{ at: string; text: string; actorName: string }>;
  openTickets: TicketChip[];
  history: Array<{ id: string; stage: Stage; startedAt: string; endedAt: string | null; endReason: string | null; claimedBy: string | null; messages: number }>;
  permissions: { canClaim: boolean; canUnclaim: boolean; canSend: boolean; canTransfer: boolean; canClose: boolean; canChangeStage: boolean; canIgnoreDraft: boolean };
};

export type BuyerOrder = {
  id: string;
  externalOrderId: string;
  status: string;
  statusGroup: string;
  total: string;
  currency: string;
  items: Array<{ name: string; sku?: string; skuId?: string; qty: number; unitPrice: string; image?: string }>;
  shipByAt: string | null;
  createdAt: string;
  tracking: { trackingNo?: string; carrier?: string; packageId?: string; events: Array<{ at: string; text: string }> } | null;
  recipient: { name?: string; phone?: string; address?: string; masked: boolean } | null;
  afterSales: Array<{ id: string; kind: "return" | "cancel"; externalId: string; platformStatus: string; sellerDueAt: string | null; reason: string | null; open: boolean }>;
};
export type BuyerPanel = {
  buyer: { name: string; externalId: string; language: string | null; avatarUrl: string | null };
  orders: BuyerOrder[];
  totals: { count180d: number; amount180d: string; currency: string | null };
  piiMasked: boolean;
  syncedAt: string | null;
};

/**
 * 店铺商品目录的一项（「商品」页签）：价格为店铺币种现价，多规格时 priceMin 与 priceMax 不同；
 * stock 为各规格可售库存之和，平台没给时为 null；skus 为卖家 SKU（主 SKU 与各规格）；url 为买家可见的商品页
 */
export type ShopProduct = {
  productId: string;
  name: string;
  imageUrl: string | null;
  priceMin: string | null;
  priceMax: string | null;
  currency: string | null;
  stock: number | null;
  skus: string[];
  url: string | null;
};
/** truncated：在售商品超过上限，只列了前面一部分 */
export type ShopProducts = { items: ShopProduct[]; truncated: boolean; fetchedAt: string };

export type SendResult = { message: MessageItem };
export type CouponOption = { couponId: string; title: string; discount: string; endsAt: string | null };
export type UploadedFile = { id: string; url: string; width: number | null; height: number | null; kind: "image" | "video" };
