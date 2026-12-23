// pnpm scenario <名称>：在 Demo Store 里构造时间敏感数据（docs/TEST.md §3 场景表）。每次新建对象、可重复执行；只用于本机。
import { randomUUID } from "node:crypto";
import { TZDate } from "@date-fns/tz";
import { and, desc, eq, inArray } from "drizzle-orm";
import { mockDb } from "@/mock/db/client";
import { mockShop } from "@/mock/db/schema";
import { encrypt, randomToken, sha256 } from "@/server/core/crypto";
import { nextSequence } from "@/server/core/sequence";
import { db, pool, schema } from "@/server/db/client";
import { env } from "@/server/env";
import { writeDataFile } from "@/server/files/storage";
import { capabilitiesFor } from "@/server/platforms/capabilities";
import { oauthRedirectUrl, shopeeApp } from "@/server/platforms/clients";
import { shopeeAuthUrl } from "@/server/platforms/shopee";
import { plan } from "@/server/billing/plans";
import { builtinCategoryId } from "@/server/knowledge/categories";
import { vocDemo } from "./voc-demo";

if (!/@(127\.0\.0\.1|localhost):/.test(process.env.DATABASE_URL ?? "")) {
  console.error("scenario 只允许对本机数据库执行");
  process.exit(1);
}

const MIN = 60_000;
const ago = (ms: number) => new Date(Date.now() - ms);
const out = (o: Record<string, unknown>) => console.log(JSON.stringify(o, null, 2));

async function demo() {
  const [m] = await db().select().from(schema.merchant).where(eq(schema.merchant.name, "Demo Store")).orderBy(desc(schema.merchant.createdAt)).limit(1);
  if (!m) throw new Error("没有 Demo Store，先运行 pnpm db:reset && pnpm db:seed");
  return m;
}

async function member(merchantId: string, email: string) {
  const [r] = await db()
    .select({ id: schema.membership.id, name: schema.user.name })
    .from(schema.membership)
    .innerJoin(schema.user, eq(schema.user.id, schema.membership.userId))
    .where(and(eq(schema.membership.merchantId, merchantId), eq(schema.user.email, email)))
    .limit(1);
  if (!r) throw new Error(`Demo Store 没有成员 ${email}`);
  return r;
}

async function shopByName(merchantId: string, name: string) {
  const [s] = await db().select().from(schema.shop).where(and(eq(schema.shop.merchantId, merchantId), eq(schema.shop.name, name))).limit(1);
  if (!s) throw new Error(`Demo Store 没有店铺 ${name}`);
  return s;
}

/** 直接写一个会话：消息按 minutesAgo 排列；不经平台 */
async function conversation(input: {
  shopName: string;
  state: "bot" | "awaiting_human" | "human" | "closed";
  claimedBy?: string | null;
  handoffReason?: string | null;
  /** system = 平台推来的系统提示，platformType 记平台原始类型（同 TikTok 归一后的 payload.platformType） */
  messages: Array<{ from: "buyer" | "agent" | "system"; text: string; minutesAgo: number; platformType?: string }>;
  draft?: { minutesAgo: number; text: string; shadow?: boolean };
  ended?: boolean;
}) {
  const m = await demo();
  const shop = await shopByName(m.id, input.shopName);
  const tag = randomUUID().slice(0, 8);
  const buyerName = `scenario.${tag}`;
  const sorted = [...input.messages].sort((a, b) => b.minutesAgo - a.minutesAgo);
  const at = (x: { minutesAgo: number }) => ago(x.minutesAgo * MIN);
  const last = sorted[sorted.length - 1];
  const lastBuyer = [...sorted].reverse().find((x) => x.from === "buyer");
  const lastAgent = [...sorted].reverse().find((x) => x.from === "agent");
  return db().transaction(async (tx) => {
    const [conv] = await tx
      .insert(schema.conversation)
      .values({
        merchantId: m.id,
        shopId: shop.id,
        platform: shop.platform,
        externalConversationId: `scenario-${tag}`,
        buyerExternalId: `scenario-buyer-${tag}`,
        buyerName,
        handlingState: input.state,
        claimedBy: input.claimedBy ?? null,
        claimedAt: input.claimedBy ? at(sorted[0]) : null,
        handoffReason: input.handoffReason ?? null,
        lastMessageAt: at(last),
        lastBuyerAt: lastBuyer ? at(lastBuyer) : null,
        lastAgentAt: lastAgent ? at(lastAgent) : null,
      })
      .returning();
    const [seg] = await tx
      .insert(schema.segment)
      .values({
        merchantId: m.id,
        conversationId: conv.id,
        stage: "presale",
        stageSource: "auto",
        stageBasis: "场景构造",
        startedAt: at(sorted[0]),
        endedAt: input.ended ? at(last) : null,
        endReason: input.ended ? "resolved" : null,
        firstClaimedBy: input.claimedBy ?? null,
        firstBuyerAt: at(sorted[0]),
        humanReplied: !!lastAgent,
        firstHumanReplyAt: lastAgent ? at(lastAgent) : null,
      })
      .returning();
    await tx.update(schema.conversation).set({ currentSegmentId: seg.id }).where(eq(schema.conversation.id, conv.id));
    let trigger: string | null = null;
    for (const x of sorted) {
      const [row] = await tx
        .insert(schema.message)
        .values({
          merchantId: m.id,
          conversationId: conv.id,
          segmentId: seg.id,
          externalMessageId: `scenario-${randomUUID()}`,
          direction: x.from === "agent" ? "out" : "in",
          senderRole: x.from,
          sentBy: x.from === "agent" ? (input.claimedBy ?? null) : null,
          type: x.from === "system" ? "other" : "text",
          text: x.text,
          ...(x.platformType ? { payload: { platformType: x.platformType } } : {}),
          sendStatus: x.from === "agent" ? "sent" : null,
          clientRequestId: x.from === "agent" ? `scenario-${randomUUID()}` : null,
          sentAt: at(x),
        })
        .returning();
      if (x.from === "buyer") trigger = row.id;
    }
    let draftId: string | undefined;
    if (input.draft) {
      const [d] = await tx
        .insert(schema.draft)
        .values({
          merchantId: m.id,
          conversationId: conv.id,
          segmentId: seg.id,
          triggerMessageId: trigger,
          mode: input.draft.shadow ? "shadow" : "assist",
          text: input.draft.text,
          confidence: 0.8,
          status: input.draft.shadow ? "shadow" : "generated",
          model: "scenario",
          latencyMs: 1500,
          createdAt: ago(input.draft.minutesAgo * MIN),
        })
        .returning({ id: schema.draft.id });
      draftId = d.id;
    }
    return { conversationId: conv.id, buyerName, link: `${env().APP_BASE_URL}/wb/${conv.id}`, ...(draftId ? { draftId } : {}) };
  });
}

