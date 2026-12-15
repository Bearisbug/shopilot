// REQ-SHOP-013：历史补抓和实时入站共用去重键，但补抓不启动接待。
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { NormalizedMessage } from "@/server/platforms/types";

vi.mock("@/server/platforms/clients", async (original) => ({
  ...await original<typeof import("@/server/platforms/clients")>(),
  shopClient: vi.fn(),
  withShop: vi.fn(),
}));
const { enqueue } = vi.hoisted(() => ({ enqueue: vi.fn() }));
vi.mock("@/server/jobs/boss", () => ({ enqueue }));

describe.skipIf(!process.env.DATABASE_URL)("Shopee 历史补抓", async () => {
  const { db, schema, pool } = await import("@/server/db/client");
  const { provisionMerchant } = await import("@/server/merchants/provision");
  const { backfillConversation, ingestMessage } = await import("./ingest");
  const C = schema.conversation;
  const M = schema.message;
  const owner = `test-${randomUUID()}`;
  let merchantId: string;
  let memberId: string;
  let shop: typeof schema.shop.$inferSelect;

  beforeAll(async () => {
    await db().insert(schema.user).values({ id: owner, email: `${owner}@test.invalid`, name: "补抓测试" });
    const { merchant, membership } = await db().transaction((tx) => provisionMerchant(tx, { ownerUserId: owner, name: "补抓测试", timezone: "Asia/Ho_Chi_Minh" }));
    merchantId = merchant.id;
    memberId = membership.id;
    const [app] = await db().insert(schema.platformApp).values({ merchantId, platform: "shopee", appKey: randomUUID(), secretEnc: "" }).returning();
    [shop] = await db().insert(schema.shop).values({
      merchantId, platformAppId: app.id, externalShopId: randomUUID(), name: "测试店", platform: "shopee", market: "VN",
      capabilities: { chat: true, orders: false, piiMasked: false, productScope: false, cards: [], coupons: false, endSession: false, maxTextLength: 500 },
    }).returning();
  });

  afterAll(async () => {
    if (merchantId) await db().delete(schema.merchant).where(eq(schema.merchant.id, merchantId));
    await db().delete(schema.user).where(eq(schema.user.id, owner));
    await pool().end();
  });

  const at = (sec: number) => new Date(Date.UTC(2026, 11, 5, 1, 0, sec));
  const buyer = { buyerExternalId: "buyer", buyerName: "Buyer", affiliate: false };
  const msg = (ext: string, id: string, sec: number, role: NormalizedMessage["senderRole"]): NormalizedMessage => ({
    ...buyer, externalConversationId: ext, externalMessageId: id, sentAt: at(sec), senderRole: role, fromBuyer: role === "buyer",
    type: role === "system" ? "other" : "text", text: role === "system" ? null : id, translation: null,
    payload: role === "system" ? { platformType: "bundle_message", bundle: { ids: ["11"], status: "pending" } } : {}, raw: null,
  });
  const backfill = (ext: string, messages: NormalizedMessage[]) =>
    db().transaction((tx) => backfillConversation(tx, shop, { ...buyer, externalConversationId: ext }, messages));
  const live = (m: NormalizedMessage) => db().transaction((tx) => ingestMessage(tx, shop, m, null));
  const conversation = async (ext: string) => (await db().select().from(C).where(and(eq(C.shopId, shop.id), eq(C.externalConversationId, ext))))[0];

  it("只按新增消息推进时间，旧历史不挂进新接待段，补抓不改经办人和状态", async () => {
    const ext = randomUUID();
    const { conversationId } = await live(msg(ext, "start", 100, "buyer"));
    await db().update(C).set({ handlingState: "human", claimedBy: memberId, claimedAt: at(101), version: 3 }).where(eq(C.id, conversationId!));
    const before = await conversation(ext);
    const batch = [msg(ext, "faq", 130, "system"), msg(ext, "answer", 120, "agent"), msg(ext, "question", 110, "buyer"), msg(ext, "old", 1, "buyer")];
    expect(await backfill(ext, batch)).toBe(4);
    const after = await conversation(ext);
    expect(after).toMatchObject({
      lastMessageAt: at(130), lastAgentAt: at(120), lastBuyerAt: at(110), currentSegmentId: before.currentSegmentId,
      handlingState: "human", claimedBy: memberId, claimedAt: at(101), version: 3,
    });
    const rows = await db().select().from(M).where(eq(M.conversationId, before.id));
    expect(rows.find((m) => m.externalMessageId === "old")?.segmentId).toBeNull();
    expect(rows.find((m) => m.externalMessageId === "answer")).toMatchObject({ segmentId: before.currentSegmentId, senderRole: "platform_human" });
    expect(await backfill(ext, [...batch, msg(ext, "answer", 200, "agent")])).toBe(0);
    expect(await conversation(ext)).toEqual(after);
    expect(await backfill(ext, [msg(ext, "earlier", 2, "agent")])).toBe(1);
    expect(await conversation(ext)).toMatchObject({ lastMessageAt: at(130), lastAgentAt: at(120), lastBuyerAt: at(110) });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("仅有常见问题记录也可回补，同一买家不同平台会话号不合并", async () => {
    const a = randomUUID();
    const b = randomUUID();
    await backfill(a, [msg(a, "faq", 10, "system")]);
    await backfill(b, [msg(b, "faq", 20, "system")]);
    const first = await conversation(a);
    expect(first).toMatchObject({ handlingState: "closed", claimedBy: null, lastBuyerAt: null, lastAgentAt: null, lastMessageAt: at(10) });
    expect((await conversation(b)).id).not.toBe(first.id);
    const [segment] = await db().select().from(schema.segment).where(eq(schema.segment.id, first.currentSegmentId!));
    expect(segment).toMatchObject({ backfilled: true, endReason: "backfill" });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("首次补抓与实时买家消息并发到达，重复补抓仅插一份且保留实时接待", async () => {
    const ext = randomUUID();
    const old = msg(ext, "history", 1, "buyer");
    const [a, b, fresh] = await Promise.all([backfill(ext, [old]), backfill(ext, [old]), live(msg(ext, "new", 100, "buyer"))]);
    expect(a + b).toBe(1);
    const row = await conversation(ext);
    expect(row).toMatchObject({ id: fresh.conversationId, lastMessageAt: at(100), lastBuyerAt: at(100) });
    expect(row.handlingState).not.toBe("closed");
    const messages = await db().select().from(M).where(eq(M.conversationId, row.id));
    expect(messages).toHaveLength(2);
    expect(messages.find((m) => m.externalMessageId === "history")?.segmentId).not.toBe(row.currentSegmentId);
  });

  it("普通店初次回补只收接入上一秒的历史，同秒和之后的买家推送各入库一次、只开一个待认领段", async () => {
    const { backfillShop } = await import("@/server/inbound/backfill");
    const { shopClient } = await import("@/server/platforms/clients");
    const platform = await import("@/server/platforms/shopee");
    const [appRow] = await db().select().from(schema.platformApp).where(eq(schema.platformApp.id, shop.platformAppId));
    // 模拟任务排队十分钟后才启动。平台报整秒，接入时间含毫秒。
    const second = Math.floor(Date.now() / 1000) * 1000 - 600_000;
    const [connected] = await db().insert(schema.shop).values({
      merchantId, platformAppId: appRow.id, externalShopId: randomUUID(), name: "刚接入的店", platform: "shopee", market: "MY",
      capabilities: shop.capabilities, connectedAt: new Date(second + 750),
    }).returning();
    await db().insert(schema.shopReception).values({ merchantId, shopId: connected.id, modeInHours: "shadow", modeOffHours: "shadow" });
    vi.mocked(shopClient).mockResolvedValueOnce({ platform: "shopee", shop: connected, appRow, app: { partnerId: "", partnerKey: "", host: "" }, auth: { shopId: connected.externalShopId, accessToken: "" } });
    const ext = randomUUID();
    const incoming = (id: string, offset: number) => ({ ...msg(ext, id, 0, "buyer"), sentAt: new Date(second + offset * 1000) });
    const old = incoming("history", -1);
    const first = incoming("same-second", 0);
    const next = incoming("later", 3);
    const conv = { conversationId: ext, buyerId: "buyer", buyerName: "Buyer", buyerAvatar: null, lastMessageAt: next.sentAt };
    const orders = vi.spyOn(platform, "shopeeOrderSns").mockResolvedValue([]);
    const returns = vi.spyOn(platform, "shopeeReturnSns").mockResolvedValue([]);
    const list = vi.spyOn(platform, "shopeeConversations").mockResolvedValue({ items: [conv], nextCursor: null });
    const page = vi.spyOn(platform, "shopeeMessages").mockResolvedValue({ items: [next, first, old], nextOffset: null });
    try {
      await backfillShop({ shopId: connected.id });
      const [history] = await db().select().from(C).where(eq(C.shopId, connected.id));
      expect(history).toMatchObject({ handlingState: "closed", lastBuyerAt: old.sentAt, lastMessageAt: old.sentAt });
      const push = (m: NormalizedMessage) => db().transaction((tx) => ingestMessage(tx, connected, m, null));
      expect(await push(old)).toMatchObject({ status: "ignored", reason: "重复消息" });
      expect(await push(first)).toMatchObject({ status: "done", followUp: { unclaimed: true, draftMode: "shadow" } });
      expect(await push(first)).toMatchObject({ status: "ignored", reason: "重复消息" });
      expect(await push(next)).toMatchObject({ status: "done", followUp: { unclaimed: false } });
      expect(await push(next)).toMatchObject({ status: "ignored", reason: "重复消息" });
      const [row] = await db().select().from(C).where(eq(C.id, history.id));
      expect(row).toMatchObject({ handlingState: "awaiting_human", handoffReason: "shadow", lastBuyerAt: next.sentAt });
      const segments = await db().select().from(schema.segment).where(eq(schema.segment.conversationId, row.id)).orderBy(schema.segment.startedAt);
      expect(segments).toMatchObject([{ backfilled: true, endReason: "backfill" }, { id: row.currentSegmentId, backfilled: false, openMode: "shadow", endedAt: null }]);
      const rows = await db().select().from(M).where(eq(M.conversationId, row.id)).orderBy(M.sentAt);
      expect(rows.map((m) => [m.externalMessageId, m.segmentId])).toEqual([[old.externalMessageId, history.currentSegmentId], [first.externalMessageId, row.currentSegmentId], [next.externalMessageId, row.currentSegmentId]]);
    } finally {
      orders.mockRestore();
      returns.mockRestore();
      list.mockRestore();
      page.mockRestore();
    }
  });

  it("逐页补齐离线 FAQ 与卖家消息，跳过通知和正在推送的记录，失败不推进游标", async () => {
    const { reconcileShopeeShop } = await import("@/server/inbound/backfill");
    const { withShop } = await import("@/server/platforms/clients");
    const platform = await import("@/server/platforms/shopee");
    const [appRow] = await db().select().from(schema.platformApp).where(eq(schema.platformApp.id, shop.platformAppId));
    vi.mocked(withShop).mockImplementation(async (_, fn) => fn({ platform: "shopee", shop, appRow, app: { partnerId: "", partnerKey: "", host: "" }, auth: { shopId: "", accessToken: "" } }));
    const ext = randomUUID();
    const sentAt = new Date(Date.now() - 600_000);
    const conv = { conversationId: ext, buyerId: "buyer", buyerName: "Buyer", buyerAvatar: null, lastMessageAt: sentAt };
    const list = vi.spyOn(platform, "shopeeConversations").mockResolvedValue({ items: [conv], nextCursor: null });
    const page = vi.spyOn(platform, "shopeeMessages").mockImplementation(async (_a, _b, _c, cursor) => cursor ? {
      items: [{ ...msg(ext, "reply", 0, "agent"), sentAt }], nextOffset: null,
    } : {
      items: [
        { ...msg(ext, "live", 0, "buyer"), sentAt: new Date() },
        { ...msg(ext, "notice", 0, "system"), sentAt, payload: { platformType: "notification" } },
        { ...msg(ext, "faq", 0, "system"), sentAt },
      ], nextOffset: "2",
    });
    const cursorAt = async () => (await db().select().from(schema.shop).where(eq(schema.shop.id, shop.id)))[0].pullCursorAt;
    try {
      enqueue.mockClear();
      list.mockResolvedValueOnce({ items: [conv], nextCursor: "p" }).mockRejectedValueOnce(new Error("page failed"));
      await expect(reconcileShopeeShop(shop.id)).rejects.toThrow("page failed");
      expect(await cursorAt()).toBeNull();
      expect(await reconcileShopeeShop(shop.id)).toBe(0);
      expect(await cursorAt()).toBeInstanceOf(Date);
      expect(page).toHaveBeenCalledTimes(4);
      const row = await conversation(ext);
      expect(row.handlingState).toBe("closed");
      const messages = await db().select().from(M).where(eq(M.conversationId, row.id));
      expect(messages.map((m) => m.externalMessageId).sort()).toEqual(["faq", "reply"]);
      expect([...new Set(enqueue.mock.calls.map(([name]) => name))]).toEqual(["shopee.bundle"]);
    } finally {
      page.mockRestore();
      list.mockRestore();
    }
  });
});
