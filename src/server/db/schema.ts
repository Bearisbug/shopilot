// Shopilot 业务库结构。字段定义以 docs/DESIGN.md §9 数据字典为准；改字段先改设计文档。
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  date,
  index,
  inet,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";
import { v7 as uuidv7 } from "uuid";
import type { BenchAnswer, BenchRunBody, PracticeLine, PracticeReview } from "@/contracts/bench";
import type { LevelOverrides } from "../../lib/permissions";
import type { Cell } from "../../lib/scope";
import type { AgentRunStep } from "../../contracts/agent";
import type { AssistantActionField, AssistantActionPayload, AssistantActionResult } from "../../contracts/assistant";
import type { CardBenefit, CardContent, CardReviewEvidence, CardStep, DraftCardInfo, LearningMessage, LearningRetest, LearningSimilar, LearningTest } from "../../contracts/cards";
import type { IssueFacets } from "../../contracts/issues";
import type { VocAskIntent, VocBriefFacts, VocBriefText } from "../../contracts/voc-ai";
import type { KnowledgeMarket, QaVariant } from "../../contracts/knowledge";
import type { DupAdvice, DupScanStats, KbChange, KbChangeBase, KbUndo } from "../../contracts/kb-check";
import type { BundleItem, ProductAttr, ProductDontSay, ProductParam, ProductPoint } from "../../contracts/products";
import type { QuickReplyVariant } from "../../contracts/reception";
import type { VocTrendPoint } from "../../contracts/voc";
import type { VocImpactLite, VocMeasure, VocQuoteRef } from "../../contracts/voc-v2";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const id = () => uuid("id").primaryKey().$defaultFn(() => uuidv7());
const createdAt = () => ts("created_at").notNull().defaultNow();
const updatedAt = () => ts("updated_at");
const merchantRef = () => uuid("merchant_id").notNull().references(() => merchant.id, { onDelete: "cascade" });