async function invitation(status: "expired" | "revoked") {
  const m = await demo();
  const owner = await member(m.id, "owner@demo.test");
  const shop = await shopByName(m.id, "Demo Shopee MY");
  const token = randomToken();
  const email = `invite-${status}-${randomUUID().slice(0, 6)}@demo.test`;
  await db()
    .insert(schema.invitation)
    .values({ merchantId: m.id, email, role: "agent", shopIds: [shop.id], tokenHash: sha256(token), status, expiresAt: status === "expired" ? ago(60 * MIN) : new Date(Date.now() + 7 * 86400_000), invitedBy: owner.id });
  out({ email, link: `${env().APP_BASE_URL}/invite/${token}` });
}

async function ticket(input: { shopName: string; type: "return_refund" | "internal"; assignee: string; dueAt: Date; status?: "open" | "resolved"; resolvedAt?: Date; platform?: boolean }) {
  const m = await demo();
  const shop = await shopByName(m.id, input.shopName);
  const who = await member(m.id, input.assignee);
  const n = await nextSequence(db(), m.id, "ticket", 1001);
  let afterSaleId: string | null = null;
  let dedupeKey = `${input.type}:manual:${randomUUID()}`;
  if (input.platform) {
    const ext = `scenario-${randomUUID().slice(0, 8)}`;
    const [a] = await db()
      .insert(schema.afterSale)
      .values({ merchantId: m.id, shopId: shop.id, platform: shop.platform, kind: "return", externalId: ext, externalOrderId: `scenario-order-${ext}`, platformStatus: "RETURN_OR_REFUND_REQUEST_PENDING", nextAction: "SELLER_RESPOND_RETURN", sellerDueAt: input.dueAt, dueField: "seller_next_action_response.deadline", reason: "场景构造" })
      .returning();
    afterSaleId = a.id;
    dedupeKey = `return:${ext}`;
  }
  const [t] = await db()
    .insert(schema.ticket)
    .values({
      merchantId: m.id,
      number: `T-${n}`,
      type: input.type,
      origin: input.platform ? "platform" : "manual",
      dedupeKey,
      shopId: shop.id,
      platform: shop.platform,
      afterSaleId,
      buyerName: "scenario buyer",
      status: input.status ?? "open",
      phase: input.platform ? "待审核" : null,
      platformStatus: input.platform ? "RETURN_OR_REFUND_REQUEST_PENDING" : null,
      assigneeId: who.id,
      dueAt: input.dueAt,
      dueSource: input.platform ? "platform" : "merchant",
      resolvedAt: input.resolvedAt ?? null,
      description: "场景构造",
      createdBy: who.id,
    })
    .returning();
  await db().insert(schema.ticketEvent).values({ merchantId: m.id, ticketId: t.id, type: "created", source: "system", data: { scenario: true } });
  out({ ticket: t.number, id: t.id, link: `${env().APP_BASE_URL}/tickets/${t.id}` });
}

async function setUsage(used: number, alertsSent: number[] = []) {
  const m = await demo();
  const owner = await member(m.id, "owner@demo.test");
  const [p] = await db()
    .select()
    .from(schema.usagePeriod)
    .where(eq(schema.usagePeriod.merchantId, m.id))
    .orderBy(desc(schema.usagePeriod.periodStart))
    .limit(1);
  await db().update(schema.usagePeriod).set({ quota: 100, topupQuota: 0, draftsUsed: used, alertsSent }).where(eq(schema.usagePeriod.id, p.id));
  await db()
    .update(schema.subscription)
    .set({ overagePolicy: "stop", overageBudget: null, alertConfig: { thresholds: [80], recipients: [owner.id], email: false, inApp: true } })
    .where(eq(schema.subscription.merchantId, m.id));
  out({ quota: 100, used, overage: "stop", alertThreshold: 80 });
}

/** 在模拟平台与 Shopilot 同时建一家已授权的 Shopee 种子店（Demo Shopee 主账号 900001 下） */
/** 模拟库里还没用过的 Shopee 店铺号（从 start 往上找），避免随机号撞上已有的店 */
async function freeShopeeShopId(start: number): Promise<string> {
  const used = new Set((await mockDb().select({ id: mockShop.shopId }).from(mockShop).where(eq(mockShop.platform, "shopee"))).map((r) => r.id));
  let n = start;
  while (used.has(String(n))) n++;
  return String(n);
}

async function extraShopeeShop(name: string, region: string, currency: string) {
  const m = await demo();
  const [app] = await db().select().from(schema.platformApp).where(and(eq(schema.platformApp.merchantId, m.id), eq(schema.platformApp.platform, "shopee"))).limit(1);
  const shopId = await freeShopeeShopId(220100);
  const access = `mock-at-${shopId}`;
  const refresh = `mock-rt-${shopId}`;
  const now = Date.now();
  await mockDb()
    .insert(mockShop)
    .values({
      platform: "shopee",
      shopId,
      appKey: app.appKey,
      name,
      region,
      currency,
      mainAccountId: "900001",
      authStatus: "authorized",
      authTime: new Date(now),
      authExpiresAt: new Date(now + 365 * 86400_000),
      accessToken: access,
      accessExpiresAt: new Date(now + 4 * 3600_000),
      refreshToken: refresh,
      refreshExpiresAt: new Date(now + 30 * 86400_000),
      capabilities: { chat: true },
      performance: { response_rate: 90, response_time: 0.5 },
    });
  const [row] = await db()
    .insert(schema.shop)
    .values({
      merchantId: m.id,
      platformAppId: app.id,
      platform: "shopee",
      externalShopId: shopId,
      name,
      market: region,
      mainAccountId: "900001",
      accessTokenEnc: encrypt(access),
      refreshTokenEnc: encrypt(refresh),
      accessExpiresAt: new Date(now + 4 * 3600_000),
      authExpiresAt: new Date(now + 365 * 86400_000),
      capabilities: capabilitiesFor("shopee", { chat: true, orders: true, piiMasked: true, productScope: true }),
      backfill: { state: "done", conversations: 0, orders: 0 },
      connectedAt: new Date(now),
    })
    .returning();
  await db().insert(schema.shopReception).values({ shopId: row.id, merchantId: m.id, modeInHours: "off", modeOffHours: "off" });
  return row;
}

async function setPlan(code: "basic" | "growth") {
  const m = await demo();
  await db().update(schema.subscription).set({ planCode: code, pendingPlanCode: null }).where(eq(schema.subscription.merchantId, m.id));
  return plan(code).shopLimit;
}

/** 一份停在 queued 或 processing、最近更新在 minutesAgo 分钟前的资料（不排入库任务），给 knowledge.purge 的入库补扫用 */
async function stuckKnowledge(status: "queued" | "processing", minutesAgo: number) {
  const m = await demo();
  const owner = await member(m.id, "owner@demo.test");
  const tag = randomUUID().slice(0, 8);
  const bytes = new TextEncoder().encode(`补扫场景资料 ${tag}：退货需在签收后 7 天内申请。\n`);
  const fileId = randomUUID();
  const documentId = randomUUID();
  const path = `knowledge/${m.id}/${documentId}.txt`;
  await writeDataFile(path, bytes);
  await db().insert(schema.file).values({ id: fileId, merchantId: m.id, kind: "knowledge_source", path, mime: "text/plain", size: bytes.length, createdBy: owner.id });
  const [doc] = await db()
    .insert(schema.knowledgeDocument)
    .values({ id: documentId, merchantId: m.id, categoryId: await builtinCategoryId(m.id), fileId, name: `补扫-${status}-${tag}.txt`, mime: "text/plain", size: bytes.length, sha256: sha256(Buffer.from(bytes).toString("utf8")), status, uploadedBy: owner.id, createdAt: ago(minutesAgo * MIN), updatedAt: ago(minutesAgo * MIN) })
    .returning();
  out({ documentId: doc.id, name: doc.name, status: doc.status, updatedAt: doc.updatedAt?.toISOString() ?? null });
}

async function connectedShops(merchantId: string) {
  return db().select().from(schema.shop).where(and(eq(schema.shop.merchantId, merchantId), inArray(schema.shop.status, ["connected", "auth_expired"])));
}