// ---------- Better Auth（账号、会话、凭据、两步验证） ----------

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  twoFactorEnabled: boolean("two_factor_enabled").default(false),
  createdAt: createdAt(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: ts("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    activeMerchantId: uuid("active_merchant_id"),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: ts("access_token_expires_at"),
  refreshTokenExpiresAt: ts("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: createdAt(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: ts("expires_at").notNull(),
  createdAt: createdAt(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const twoFactor = pgTable("two_factor", {
  id: text("id").primaryKey(),
  secret: text("secret").notNull(),
  backupCodes: text("backup_codes").notNull(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  verified: boolean("verified").default(true),
  failedVerificationCount: integer("failed_verification_count").default(0),
  lockedUntil: ts("locked_until"),
});

// ---------- 租户与成员 ----------

export type SecurityPolicy = {
  requireTwoFactorAdmins: boolean;
  requireTwoFactorAll: boolean;
  sessionMaxHours: 8 | 12 | 24 | 168;
  ipRestrictionOn: boolean;
  ipAllowlist: string[];
};

export const merchant = pgTable("merchant", {
  id: id(),
  name: text("name").notNull(),
  timezone: text("timezone").notNull(),
  language: text("language").notNull().default("zh-CN"),
  billingEmail: text("billing_email"),
  ownerUserId: text("owner_user_id").notNull().references(() => user.id),
  status: text("status", { enum: ["active", "pending_deletion", "deleted"] }).notNull().default("active"),
  purgeAt: ts("purge_at"),
  securityPolicy: jsonb("security_policy").$type<SecurityPolicy>().notNull(),
  retentionDays: integer("retention_days").notNull().default(365),
  ticketAutoCloseDays: integer("ticket_auto_close_days").default(7),
  invoiceInfo: jsonb("invoice_info").$type<{ companyName: string; taxId?: string; address: string; email: string } | null>(),
  lastPurgeAt: ts("last_purge_at"),
  /** Agent 改卡直接生效被暂停的时间与原因（11.20）：周指标连续回落时写入，只由管理员恢复时清空 */
  agentAutoapplyPausedAt: ts("agent_autoapply_paused_at"),
  agentAutoapplyPauseReason: text("agent_autoapply_pause_reason"),
  /** 推送地址里的商户专属码：`/api/webhooks/{platform}/<webhook_key>`，接入一开始就能把地址填进平台后台 */
  webhookKey: text("webhook_key")
    .notNull()
    .unique()
    .default(sql`replace(gen_random_uuid()::text, '-', '')`),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const membership = pgTable(
  "membership",
  {
    id: id(),
    merchantId: merchantRef(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["admin", "lead", "agent"] }).notNull(),
    status: text("status", { enum: ["active", "disabled"] }).notNull().default("active"),
    /** 和角色默认不同的模块档位；空 = 全按角色默认 */
    levelOverrides: jsonb("level_overrides").$type<LevelOverrides | null>(),
    /** 按档位分权限之前就是组长：知识库默认是「能改共用内容」，界面不标成调整过 */
    legacyLead: boolean("legacy_lead").notNull().default(false),
    preferences: jsonb("preferences").$type<{ desktopNotify: boolean; sound: boolean }>().notNull().default({ desktopNotify: false, sound: true }),
    disabledAt: ts("disabled_at"),
    lastSeenAt: ts("last_seen_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("membership_merchant_user_uq").on(t.merchantId, t.userId)],
);

export const membershipShop = pgTable(
  "membership_shop",
  {
    membershipId: uuid("membership_id").notNull().references(() => membership.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id").notNull().references(() => shop.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.membershipId, t.shopId] })],
);

/**
 * 新手指南（REQ-GUIDE-001）：每个成员身份一行。没有这一行表示从没动过，默认展开；
 * 上线迁移给当时已有的成员身份补了当时角色的 closed，不自动弹出，可从帮助里打开。
 * 各项是否完成按真实数据现算，这里只存显示状态、跳过的项、走完引导即算完成的项和全部完成的时间。
 * 显示状态与完成时间每个角色一份（view、completed_at 是员工清单的），换角色后互不覆盖；跳过与引导按项 ID 记，三种角色共用。
 */
export const memberGuide = pgTable("member_guide", {
  membershipId: uuid("membership_id")
    .primaryKey()
    .references(() => membership.id, { onDelete: "cascade" }),
  merchantId: merchantRef(),
  view: text("view", { enum: ["open", "collapsed", "closed"] }).notNull().default("open"),
  skipped: text("skipped").array().notNull().default(sql`'{}'::text[]`),
  toured: text("toured").array().notNull().default(sql`'{}'::text[]`),
  completedAt: ts("completed_at"),
  leadView: text("lead_view", { enum: ["open", "collapsed", "closed"] }).notNull().default("open"),
  leadCompletedAt: ts("lead_completed_at"),
  adminView: text("admin_view", { enum: ["open", "collapsed", "closed"] }).notNull().default("open"),
  adminCompletedAt: ts("admin_completed_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** 负责范围勾选的格子（国家 × 平台）：新接的店符合格子就自动加进 membership_shop。实际负责哪些店只看 membership_shop */
export const membershipScope = pgTable(
  "membership_scope",
  {
    membershipId: uuid("membership_id").notNull().references(() => membership.id, { onDelete: "cascade" }),
    market: text("market").notNull(),
    platform: text("platform", { enum: ["shopee", "tiktok"] }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.membershipId, t.market, t.platform] })],
);

/** 每个国家 × 平台的主负责人：没指定负责人、需升级、原负责人被停用的工单给他；没有行时给所有者 */
export const marketHead = pgTable(
  "market_head",
  {
    merchantId: merchantRef(),
    market: text("market").notNull(),
    platform: text("platform", { enum: ["shopee", "tiktok"] }).notNull(),
    membershipId: uuid("membership_id").notNull().references(() => membership.id, { onDelete: "cascade" }),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.merchantId, t.market, t.platform] })],
);

export const invitation = pgTable(
  "invitation",
  {
    id: id(),
    merchantId: merchantRef(),
    email: text("email").notNull(),
    role: text("role", { enum: ["admin", "lead", "agent"] }).notNull(),
    shopIds: jsonb("shop_ids").$type<string[]>().notNull().default([]),
    /** 勾选的格子，写成「MY:shopee」 */
    cells: jsonb("cells").$type<Cell[]>().notNull().default([]),
    levelOverrides: jsonb("level_overrides").$type<LevelOverrides | null>(),
    tokenHash: text("token_hash").notNull().unique(),
    status: text("status", { enum: ["pending", "accepted", "revoked", "expired"] }).notNull().default("pending"),
    expiresAt: ts("expires_at").notNull(),
    invitedBy: uuid("invited_by").references(() => membership.id, { onDelete: "set null" }),
    acceptedAt: ts("accepted_at"),
    createdAt: createdAt(),
  },
  (t) => [index("invitation_merchant_idx").on(t.merchantId, t.status)],
);

export const loginEvent = pgTable(
  "login_event",
  {
    id: id(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    merchantId: uuid("merchant_id").references(() => merchant.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    result: text("result", { enum: ["success", "failure"] }).notNull(),
    reason: text("reason", { enum: ["bad_password", "unknown_email", "locked", "ip_blocked", "disabled", "two_factor_failed"] }),
    ip: inet("ip"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [index("login_event_email_idx").on(t.email, t.createdAt), index("login_event_merchant_idx").on(t.merchantId, t.createdAt)],
);

export const ownershipTransfer = pgTable("ownership_transfer", {
  id: id(),
  merchantId: merchantRef(),
  fromUserId: text("from_user_id").notNull().references(() => user.id),
  toUserId: text("to_user_id").notNull().references(() => user.id),
  tokenHash: text("token_hash").notNull().unique(),
  status: text("status", { enum: ["pending", "accepted", "cancelled", "expired"] }).notNull().default("pending"),
  expiresAt: ts("expires_at").notNull(),
  acceptedAt: ts("accepted_at"),
  createdAt: createdAt(),
});

// ---------- 平台接入 ----------

export type Platform = "shopee" | "tiktok";
export type ReceptionMode = "off" | "shadow" | "assist" | "auto";

export const platformApp = pgTable(
  "platform_app",
  {
    id: id(),
    merchantId: merchantRef(),
    platform: text("platform", { enum: ["shopee", "tiktok"] }).notNull(),
    appKey: text("app_key").notNull(),
    secretEnc: text("secret_enc").notNull(),
    pushKeyEnc: text("push_key_enc"),
    /** TikTok：Partner Center 应用详情里的 Service ID，拼卖家授权链接用 */
    serviceId: text("service_id"),
    /** 只读接入：凭证借用自其他系统（如现网 Obsbot v2），Shopilot 对这个应用只调读接口，不刷新 token、不改平台设置 */
    readOnly: boolean("read_only").notNull().default(false),
    keyExpiresAt: date("key_expires_at"),
    apiHost: text("api_host"),
    region: text("region"),
    status: text("status", { enum: ["unverified", "verified", "invalid"] }).notNull().default("unverified"),
    callbackState: text("callback_state", { enum: ["unset", "set", "already_ours", "other_needs_confirm", "failed"] }).notNull().default("unset"),
    callbackCurrent: text("callback_current"),
    verifiedAt: ts("verified_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("platform_app_merchant_platform_uq").on(t.merchantId, t.platform)],
);

export const connectDraft = pgTable(
  "connect_draft",
  {
    id: id(),
    merchantId: merchantRef(),
    platform: text("platform", { enum: ["shopee", "tiktok"] }).notNull(),
    step: text("step", { enum: ["platform", "guide", "credentials", "auth", "probe", "done"] }).notNull().default("platform"),
    checklist: jsonb("checklist").$type<Record<string, boolean>>().notNull().default({}),
    initialMode: text("initial_mode", { enum: ["shadow", "off"] }).notNull().default("shadow"),
    /** 本次接入已授权、尚未「完成接入」的店铺（检查页与 API-SHOP-007 的范围） */
    shopIds: jsonb("shop_ids").$type<string[]>().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("connect_draft_merchant_platform_uq").on(t.merchantId, t.platform)],
);

export const oauthState = pgTable("oauth_state", {
  id: text("id").primaryKey(),
  merchantId: merchantRef(),
  membershipId: uuid("membership_id").notNull().references(() => membership.id, { onDelete: "cascade" }),
  platform: text("platform", { enum: ["shopee", "tiktok"] }).notNull(),
  shopId: uuid("shop_id"),
  shopRegion: text("shop_region"),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
  result: jsonb("result").$type<{ ok: boolean; reason?: string; shopIds?: string[]; renewed?: number; codeHash?: string }>(),
  createdAt: createdAt(),
});

export type ShopCapabilities = {
  chat: boolean;
  chatReason?: string;
  orders: boolean;
  ordersReason?: string;
  piiMasked: boolean;
  productScope: boolean;
  cards: Array<"order_card" | "logistics_card" | "return_card" | "product_card">;
  coupons: boolean;
  endSession: boolean;
  maxTextLength: number;
};

export const shop = pgTable(
  "shop",
  {
    id: id(),
    merchantId: merchantRef(),
    platformAppId: uuid("platform_app_id").notNull().references(() => platformApp.id, { onDelete: "cascade" }),
    platform: text("platform", { enum: ["shopee", "tiktok"] }).notNull(),
    externalShopId: text("external_shop_id").notNull(),
    shopCipher: text("shop_cipher"),
    name: text("name").notNull(),
    market: text("market").notNull(),
    mainAccountId: text("main_account_id"),
    status: text("status", { enum: ["connected", "auth_expired", "disconnected"] }).notNull().default("connected"),
    accessTokenEnc: text("access_token_enc"),
    refreshTokenEnc: text("refresh_token_enc"),
    accessExpiresAt: ts("access_expires_at"),
    authExpiresAt: ts("auth_expires_at"),
    authRemindedAt: jsonb("auth_reminded_at").$type<string[]>().notNull().default([]),
    capabilities: jsonb("capabilities").$type<ShopCapabilities>().notNull(),
    lastInboundAt: ts("last_inbound_at"),
    /** 只读店为实时轮询的最新消息时间，普通 Shopee 店为上次成功核对的截止时间 */
    pullCursorAt: ts("pull_cursor_at"),
    backfill: jsonb("backfill").$type<{ state: "pending" | "running" | "done" | "failed"; conversations: number; orders: number; error?: string }>().notNull().default({ state: "pending", conversations: 0, orders: 0 }),
    metrics: jsonb("metrics").$type<Record<string, unknown> | null>(),
    metricsAt: ts("metrics_at"),
    connectedAt: ts("connected_at"),
    disconnectedAt: ts("disconnected_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("shop_app_external_uq").on(t.platformAppId, t.externalShopId), index("shop_merchant_idx").on(t.merchantId)],
);

export const shopReception = pgTable("shop_reception", {
  shopId: uuid("shop_id").primaryKey().references(() => shop.id, { onDelete: "cascade" }),
  merchantId: merchantRef(),
  modeInHours: text("mode_in_hours", { enum: ["off", "shadow", "assist", "auto"] }).notNull().default("off"),
  modeOffHours: text("mode_off_hours", { enum: ["off", "shadow", "assist", "auto"] }).notNull().default("off"),
  /** 「AI 读图片和卡片」（REQ-AI-004）：开着时买家只发商品卡、订单卡、图片也由 AI 出稿，关着时非文字消息一律转人工 */
  readNonText: boolean("read_non_text").notNull().default(false),
  updatedAt: updatedAt(),
});

export const shopEvent = pgTable(
  "shop_event",
  {
    id: id(),
    merchantId: merchantRef(),
    shopId: uuid("shop_id").notNull().references(() => shop.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    text: text("text").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("shop_event_shop_idx").on(t.shopId, t.createdAt)],
);

export const assistRequest = pgTable("assist_request", {
  id: id(),
  merchantId: merchantRef(),
  platform: text("platform", { enum: ["shopee", "tiktok"] }).notNull(),
  stuckStep: text("stuck_step").notNull(),
  slot: text("slot").notNull(),
  contactChannel: text("contact_channel").notNull(),
  contact: text("contact").notNull(),
  note: text("note"),
  createdBy: uuid("created_by").references(() => membership.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

export const inboundEvent = pgTable(
  "inbound_event",
  {
    id: id(),
    merchantId: uuid("merchant_id").references(() => merchant.id, { onDelete: "cascade" }),
    platformAppId: uuid("platform_app_id").notNull().references(() => platformApp.id, { onDelete: "cascade" }),
    platform: text("platform", { enum: ["shopee", "tiktok"] }).notNull(),
    shopId: uuid("shop_id"),
    externalEventId: text("external_event_id").notNull(),
    eventType: text("event_type").notNull(),
    payload: jsonb("payload").notNull(),
    status: text("status", { enum: ["queued", "processing", "done", "ignored", "failed"] }).notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    leaseUntil: ts("lease_until"),
    receivedAt: ts("received_at").notNull().defaultNow(),
    processedAt: ts("processed_at"),
  },
  (t) => [uniqueIndex("inbound_event_app_ext_uq").on(t.platformAppId, t.externalEventId), index("inbound_event_status_idx").on(t.status, t.receivedAt)],
);

// ---------- 会话 ----------

export type HandlingState = "bot" | "awaiting_human" | "human" | "closed";
export type Stage = "presale" | "insale" | "aftersale" | "unknown";

export const conversation = pgTable(
  "conversation",
  {
    id: id(),
    merchantId: merchantRef(),
    shopId: uuid("shop_id").notNull().references(() => shop.id, { onDelete: "cascade" }),
    platform: text("platform", { enum: ["shopee", "tiktok"] }).notNull(),
    externalConversationId: text("external_conversation_id").notNull(),
    buyerExternalId: text("buyer_external_id").notNull(),
    buyerName: text("buyer_name").notNull(),
    buyerKind: text("buyer_kind", { enum: ["buyer", "affiliate"] }).notNull().default("buyer"),
    buyerLanguage: text("buyer_language"),
    /** 平台给的买家头像地址（Shopee 会话列表 to_avatar、TikTok 参与者 avatar）；TikTok 的是带过期参数的 CDN 链接，每次拉到会话或消息时刷新 */
    buyerAvatarUrl: text("buyer_avatar_url"),
    handlingState: text("handling_state", { enum: ["bot", "awaiting_human", "human", "closed"] }).notNull(),
    claimedBy: uuid("claimed_by").references(() => membership.id, { onDelete: "set null" }),
    claimedAt: ts("claimed_at"),
    handoffReason: text("handoff_reason"),
    currentSegmentId: uuid("current_segment_id"),
    externalSessionId: text("external_session_id"),
    lastMessageAt: ts("last_message_at"),
    lastBuyerAt: ts("last_buyer_at"),
    lastAgentAt: ts("last_agent_at"),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("conversation_shop_ext_uq").on(t.shopId, t.externalConversationId),
    index("conversation_merchant_state_idx").on(t.merchantId, t.handlingState, t.lastMessageAt),
    index("conversation_buyer_idx").on(t.shopId, t.buyerExternalId),
  ],
);

/** 商品卡片用的商品信息缓存：按店铺 + 平台商品 ID，24 小时内复用；取不到（无商品权限、商品已删、接口失败）记 unavailable，同样 24 小时后再试 */
export const productInfo = pgTable(
  "product_info",
  {
    id: id(),
    merchantId: merchantRef(),
    shopId: uuid("shop_id").notNull().references(() => shop.id, { onDelete: "cascade" }),
    externalProductId: text("external_product_id").notNull(),
    status: text("status", { enum: ["ok", "unavailable"] }).notNull(),
    /** platform：平台商品接口；order：没有商品权限时借用本店订单里同一商品的名称、图片、单价 */
    source: text("source", { enum: ["platform", "order"] }).notNull().default("platform"),
    name: text("name"),
    imageUrl: text("image_url"),
    priceMin: text("price_min"),
    priceMax: text("price_max"),
    currency: text("currency"),
    fetchedAt: ts("fetched_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("product_info_shop_product_uq").on(t.shopId, t.externalProductId)],
);

export const segment = pgTable(
  "segment",
  {
    id: id(),
    merchantId: merchantRef(),
    conversationId: uuid("conversation_id").notNull().references(() => conversation.id, { onDelete: "cascade" }),
    stage: text("stage", { enum: ["presale", "insale", "aftersale", "unknown"] }).notNull(),
    stageSource: text("stage_source", { enum: ["auto", "manual", "keyword"] }).notNull().default("auto"),
    stageBasis: text("stage_basis"),
    startedAt: ts("started_at").notNull(),
    endedAt: ts("ended_at"),
    endReason: text("end_reason", { enum: ["resolved", "idle", "backfill", "shop_disconnected"] }),
    firstClaimedBy: uuid("first_claimed_by").references(() => membership.id, { onDelete: "set null" }),
    firstBuyerAt: ts("first_buyer_at"),
    firstHumanReplyAt: ts("first_human_reply_at"),
    firstReplyInHours: boolean("first_reply_in_hours"),
    /** 开段时该店的当前接待模式（看板 AI 接待段 = assist / auto）；为空是迁移 0010 推断不了的旧段 */
    openMode: text("open_mode", { enum: ["off", "shadow", "assist", "auto"] }),
    handedOff: boolean("handed_off").notNull().default(false),
    /** 本段转人工（11.1 handoff）的时刻；人工首响在 AI 回过买家的段从这里起算 */
    handedOffAt: ts("handed_off_at"),
    aiReplied: boolean("ai_replied").notNull().default(false),
    humanReplied: boolean("human_replied").notNull().default(false),
    aiResolved: boolean("ai_resolved").notNull().default(false),
    backfilled: boolean("backfilled").notNull().default(false),
    remindedAt: ts("reminded_at"),
    handoverTicketed: boolean("handover_ticketed").notNull().default(false),
    /** 看板「问题提取」：AI 写的一句中文问题总结与归到的问题类别；提取时刻早于段内最后一条买家消息时会重新提取 */
    issueSummary: text("issue_summary"),
    issueCategoryId: uuid("issue_category_id").references(() => issueCategory.id, { onDelete: "set null" }),
    issueExtractedAt: ts("issue_extracted_at"),
    /** 同一次提取写的二级类别、客户诉求（ISSUE_APPEALS 的代码）、功能 / 需求 / 竞品；为空是这一版提取之前的段 */
    issueSubcategoryId: uuid("issue_subcategory_id").references((): AnyPgColumn => issueSubcategory.id, { onDelete: "set null" }),
    issueAppeal: text("issue_appeal"),
    issueFacets: jsonb("issue_facets").$type<IssueFacets>(),
    /** 写这次提取结果的提示词版本（ISSUE_EXTRACT_VERSION）；为空是旧版提取，历史重提取按它挑段，重跑不会重复处理 */
    issueExtractVersion: integer("issue_extract_version"),
  },
  (t) => [index("segment_conversation_idx").on(t.conversationId), index("segment_merchant_started_idx").on(t.merchantId, t.startedAt)],
);

/** 看板问题类别：商户内名称唯一；内置「其他」不能改名、删除，删除别的类别时其中会话段归到「其他」 */
export const issueCategory = pgTable(
  "issue_category",
  {
    id: id(),
    merchantId: merchantRef(),
    name: text("name").notNull(),
    builtin: boolean("builtin").notNull().default(false),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("issue_category_name_uq").on(t.merchantId, t.name), uniqueIndex("issue_category_builtin_uq").on(t.merchantId).where(sql`builtin`)],
);

/** 二级问题类别：挂在一个一级类别下，商户维护；一级删除时一起删，段上的二级置空 */
export const issueSubcategory = pgTable(
  "issue_subcategory",
  {
    id: id(),
    merchantId: merchantRef(),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => issueCategory.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("issue_subcategory_name_uq").on(t.categoryId, t.name)],
);

export type MessagePayload = {
  orderId?: string;
  packageId?: string;
  skuId?: string;
  productId?: string;
  productName?: string;
  couponId?: string;
  couponTitle?: string;
  fileId?: string;
  url?: string;
  width?: number;
  height?: number;
  [k: string]: unknown;
};

export const message = pgTable(
  "message",
  {
    id: id(),
    merchantId: merchantRef(),
    conversationId: uuid("conversation_id").notNull().references(() => conversation.id, { onDelete: "cascade" }),
    segmentId: uuid("segment_id").references(() => segment.id, { onDelete: "set null" }),
    externalMessageId: text("external_message_id"),
    direction: text("direction", { enum: ["in", "out"] }).notNull(),
    senderRole: text("sender_role", { enum: ["buyer", "agent", "ai", "platform_human", "platform_bot", "system"] }).notNull(),
    sentBy: uuid("sent_by").references(() => membership.id, { onDelete: "set null" }),
    type: text("type", { enum: ["text", "image", "order_card", "product_card", "return_card", "logistics_card", "coupon_card", "sticker", "video", "other"] }).notNull(),
    text: text("text"),
    originalText: text("original_text"),
    translation: text("translation"),
    translationSource: text("translation_source", { enum: ["platform", "shopilot"] }),
    payload: jsonb("payload").$type<MessagePayload>(),
    clientRequestId: text("client_request_id"),
    sendStatus: text("send_status", { enum: ["sending", "sent", "failed"] }),
    sendError: text("send_error"),
    sentAt: ts("sent_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("message_client_req_uq").on(t.conversationId, t.clientRequestId),
    uniqueIndex("message_external_uq").on(t.conversationId, t.externalMessageId),
    index("message_conversation_sent_idx").on(t.conversationId, t.sentAt),
    // 全局搜索按正文 ILIKE（API-SEARCH-001）；需要 pg_trgm 扩展（迁移首行创建）
    index("message_text_trgm_idx").using("gin", sql`${t.text} gin_trgm_ops`),
  ],
);

/** 检索快照（DESIGN §9.3 draft.retrieval）；检索还走 AI Search 时的旧快照里有 vector_only（纯向量重试），一路可能记两条 */
export type DraftRetrieval = {
  rewrittenQuery: string | null;
  routes: Array<{ kind: "rewritten" | "original"; mode: "hybrid" | "keyword_only"; latencyMs: number; error?: string; hits: Array<{ chunkId: string; documentId: string; score: number }> }>;
  merged: Array<{ n: number; chunkId: string; documentId: string }>;
  degraded: boolean;
  degradedReason?: string;
  latencyMs: number;
  /** 问答检索：两路命中（余弦距离）与合并后的编号；问答排在资料前面 */
  qa?: { latencyMs: number; error?: string; productIds: string[]; hits: Array<{ route: "rewritten" | "original"; qaId: string; distance: number }>; merged: Array<{ n: number; qaId: string }> };
  /** 经验卡候选：两路命中与交给模型的卡（K1…，active 是本段正在用的卡） */
  cards?: {
    latencyMs: number;
    error?: string;
    hits: Array<{ route: "rewritten" | "original"; cardId: string; distance: number }>;
    candidates: Array<{ key: string; cardId: string; version: number; distance: number | null; active: boolean }>;
  };
};
/** 依据：资料（documentId）或问答（kind = qa、qaId，name 取第一个问法）；没有 kind 的旧行都是资料 */
export type DraftCitation = { n: number; kind?: "document" | "qa"; documentId?: string; qaId?: string; name: string };

export const draft = pgTable(
  "draft",
  {
    id: id(),
    merchantId: merchantRef(),
    conversationId: uuid("conversation_id").notNull().references(() => conversation.id, { onDelete: "cascade" }),
    segmentId: uuid("segment_id").references(() => segment.id, { onDelete: "set null" }),
    triggerMessageId: uuid("trigger_message_id").references(() => message.id, { onDelete: "set null" }),
    mode: text("mode", { enum: ["shadow", "assist", "auto"] }).notNull(),
    text: text("text").notNull(),
    confidence: numeric("confidence", { precision: 3, scale: 2, mode: "number" }).notNull(),
    handoff: boolean("handoff").notNull().default(false),
    reason: text("reason"),
    status: text("status", { enum: ["generated", "shadow", "sent", "edited_sent", "ignored", "failed", "expired", "superseded"] }).notNull(),
    disposedBy: uuid("disposed_by").references(() => membership.id, { onDelete: "set null" }),
    disposedAt: ts("disposed_at"),
    sentMessageId: uuid("sent_message_id"),
    editDistance: integer("edit_distance"),
    model: text("model").notNull(),
    latencyMs: integer("latency_ms").notNull(),
    /** 模型判定订单事实与资料片段都不足以回答（RULE-KB-003） */
    insufficient: boolean("insufficient").notNull().default(false),
    /** 检索快照：商户有对该店可用的资料时写入，只存分块 ID 与分数 */
    retrieval: jsonb("retrieval").$type<DraftRetrieval | null>(),
    /** 依据：模型声明用到、且在合并结果里的资料，name 是出稿时的文件名快照 */
    citations: jsonb("citations").$type<DraftCitation[] | null>(),
    /** 影子回复的商户语言译文（draft.translate 写入）；不需要译或翻译失败时为空 */
    translation: text("translation"),
    /** 出稿用到的经验卡；卡删了置空，card 快照仍在 */
    cardId: uuid("card_id").references((): AnyPgColumn => experienceCard.id, { onDelete: "set null" }),
    card: jsonb("card").$type<DraftCardInfo | null>(),
    createdAt: createdAt(),
  },
  (t) => [
    index("draft_conversation_idx").on(t.conversationId, t.createdAt),
    index("draft_merchant_created_idx").on(t.merchantId, t.createdAt),
    index("draft_card_idx").on(t.cardId, t.createdAt),
  ],
);

export const file = pgTable("file", {
  id: id(),
  merchantId: merchantRef(),
  kind: text("kind", { enum: ["chat_image", "chat_video", "invoice_pdf", "invoice_png", "export_zip", "invoice_logo", "knowledge_source"] }).notNull(),
  path: text("path").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  width: integer("width"),
  height: integer("height"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
});

// ---------- 订单、售后、发票 ----------

/** image：商品图地址；补图任务取过但平台没给图时记为空串，不再重取 */
/** sku 是规格名（如 Black）；sellerSku 是卖家 SKU 原文（物料编码），对应产品清单的 code */
export type OrderItem = { name: string; sku?: string; sellerSku?: string; productId?: string; skuId?: string; qty: number; unitPrice: string; image?: string };
/** 付款信息（开票用）：shippingFee 买家付的运费（Shopee 订单详情不给，缺省）；paidAt 付款时间 ISO */
export type OrderPayment = { shippingFee?: string; method?: string; paidAt?: string };

export const order = pgTable(
  "order",
  {
    id: id(),
    merchantId: merchantRef(),
    shopId: uuid("shop_id").notNull().references(() => shop.id, { onDelete: "cascade" }),
    platform: text("platform", { enum: ["shopee", "tiktok"] }).notNull(),
    externalOrderId: text("external_order_id").notNull(),
    buyerExternalId: text("buyer_external_id"),
    buyerName: text("buyer_name"),
    platformStatus: text("platform_status").notNull(),
    statusGroup: text("status_group", { enum: ["unpaid", "to_ship", "shipped", "delivered", "completed", "cancelled", "in_cancel", "returning"] }).notNull(),
    totalAmount: numeric("total_amount", { precision: 14, scale: 2 }).notNull(),
    currency: text("currency").notNull(),
    items: jsonb("items").$type<OrderItem[]>().notNull().default([]),
    shipByAt: ts("ship_by_at"),
    recipient: jsonb("recipient").$type<{ name?: string; phone?: string; address?: string; masked: boolean } | null>(),
    tracking: jsonb("tracking").$type<{ trackingNo?: string; carrier?: string; packageId?: string; events: Array<{ at: string; text: string }> } | null>(),
    deadlines: jsonb("deadlines").$type<Record<string, string> | null>(),
    payment: jsonb("payment").$type<OrderPayment | null>(),
    platformCreatedAt: ts("platform_created_at").notNull(),
    platformUpdatedAt: ts("platform_updated_at"),
    /** 真实发货时间：Shopee 揽收完成 pickup_done_time，TikTok 转运输中 collection_time；平台没给为空 */
    shippedAt: ts("shipped_at"),
    /** 发货时间回填任务查过平台的时刻（查过但平台没给时 shippedAt 仍为空，不再重查） */
    shipCheckedAt: ts("ship_checked_at"),
    syncedAt: ts("synced_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("order_shop_ext_uq").on(t.shopId, t.externalOrderId),
    index("order_buyer_idx").on(t.shopId, t.buyerExternalId),
    index("order_merchant_created_idx").on(t.merchantId, t.platformCreatedAt),
    index("order_merchant_shipped_idx").on(t.merchantId, t.shippedAt),
  ],
);

export const afterSale = pgTable(
  "after_sale",
  {
    id: id(),
    merchantId: merchantRef(),
    shopId: uuid("shop_id").notNull().references(() => shop.id, { onDelete: "cascade" }),
    platform: text("platform", { enum: ["shopee", "tiktok"] }).notNull(),
    kind: text("kind", { enum: ["return", "cancel"] }).notNull(),
    externalId: text("external_id").notNull(),
    externalOrderId: text("external_order_id").notNull(),
    orderId: uuid("order_id").references(() => order.id, { onDelete: "set null" }),
    buyerExternalId: text("buyer_external_id"),
    platformStatus: text("platform_status").notNull(),
    nextAction: text("next_action"),
    sellerDueAt: ts("seller_due_at"),
    dueField: text("due_field"),
    reason: text("reason"),
    amount: numeric("amount", { precision: 14, scale: 2 }),
    currency: text("currency"),
    raw: jsonb("raw"),
    platformUpdatedAt: ts("platform_updated_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("after_sale_shop_kind_ext_uq").on(t.shopId, t.kind, t.externalId), index("after_sale_order_idx").on(t.shopId, t.externalOrderId)],
);

/** 开具时的卖方快照（开票资料合并后的值） */
export type InvoiceSeller = {
  legalName?: string;
  registrationNo?: string;
  taxIdLabel?: string;
  taxId?: string;
  address?: string;
  phone?: string;
  email?: string;
  website?: string;
  notes?: string;
  logoFileId?: string;
};

/** subtotal 商品小计；tax 税额；total 含税合计。shipping 起的字段是开具时的金额快照，早期记录没有 */
export type InvoiceFields = {
  buyerName: string;
  address: string;
  email?: string;
  taxId?: string;
  items: Array<{ name: string; sku?: string; qty: number; unitPrice: string }>;
  currency: string;
  subtotal: string;
  tax: string;
  total: string;
  notes?: string;
  shipping?: string;
  discount?: string;
  fees?: string;
  taxName?: string;
  taxRate?: string;
  taxInclusive?: boolean;
  amountPaid?: string;
  paidAt?: string;
  paymentMethod?: string;
  seller?: InvoiceSeller;
};

export const invoice = pgTable(
  "invoice",
  {
    id: id(),
    merchantId: merchantRef(),
    shopId: uuid("shop_id").notNull().references(() => shop.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["invoice", "receipt"] }).notNull(),
    number: text("number").notNull(),
    orderId: uuid("order_id").references(() => order.id, { onDelete: "set null" }),
    conversationId: uuid("conversation_id").references(() => conversation.id, { onDelete: "set null" }),
    fields: jsonb("fields").$type<InvoiceFields>().notNull(),
    pdfFileId: uuid("pdf_file_id"),
    imageFileId: uuid("image_file_id"),
    chatStatus: text("chat_status", { enum: ["skipped", "pending", "sent", "failed"] }).notNull(),
    chatError: text("chat_error"),
    chatMessageId: uuid("chat_message_id"),
    emailStatus: text("email_status", { enum: ["skipped", "pending", "sent", "failed", "bounced"] }).notNull(),
    emailError: text("email_error"),
    emailTo: text("email_to"),
    createdBy: uuid("created_by").references(() => membership.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("invoice_merchant_number_uq").on(t.merchantId, t.number)],
);

/** 开票资料（卖方信息）：shop_id 为空是商户默认，非空是按店覆盖；覆盖行里为空的字段沿用商户默认 */
export const invoiceProfile = pgTable(
  "invoice_profile",
  {
    id: id(),
    merchantId: merchantRef(),
    shopId: uuid("shop_id").references(() => shop.id, { onDelete: "cascade" }),
    legalName: text("legal_name"),
    registrationNo: text("registration_no"),
    taxIdLabel: text("tax_id_label"),
    taxId: text("tax_id"),
    address: text("address"),
    phone: text("phone"),
    email: text("email"),
    website: text("website"),
    notes: text("notes"),
    logoFileId: uuid("logo_file_id"),
    taxName: text("tax_name"),
    taxRate: numeric("tax_rate", { precision: 5, scale: 2 }),
    pricesIncludeTax: boolean("prices_include_tax"),
    updatedBy: uuid("updated_by").references(() => membership.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("invoice_profile_default_uq").on(t.merchantId).where(sql`shop_id is null`), uniqueIndex("invoice_profile_shop_uq").on(t.shopId)],
);

export const sequence = pgTable(
  "sequence",
  {
    merchantId: merchantRef(),
    key: text("key").notNull(),
    next: integer("next").notNull(),
  },
  (t) => [primaryKey({ columns: [t.merchantId, t.key] })],
);

// ---------- 工单 ----------

export type TicketType = "return_refund" | "cancel_request" | "logistics" | "invoice" | "stock" | "handover" | "internal";

export const ticket = pgTable(
  "ticket",
  {
    id: id(),
    merchantId: merchantRef(),
    number: text("number").notNull(),
    type: text("type", { enum: ["return_refund", "cancel_request", "logistics", "invoice", "stock", "handover", "internal"] }).notNull(),
    origin: text("origin", { enum: ["platform", "manual", "rule"] }).notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    shopId: uuid("shop_id").notNull().references(() => shop.id, { onDelete: "cascade" }),
    platform: text("platform", { enum: ["shopee", "tiktok"] }).notNull(),
    orderId: uuid("order_id").references(() => order.id, { onDelete: "set null" }),
    afterSaleId: uuid("after_sale_id").references(() => afterSale.id, { onDelete: "set null" }),
    conversationId: uuid("conversation_id").references(() => conversation.id, { onDelete: "set null" }),
    buyerName: text("buyer_name"),
    status: text("status", { enum: ["open", "in_progress", "waiting", "resolved", "closed", "void"] }).notNull().default("open"),
    waitingOn: text("waiting_on", { enum: ["buyer", "platform", "internal"] }),
    phase: text("phase"),
    platformStatus: text("platform_status"),
    assigneeId: uuid("assignee_id").references(() => membership.id, { onDelete: "set null" }),
    dueAt: ts("due_at"),
    dueSource: text("due_source", { enum: ["platform", "merchant"] }),
    remindersSent: jsonb("reminders_sent").$type<string[]>().notNull().default([]),
    description: text("description"),
    resolvedAt: ts("resolved_at"),
    closedAt: ts("closed_at"),
    voidReason: text("void_reason"),
    createdBy: uuid("created_by").references(() => membership.id, { onDelete: "set null" }),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("ticket_merchant_number_uq").on(t.merchantId, t.number),
    uniqueIndex("ticket_open_dedupe_uq").on(t.merchantId, t.dedupeKey).where(sql`status not in ('resolved','closed','void')`),
    index("ticket_merchant_status_idx").on(t.merchantId, t.status, t.dueAt),
    index("ticket_assignee_idx").on(t.assigneeId, t.status),
  ],
);

export const ticketEvent = pgTable(
  "ticket_event",
  {
    id: id(),
    merchantId: merchantRef(),
    ticketId: uuid("ticket_id").notNull().references(() => ticket.id, { onDelete: "cascade" }),
    type: text("type", { enum: ["created", "status", "assign", "note", "platform_event", "due_change", "action", "void", "feishu"] }).notNull(),
    actorId: uuid("actor_id").references(() => membership.id, { onDelete: "set null" }),
    source: text("source", { enum: ["page", "system", "webhook"] }).notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index("ticket_event_ticket_idx").on(t.ticketId, t.createdAt)],
);

// ---------- 配置 ----------

export type Schedule = Record<"mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun", { on: boolean; start: string; end: string }>;

export const receptionSettings = pgTable("reception_settings", {
  merchantId: uuid("merchant_id").primaryKey().references(() => merchant.id, { onDelete: "cascade" }),
  schedule: jsonb("schedule").$type<Schedule>().notNull(),
  holidays: jsonb("holidays").$type<string[]>().notNull().default([]),
  handoffKeywords: jsonb("handoff_keywords").$type<string[]>().notNull(),
  confidenceThreshold: numeric("confidence_threshold", { precision: 3, scale: 2, mode: "number" }).notNull().default(0.6),
  unclaimedRemindMinutes: integer("unclaimed_remind_minutes").default(10),
  responseSlaMinutes: integer("response_sla_minutes").notNull().default(15),
  brandVoice: text("brand_voice"),
  updatedAt: updatedAt(),
});

export const promptTemplate = pgTable(
  "prompt_template",
  {
    merchantId: merchantRef(),
    stage: text("stage", { enum: ["presale", "insale", "aftersale"] }).notNull(),
    text: text("text").notNull().default(""),
    versions: jsonb("versions").$type<Array<{ savedAt: string; text: string }>>().notNull().default([]),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.merchantId, t.stage] })],
);

export const quickReply = pgTable("quick_reply", {
  id: id(),
  merchantId: merchantRef(),
  title: text("title").notNull(),
  stage: text("stage", { enum: ["presale", "insale", "aftersale", "any"] }).notNull(),
  /** 默认版本：没有对应语言版本时插入，发送前照常翻译 */
  text: text("text").notNull(),
  /** 语言版本：会话的发送目标语言命中时插入这一版，本条不再翻译（REQ-CONV-009） */
  variants: jsonb("variants").$type<QuickReplyVariant[]>().notNull().default([]),
  /** 范围（RULE-KB-012）：personal 只有加的人能用；team 负责店铺与 shop_ids 有交集的成员能用；merchant 全商户 */
  scope: text("scope", { enum: ["personal", "team", "merchant"] }).notNull().default("merchant"),
  ownerId: uuid("owner_id").references(() => membership.id, { onDelete: "set null" }),
  /** team 时记下组长当时的负责店铺 */
  shopIds: uuid("shop_ids").array().notNull().default(sql`'{}'::uuid[]`),
  /** 来源：手写，或从问答、经验卡某一步的话术加来（内容读取时跟着来源走） */
  source: text("source", { enum: ["own", "qa", "card"] }).notNull().default("own"),
  sourceQaId: uuid("source_qa_id").references((): AnyPgColumn => knowledgeQa.id, { onDelete: "cascade" }),
  sourceCardId: uuid("source_card_id").references((): AnyPgColumn => experienceCard.id, { onDelete: "cascade" }),
  sourceStep: integer("source_step"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** 快捷回复的使用记录：工作台每插入一次写一行，算「本周用了几次」与闲置 */
export const quickReplyUse = pgTable(
  "quick_reply_use",
  {
    id: id(),
    merchantId: merchantRef(),
    quickReplyId: uuid("quick_reply_id")
      .notNull()
      .references(() => quickReply.id, { onDelete: "cascade" }),
    memberId: uuid("member_id").references(() => membership.id, { onDelete: "set null" }),
    usedAt: ts("used_at").notNull().defaultNow(),
  },
  (t) => [index("quick_reply_use_reply_idx").on(t.quickReplyId, t.usedAt)],
);

export type MerchantDue = { hours?: number; businessDays?: number; afterShiftStartMinutes?: number; days?: number };

export const ticketTypeConfig = pgTable(
  "ticket_type_config",
  {
    merchantId: merchantRef(),
    type: text("type", { enum: ["return_refund", "cancel_request", "logistics", "invoice", "stock", "handover", "internal"] }).notNull(),
    autoCreate: boolean("auto_create").notNull().default(true),
    merchantDue: jsonb("merchant_due").$type<MerchantDue | null>(),
    defaultAssignee: text("default_assignee", { enum: ["claimer", "shop_lead", "creator"] }).notNull(),
    remind: jsonb("remind").$type<{ hoursBefore?: number; remainingPercent?: number }>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.merchantId, t.type] })],
);

// ---------- 计量与账单 ----------

export const subscription = pgTable("subscription", {
  merchantId: uuid("merchant_id").primaryKey().references(() => merchant.id, { onDelete: "cascade" }),
  planCode: text("plan_code", { enum: ["basic", "growth", "pro", "enterprise"] }).notNull(),
  cycle: text("cycle", { enum: ["monthly", "yearly"] }).notNull().default("monthly"),
  pendingCycle: text("pending_cycle", { enum: ["monthly", "yearly"] }),
  pendingPlanCode: text("pending_plan_code", { enum: ["basic", "growth", "pro", "enterprise"] }),
  periodStart: ts("period_start").notNull(),
  periodEnd: ts("period_end").notNull(),
  autoRenew: boolean("auto_renew").notNull().default(true),
  paymentMethod: jsonb("payment_method").$type<{ brand: string; last4: string; expiry: string; mockFail: boolean } | null>(),
  overagePolicy: text("overage_policy", { enum: ["stop", "continue"] }).notNull().default("stop"),
  overageBudget: numeric("overage_budget", { precision: 10, scale: 2 }),
  alertConfig: jsonb("alert_config").$type<{ thresholds: number[]; recipients: string[]; email: boolean; inApp: boolean }>().notNull(),
  status: text("status", { enum: ["active", "readonly"] }).notNull().default("active"),
  updatedAt: updatedAt(),
});

export const usagePeriod = pgTable(
  "usage_period",
  {
    id: id(),
    merchantId: merchantRef(),
    periodStart: ts("period_start").notNull(),
    periodEnd: ts("period_end").notNull(),
    draftsUsed: integer("drafts_used").notNull().default(0),
    quota: integer("quota").notNull(),
    topupQuota: integer("topup_quota").notNull().default(0),
    alertsSent: jsonb("alerts_sent").$type<number[]>().notNull().default([]),
  },
  (t) => [uniqueIndex("usage_period_merchant_start_uq").on(t.merchantId, t.periodStart)],
);

export const billingStatement = pgTable("billing_statement", {
  id: id(),
  merchantId: merchantRef(),
  kind: text("kind", { enum: ["subscription", "topup", "overage"] }).notNull(),
  description: text("description").notNull(),
  amount: numeric("amount", { precision: 10, scale: 2 }).notNull(),
  currency: text("currency").notNull().default("USD"),
  status: text("status", { enum: ["paid", "failed"] }).notNull(),
  invoiceInfo: jsonb("invoice_info").$type<{ companyName: string; taxId?: string; address: string; email: string } | null>(),
  createdAt: createdAt(),
});

export const salesLead = pgTable("sales_lead", {
  id: id(),
  merchantId: merchantRef(),
  contactName: text("contact_name").notNull(),
  contact: text("contact").notNull(),
  note: text("note"),
  snapshot: jsonb("snapshot"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
});

// ---------- 运营 ----------

export const notification = pgTable(
  "notification",
  {
    id: id(),
    merchantId: merchantRef(),
    membershipId: uuid("membership_id").notNull().references(() => membership.id, { onDelete: "cascade" }),
    type: text("type", { enum: ["conversation", "ticket", "shop", "usage", "team", "voc"] }).notNull(),
    event: text("event").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    link: text("link"),
    dedupeKey: text("dedupe_key").notNull(),
    readAt: ts("read_at"),
    createdAt: createdAt(),
  },
  (t) => [index("notification_member_idx").on(t.membershipId, t.createdAt), index("notification_dedupe_idx").on(t.membershipId, t.dedupeKey, t.createdAt)],
);

export const notificationRule = pgTable(
  "notification_rule",
  {
    merchantId: merchantRef(),
    event: text("event").notNull(),
    inApp: boolean("in_app").notNull().default(true),
    email: boolean("email").notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.merchantId, t.event] })],
);

export const auditLog = pgTable(
  "audit_log",
  {
    id: id(),
    merchantId: uuid("merchant_id").references(() => merchant.id, { onDelete: "cascade" }),
    actorMembershipId: uuid("actor_membership_id"),
    actorUserId: text("actor_user_id"),
    actorName: text("actor_name"),
    actorSource: text("actor_source", { enum: ["page", "system", "webhook"] }).notNull(),
    module: text("module", { enum: ["workbench", "tickets", "orders", "shops", "team", "reception", "billing", "settings", "auth"] }).notNull(),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    summary: text("summary").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>(),
    requestId: text("request_id"),
    createdAt: createdAt(),
  },
  (t) => [
    index("audit_merchant_created_idx").on(t.merchantId, t.createdAt),
    index("audit_merchant_action_idx").on(t.merchantId, t.action, t.createdAt),
    index("audit_target_idx").on(t.targetType, t.targetId),
  ],
);

export const emailOutbox = pgTable(
  "email_outbox",
  {
    id: id(),
    merchantId: uuid("merchant_id").references(() => merchant.id, { onDelete: "cascade" }),
    toEmail: text("to_email").notNull(),
    template: text("template").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    links: jsonb("links").$type<Array<{ label: string; url: string }>>().notNull().default([]),
    attachments: jsonb("attachments").$type<Array<{ fileId: string; name: string }>>().notNull().default([]),
    status: text("status", { enum: ["queued", "delivered", "bounced"] }).notNull().default("delivered"),
    refType: text("ref_type"),
    refId: text("ref_id"),
    createdAt: createdAt(),
  },
  (t) => [index("email_outbox_created_idx").on(t.createdAt)],
);

export const exportJob = pgTable("export_job", {
  id: id(),
  merchantId: merchantRef(),
  status: text("status", { enum: ["queued", "running", "done", "failed", "expired"] }).notNull().default("queued"),
  fileId: uuid("file_id"),
  error: text("error"),
  requestedBy: uuid("requested_by"),
  expiresAt: ts("expires_at"),
  createdAt: createdAt(),
  finishedAt: ts("finished_at"),
});

// ---------- 知识库（DESIGN §9.6） ----------

/** 每商户一个检索服务实例，首次入库时创建；instance_name = sp-<商户 ID 去连字符后的后 12 位> */
export const knowledgeIndex = pgTable("knowledge_index", {
  merchantId: uuid("merchant_id")
    .primaryKey()
    .references(() => merchant.id, { onDelete: "cascade" }),
  instanceName: text("instance_name").notNull().unique(),
  createdAt: createdAt(),
});

export const knowledgeCategory = pgTable(
  "knowledge_category",
  {
    id: id(),
    merchantId: merchantRef(),
    name: text("name").notNull(),
    builtin: boolean("builtin").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("knowledge_category_name_uq").on(t.merchantId, t.name), uniqueIndex("knowledge_category_builtin_uq").on(t.merchantId).where(sql`builtin`)],
);

export const knowledgeDocument = pgTable(
  "knowledge_document",
  {
    id: id(),
    merchantId: merchantRef(),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => knowledgeCategory.id),
    /** 原文件（file.kind = knowledge_source） */
    fileId: uuid("file_id").notNull(),
    name: text("name").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    sha256: text("sha256").notNull(),
    markets: jsonb("markets").$type<KnowledgeMarket[]>().notNull().default(["ALL"]),
    status: text("status", { enum: ["queued", "processing", "ready", "failed", "deleting"] }).notNull().default("queued"),
    aiEnabled: boolean("ai_enabled").notNull().default(true),
    failureReason: text("failure_reason"),
    uploadedBy: uuid("uploaded_by").references(() => membership.id, { onDelete: "set null" }),
    readyAt: ts("ready_at"),
    /** 整理成问答（API-KB-015）：状态、生成的候选数、失败原因、完成时间 */
    qaExtractStatus: text("qa_extract_status", { enum: ["idle", "running", "done", "failed"] }).notNull().default("idle"),
    qaExtractCount: integer("qa_extract_count").notNull().default(0),
    qaExtractError: text("qa_extract_error"),
    qaExtractedAt: ts("qa_extracted_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("knowledge_document_sha_uq").on(t.merchantId, t.sha256).where(sql`status <> 'deleting'`),
    index("knowledge_document_merchant_idx").on(t.merchantId, t.status),
    index("knowledge_document_category_idx").on(t.categoryId),
  ],
);

export const QA_EMBED_DIMS = 1024;

export const knowledgePart = pgTable(
  "knowledge_part",
  {
    id: id(),
    merchantId: merchantRef(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => knowledgeDocument.id, { onDelete: "cascade" }),
    partNo: integer("part_no").notNull(),
    pageFrom: integer("page_from"),
    pageTo: integer("page_to"),
    /** 检索服务里的条目名 <资料 ID>/<条目号>.<扩展名>；重传沿用同一个名字 */
    itemKey: text("item_key").notNull().unique(),
    status: text("status", { enum: ["pending", "indexing", "indexed", "failed"] }).notNull().default("pending"),
    retries: integer("retries").notNull().default(0),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("knowledge_part_document_uq").on(t.documentId, t.partNo)],
);

export const knowledgeChunk = pgTable(
  "knowledge_chunk",
  {
    id: id(),
    merchantId: merchantRef(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => knowledgeDocument.id, { onDelete: "cascade" }),
    partId: uuid("part_id")
      .notNull()
      .references(() => knowledgePart.id, { onDelete: "cascade" }),
    no: integer("no").notNull(),
    /** 检索服务给的分块 ID（入库读回分块时记下） */
    remoteId: text("remote_id").notNull(),
    text: text("text").notNull(),
    /** 出稿检索用的向量：入库时算，失败留空由 knowledge.qa_embed 补；空着的分块只能被关键词检索到 */
    embedding: vector("embedding", { dimensions: QA_EMBED_DIMS }),
    embeddingModel: text("embedding_model"),
  },
  (t) => [uniqueIndex("knowledge_chunk_document_no_uq").on(t.documentId, t.no), index("knowledge_chunk_remote_idx").on(t.merchantId, t.remoteId)],
);

// ---------- 产品清单与问答 ----------

/**
 * 产品清单：一行一个编码。parent_id 为空的行就是一款产品；同一款的其他规格、其他编码各占一行，parent_id 指向那款产品，
 * attrs 相同的几行是同一个规格的几个编码。旧行的 id 不变，指向规格行的引用读取时归到产品（server/products/family.ts）
 */
export const product = pgTable(
  "product",
  {
    id: id(),
    merchantId: merchantRef(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    aliases: text("aliases").array().notNull().default(sql`'{}'::text[]`),
    /** 系列（如 MEET）与类目（如网络摄像头）：管理员在产品上填，同一产品的各颜色共用；导入与同步不改 */
    series: text("series"),
    category: text("category"),
    /** 产品档案（REQ-KB-018）：卖点（带出处）、参数、不能说的话与应该怎么说；管理员维护，出稿时带进提示词 */
    points: jsonb("points").$type<ProductPoint[]>().notNull().default([]),
    params: jsonb("params").$type<ProductParam[]>().notNull().default([]),
    dontSay: jsonb("dont_say").$type<ProductDontSay[]>().notNull().default([]),
    parentId: uuid("parent_id").references((): AnyPgColumn => product.id, { onDelete: "set null" }),
    /** 规格：按顺序的「名称、取值」（颜色 太空灰、尺码 XL）；没有规格为空数组 */
    attrs: jsonb("attrs").$type<ProductAttr[]>().notNull().default([]),
    kind: text("kind", { enum: ["main", "accessory"] }).notNull().default("main"),
    /** 单卖是主产品，和别的主产品装在一起时算配件（自动识别套装时用） */
    accessoryInBundle: boolean("accessory_in_bundle").notNull().default(false),
    /** 旧编码：只用来认历史订单，产品库里不列 */
    codeHidden: boolean("code_hidden").notNull().default(false),
    /** 在产品库里的先后，小的在前；导入时按行号往后排 */
    sort: integer("sort").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("product_merchant_code_uq").on(t.merchantId, t.code), index("product_parent_idx").on(t.parentId)],
);

/**
 * 套装：一个卖家 SKU 里有几样东西，全商户共用。能从卖家 SKU 拆出来的套装不存，读的时候现算；
 * 这里只存拆不出来的（短编码）和人确认过的。主产品还是配件在套装里定，items.productId 指到规格那一行
 */
export const productBundle = pgTable(
  "product_bundle",
  {
    id: id(),
    merchantId: merchantRef(),
    /** 卖家 SKU，去首尾空白、转大写 */
    sku: text("sku").notNull(),
    name: text("name").notNull(),
    state: text("state", { enum: ["auto", "pending", "confirmed"] }).notNull(),
    items: jsonb("items").$type<BundleItem[]>().notNull(),
    note: text("note"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("product_bundle_merchant_sku_uq").on(t.merchantId, t.sku)],
);

/** 平台商品的卖家 SKU 与产品的对应：拉商品目录时写入；product_id 先取本店人工关联（product_sku_binding），再看套装、编码（见 server/products/resolve.ts），套装取第一个主产品，目录、产品清单或人工关联变更时重算 */
export const productListing = pgTable(
  "product_listing",
  {
    id: id(),
    merchantId: merchantRef(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shop.id, { onDelete: "cascade" }),
    externalProductId: text("external_product_id").notNull(),
    sku: text("sku").notNull(),
    productId: uuid("product_id").references(() => product.id, { onDelete: "set null" }),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("product_listing_uq").on(t.shopId, t.externalProductId, t.sku), index("product_listing_merchant_sku_idx").on(t.merchantId, t.sku)],
);

/**
 * 管理员确认的「本店卖家 SKU → 产品」：sku 存去首尾空白、转大写后的值，一家店一个 SKU 至多一条，优先于按物料编码的自动对应。
 * 不依赖 product_listing：只在订单里出现过的 SKU 也能关联，目录刷新不动它；店铺或产品删除时随之删除
 */
export const productSkuBinding = pgTable(
  "product_sku_binding",
  {
    merchantId: merchantRef(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shop.id, { onDelete: "cascade" }),
    sku: text("sku").notNull(),
    productId: uuid("product_id")
      .notNull()
      .references(() => product.id, { onDelete: "cascade" }),
    /** 管理员给这家店这个卖家 SKU 选的颜色；改选别的产品不沿用，解除关联时随记录删除 */
    color: text("color"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.merchantId, t.shopId, t.sku] })],
);

/** 问答：手写的保存即发布；资料整理出的先是待审核候选，审核通过才发布（只有 published 参与检索） */
export const knowledgeQa = pgTable(
  "knowledge_qa",
  {
    id: id(),
    merchantId: merchantRef(),
    questions: text("questions").array().notNull(),
    answer: text("answer").notNull(),
    /** 其他语言版本：问法参与检索，出稿时按本次回复语言取问法和回复 */
    answerVariants: jsonb("answer_variants").$type<QaVariant[]>().notNull().default([]),
    /** 空数组 = 通用，适用全部产品 */
    productIds: uuid("product_ids").array().notNull().default(sql`'{}'::uuid[]`),
    stage: text("stage", { enum: ["presale", "insale", "aftersale", "any"] }).notNull(),
    markets: jsonb("markets").$type<KnowledgeMarket[]>().notNull().default(["ALL"]),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    status: text("status", { enum: ["pending", "published", "rejected", "archived"] }).notNull(),
    source: text("source", { enum: ["manual", "import"] }).notNull(),
    sourceDocumentId: uuid("source_document_id").references(() => knowledgeDocument.id, { onDelete: "set null" }),
    sourceExcerpt: text("source_excerpt"),
    duplicateOf: uuid("duplicate_of"),
    rejectReason: text("reject_reason"),
    embedding: vector("embedding", { dimensions: QA_EMBED_DIMS }),
    embeddingModel: text("embedding_model"),
    createdBy: uuid("created_by").references(() => membership.id, { onDelete: "set null" }),
    reviewedBy: uuid("reviewed_by").references(() => membership.id, { onDelete: "set null" }),
    reviewedAt: ts("reviewed_at"),
    publishedAt: ts("published_at"),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("knowledge_qa_merchant_status_idx").on(t.merchantId, t.status),
    index("knowledge_qa_document_idx").on(t.sourceDocumentId),
    index("knowledge_qa_embedding_idx").using("hnsw", t.embedding.op("vector_cosine_ops")),
  ],
);

/** 经验卡：人写的保存即发布；Agent 改已有卡复测通过即生效（agent_unseen 标记还没人看过）。只有 published 且有向量的参与出稿 */
export const experienceCard = pgTable(
  "experience_card",
  {
    id: id(),
    merchantId: merchantRef(),
    title: text("title").notNull(),
    /** 空数组 = 通用，适用全部产品 */
    productIds: uuid("product_ids").array().notNull().default(sql`'{}'::uuid[]`),
    stage: text("stage", { enum: ["presale", "insale", "aftersale", "any"] }).notNull(),
    markets: jsonb("markets").$type<KnowledgeMarket[]>().notNull().default(["ALL"]),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    conditions: text("conditions").array().notNull(),
    conditionMode: text("condition_mode", { enum: ["all", "any"] }).notNull(),
    steps: jsonb("steps").$type<CardStep[]>().notNull(),
    tips: text("tips"),
    qaIds: uuid("qa_ids").array().notNull().default(sql`'{}'::uuid[]`),
    status: text("status", { enum: ["published", "archived"] }).notNull().default("published"),
    source: text("source", { enum: ["member", "agent"] }).notNull(),
    version: integer("version").notNull().default(1),
    agentUnseen: boolean("agent_unseen").notNull().default(false),
    /** 客服确认发布（RULE-KB-010）：确认的客服、是否被组长抽查抽中、组长看过的时刻 */
    confirmedBy: uuid("confirmed_by").references(() => membership.id, { onDelete: "set null" }),
    /** 从哪张共用卡另存来的（RULE-KB-014）：这份已发布时，它适用的国家不再用原卡 */
    forkedFrom: uuid("forked_from").references((): AnyPgColumn => experienceCard.id, { onDelete: "set null" }),
    sampled: boolean("sampled").notNull().default(false),
    sampleSeenBy: uuid("sample_seen_by").references(() => membership.id, { onDelete: "set null" }),
    sampleSeenAt: ts("sample_seen_at"),
    embedding: vector("embedding", { dimensions: QA_EMBED_DIMS }),
    embeddingModel: text("embedding_model"),
    createdBy: uuid("created_by").references(() => membership.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by").references(() => membership.id, { onDelete: "set null" }),
    publishedAt: ts("published_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("experience_card_merchant_status_idx").on(t.merchantId, t.status), index("experience_card_embedding_idx").using("hnsw", t.embedding.op("vector_cosine_ops"))],
);

/** 经验卡的每个版本：内容变化一次写一行，回退也是写新版本 */
export const experienceCardVersion = pgTable(
  "experience_card_version",
  {
    id: id(),
    merchantId: merchantRef(),
    cardId: uuid("card_id")
      .notNull()
      .references(() => experienceCard.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    snapshot: jsonb("snapshot").$type<CardContent>().notNull(),
    author: text("author", { enum: ["member", "agent"] }).notNull(),
    memberId: uuid("member_id").references(() => membership.id, { onDelete: "set null" }),
    learningTaskId: uuid("learning_task_id").references((): AnyPgColumn => learningTask.id, { onDelete: "set null" }),
    note: text("note"),
    /** AI 改卡写的好处（迁移 0023）；人写的版本为空 */
    benefits: jsonb("benefits").$type<CardBenefit[]>(),
    retest: jsonb("retest").$type<{ passed: boolean; regressions: number; failReason: string | null } | null>(),
    seenBy: uuid("seen_by").references(() => membership.id, { onDelete: "set null" }),
    seenAt: ts("seen_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("experience_card_version_uq").on(t.cardId, t.version)],
);

/** 学习任务：客服提交的消息或 Agent 挑的会话段 → AI 分析 → 新卡待审核 / 改已有卡复测 / 无需更新；随会话、会话段一起删除 */
export const learningTask = pgTable(
  "learning_task",
  {
    id: id(),
    merchantId: merchantRef(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shop.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversation.id, { onDelete: "cascade" }),
    segmentId: uuid("segment_id").references(() => segment.id, { onDelete: "cascade" }),
    source: text("source", { enum: ["member", "agent"] }).notNull(),
    /** 会话学习，或按卡体检（来源必为 agent，target_card_id 是体检的卡，messages 是代表性用例的对话） */
    kind: text("kind", { enum: ["conversation", "card_review"] }).notNull().default("conversation"),
    submittedBy: uuid("submitted_by").references(() => membership.id, { onDelete: "set null" }),
    note: text("note"),
    messages: jsonb("messages").$type<LearningMessage[]>().notNull(),
    productIds: uuid("product_ids").array().notNull().default(sql`'{}'::uuid[]`),
    productBasis: text("product_basis"),
    productStatus: text("product_status", { enum: ["identified", "none", "multiple"] }).notNull(),
    stage: text("stage").notNull(),
    status: text("status", { enum: ["analyzing", "pending_review", "published", "closed", "failed"] }).notNull().default("analyzing"),
    diagnosis: text("diagnosis", { enum: ["covered", "not_triggered", "missing_knowledge", "process", "tone", "conflict", "insufficient"] }),
    result: text("result", { enum: ["none_needed", "new_card", "card_updated", "retest_failed", "rejected", "need_qa", "insufficient_evidence"] }),
    reason: text("reason"),
    suggestion: text("suggestion"),
    targetCardId: uuid("target_card_id").references(() => experienceCard.id, { onDelete: "set null" }),
    proposal: jsonb("proposal").$type<CardContent | null>(),
    similar: jsonb("similar").$type<LearningSimilar[] | null>(),
    test: jsonb("test").$type<LearningTest | null>(),
    retest: jsonb("retest").$type<LearningRetest | null>(),
    testQuestion: text("test_question"),
    /** 按卡体检的证据：用到这张卡的草稿（≤ 12 份）与处置统计 */
    evidence: jsonb("evidence").$type<CardReviewEvidence | null>(),
    error: text("error"),
    reviewedBy: uuid("reviewed_by").references(() => membership.id, { onDelete: "set null" }),
    reviewedAt: ts("reviewed_at"),
    /** 审核人结束任务（无需更新、驳回）时写的原因 */
    reviewNote: text("review_note"),
    publishedCardId: uuid("published_card_id").references(() => experienceCard.id, { onDelete: "set null" }),
    publishedVersion: integer("published_version"),
    /** 确认人（RULE-KB-010）：为空表示在组长、管理员手里；assigned_at 起算超时 */
    assigneeId: uuid("assignee_id").references(() => membership.id, { onDelete: "set null" }),
    assignedAt: ts("assigned_at"),
    /** 在组长手里的原因（客服转来、超时、冲突等），一句中文 */
    leadReason: text("lead_reason"),
    /** 同一问题合成：除 segment_id 外并进来的会话段与总段数 */
    mergedSegmentIds: uuid("merged_segment_ids").array().notNull().default(sql`'{}'::uuid[]`),
    mergedCount: integer("merged_count").notNull().default(1),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("learning_task_merchant_status_idx").on(t.merchantId, t.status),
    index("learning_task_conversation_idx").on(t.conversationId),
    index("learning_task_published_card_idx").on(t.publishedCardId),
    index("learning_task_assignee_idx").on(t.assigneeId, t.status),
    uniqueIndex("learning_task_agent_segment_uq").on(t.segmentId).where(sql`${t.source} = 'agent' and ${t.kind} = 'conversation'`),
    // 同一张卡一天只体检一次（按 UTC 日期）
    uniqueIndex("learning_task_card_review_day_uq").on(t.targetCardId, sql`((${t.createdAt} at time zone 'UTC')::date)`).where(sql`${t.kind} = 'card_review'`),
  ],
);

/** 看着像重复的一对（REQ-KB-021）：a_id < b_id；内容指纹没变就沿用上次的 AI 建议与「不是重复」标记，不再调模型。两条内容之一下架后这一行留着，恢复时接着用 */
export const knowledgePair = pgTable(
  "knowledge_pair",
  {
    id: id(),
    merchantId: merchantRef(),
    kind: text("kind", { enum: ["qa", "card"] }).notNull(),
    aId: uuid("a_id").notNull(),
    bId: uuid("b_id").notNull(),
    /** 余弦相似度 0–1 */
    similarity: numeric("similarity", { precision: 5, scale: 4, mode: "number" }).notNull(),
    /** 给出建议（或标「不是重复」）时两条内容的指纹 */
    aHash: text("a_hash").notNull(),
    bHash: text("b_hash").notNull(),
    status: text("status", { enum: ["open", "distinct"] }).notNull().default("open"),
    advice: jsonb("advice").$type<DupAdvice | null>(),
    adviceError: text("advice_error"),
    /** 正在问模型的起始时刻：重试与重叠的任务不重复花钱 */
    claimedAt: ts("claimed_at"),
    advisedAt: ts("advised_at"),
    markedBy: uuid("marked_by").references(() => membership.id, { onDelete: "set null" }),
    markedAt: ts("marked_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("knowledge_pair_uq").on(t.merchantId, t.kind, t.aId, t.bId), index("knowledge_pair_status_idx").on(t.merchantId, t.status)],
);

/** 重复比对的每次运行：每周一次或手动 */
export const knowledgeScan = pgTable(
  "knowledge_scan",
  {
    id: id(),
    merchantId: merchantRef(),
    trigger: text("trigger", { enum: ["weekly", "manual"] }).notNull(),
    requestedBy: uuid("requested_by").references(() => membership.id, { onDelete: "set null" }),
    status: text("status", { enum: ["running", "done", "failed"] }).notNull().default("running"),
    stats: jsonb("stats").$type<DupScanStats | null>(),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    finishedAt: ts("finished_at"),
  },
  (t) => [index("knowledge_scan_merchant_idx").on(t.merchantId, t.createdAt), uniqueIndex("knowledge_scan_running_uq").on(t.merchantId).where(sql`${t.status} = 'running'`)],
);

/** 提交来的修改（REQ-KB-022）：不能直接改的人提交，通过前内容不变；base 是提交时那几条内容的版本与样子 */
export const knowledgeChange = pgTable(
  "knowledge_change",
  {
    id: id(),
    merchantId: merchantRef(),
    submittedBy: uuid("submitted_by").references(() => membership.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    note: text("note"),
    change: jsonb("change").$type<KbChange>().notNull(),
    base: jsonb("base").$type<KbChangeBase[]>().notNull(),
    status: text("status", { enum: ["open", "passed", "returned", "withdrawn"] }).notNull().default("open"),
    reason: text("reason"),
    reviewedBy: uuid("reviewed_by").references(() => membership.id, { onDelete: "set null" }),
    reviewedAt: ts("reviewed_at"),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("knowledge_change_merchant_idx").on(t.merchantId, t.status), index("knowledge_change_submitter_idx").on(t.submittedBy, t.createdAt)],
);

/** 检查页的操作记录：undo 存改动前的样子与改完后的版本，撤销时版本对得上才还原 */
export const knowledgeOp = pgTable(
  "knowledge_op",
  {
    id: id(),
    merchantId: merchantRef(),
    memberId: uuid("member_id").references(() => membership.id, { onDelete: "set null" }),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    undo: jsonb("undo").$type<KbUndo>().notNull(),
    changeId: uuid("change_id").references(() => knowledgeChange.id, { onDelete: "set null" }),
    undoneAt: ts("undone_at"),
    undoneBy: uuid("undone_by").references(() => membership.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("knowledge_op_merchant_idx").on(t.merchantId, t.createdAt)],
);

/** AI 补外语版的排队与失败（REQ-KB-020）：compare 是给合并带过来的版本补回译与差异；写成后删行 */
export const knowledgeVariantJob = pgTable(
  "knowledge_variant_job",
  {
    id: id(),
    merchantId: merchantRef(),
    qaId: uuid("qa_id").notNull().references(() => knowledgeQa.id, { onDelete: "cascade" }),
    lang: text("lang").notNull(),
    kind: text("kind", { enum: ["draft", "compare"] }).notNull(),
    status: text("status", { enum: ["queued", "running", "failed"] }).notNull().default("queued"),
    error: text("error"),
    opId: uuid("op_id").references(() => knowledgeOp.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("knowledge_variant_job_uq").on(t.qaId, t.lang), index("knowledge_variant_job_merchant_idx").on(t.merchantId, t.status)],
);

/** Agent 运行（ENT-AgentRun，ADR-019）：一次运行的用途、状态、轮数、工具步骤与 token；随学习任务、商户删除。步骤只有结果摘要，不含买家原话 */
export const agentRun = pgTable(
  "agent_run",
  {
    id: id(),
    merchantId: merchantRef(),
    learningTaskId: uuid("learning_task_id").references(() => learningTask.id, { onDelete: "cascade" }),
    purpose: text("purpose", { enum: ["learn", "card_review"] }).notNull(),
    model: text("model").notNull(),
    status: text("status", { enum: ["running", "succeeded", "failed"] }).notNull().default("running"),
    error: text("error"),
    turns: integer("turns"),
    toolCalls: integer("tool_calls").notNull().default(0),
    inputTokens: integer("input_tokens"),
    cacheReadTokens: integer("cache_read_tokens"),
    outputTokens: integer("output_tokens"),
    steps: jsonb("steps").$type<AgentRunStep[]>().notNull().default([]),
    startedAt: ts("started_at").notNull().defaultNow(),
    finishedAt: ts("finished_at"),
  },
  (t) => [index("agent_run_task_idx").on(t.learningTaskId, t.startedAt), index("agent_run_running_idx").on(t.startedAt).where(sql`${t.status} = 'running'`)],
);

/** AI 质量周指标（ENT-AiQualityWeek，§12.19）：商户 × 周（周一起，UTC），重算覆盖 */
export const aiQualityWeek = pgTable(
  "ai_quality_week",
  {
    merchantId: merchantRef(),
    weekStart: date("week_start", { mode: "string" }).notNull(),
    assistSent: integer("assist_sent").notNull().default(0),
    assistEdited: integer("assist_edited").notNull().default(0),
    assistIgnored: integer("assist_ignored").notNull().default(0),
    shadowSame: integer("shadow_same").notNull().default(0),
    shadowPartial: integer("shadow_partial").notNull().default(0),
    shadowDifferent: integer("shadow_different").notNull().default(0),
    aiSegments: integer("ai_segments").notNull().default(0),
    aiHandoffs: integer("ai_handoffs").notNull().default(0),
    computedAt: ts("computed_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.merchantId, t.weekStart] })],
);

/** 考核目标线（ENT-AssessmentTarget，§9.8）：商户 × 平台 × 指标一行，全商户一套，最后保存生效；target_value 为空 = 未设目标 */
export const assessmentTarget = pgTable(
  "assessment_target",
  {
    id: id(),
    merchantId: merchantRef(),
    platform: text("platform", { enum: ["shopee", "tiktok"] }).notNull(),
    /** first_reply_avg_sec：人工首响上限（正整数秒）；replied_12h_rate、ai_resolution_rate：12 小时回复率、AI 独立解决率下限（0 到 1） */
    metric: text("metric", { enum: ["first_reply_avg_sec", "replied_12h_rate", "ai_resolution_rate"] }).notNull(),
    targetValue: numeric("target_value", { mode: "number" }),
    updatedBy: uuid("updated_by").references(() => membership.id, { onDelete: "set null" }),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("assessment_target_uq").on(t.merchantId, t.platform, t.metric)],
);

// ---------- 飞书推送 ----------

/** 每商户一条：接法（飞书应用 / 群自定义机器人）、应用凭证、最近一次校验结果与两个推送开关 */
export const feishuIntegration = pgTable("feishu_integration", {
  merchantId: uuid("merchant_id")
    .primaryKey()
    .references(() => merchant.id, { onDelete: "cascade" }),
  method: text("method", { enum: ["app", "webhook"] }).notNull(),
  appId: text("app_id"),
  appSecretEnc: text("app_secret_enc"),
  /** 应用接法：换 tenant_access_token 通过为 verified；之后发卡鉴权失败改为 invalid */
  status: text("status", { enum: ["verified", "invalid"] }).notNull().default("verified"),
  verifiedAt: ts("verified_at"),
  notifyUnclaimed: boolean("notify_unclaimed").notNull().default(true),
  notifyOverdue: boolean("notify_overdue").notNull().default(true),
  /** 每周一往默认群推买家之声确认突增汇总卡：默认关，管理员在通知设置里打开 */
  notifyVocWeekly: boolean("notify_voc_weekly").notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** 推送目标群：shop_id 为空是默认群，否则是该店另指定的群；应用接法存 chat_id，自定义机器人存 webhook 与签名密钥密文 */
export const feishuTarget = pgTable(
  "feishu_target",
  {
    id: id(),
    merchantId: merchantRef(),
    shopId: uuid("shop_id").references(() => shop.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["app_chat", "webhook"] }).notNull(),
    /** 群名：应用接法取飞书返回的群名，自定义机器人由管理员填写 */
    name: text("name").notNull(),
    chatId: text("chat_id"),
    webhookEnc: text("webhook_enc"),
    secretEnc: text("secret_enc"),
    /** webhook 地址末 4 位，界面上区分不同机器人用 */
    webhookHint: text("webhook_hint"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("feishu_target_default_uq").on(t.merchantId).where(sql`${t.shopId} is null`),
    uniqueIndex("feishu_target_shop_uq").on(t.shopId).where(sql`${t.shopId} is not null`),
  ],
);

/** 飞书卡片投递记录（发件箱）：先落库再入队 feishu.send；同一会话段同一卡种只有一行，处理人每次取消认领另起一行 */
export const feishuDelivery = pgTable(
  "feishu_delivery",
  {
    id: id(),
    merchantId: merchantRef(),
    conversationId: uuid("conversation_id").references(() => conversation.id, { onDelete: "cascade" }),
    segmentId: uuid("segment_id").references(() => segment.id, { onDelete: "cascade" }),
    /** 工单转发卡：转发的工单 */
    ticketId: uuid("ticket_id").references(() => ticket.id, { onDelete: "cascade" }),
    /** unclaimed 待认领卡，overdue 待认领超时卡，test 设置页的测试卡片，ticket 工单详情页手动转发的工单卡 */
    kind: text("kind", { enum: ["unclaimed", "overdue", "test", "ticket"] }).notNull(),
    /** 同段同卡种的序号：处理人取消认领时取本段最大值 + 1，其余触发都是 0（INV-FEISHU-003） */
    seq: integer("seq").notNull().default(0),
    targetId: uuid("target_id").references(() => feishuTarget.id, { onDelete: "set null" }),
    /** 应用接法下转发时选的群（不一定是设过的推送群）；有值时按它发，不看 target_id */
    chatId: text("chat_id"),
    targetName: text("target_name"),
    /** 手动转发的成员 */
    actorId: uuid("actor_id").references(() => membership.id, { onDelete: "set null" }),
    status: text("status", { enum: ["queued", "sent", "failed", "skipped"] }).notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    /** 应用接法发出的消息 ID；自定义机器人不返回 */
    messageId: text("message_id"),
    /** 发出（或准备发出）的卡片 JSON；重试时沿用，不重新生成总结与译文 */
    card: jsonb("card").$type<Record<string, unknown> | null>(),
    /** 由发送替身记下（FEISHU_MODE=stub），没有真的发到飞书 */
    stub: boolean("stub").notNull().default(false),
    error: text("error"),
    createdAt: createdAt(),
    sentAt: ts("sent_at"),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("feishu_delivery_segment_kind_seq_uq").on(t.segmentId, t.kind, t.seq).where(sql`${t.segmentId} is not null`),
    index("feishu_delivery_merchant_created_idx").on(t.merchantId, t.createdAt),
    index("feishu_delivery_ticket_idx").on(t.ticketId),
  ],
);

// ---------- 会话分析：AI 草稿与人工回复对比 ----------

/** 修改分类（架构文档 4.1）：语义一致、仅语言润色、补充信息、事实更正、流程改变、弃用重写 */
export type DraftEditClass = "same" | "polish" | "supplement" | "correction" | "process" | "rewrite";
export type DraftConsistency = "same" | "partial" | "different";

/** 每份草稿对比一次（draft.compare）：辅助草稿比发出内容，影子回复比人工另行发出的回复 */
export const draftReview = pgTable(
  "draft_review",
  {
    id: id(),
    merchantId: merchantRef(),
    draftId: uuid("draft_id")
      .notNull()
      .unique()
      .references(() => draft.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversation.id, { onDelete: "cascade" }),
    segmentId: uuid("segment_id").references(() => segment.id, { onDelete: "set null" }),
    kind: text("kind", { enum: ["assist", "shadow"] }).notNull(),
    /** 对比时草稿的状态：sent、edited_sent、ignored、shadow */
    draftStatus: text("draft_status").notNull(),
    /** 人工最终回复（原语言，最多 3 条按时间拼接） */
    humanText: text("human_text").notNull(),
    humanMessageIds: uuid("human_message_ids").array().notNull().default(sql`'{}'::uuid[]`),
    editClass: text("edit_class", { enum: ["same", "polish", "supplement", "correction", "process", "rewrite"] }).notNull(),
    consistency: text("consistency", { enum: ["same", "partial", "different"] }).notNull(),
    /** 中文一句话理由（≤100 字） */
    reason: text("reason"),
    /** 人工回复里的关键句（≤200 字） */
    evidence: text("evidence"),
    /** DeepSeek 模型名；原样发送不调 AI，记 rule */
    model: text("model").notNull(),
    comparedAt: ts("compared_at").notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index("draft_review_merchant_idx").on(t.merchantId, t.kind, t.editClass)],
);

export const idempotencyKey = pgTable(
  "idempotency_key",
  {
    id: id(),
    merchantId: uuid("merchant_id").notNull(),
    key: text("key").notNull(),
    route: text("route").notNull(),
    requestHash: text("request_hash").notNull(),
    status: integer("status"),
    response: jsonb("response"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("idempotency_key_uq").on(t.merchantId, t.route, t.key)],
);

export const devAiStub = pgTable("dev_ai_stub", {
  id: integer("id").primaryKey().default(1),
  next: text("next", { enum: ["normal", "low_confidence", "handoff", "invalid_json", "timeout", "insufficient"] }).notNull().default("normal"),
  sticky: boolean("sticky").notNull().default(false),
  lastRequest: jsonb("last_request").$type<{ kind: string; at: string; model: string; system: string; messages: Array<{ role: string; content: string }>; images?: number } | null>(),
  updatedAt: updatedAt(),
});

/** 检索替身（KNOWLEDGE_MODE=stub，API-MOCK-010）：下一次入库的表现 */
export const devKnowledgeStub = pgTable("dev_knowledge_stub", {
  id: integer("id").primaryKey().default(1),
  next: text("next", { enum: ["normal", "ingest_error"] }).notNull().default("normal"),
  sticky: boolean("sticky").notNull().default(false),
  updatedAt: updatedAt(),
});

// ---------- 质检（FLOW-QUALITY、REQ-OPS-001） ----------

/** 平台规则命中（程序判定）：命中的消息、发出方与摘录；no_reply_12h 记的是没等到回复的那条买家消息 */
export type QualityRuleHitRow = {
  rule: "off_platform" | "review_incentive" | "abusive" | "no_reply_12h";
  messageId: string;
  senderRole: "buyer" | "agent" | "ai" | "platform_human";
  excerpt: string;
  at: string;
};
/** 事实初判的依据：引用到的已发布问答在初判当时的快照 */
export type QualityEvidenceRow = { n: number; qaId: string; question: string; answer: string };

/** 复核后的改进动作：学习任务、AI 问题、是否通知了被抽客服 */
export type QualityFollowUpRow = {
  attribution: "person" | "team" | "knowledge" | "ai";
  learningTaskId: string | null;
  learningError: string | null;
  aiIssueId: string | null;
  notifiedMember: boolean;
  at: string;
};

/** 质检抽样日：商户 × 商户时区的一天一行；有这一行就表示那天已经抽过，不再重抽 */
export const qualityDay = pgTable(
  "quality_day",
  {
    merchantId: merchantRef(),
    day: date("day", { mode: "string" }).notNull(),
    /** 当天可抽的会话段（已结束、非回补、有成员回复）与实际抽中的段数 */
    eligible: integer("eligible").notNull().default(0),
    sampled: integer("sampled").notNull().default(0),
    sampledAt: ts("sampled_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.merchantId, t.day] })],
);

/** 质检样本：抽中的一段会话。平台规则与事实初判分列；组长复核的结论、依据、复核人与时间记在同一行，改判时覆盖并写审计 */
export const qualitySample = pgTable(
  "quality_sample",
  {
    id: id(),
    merchantId: merchantRef(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shop.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversation.id, { onDelete: "cascade" }),
    segmentId: uuid("segment_id")
      .notNull()
      .unique()
      .references(() => segment.id, { onDelete: "cascade" }),
    /** 被抽的人：这段里发本方消息最多的成员 */
    memberId: uuid("member_id").references(() => membership.id, { onDelete: "set null" }),
    /** 会话段结束的那天（商户时区） */
    day: date("day", { mode: "string" }).notNull(),
    segmentEndedAt: ts("segment_ended_at").notNull(),
    ruleHits: jsonb("rule_hits").$type<QualityRuleHitRow[]>().notNull().default([]),
    ruleCheckedAt: ts("rule_checked_at").notNull(),
    /** pending 还没初判；checked 已初判；no_basis 没有可对照的已发布问答，不判对错；failed 检索或 AI 出错，等于未检 */
    factStatus: text("fact_status", { enum: ["pending", "checked", "no_basis", "failed"] }).notNull().default("pending"),
    factVerdict: text("fact_verdict", { enum: ["pass", "fail", "unsure"] }),
    factReason: text("fact_reason"),
    factEvidence: jsonb("fact_evidence").$type<QualityEvidenceRow[]>().notNull().default([]),
    /** 初判指出的那条本方回复 */
    factMessageId: uuid("fact_message_id"),
    factModel: text("fact_model"),
    factError: text("fact_error"),
    factCheckedAt: ts("fact_checked_at"),
    /** 初判的置信度 0–1；模型没给时为空 */
    factConfidence: real("fact_confidence"),
    /** 组长复核：平台规则只在有命中时填（确认违规或误判）；事实三选一；答错时记该谁改 */
    reviewRule: text("review_rule", { enum: ["confirmed", "dismissed"] }),
    reviewFact: text("review_fact", { enum: ["correct", "incorrect", "no_basis"] }),
    reviewAttribution: text("review_attribution", { enum: ["person", "team", "knowledge", "ai"] }),
    reviewNote: text("review_note"),
    reviewedBy: uuid("reviewed_by").references(() => membership.id, { onDelete: "set null" }),
    reviewedByName: text("reviewed_by_name"),
    reviewedAt: ts("reviewed_at"),
    version: integer("version").notNull().default(1),
    /** 被抽对象：段内回复最多的成员，或这家店的 AI（段内没有成员回复、只有 AI 自动回复，memberId 为空） */
    subject: text("subject", { enum: ["member", "ai"] }).notNull().default("member"),
    /** 抽样来源：随机抽样进合格率；重点抽查只用来找问题，focusReason 写原因、focusDetail 写补充说明 */
    source: text("source", { enum: ["random", "focus"] }).notNull().default("random"),
    focusReason: text("focus_reason", { enum: ["high_amount", "handed_off", "ai_unsure", "voc_spike"] }),
    focusDetail: text("focus_detail"),
    /** 被抽客服在「我的质检」点「我知道了」的时间 */
    readAt: ts("read_at"),
    /** 复核后按归属自动执行的改进动作（最近一次复核） */
    followUp: jsonb("follow_up").$type<QualityFollowUpRow | null>(),
    createdAt: createdAt(),
  },
  (t) => [
    index("quality_sample_merchant_day_idx").on(t.merchantId, t.day),
    index("quality_sample_member_idx").on(t.memberId, t.reviewedAt),
    index("quality_sample_fact_pending_idx").on(t.factStatus, t.createdAt),
  ],
);

/** 质检抽样周：商户 × 商户时区的一周（周一）一行；有这一行就表示那周已经抽过，不再重抽 */
export const qualityWeek = pgTable(
  "quality_week",
  {
    merchantId: merchantRef(),
    weekStart: date("week_start", { mode: "string" }).notNull(),
    /** 那周可抽的会话段（已结束、非回补、买家会话、有本方回复）、随机抽中与重点抽查的段数、当周复核上限 */
    eligible: integer("eligible").notNull().default(0),
    randomSampled: integer("random_sampled").notNull().default(0),
    focusSampled: integer("focus_sampled").notNull().default(0),
    cap: integer("cap").notNull().default(0),
    sampledAt: ts("sampled_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.merchantId, t.weekStart] })],
);

/** 平台规则全量检查的进度：每商户一行，结束时间早于 scannedTo 的会话段都查过了 */
export const qualityRuleScan = pgTable("quality_rule_scan", {
  merchantId: uuid("merchant_id")
    .primaryKey()
    .references(() => merchant.id, { onDelete: "cascade" }),
  scannedTo: ts("scanned_to").notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/** 平台规则命中：对所有结束的会话段检查，命中即生效、不用复核。组长标「已一对一辅导」关闭，或报规则误判；客服可提出异议 */
export const qualityRuleHit = pgTable(
  "quality_rule_hit",
  {
    id: id(),
    merchantId: merchantRef(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shop.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversation.id, { onDelete: "cascade" }),
    segmentId: uuid("segment_id")
      .notNull()
      .references(() => segment.id, { onDelete: "cascade" }),
    /** 命中的消息；no_reply_12h 记没等到回复的那条买家消息 */
    messageId: uuid("message_id")
      .notNull()
      .references(() => message.id, { onDelete: "cascade" }),
    rule: text("rule", { enum: ["off_platform", "review_incentive", "abusive", "no_reply_12h"] }).notNull(),
    senderRole: text("sender_role", { enum: ["buyer", "agent", "ai", "platform_human"] }).notNull(),
    /** 算谁的：客服发出、AI 发出；「12 小时未回复」按这段由谁接待算，没人回复为 none */
    side: text("side", { enum: ["agent", "ai", "none"] }).notNull(),
    memberId: uuid("member_id").references(() => membership.id, { onDelete: "set null" }),
    excerpt: text("excerpt").notNull(),
    at: ts("at").notNull(),
    /** 会话段结束的那天（商户时区） */
    day: date("day", { mode: "string" }).notNull(),
    segmentEndedAt: ts("segment_ended_at").notNull(),
    status: text("status", { enum: ["open", "coached", "dismissed"] }).notNull().default("open"),
    closedBy: uuid("closed_by").references(() => membership.id, { onDelete: "set null" }),
    closedByName: text("closed_by_name"),
    closedAt: ts("closed_at"),
    disputedAt: ts("disputed_at"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("quality_rule_hit_uq").on(t.segmentId, t.messageId, t.rule),
    index("quality_rule_hit_merchant_day_idx").on(t.merchantId, t.day),
    index("quality_rule_hit_member_idx").on(t.memberId, t.day),
  ],
);

/**
 * 全量 AI 初判：每个结束的会话段（含没被抽中的）判一次，同一段只留一行，判分版本变了才重判。
 * running 是占用中（10 分钟后可再抢）；checked、no_basis、failed 同质检样本的事实初判。用量与 token 记在 quality_judge_day。
 */
export const qualityJudgement = pgTable(
  "quality_judgement",
  {
    id: id(),
    merchantId: merchantRef(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shop.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversation.id, { onDelete: "cascade" }),
    segmentId: uuid("segment_id")
      .notNull()
      .unique()
      .references(() => segment.id, { onDelete: "cascade" }),
    subject: text("subject", { enum: ["member", "ai"] }).notNull(),
    memberId: uuid("member_id").references(() => membership.id, { onDelete: "set null" }),
    /** 会话段结束的那天（商户时区） */
    day: date("day", { mode: "string" }).notNull(),
    segmentEndedAt: ts("segment_ended_at").notNull(),
    version: integer("version").notNull(),
    status: text("status", { enum: ["running", "checked", "no_basis", "failed"] }).notNull(),
    verdict: text("verdict", { enum: ["pass", "fail", "unsure"] }),
    confidence: real("confidence"),
    reason: text("reason"),
    evidence: jsonb("evidence").$type<QualityEvidenceRow[]>().notNull().default([]),
    messageId: uuid("message_id"),
    model: text("model"),
    error: text("error"),
    /** 定时全量初判（sweep），或抽中后样本初判时顺带写入（sample） */
    trigger: text("trigger", { enum: ["sweep", "sample"] }).notNull(),
    claimedAt: ts("claimed_at").notNull(),
    judgedAt: ts("judged_at"),
    createdAt: createdAt(),
  },
  (t) => [index("quality_judgement_merchant_day_idx").on(t.merchantId, t.day)],
);

/** 初判用量：商户 × 商户时区的一天一行。judged 是当天初判的段数（每日上限按它算），modelCalls 与 token 累加每次模型调用 */
export const qualityJudgeDay = pgTable(
  "quality_judge_day",
  {
    merchantId: merchantRef(),
    day: date("day", { mode: "string" }).notNull(),
    judged: integer("judged").notNull().default(0),
    modelCalls: integer("model_calls").notNull().default(0),
    /** 输入 token（含命中缓存的部分）、其中命中缓存的、输出 token */
    inputTokens: bigint("input_tokens", { mode: "number" }).notNull().default(0),
    cacheHitTokens: bigint("cache_hit_tokens", { mode: "number" }).notNull().default(0),
    outputTokens: bigint("output_tokens", { mode: "number" }).notNull().default(0),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.merchantId, t.day] })],
);

/** 全量初判从哪天起判：每商户第一次跑时记开判那天的 0 点（商户时区），更早结束的段不回判 */
export const qualityJudgeStart = pgTable("quality_judge_start", {
  merchantId: uuid("merchant_id")
    .primaryKey()
    .references(() => merchant.id, { onDelete: "cascade" }),
  startFrom: ts("start_from").notNull(),
  createdAt: createdAt(),
});

/** AI 问题清单：复核确认「AI 没按知识回答」时记一条，管理员处理后标已处理 */
export const qualityAiIssue = pgTable(
  "quality_ai_issue",
  {
    id: id(),
    merchantId: merchantRef(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shop.id, { onDelete: "cascade" }),
    sampleId: uuid("sample_id")
      .notNull()
      .unique()
      .references(() => qualitySample.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversation.id, { onDelete: "cascade" }),
    segmentId: uuid("segment_id")
      .notNull()
      .references(() => segment.id, { onDelete: "cascade" }),
    messageId: uuid("message_id"),
    /** 买家问的那句、AI 的回复与来源、复核说明（当作正确答案的提示） */
    question: text("question"),
    reply: text("reply"),
    replySource: text("reply_source"),
    note: text("note"),
    status: text("status", { enum: ["open", "resolved"] }).notNull().default("open"),
    createdBy: uuid("created_by").references(() => membership.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull(),
    resolvedBy: uuid("resolved_by").references(() => membership.id, { onDelete: "set null" }),
    resolvedByName: text("resolved_by_name"),
    resolvedAt: ts("resolved_at"),
    createdAt: createdAt(),
  },
  (t) => [index("quality_ai_issue_merchant_idx").on(t.merchantId, t.status, t.createdAt)],
);

// ---------- 买家之声（FLOW-VOC、REQ-OPS-002） ----------

/** 买家之声纠错：组长、管理员把 AI 打错的会话段改对，一段一条，再存覆盖、改回原样即删；统计按改后的标签重算，not_buyer 的段从统计里剔除 */
export const vocCorrection = pgTable(
  "voc_correction",
  {
    id: id(),
    merchantId: merchantRef(),
    segmentId: uuid("segment_id")
      .notNull()
      .unique()
      .references(() => segment.id, { onDelete: "cascade" }),
    /** 改成的问题类别；为空表示类别沿用 AI 的 */
    categoryId: uuid("category_id").references(() => issueCategory.id, { onDelete: "set null" }),
    /** productSet = true 时产品改成 productId，productId 为空表示改成「未识别产品」 */
    productSet: boolean("product_set").notNull().default(false),
    productId: uuid("product_id").references(() => product.id, { onDelete: "set null" }),
    /** 改成的二级类别；为空时二级沿用 AI 的，但改了一级又没选二级时算「未细分」 */
    subcategoryId: uuid("subcategory_id").references(() => issueSubcategory.id, { onDelete: "set null" }),
    /** 不是买家的问题：统计里剔除 */
    notBuyer: boolean("not_buyer").notNull().default(false),
    correctedBy: uuid("corrected_by").references(() => membership.id, { onDelete: "set null" }),
    correctedAt: ts("corrected_at").notNull().defaultNow(),
  },
  (t) => [index("voc_correction_merchant_idx").on(t.merchantId)],
);

/** 跟踪专题：按一个产品、问题类别或市场从起始周往后逐周跟踪；结束跟踪后停在结束那周 */
export const vocTopic = pgTable(
  "voc_topic",
  {
    id: id(),
    merchantId: merchantRef(),
    title: text("title").notNull(),
    productId: uuid("product_id").references(() => product.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id").references(() => issueCategory.id, { onDelete: "cascade" }),
    market: text("market"),
    /** 起始周的周一（商户时区） */
    fromWeek: date("from_week", { mode: "string" }).notNull(),
    createdBy: uuid("created_by").references(() => membership.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    stoppedAt: ts("stopped_at"),
  },
  (t) => [index("voc_topic_merchant_idx").on(t.merchantId, t.createdAt)],
);

/**
 * 买家之声分享网页：收到链接的人免登录打开，只看脱敏汇总（数字与类别、产品、市场名，不含会话文字、买家、店铺、订单号、链接）。
 * summary 在分享时把内容存进 snapshot、之后不变；topic 每次打开按分享人当时的店铺范围（shopIds，null = 全部店铺）重算。停止后链接打不开
 */
export const vocShare = pgTable(
  "voc_share",
  {
    id: id(),
    merchantId: merchantRef(),
    token: text("token").notNull().unique(),
    kind: text("kind", { enum: ["summary", "topic", "spike", "monthly", "brief", "page"] }).notNull(),
    title: text("title").notNull(),
    topicId: uuid("topic_id").references(() => vocTopic.id, { onDelete: "cascade" }),
    reportId: uuid("report_id").references(() => vocSpikeReport.id, { onDelete: "cascade" }),
    /** 月报分享的月份（YYYY-MM）；内容和汇总一样存进 snapshot */
    month: text("month"),
    /** 发给谁（产品、市场、运营团队）：只做记录 */
    recipients: text("recipients", { enum: ["product", "market", "ops"] }).array(),
    shopIds: uuid("shop_ids").array(),
    snapshot: jsonb("snapshot"),
    createdBy: uuid("created_by").references(() => membership.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    revokedAt: ts("revoked_at"),
    views: integer("views").notNull().default(0),
    lastViewedAt: ts("last_viewed_at"),
  },
  (t) => [index("voc_share_merchant_idx").on(t.merchantId, t.createdAt)],
);

/** 问题类别的突增交给哪个团队：管理员改过才有一行，没有时按类别名给默认值 */
export const vocCategoryTeam = pgTable("voc_category_team", {
  categoryId: uuid("category_id")
    .primaryKey()
    .references(() => issueCategory.id, { onDelete: "cascade" }),
  merchantId: merchantRef(),
  team: text("team", { enum: ["product", "market", "ops", "cs"] }).notNull(),
  updatedBy: uuid("updated_by").references(() => membership.id, { onDelete: "set null" }),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/**
 * 突增专题：组长、管理员从判定那周的一条确认突增一键生成，同一商户同一周同一条只生成一次。
 * snapshot 是生成时的数字与遮蔽后的原话，之后不变；建议在定稿前可改，final 后只读
 */
export const vocSpikeReport = pgTable(
  "voc_spike_report",
  {
    id: id(),
    merchantId: merchantRef(),
    spikeKey: text("spike_key").notNull(),
    /** 判定那周的周一（商户时区） */
    week: date("week", { mode: "string" }).notNull(),
    categoryId: uuid("category_id").references(() => issueCategory.id, { onDelete: "set null" }),
    productId: uuid("product_id").references(() => product.id, { onDelete: "set null" }),
    team: text("team", { enum: ["product", "market", "ops", "cs"] }).notNull(),
    title: text("title").notNull(),
    status: text("status", { enum: ["draft", "final"] }).notNull().default("draft"),
    advice: jsonb("advice").$type<string[]>().notNull().default([]),
    snapshot: jsonb("snapshot").notNull(),
    /** 生成人当时的店铺范围，null = 全部店铺 */
    shopIds: uuid("shop_ids").array(),
    createdBy: uuid("created_by").references(() => membership.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    finalizedAt: ts("finalized_at"),
  },
  (t) => [uniqueIndex("voc_spike_report_uq").on(t.merchantId, t.week, t.spikeKey), index("voc_spike_report_merchant_idx").on(t.merchantId, t.createdAt)],
);

/** 每周一判定上一周的确认突增并推送：每商户每周一行，有这一行就不再推 */
export const vocPush = pgTable(
  "voc_push",
  {
    merchantId: merchantRef(),
    week: date("week", { mode: "string" }).notNull(),
    spikes: jsonb("spikes").$type<string[]>().notNull().default([]),
    pushedAt: ts("pushed_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.merchantId, t.week] })],
);

/** 买家之声月报：每月 1 日商户当地 9 点给上个月出一份（voc.weekly 顺带），一商户一月一行，保证只出、只通知一次；内容打开时按查看人的范围算 */
export const vocMonthly = pgTable(
  "voc_monthly",
  {
    merchantId: merchantRef(),
    month: text("month").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.merchantId, t.month] })],
);

/** 功能清单：按产品类目（product.category 的值）预置、商户可增删改名；提取时 AI 只从清单里认功能，清单外的只记名字 */
export const vocFeature = pgTable(
  "voc_feature",
  {
    id: id(),
    merchantId: merchantRef(),
    category: text("category").notNull(),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("voc_feature_name_uq").on(t.merchantId, t.category, t.name)],
);

/** 买家要的功能（归并后的需求）：提取时 AI 先对照已有的需求名，同一件事沿用旧名，否则新建；key 是去空白标点、小写后的名字 */
export const vocNeed = pgTable(
  "voc_need",
  {
    id: id(),
    merchantId: merchantRef(),
    name: text("name").notNull(),
    key: text("key").notNull(),
    createdAt: createdAt(),
    lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("voc_need_key_uq").on(t.merchantId, t.key)],
);

/** 竞品（归一后的名字）：同一品牌型号的不同写法记进 aliases；key 同 voc_need */
export const vocCompetitor = pgTable(
  "voc_competitor",
  {
    id: id(),
    merchantId: merchantRef(),
    name: text("name").notNull(),
    key: text("key").notNull(),
    aliases: text("aliases").array().notNull().default(sql`'{}'::text[]`),
    createdAt: createdAt(),
    lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("voc_competitor_key_uq").on(t.merchantId, t.key)],
);

/**
 * 买家之声周简报：一商户一周一个范围（scope_key：全部店铺是 *，否则是排序后店铺编号的 sha256 前 16 位）一个团队版（team：空串是全部团队）一行。
 * facts 是程序算的事实包（原话已遮蔽），text 是 AI 或规则写的话；pending_at 不为空表示 AI 版在排队或生成中
 */
export const vocBrief = pgTable(
  "voc_brief",
  {
    id: id(),
    merchantId: merchantRef(),
    week: date("week", { mode: "string" }).notNull(),
    scopeKey: text("scope_key").notNull(),
    team: text("team").notNull().default(""),
    facts: jsonb("facts").$type<VocBriefFacts>().notNull(),
    text: jsonb("text").$type<VocBriefText>().notNull(),
    source: text("source", { enum: ["ai", "rule"] }).notNull(),
    model: text("model"),
    /** 调过几次模型（含校验没过的） */
    attempts: integer("attempts").notNull().default(0),
    /** 管理员重新生成了几次 */
    regenerated: integer("regenerated").notNull().default(0),
    pendingAt: ts("pending_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("voc_brief_uq").on(t.merchantId, t.week, t.scopeKey, t.team)],
);

/** 买家之声中文提问：intent 是校验后的查询意图（继承的页面筛选已填进去）；answer 不存原话文本，打开时按打开人的范围用 intent 重算 */
export const vocQuestion = pgTable(
  "voc_question",
  {
    id: id(),
    merchantId: merchantRef(),
    membershipId: uuid("membership_id").references(() => membership.id, { onDelete: "set null" }),
    question: text("question").notNull(),
    intent: jsonb("intent").$type<VocAskIntent>(),
    status: text("status", { enum: ["ok", "unsupported", "empty", "failed"] }).notNull(),
    answer: jsonb("answer"),
    feedback: text("feedback", { enum: ["up", "down"] }),
    createdAt: createdAt(),
  },
  (t) => [index("voc_question_merchant_idx").on(t.merchantId, t.createdAt), index("voc_question_member_idx").on(t.membershipId, t.createdAt)],
);

/** 买家之声 AI 用量：按商户、商户时区的日子、用途（brief 周简报、ask 提问）累计调用次数与 token */
export const vocAiUsage = pgTable(
  "voc_ai_usage",
  {
    merchantId: merchantRef(),
    day: date("day", { mode: "string" }).notNull(),
    kind: text("kind", { enum: ["brief", "ask", "say"] }).notNull(),
    calls: integer("calls").notNull().default(0),
    inputTokens: bigint("input_tokens", { mode: "number" }).notNull().default(0),
    cacheHitTokens: bigint("cache_hit_tokens", { mode: "number" }).notNull().default(0),
    outputTokens: bigint("output_tokens", { mode: "number" }).notNull().default(0),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.merchantId, t.day, t.kind] })],
);

/**
 * 买家之声市场页每个场景「可以直接用的说法」：一个场景一行。AI 起草或按规则起草，组长、管理员可改；
 * 记了「市场确认过」才能复制和进分享网页，改动后确认作废
 */
export const vocSceneSay = pgTable(
  "voc_scene_say",
  {
    id: id(),
    merchantId: merchantRef(),
    scene: text("scene").notNull(),
    title: text("title").notNull(),
    image: text("image").notNull(),
    video: text("video").notNull(),
    source: text("source", { enum: ["ai", "rule", "edited"] }).notNull(),
    model: text("model"),
    confirmedBy: uuid("confirmed_by").references(() => membership.id, { onDelete: "set null" }),
    confirmedAt: ts("confirmed_at"),
    updatedBy: uuid("updated_by").references(() => membership.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("voc_scene_say_uq").on(t.merchantId, t.scene)],
);

/**
 * 历史重提取：按商户、时间段把旧版提取的段用新提示词重提。每批推进游标并记数，停了从游标接着跑；
 * 只挑 issue_extract_version 不是当前版本的段，所以重跑、并发补扫都不会重复处理
 */
export type ReextractBudget = { maxCost: number; miss: number; hit: number; out: number };
export const issueReextractRun = pgTable(
  "issue_reextract_run",
  {
    id: id(),
    merchantId: merchantRef(),
    fromAt: ts("from_at").notNull(),
    toAt: ts("to_at").notNull(),
    status: text("status", { enum: ["queued", "running", "done", "stopped"] }).notNull().default("queued"),
    cursorStartedAt: ts("cursor_started_at"),
    cursorId: uuid("cursor_id"),
    done: integer("done").notNull().default(0),
    failed: integer("failed").notNull().default(0),
    noBuyer: integer("no_buyer").notNull().default(0),
    /** 累计用量：接口返回的 token；接口没返回用量的那几次按字数估 */
    inputTokens: integer("input_tokens").notNull().default(0),
    cacheHitTokens: integer("cache_hit_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    /** 处理满几段就停（先跑一小批看质量）；为空跑到底 */
    stopAfter: integer("stop_after"),
    /** 费用上限与单价（元 / 百万 token）；到上限就停 */
    budget: jsonb("budget").$type<ReextractBudget>(),
    /** 连从没提取过的段一起跑 */
    includeNew: boolean("include_new").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    finishedAt: ts("finished_at"),
  },
  (t) => [index("issue_reextract_run_merchant_idx").on(t.merchantId, t.createdAt)],
);

/** 事项里定格的数：found 发现那周、latest 最近一次达到或刷新时（全部店铺口径，同 VocMeasure） */
export type VocItemMeasure = VocMeasure;
/** 事项最近一次刷新时的影响、趋势与一句原话（跟进列表直接读，不重算） */
export type VocItemSnapshot = { impact: VocImpactLite | null; trend: VocTrendPoint[]; quote: VocQuoteRef | null };

/**
 * 买家之声事项（voc2 §7.5）：把突增、持续偏高、机会变成有主人、有状态、有结局的一件事。
 * key 同分析表的行键（cat: / sub: / cell: / mcell: / need: / feature: / concern:），同一商户同一个键只有一件未关闭（new、doing）。
 * shop_ids 是发现时有这类会话的店铺：组长只看和自己负责店铺有交集的事项
 */
export const vocItem = pgTable(
  "voc_item",
  {
    id: id(),
    merchantId: merchantRef(),
    key: text("key").notNull(),
    kind: text("kind", { enum: ["spike", "high", "need", "feature", "concern", "manual", "scene", "rival", "stage", "solve", "pain"] }).notNull(),
    categoryId: uuid("category_id").references(() => issueCategory.id, { onDelete: "set null" }),
    productId: uuid("product_id").references(() => product.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    team: text("team", { enum: ["product", "market", "ops", "cs"] }).notNull(),
    contact: text("contact"),
    assigneeId: uuid("assignee_id").references(() => membership.id, { onDelete: "set null" }),
    status: text("status", { enum: ["new", "doing", "resolved", "reviewed", "dismissed"] }).notNull().default("new"),
    state: text("state", { enum: ["confirm", "observe", "high", "chance"] }),
    firstWeek: date("first_week", { mode: "string" }).notNull(),
    lastWeek: date("last_week", { mode: "string" }).notNull(),
    hitWeeks: integer("hit_weeks").notNull().default(1),
    found: jsonb("found").$type<VocItemMeasure>().notNull(),
    latest: jsonb("latest").$type<VocItemMeasure>().notNull(),
    snapshot: jsonb("snapshot").$type<VocItemSnapshot>(),
    shopIds: uuid("shop_ids").array().notNull().default(sql`'{}'::uuid[]`),
    reportId: uuid("report_id").references(() => vocSpikeReport.id, { onDelete: "set null" }),
    previousId: uuid("previous_id").references((): AnyPgColumn => vocItem.id, { onDelete: "set null" }),
    relapsed: boolean("relapsed").notNull().default(false),
    resolution: text("resolution"),
    resolvedAt: ts("resolved_at"),
    review: jsonb("review").$type<{ result: "effective" | "relapsed" | "unclear"; before: number | null; after: number | null; base: number | null; at: string }>(),
    dismiss: jsonb("dismiss").$type<{ reason: "normal" | "campaign" | "mislabel" | "other"; note: string | null }>(),
    staleNotifiedAt: ts("stale_notified_at"),
    createdBy: uuid("created_by").references(() => membership.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("voc_item_open_uq").on(t.merchantId, t.key).where(sql`status in ('new', 'doing')`),
    index("voc_item_merchant_status_idx").on(t.merchantId, t.status, t.updatedAt),
  ],
);

/** 事项的处理记录：发现、又达到、升级、认领、转人、改团队、备注、出专题、分享、解决、不处理、重新打开、回看、提醒 */
export const vocItemEvent = pgTable(
  "voc_item_event",
  {
    id: id(),
    merchantId: merchantRef(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => vocItem.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    by: uuid("by").references(() => membership.id, { onDelete: "set null" }),
    data: jsonb("data").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [index("voc_item_event_item_idx").on(t.itemId, t.createdAt)],
);

/** 各团队在品牌方那边的对接人：管理员维护，新事项的对接人默认取它 */
export const vocTeamContact = pgTable(
  "voc_team_contact",
  {
    merchantId: merchantRef(),
    team: text("team", { enum: ["product", "market", "ops", "cs"] }).notNull(),
    name: text("name"),
    note: text("note"),
    updatedBy: uuid("updated_by").references(() => membership.id, { onDelete: "set null" }),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.merchantId, t.team] })],
);

/** 趋势图标注：某一天发生了什么（发版、大促），可限定产品或市场；所有趋势图在那一周画竖虚线 */
export const vocAnnotation = pgTable(
  "voc_annotation",
  {
    id: id(),
    merchantId: merchantRef(),
    day: date("day", { mode: "string" }).notNull(),
    label: text("label").notNull(),
    productId: uuid("product_id").references(() => product.id, { onDelete: "cascade" }),
    market: text("market"),
    createdBy: uuid("created_by").references(() => membership.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("voc_annotation_merchant_day_idx").on(t.merchantId, t.day)],
);

/** 悬浮助手的对话：每个成员自己的，只有本人能看、能删 */
export const assistantChat = pgTable(
  "assistant_chat",
  {
    id: id(),
    merchantId: merchantRef(),
    membershipId: uuid("membership_id")
      .notNull()
      .references(() => membership.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("assistant_chat_member_idx").on(t.membershipId, t.updatedAt)],
);

/**
 * 悬浮助手的一条消息：提问或回答。页面快照只存页面名、地址与字数，不存页面文字；
 * 回答存用过的工具（名称与一句结果摘要）、追问建议、状态（停止生成的存已写出的部分）与这次回答的 token
 */
export const assistantMessage = pgTable(
  "assistant_message",
  {
    id: id(),
    chatId: uuid("chat_id")
      .notNull()
      .references(() => assistantChat.id, { onDelete: "cascade" }),
    merchantId: merchantRef(),
    role: text("role", { enum: ["user", "assistant"] }).notNull(),
    text: text("text").notNull(),
    page: jsonb("page").$type<{ name: string; path: string; chars: number }>(),
    tools: jsonb("tools").$type<Array<{ name: string; label: string; note: string; ok: boolean }>>(),
    suggestions: jsonb("suggestions").$type<string[]>(),
    status: text("status", { enum: ["done", "stopped", "failed"] }),
    feedback: text("feedback", { enum: ["up", "down"] }),
    inputTokens: integer("input_tokens"),
    cacheHitTokens: integer("cache_hit_tokens"),
    outputTokens: integer("output_tokens"),
    createdAt: createdAt(),
  },
  (t) => [index("assistant_message_chat_idx").on(t.chatId, t.createdAt)],
);

/**
 * 悬浮助手填好、等人确认的一次操作（建工单、转交会话、把问答存成待审核、开始练习、测 AI）：payload 是确认后照着执行的参数，card 是卡上写的内容。
 * 只有提问人能确认或取消；confirm 先把 pending 改成 running 再执行，同一张卡只执行一次，执行不了退回 pending 并记原因
 */
export const assistantAction = pgTable(
  "assistant_action",
  {
    id: id(),
    merchantId: merchantRef(),
    membershipId: uuid("membership_id")
      .notNull()
      .references(() => membership.id, { onDelete: "cascade" }),
    messageId: uuid("message_id")
      .notNull()
      .references(() => assistantMessage.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    kind: text("kind", { enum: ["create_ticket", "transfer_conversation", "draft_qa", "start_practice", "run_bench"] }).notNull(),
    payload: jsonb("payload").$type<AssistantActionPayload>().notNull(),
    card: jsonb("card").$type<AssistantActionField[]>().notNull(),
    status: text("status", { enum: ["pending", "running", "done", "cancelled"] }).notNull().default("pending"),
    result: jsonb("result").$type<AssistantActionResult>(),
    error: text("error"),
    decidedAt: ts("decided_at"),
    createdAt: createdAt(),
  },
  (t) => [index("assistant_action_message_idx").on(t.messageId, t.seq)],
);

/**
 * 悬浮助手的附件：提问前先上传（messageId 为空，只有上传人能看、能删），发问时挂到那条提问上；删对话时连同磁盘文件一起删。
 * 文件存在 DATA_DIR 的 assistant/{商户}/{成员}/ 下；text 是服务端提取的文字（图片没有），chars 是提取到的总字数
 */
export const assistantAttachment = pgTable(
  "assistant_attachment",
  {
    id: id(),
    merchantId: merchantRef(),
    membershipId: uuid("membership_id")
      .notNull()
      .references(() => membership.id, { onDelete: "cascade" }),
    chatId: uuid("chat_id").references(() => assistantChat.id, { onDelete: "cascade" }),
    messageId: uuid("message_id"),
    name: text("name").notNull(),
    kind: text("kind", { enum: ["image", "file"] }).notNull(),
    format: text("format").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    path: text("path").notNull(),
    width: integer("width"),
    height: integer("height"),
    text: text("text"),
    chars: integer("chars").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("assistant_attachment_member_idx").on(t.membershipId, t.messageId), index("assistant_attachment_message_idx").on(t.messageId)],
);

/** 悬浮助手用量：按商户、商户时区的日子、成员累计提问次数、模型调用次数与 token；每人每天、每商户每月的上限从这里算 */
export const assistantUsage = pgTable(
  "assistant_usage",
  {
    merchantId: merchantRef(),
    day: date("day", { mode: "string" }).notNull(),
    membershipId: uuid("membership_id")
      .notNull()
      .references(() => membership.id, { onDelete: "cascade" }),
    questions: integer("questions").notNull().default(0),
    modelCalls: integer("model_calls").notNull().default(0),
    inputTokens: bigint("input_tokens", { mode: "number" }).notNull().default(0),
    cacheHitTokens: bigint("cache_hit_tokens", { mode: "number" }).notNull().default(0),
    outputTokens: bigint("output_tokens", { mode: "number" }).notNull().default(0),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.merchantId, t.day, t.membershipId] })],
);

/**
 * 测试台「测 AI」的一次批量测试：出题、逐题作答和判对错在后台跑，题目与结果在 bench_item。
 * planned 是占用当天次数的作答数；shop_ids 是题目涉及的店铺，真实提问的结果只给全都看得到这些店的人看
 */
export const benchRun = pgTable(
  "bench_run",
  {
    id: id(),
    merchantId: merchantRef(),
    createdBy: uuid("created_by").references(() => membership.id, { onDelete: "set null" }),
    set: text("set", { enum: ["qa", "real", "product"] }).notNull(),
    productId: uuid("product_id").references(() => product.id, { onDelete: "set null" }),
    shopIds: uuid("shop_ids").array().notNull().default(sql`'{}'::uuid[]`),
    trial: jsonb("trial").$type<BenchRunBody["trial"]>(),
    status: text("status", { enum: ["running", "done", "failed"] }).notNull().default("running"),
    planned: integer("planned").notNull(),
    total: integer("total"),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("bench_run_merchant_idx").on(t.merchantId, t.createdAt)],
);

export const benchItem = pgTable(
  "bench_item",
  {
    id: id(),
    runId: uuid("run_id")
      .notNull()
      .references(() => benchRun.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    question: text("question").notNull(),
    questionZh: text("question_zh"),
    standard: text("standard"),
    stage: text("stage", { enum: ["presale", "insale", "aftersale"] }).notNull(),
    shopId: uuid("shop_id").references(() => shop.id, { onDelete: "set null" }),
    productIds: uuid("product_ids").array().notNull().default(sql`'{}'::uuid[]`),
    /** 真实提问的来源；会话按保留期删掉时题目跟着删 */
    conversationId: uuid("conversation_id").references(() => conversation.id, { onDelete: "cascade" }),
    live: jsonb("live").$type<BenchAnswer>(),
    trial: jsonb("trial").$type<BenchAnswer>(),
    overruled: boolean("overruled").notNull().default(false),
  },
  (t) => [uniqueIndex("bench_item_run_seq_uq").on(t.runId, t.seq)],
);

/** 测试台「练客服」的一次练习：AI 按 prompt 扮演买家；不进会话、不发给真实买家，也不进考核 */
export const practiceSession = pgTable(
  "practice_session",
  {
    id: id(),
    merchantId: merchantRef(),
    membershipId: uuid("membership_id")
      .notNull()
      .references(() => membership.id, { onDelete: "cascade" }),
    /** 内置场景的编号；自己写的买家为空 */
    scenarioId: text("scenario_id"),
    title: text("title").notNull(),
    prompt: text("prompt").notNull(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shop.id, { onDelete: "cascade" }),
    productId: uuid("product_id").references(() => product.id, { onDelete: "set null" }),
    lines: jsonb("lines").$type<PracticeLine[]>().notNull().default([]),
    over: boolean("over").notNull().default(false),
    review: jsonb("review").$type<PracticeReview>(),
    score: integer("score"),
    createdAt: createdAt(),
    finishedAt: ts("finished_at"),
  },
  (t) => [index("practice_session_member_idx").on(t.membershipId, t.createdAt), index("practice_session_merchant_idx").on(t.merchantId, t.createdAt)],
);