const SCENARIOS: Record<string, () => Promise<void>> = {
  "invite-expired": () => invitation("expired"),
  "invite-revoked": () => invitation("revoked"),
  "ticket-due-soon": () => ticket({ shopName: "Demo TikTok MY", type: "return_refund", assignee: "lead@demo.test", dueAt: new Date(Date.now() + 5 * 3600_000), platform: true }),
  "ticket-overdue": () => ticket({ shopName: "Demo Shopee MY", type: "internal", assignee: "agent@demo.test", dueAt: ago(60 * MIN) }),
  "ticket-resolved-8d": () => ticket({ shopName: "Demo Shopee MY", type: "internal", assignee: "agent@demo.test", dueAt: ago(9 * 86400_000), status: "resolved", resolvedAt: ago(8 * 86400_000) }),
  "conversation-idle-73h": async () => {
    const m = await demo();
    const agent = await member(m.id, "agent@demo.test");
    out(await conversation({ shopName: "Demo Shopee MY", state: "human", claimedBy: agent.id, messages: [{ from: "buyer", text: "Hello, is this still available?", minutesAgo: 74 * 60 }, { from: "agent", text: "Yes, still in stock.", minutesAgo: 73 * 60 }] }));
  },
  "draft-25h": () =>
    conversation({ shopName: "Demo Shopee MY", state: "bot", messages: [{ from: "buyer", text: "Do you have this in blue?", minutesAgo: 25 * 60 + 1 }], draft: { minutesAgo: 25 * 60, text: "Hi! Yes, the blue one is in stock." } }).then(out),
  "segment-200d": async () => {
    const r = await conversation({ shopName: "Demo Shopee MY", state: "closed", ended: true, messages: [{ from: "buyer", text: "Old question from 200 days ago", minutesAgo: 200 * 1440 + 5 }, { from: "agent", text: "Old answer", minutesAgo: 200 * 1440 }], draft: { minutesAgo: 200 * 1440 + 2, text: "Old draft" } });
    await db().update(schema.draft).set({ status: "sent" }).where(eq(schema.draft.conversationId, r.conversationId));
    out(r);
  },
  "usage-near-quota": () => setUsage(79),
  "usage-exhausted": () => setUsage(100, [80]),
  "auth-expiring-20d": async () => {
    const m = await demo();
    const s = await shopByName(m.id, "Demo TikTok MY");
    await db().update(schema.shop).set({ authExpiresAt: new Date(Date.now() + 20 * 86400_000), authRemindedAt: [] }).where(eq(schema.shop.id, s.id));
    out({ shop: s.name, authExpiresAt: new Date(Date.now() + 20 * 86400_000).toISOString() });
  },
  "handover-candidate": async () => {
    const m = await demo();
    const agent = await member(m.id, "agent@demo.test");
    const r = await conversation({ shopName: "Demo Shopee MY", state: "human", claimedBy: agent.id, messages: [{ from: "agent", text: "Let me check for you.", minutesAgo: 40 }, { from: "buyer", text: "Any update please?", minutesAgo: 20 }] });
    // 今天的工作时段改为 1 分钟前结束（商户时区）
    const local = new Date(new Date().toLocaleString("en-US", { timeZone: m.timezone }));
    const end = new Date(local.getTime() - MIN);
    const key = (["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const)[local.getDay()];
    const [rs] = await db().select().from(schema.receptionSettings).where(eq(schema.receptionSettings.merchantId, m.id));
    const hhmm = `${String(end.getHours()).padStart(2, "0")}:${String(end.getMinutes()).padStart(2, "0")}`;
    await db()
      .update(schema.receptionSettings)
      .set({ schedule: { ...rs.schedule, [key]: { on: true, start: "00:00", end: hhmm } }, holidays: [] })
      .where(eq(schema.receptionSettings.merchantId, m.id));
    out({ ...r, todayEndsAt: hhmm });
  },
  "unclaimed-11m": async () => {
    const m = await demo();
    await db().update(schema.receptionSettings).set({ unclaimedRemindMinutes: 10 }).where(eq(schema.receptionSettings.merchantId, m.id));
    out(await conversation({ shopName: "Demo Shopee MY", state: "awaiting_human", handoffReason: "low_confidence", messages: [{ from: "buyer", text: "Hello? Anyone there?", minutesAgo: 11 }] }));
  },
  // 影子模式下 AI 用买家语言（英文）写的影子回复，还没有译文（AI 替身出稿是中文，用场景造）；译文用 pnpm job draft.translate 补
  "shadow-foreign": async () =>
    out(
      await conversation({
        shopName: "Demo Shopee MY",
        state: "awaiting_human",
        handoffReason: "shadow",
        messages: [{ from: "buyer", text: "Does this webcam work with a Mac?", minutesAgo: 3 }],
        draft: { minutesAgo: 2, text: "Hi! Yes, it works with macOS 12 or later. Just plug it in via USB-C, no driver needed.", shadow: true },
      }),
    ),
  // TikTok 推来的英文系统提示（模拟器不能发系统提示，用场景造）：前 6 条在 DESIGN 的对照表里，最后一条不在
  "tiktok-system-notices": async () =>
    out(
      await conversation({
        shopName: "Demo TikTok MY",
        state: "awaiting_human",
        handoffReason: "shop_off",
        messages: [
          { from: "buyer", text: "Hi, is this camera still available?", minutesAgo: 9 },
          { from: "system", platformType: "ALLOCATED_SERVICE", text: "The chat has been assigned to Yuiki", minutesAgo: 8 },
          { from: "system", platformType: "NOTIFICATION", text: "Yuiki started the chat", minutesAgo: 7 },
          { from: "system", platformType: "OTHER", text: "[Other] Please check this message in seller center of TikTok shop.", minutesAgo: 6 },
          { from: "system", platformType: "NOTIFICATION", text: "The customer has requested manual customer service. Please reply as soon as possible.", minutesAgo: 5 },
          { from: "system", platformType: "NOTIFICATION", text: "Chat ended by customer service agent.", minutesAgo: 4 },
          { from: "system", platformType: "NOTIFICATION", text: "The chat timed out due to customer inactivity", minutesAgo: 3 },
          { from: "system", platformType: "NOTIFICATION", text: "Your chat was rated 5 stars", minutesAgo: 2 },
        ],
      }),
    ),
  // 卖家在平台后台直接回复过：处理中、没有 Shopilot 处理人（模拟器没有「平台后台回复」动作，用场景造）
  "platform-human": async () =>
    out(await conversation({ shopName: "Demo Shopee MY", state: "human", claimedBy: null, handoffReason: "platform_human", messages: [{ from: "buyer", text: "Can I use it with Android?", minutesAgo: 6 }] })),
  // 看板口径（DESIGN §3 指标口径补充）：5 天前（商户时区）7 个会话段、2 份影子回复、2 张已解决工单；排班改为每天 09:00–18:00
  "dashboard-metrics": async () => {
    const m = await demo();
    const owner = await member(m.id, "owner@demo.test");
    const shop = await shopByName(m.id, "Demo Shopee MY");
    const everyDay = { on: true, start: "09:00", end: "18:00" };
    await db()
      .update(schema.receptionSettings)
      .set({ schedule: { mon: everyDay, tue: everyDay, wed: everyDay, thu: everyDay, fri: everyDay, sat: everyDay, sun: everyDay }, holidays: [] })
      .where(eq(schema.receptionSettings.merchantId, m.id));
    const now = new TZDate(Date.now(), m.timezone);
    const at = (hh: number, mm: number, next = 0) => new Date(new TZDate(now.getFullYear(), now.getMonth(), now.getDate() - 5 + next, hh, mm, 0, m.timezone).getTime());
    type Seg = { openMode: "off" | "shadow" | "assist" | "auto"; start: Date; ended?: boolean; aiReplied?: boolean; aiResolved?: boolean; handedOffAt?: Date; handoffReason?: string; shopilotAt?: Date; platformAt?: Date[]; shadowDraft?: boolean };
    const segs: Seg[] = [
      { openMode: "auto", start: at(9, 30), ended: true, aiReplied: true, aiResolved: true },
      { openMode: "auto", start: at(10, 0), ended: true, aiReplied: true, handedOffAt: at(10, 10), handoffReason: "human_request", shopilotAt: at(10, 20) },
      { openMode: "assist", start: at(11, 0), ended: true, handedOffAt: at(11, 30), handoffReason: "manual", shopilotAt: at(11, 40) },
      { openMode: "shadow", start: at(17, 50), ended: true, shopilotAt: at(9, 10, 1), shadowDraft: true },
      { openMode: "off", start: at(20, 0), ended: true, shopilotAt: at(9, 5, 1) },
      { openMode: "shadow", start: at(14, 0), platformAt: [at(13, 0), at(14, 2)], shadowDraft: true },
      { openMode: "off", start: at(15, 0), ended: true, platformAt: [at(15, 1)], shopilotAt: at(15, 30) },
    ];
    const conversations: string[] = [];
    for (const x of segs) {
      const tag = randomUUID().slice(0, 8);
      const [conv] = await db()
        .insert(schema.conversation)
        .values({ merchantId: m.id, shopId: shop.id, platform: shop.platform, externalConversationId: `scenario-${tag}`, buyerExternalId: `scenario-buyer-${tag}`, buyerName: `scenario.${tag}`, handlingState: x.ended ? "closed" : "human", claimedBy: x.shopilotAt ? owner.id : null, handoffReason: x.handoffReason ?? null, lastMessageAt: x.start, lastBuyerAt: x.start })
        .returning();
      const [seg] = await db()
        .insert(schema.segment)
        .values({
          merchantId: m.id,
          conversationId: conv.id,
          stage: "presale",
          stageSource: "auto",
          stageBasis: "场景构造",
          startedAt: x.start,
          firstBuyerAt: x.start,
          endedAt: x.ended ? new Date(x.start.getTime() + 86_400_000) : null,
          endReason: x.ended ? "resolved" : null,
          openMode: x.openMode,
          aiReplied: !!x.aiReplied,
          aiResolved: !!x.aiResolved,
          handedOff: !!x.handedOffAt,
          handedOffAt: x.handedOffAt ?? null,
          humanReplied: !!(x.shopilotAt || x.platformAt),
          firstHumanReplyAt: x.shopilotAt ?? null,
          firstClaimedBy: x.shopilotAt ? owner.id : null,
        })
        .returning();
      await db().update(schema.conversation).set({ currentSegmentId: seg.id }).where(eq(schema.conversation.id, conv.id));
      const msg = (senderRole: "buyer" | "agent" | "platform_human", sentAt: Date) => ({
        merchantId: m.id,
        conversationId: conv.id,
        segmentId: seg.id,
        externalMessageId: `scenario-${randomUUID()}`,
        direction: senderRole === "buyer" ? ("in" as const) : ("out" as const),
        senderRole,
        sentBy: senderRole === "agent" ? owner.id : null,
        type: "text" as const,
        text: senderRole === "buyer" ? "Is this in stock?" : "Yes, it is.",
        sendStatus: senderRole === "agent" ? ("sent" as const) : null,
        sentAt,
      });
      await db().insert(schema.message).values([msg("buyer", x.start), ...(x.platformAt ?? []).map((t) => msg("platform_human", t)), ...(x.shopilotAt ? [msg("agent", x.shopilotAt)] : [])]);
      if (x.shadowDraft) await db().insert(schema.draft).values({ merchantId: m.id, conversationId: conv.id, segmentId: seg.id, mode: "shadow", text: "影子回复", confidence: 0.8, status: "shadow", model: "scenario", latencyMs: 1500, createdAt: x.start });
      conversations.push(conv.id);
    }
    const tickets: string[] = [];
    for (const dueAt of [at(13, 0), null]) {
      const n = await nextSequence(db(), m.id, "ticket", 1001);
      await db().insert(schema.ticket).values({ merchantId: m.id, number: `T-${n}`, type: "internal", origin: "manual", dedupeKey: `internal:manual:${randomUUID()}`, shopId: shop.id, platform: shop.platform, buyerName: "scenario buyer", description: "场景构造", status: "resolved", dueAt, dueSource: dueAt ? "merchant" : null, resolvedAt: at(12, 0), assigneeId: owner.id, createdBy: owner.id, createdAt: at(11, 0) });
      tickets.push(`T-${n}`);
    }
    out({ date: at(12, 0).toLocaleDateString("sv-SE", { timeZone: m.timezone }), conversations, tickets, firstClaimedBy: owner.name });
  },
  "auth-link-6min": async () => {
    const m = await demo();
    const owner = await member(m.id, "owner@demo.test");
    const [app] = await db().select().from(schema.platformApp).where(and(eq(schema.platformApp.merchantId, m.id), eq(schema.platformApp.platform, "shopee"))).limit(1);
    const state = randomToken(24);
    await db().insert(schema.oauthState).values({ id: state, merchantId: m.id, membershipId: owner.id, platform: "shopee", expiresAt: ago(MIN), createdAt: ago(6 * MIN) });
    out({ link: shopeeAuthUrl(shopeeApp(app), `${oauthRedirectUrl("shopee")}?${new URLSearchParams({ state })}`), issuedAt: ago(6 * MIN).toISOString() });
  },
  "session-aged-9h": async () => {
    const [u] = await db().select().from(schema.user).where(eq(schema.user.email, "agent@demo.test")).limit(1);
    const [s] = await db().select().from(schema.session).where(eq(schema.session.userId, u.id)).orderBy(desc(schema.session.createdAt)).limit(1);
    if (!s) throw new Error("agent@demo.test 还没有登录会话，先登录一次");
    await db().update(schema.session).set({ createdAt: ago(9 * 3600_000) }).where(eq(schema.session.id, s.id));
    out({ sessionId: s.id, createdAt: ago(9 * 3600_000).toISOString() });
  },
  "export-expired": async () => {
    const m = await demo();
    const owner = await member(m.id, "owner@demo.test");
    const fileId = randomUUID();
    const path = `exports/${m.id}/scenario-${fileId}.zip`;
    await writeDataFile(path, new Uint8Array([0x50, 0x4b, 0x05, 0x06, ...new Array(18).fill(0)]));
    await db().insert(schema.file).values({ id: fileId, merchantId: m.id, kind: "export_zip", path, mime: "application/zip", size: 22, createdBy: owner.id });
    const [job] = await db()
      .insert(schema.exportJob)
      .values({ merchantId: m.id, status: "done", fileId, requestedBy: owner.id, expiresAt: ago(MIN), finishedAt: ago(25 * 3600_000), createdAt: ago(25 * 3600_000) })
      .returning();
    out({ exportJobId: job.id, link: `${env().APP_BASE_URL}/api/v1/files/${fileId}` });
  },
  "shop-no-inbound-8d": async () => {
    const m = await demo();
    const s = await shopByName(m.id, "Demo TikTok TH");
    await db().update(schema.shop).set({ lastInboundAt: ago(8 * 86400_000), connectedAt: ago(30 * 86400_000) }).where(eq(schema.shop.id, s.id));
    out({ shop: s.name, lastInboundAt: ago(8 * 86400_000).toISOString() });
  },
  "plan-over-shop-limit": async () => {
    await setPlan("growth");
    const added = [];
    for (const [name, region, cur] of [["Demo Shopee TH", "TH", "THB"], ["Demo Shopee VN", "VN", "VND"], ["Demo Shopee PH 2", "PH", "PHP"], ["Demo Shopee ID", "ID", "IDR"]] as const) added.push((await extraShopeeShop(name, region, cur)).name);
    const m = await demo();
    out({ plan: "growth", added, connectedShops: (await connectedShops(m.id)).length, basicLimit: plan("basic").shopLimit });
  },
  "shop-limit-full": async () => {
    const limit = await setPlan("basic");
    const m = await demo();
    const added = [];
    while ((await connectedShops(m.id)).length < limit) added.push((await extraShopeeShop(`Demo Shopee Extra ${added.length + 1}`, "MY", "MYR")).name);
    // 主账号下另有一家未接入的模拟店
    const pending = await freeShopeeShopId(229000);
    await mockDb().insert(mockShop).values({ platform: "shopee", shopId: pending, appKey: "1000101", name: "Demo Shopee PH", region: "PH", currency: "PHP", mainAccountId: "900001", authStatus: "unauthorized", capabilities: { chat: true } });
    out({ plan: "basic", limit, connectedShops: (await connectedShops(m.id)).length, added, unconnectedMockShop: { shopId: pending, name: "Demo Shopee PH" } });
  },
  "knowledge-queued-11m": () => stuckKnowledge("queued", 11),
  "knowledge-processing-26m": () => stuckKnowledge("processing", 26),
  "today-board": todayBoard,
  "voc-demo": vocDemo,
};

/**
 * 今日看板（API-DASH-008）演示数据：今天的会话段、等回复的会话、AI 草稿与动作、工单、知识审核积压、授权快到期与未对应商品，
 * 管理员、组长（负责 Demo Shopee MY、Demo TikTok MY）、员工 Nur Aisyah（负责 Demo Shopee MY）登录 /today 都有数可看。
 * 只新增对象；另把 Demo Shopee SG 授权到期改为 3 天后，Shopee 人工首响上限没设过时设为 300 秒。
 */
async function todayBoard() {
  const m = await demo();
  const agent = await member(m.id, "agent@demo.test");
  const lead = await member(m.id, "lead@demo.test");
  const owner = await member(m.id, "owner@demo.test");
  const shopeeMy = await shopByName(m.id, "Demo Shopee MY");
  const tiktokMy = await shopByName(m.id, "Demo TikTok MY");
  const shopeeSg = await shopByName(m.id, "Demo Shopee SG");
  const local = new TZDate(Date.now(), m.timezone);
  const dayStart = new TZDate(local.getFullYear(), local.getMonth(), local.getDate(), 0, 0, 0, m.timezone).getTime();
  /** 今天（商户时区）h 点 mm 分；还没到的时刻压到 1 分钟前 */
  const clock = (h: number, mm = 0) => new Date(Math.min(dayStart + (h * 60 + mm) * MIN, Date.now() - MIN));

  type Msg = { role: "buyer" | "agent" | "ai"; at: Date };
  type Spec = { shop: typeof shopeeMy; state: "bot" | "awaiting_human" | "human" | "closed"; openMode: "off" | "assist" | "auto"; messages: Msg[]; claimedBy?: string; handoffReason?: string; handedOffAt?: Date; aiResolved?: boolean };
  const make = async (x: Spec) => {
    const tag = randomUUID().slice(0, 8);
    const ms = [...x.messages].sort((a, b) => a.at.getTime() - b.at.getTime());
    const buyer = ms.filter((y) => y.role === "buyer");
    const outs = ms.filter((y) => y.role !== "buyer");
    const human = ms.find((y) => y.role === "agent");
    const ended = x.state === "closed";
    const [conv] = await db()
      .insert(schema.conversation)
      .values({
        merchantId: m.id,
        shopId: x.shop.id,
        platform: x.shop.platform,
        externalConversationId: `scenario-${tag}`,
        buyerExternalId: `scenario-buyer-${tag}`,
        buyerName: `today.${tag}`,
        handlingState: x.state,
        claimedBy: x.claimedBy ?? null,
        claimedAt: x.claimedBy ? ms[0].at : null,
        handoffReason: x.handoffReason ?? null,
        lastMessageAt: ms[ms.length - 1].at,
        lastBuyerAt: buyer[buyer.length - 1]?.at ?? null,
        lastAgentAt: outs[outs.length - 1]?.at ?? null,
      })
      .returning();
    const [seg] = await db()
      .insert(schema.segment)
      .values({
        merchantId: m.id,
        conversationId: conv.id,
        stage: "presale",
        stageSource: "auto",
        stageBasis: "场景构造",
        startedAt: ms[0].at,
        endedAt: ended ? ms[ms.length - 1].at : null,
        endReason: ended ? "resolved" : null,
        firstClaimedBy: x.claimedBy ?? null,
        firstBuyerAt: buyer[0]?.at ?? null,
        firstHumanReplyAt: human?.at ?? null,
        humanReplied: !!human,
        openMode: x.openMode,
        aiReplied: outs.some((y) => y.role === "ai"),
        aiResolved: !!x.aiResolved,
        handedOff: !!x.handedOffAt,
        handedOffAt: x.handedOffAt ?? null,
      })
      .returning();
    await db().update(schema.conversation).set({ currentSegmentId: seg.id }).where(eq(schema.conversation.id, conv.id));
    await db()
      .insert(schema.message)
      .values(
        ms.map((y) => ({
          merchantId: m.id,
          conversationId: conv.id,
          segmentId: seg.id,
          externalMessageId: `scenario-${randomUUID()}`,
          direction: y.role === "buyer" ? ("in" as const) : ("out" as const),
          senderRole: y.role,
          sentBy: y.role === "agent" ? (x.claimedBy ?? null) : null,
          type: "text" as const,
          text: y.role === "buyer" ? "Is this still in stock?" : "Yes, it ships today.",
          sendStatus: y.role === "buyer" ? null : ("sent" as const),
          clientRequestId: y.role === "buyer" ? null : `scenario-${randomUUID()}`,
          sentAt: y.at,
        })),
      );
    // AI 自动回复同时留一份已发出的 auto 草稿（与 draft.generate 一致）
    for (const y of outs.filter((o) => o.role === "ai")) {
      await db().insert(schema.draft).values({ merchantId: m.id, conversationId: conv.id, segmentId: seg.id, mode: "auto", text: "Yes, it ships today.", confidence: 0.9, status: "sent", model: "scenario", latencyMs: 1200, disposedAt: y.at, createdAt: y.at });
    }
    if (x.handedOffAt) {
      await db()
        .insert(schema.auditLog)
        .values({ merchantId: m.id, actorName: "系统", actorSource: "system", module: "workbench", action: "handoff", targetType: "conversation", targetId: conv.id, summary: `${conv.buyerName} 转人工（场景构造）`, data: { reason: x.handoffReason, mode: x.openMode }, createdAt: x.handedOffAt });
    }
    return { conversationId: conv.id, segmentId: seg.id };
  };

  // 员工：本人处理中、买家在等回复的 4 个会话；一条已超过 12 小时回复时限约 40 分钟，一条离时限还剩约 20 分钟
  const queue: string[] = [];
  for (const minutes of [760, 700, 360, 45]) queue.push((await make({ shop: shopeeMy, state: "human", openMode: "off", claimedBy: agent.id, messages: [{ role: "buyer", at: ago(minutes * MIN) }] })).conversationId);
  // 员工：今天本人认领并回复过的 12 段（10:00 起每 25 分钟一段，3–6 分钟后回复），够 12 小时回复率的样本；
  // 前 3 段的回复来自 AI 辅助草稿：2 份原样发送、1 份改后发送
  for (let i = 0; i < 12; i++) {
    const at = clock(10, i * 25);
    const replyAt = new Date(at.getTime() + (3 + (i % 4)) * MIN);
    const done = await make({ shop: shopeeMy, state: "closed", openMode: "off", claimedBy: agent.id, messages: [{ role: "buyer", at }, { role: "agent", at: replyAt }] });
    if (i < 3)
      await db().insert(schema.draft).values({ merchantId: m.id, conversationId: done.conversationId, segmentId: done.segmentId, mode: "assist", text: "Yes, it ships today.", confidence: 0.86, status: i < 2 ? "sent" : "edited_sent", disposedBy: agent.id, disposedAt: replyAt, model: "scenario", latencyMs: 1400, createdAt: at });
  }
  // 员工负责的店：一份等人确认的辅助草稿
  const drafted = await make({ shop: shopeeMy, state: "bot", openMode: "assist", messages: [{ role: "buyer", at: ago(9 * MIN) }] });
  await db().insert(schema.draft).values({ merchantId: m.id, conversationId: drafted.conversationId, segmentId: drafted.segmentId, mode: "assist", text: "Yes, it ships today.", confidence: 0.82, status: "generated", model: "scenario", latencyMs: 1500, createdAt: ago(8 * MIN) });

  // 组长负责的 Demo TikTok MY：AI 自动接待 6 段，独立解决 4 段、转人工 2 段（都等人认领，其中一条离 12 小时时限不到 10 分钟）
  const resolved: string[] = [];
  for (const [h, mm] of [[9, 10], [11, 40], [14, 5], [16, 30]]) {
    const at = clock(h, mm);
    resolved.push((await make({ shop: tiktokMy, state: "closed", openMode: "auto", aiResolved: true, messages: [{ role: "buyer", at }, { role: "ai", at: new Date(at.getTime() + MIN) }] })).conversationId);
  }
  await make({ shop: tiktokMy, state: "awaiting_human", openMode: "auto", handoffReason: "human_request", handedOffAt: ago(712 * MIN), messages: [{ role: "buyer", at: ago(716 * MIN) }, { role: "ai", at: ago(715 * MIN) }, { role: "buyer", at: ago(712 * MIN) }] });
  await make({ shop: tiktokMy, state: "awaiting_human", openMode: "auto", handoffReason: "low_confidence", handedOffAt: ago(29 * MIN), messages: [{ role: "buyer", at: ago(30 * MIN) }] });
  // AI 按经验卡分支建的「内部确认」工单（今天）；员工另有一张 4 小时后到期的工单
  const cardNo = await nextSequence(db(), m.id, "ticket", 1001);
  await db()
    .insert(schema.ticket)
    .values({ merchantId: m.id, number: `T-${cardNo}`, type: "internal", origin: "rule", dedupeKey: `card:scenario-${randomUUID()}`, shopId: tiktokMy.id, platform: tiktokMy.platform, conversationId: resolved[0], buyerName: "scenario buyer", description: "经验卡要求建单（场景构造）", createdAt: clock(9, 12) });
  const dueNo = await nextSequence(db(), m.id, "ticket", 1001);
  await db()
    .insert(schema.ticket)
    .values({ merchantId: m.id, number: `T-${dueNo}`, type: "internal", origin: "manual", dedupeKey: `internal:manual:${randomUUID()}`, shopId: shopeeMy.id, platform: shopeeMy.platform, buyerName: "scenario buyer", description: "场景构造", assigneeId: agent.id, dueAt: new Date(Date.now() + 4 * 60 * MIN), dueSource: "merchant", createdBy: lead.id });

  // 知识审核积压：2 条待审核问答、1 个待确认产品的学习任务（2 天前提交，今天 Agent 跑完分析）
  await db()
    .insert(schema.knowledgeQa)
    .values(
      ["Does it support 4K at 60fps?", "Can I mount it on a tripod?"].map((q) => ({ merchantId: m.id, questions: [q], answer: "场景构造的待审核回答。", stage: "any" as const, status: "pending" as const, source: "import" as const, createdAt: ago(2 * 1440 * MIN) })),
    );
  const [task] = await db()
    .insert(schema.learningTask)
    .values({ merchantId: m.id, shopId: shopeeMy.id, conversationId: queue[0], source: "member", submittedBy: agent.id, messages: [], productStatus: "multiple", stage: "presale", status: "pending_review", createdAt: ago((2 * 1440 + 60) * MIN) })
    .returning();
  await db().insert(schema.agentRun).values({ merchantId: m.id, learningTaskId: task.id, purpose: "learn", model: "scenario", status: "succeeded", turns: 3, startedAt: clock(8, 0), finishedAt: clock(8, 2) });

  // 管理员：Demo Shopee SG 授权 3 天后到期；两条卖家 SKU 没对应到产品的平台商品
  await db().update(schema.shop).set({ authExpiresAt: new Date(Date.now() + 3 * 1440 * MIN) }).where(eq(schema.shop.id, shopeeSg.id));
  const sku = randomUUID().slice(0, 6).toUpperCase();
  await db()
    .insert(schema.productListing)
    .values([1, 2].map((n) => ({ merchantId: m.id, shopId: shopeeSg.id, externalProductId: `scenario-${sku}-${n}`, sku: `SCN-${sku}-${n}`, productId: null })));

  // 考核目标线：没设过时，所有者把 Shopee 人工首响上限设为 300 秒；其余三项留空，看预填建议与「未设目标」
  await db().insert(schema.assessmentTarget).values({ merchantId: m.id, platform: "shopee", metric: "first_reply_avg_sec", targetValue: 300, updatedBy: owner.id }).onConflictDoNothing();

  out({ logins: ["owner@demo.test（管理员）", "lead@demo.test（组长）", "agent@demo.test（员工）"], agentQueue: queue, pendingDraftConversation: drafted.conversationId, cardTicket: `T-${cardNo}`, agentTicketDue4h: `T-${dueNo}`, learningTask: task.id });
}

async function main() {
  const name = process.argv[2];
  const run = name ? SCENARIOS[name] : undefined;
  if (!run) {
    console.error(`用法：pnpm scenario <名称>\n可用：${Object.keys(SCENARIOS).join("、")}`);
    process.exit(2);
  }
  await run();
}

main()
  .then(() => pool().end())
  .then(() => process.exit(0))
  .catch(async (e) => {
    console.error(e instanceof Error ? e.message : e);
    await pool().end();
    process.exit(1);
  });
