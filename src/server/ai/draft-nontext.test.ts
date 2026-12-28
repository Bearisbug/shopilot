// 需要数据库：DATABASE_URL 未设置时跳过（set -a && . ./.env && set +a && pnpm exec vitest run src/server/ai/draft-nontext.test.ts）。
// 「AI 读图片和卡片」（REQ-AI-004）：店铺开关关着时非文字消息照旧转人工；开着时商品卡、订单卡、图片先等 90 秒，
// 买家补了文字按文字出稿（卡片和图片作上下文），等完仍没有文字就把卡片转成文字、图片交给模型出稿；表情不出稿也不转人工；视频等照旧转人工。
// 造的商户、账号在 afterAll 删除，AI 替身设定恢复原值；队列投递被替换；图片下载与平台发送用替换的 fetch。
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { MemberContext } from "@/server/auth/context";
import { can, type Permission } from "@/lib/permissions";

const { enqueue } = vi.hoisted(() => ({ enqueue: vi.fn<(...args: unknown[]) => Promise<null>>(async () => null) }));
vi.mock("@/server/jobs/boss", () => ({ enqueue }));
// 出稿请求按调用截获（替身把「最后一次请求」存在共用的一行里）；vision.on 控制当前模型收不收图片
const { draftCalls, vision } = vi.hoisted(() => ({ draftCalls: [] as Array<{ messages: Array<{ role: string; content: string }>; images: string[] }>, vision: { on: true } }));
vi.mock("@/server/ai/client", async (importOriginal) => {
  const m = await importOriginal<typeof import("@/server/ai/client")>();
  return {
    ...m,
    modelSeesImages: () => vision.on,
    chat: vi.fn(async (...args: Parameters<typeof m.chat>) => {
      if (args[0] === "draft") draftCalls.push({ messages: args[1] as Array<{ role: string; content: string }>, images: args[2]?.images ?? [] });
      return m.chat(...args);
    }),
  };
});

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const IMAGE_OK = "https://img.test/photo.png";
const IMAGE_GONE = "https://img.test/gone.png";

describe.skipIf(!process.env.DATABASE_URL)("AI 读图片和卡片（需要数据库）", async () => {
  process.env.AI_MODE = "stub";
  process.env.KNOWLEDGE_MODE = "stub";
  const { db, pool, schema } = await import("@/server/db/client");
  const { encrypt } = await import("@/server/core/crypto");
  const { provisionMerchant } = await import("@/server/merchants/provision");
  const { generateDraft } = await import("./draft");
  const { getReception, saveModes } = await import("@/server/reception/service");
  const { NON_TEXT_QUIET_MS } = await import("@/contracts/reception");
  type Conv = typeof schema.conversation.$inferSelect;
  type Msg = typeof schema.message.$inferSelect;

  const userIds: string[] = [];
  const merchantIds: string[] = [];
  let savedAiStub: typeof schema.devAiStub.$inferSelect | undefined;
  let merchantId = "";
  let shopId = "";
  let ctx: MemberContext;
  /** 平台发送被调了几次（auto 模式的回复与安抚句） */
  let platformSends = 0;

  const setSwitch = (on: boolean) =>
    db()
      .insert(schema.shopReception)
      .values({ shopId, merchantId, modeInHours: "assist", modeOffHours: "assist", readNonText: on })
      .onConflictDoUpdate({ target: schema.shopReception.shopId, set: { readNonText: on } });

  beforeAll(async () => {
    [savedAiStub] = await db().select().from(schema.devAiStub).where(eq(schema.devAiStub.id, 1));
    await db().insert(schema.devAiStub).values({ id: 1, next: "normal", sticky: false }).onConflictDoUpdate({ target: schema.devAiStub.id, set: { next: "normal", sticky: false } });
    const userId = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id: userId, name: "非文字测试管理员", email: `${userId}@test.invalid` });
    userIds.push(userId);
    const { merchant, membership } = await db().transaction((tx) => provisionMerchant(tx, { name: "非文字消息测试", timezone: "Asia/Kuala_Lumpur", ownerUserId: userId }));
    merchantIds.push(merchant.id);
    merchantId = merchant.id;
    ctx = { merchant, membership, shopIds: null, can: (p: Permission) => can("admin", true, p), actor: { kind: "member", merchantId, membershipId: membership.id, userId, name: "非文字测试管理员", requestId: "req_test" } } as unknown as MemberContext;
    const [app] = await db()
      .insert(schema.platformApp)
      .values({ merchantId, platform: "shopee", appKey: `app-${randomUUID()}`, secretEnc: encrypt("secret"), apiHost: "http://shopee.test", region: "sg", status: "verified" })
      .returning();
    const caps = { chat: true, orders: true, piiMasked: false, productScope: false, cards: [], coupons: false, endSession: false, maxTextLength: 500 };
    const [shop] = await db()
      .insert(schema.shop)
      .values({ merchantId, platformAppId: app.id, platform: "shopee", externalShopId: "9002", name: "马来店", market: "MY", accessTokenEnc: encrypt("t"), refreshTokenEnc: encrypt("r"), accessExpiresAt: new Date(Date.now() + 86_400_000), capabilities: caps })
      .returning();
    shopId = shop.id;
    await db().insert(schema.productInfo).values({ merchantId, shopId, externalProductId: "555", status: "ok", name: "OBSBOT Tiny 2 4K Webcam", priceMin: "1299.00", priceMax: "1499.00", currency: "MYR" });
    await db().insert(schema.order).values({
      merchantId,
      shopId,
      platform: "shopee",
      externalOrderId: "SN20261201A",
      buyerExternalId: "b1",
      platformStatus: "SHIPPED",
      statusGroup: "shipped",
      totalAmount: "1299.00",
      currency: "MYR",
      items: [{ name: "OBSBOT Tiny 2 4K Webcam", sku: "Black", qty: 1, unitPrice: "1299.00" }],
      tracking: { trackingNo: "MY123456", carrier: "J&T", events: [{ at: "2026-12-20T03:00:00.000Z", text: "Departed from sorting centre" }] },
      platformCreatedAt: new Date("2026-12-18T02:00:00.000Z"),
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === IMAGE_OK) return new Response(PNG, { headers: { "content-type": "image/png" } });
        if (url === IMAGE_GONE) return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
        platformSends++;
        return Response.json({ response: { message_id: Date.now(), created_timestamp: Math.floor(Date.now() / 1000) } });
      }),
    );
  });

  beforeEach(async () => {
    enqueue.mockClear();
    draftCalls.length = 0;
    platformSends = 0;
    vision.on = true;
    await setSwitch(true);
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    const restore = savedAiStub ? { next: savedAiStub.next, sticky: savedAiStub.sticky, lastRequest: savedAiStub.lastRequest } : { next: "normal" as const, sticky: false, lastRequest: null };
    await db().insert(schema.devAiStub).values({ id: 1, ...restore }).onConflictDoUpdate({ target: schema.devAiStub.id, set: restore });
    if (merchantIds.length) await db().delete(schema.merchant).where(inArray(schema.merchant.id, merchantIds));
    if (userIds.length) await db().delete(schema.user).where(inArray(schema.user.id, userIds));
    await pool().end();
  });

  async function conversation(state: "bot" | "awaiting_human" = "bot"): Promise<Conv> {
    const [conv] = await db()
      .insert(schema.conversation)
      .values({ merchantId, shopId, platform: "shopee", externalConversationId: `c-${randomUUID()}`, buyerExternalId: "b1", buyerName: "Aisyah", handlingState: state, handoffReason: state === "awaiting_human" ? "shadow" : null, lastBuyerAt: new Date() })
      .returning();
    const [seg] = await db().insert(schema.segment).values({ merchantId, conversationId: conv.id, stage: "presale", startedAt: new Date() }).returning();
    await db().update(schema.conversation).set({ currentSegmentId: seg.id }).where(eq(schema.conversation.id, conv.id));
    return { ...conv, currentSegmentId: seg.id };
  }

  /** 一条消息，secondsAgo 秒前到达；from 缺省是买家 */
  async function message(conv: Conv, secondsAgo: number, m: { type: Msg["type"]; text?: string; payload?: Record<string, unknown>; from?: "buyer" | "ai" | "platform_bot" }): Promise<Msg> {
    const at = new Date(Date.now() - secondsAgo * 1000);
    const from = m.from ?? "buyer";
    const [row] = await db()
      .insert(schema.message)
      .values({ merchantId, conversationId: conv.id, segmentId: conv.currentSegmentId, direction: from === "buyer" ? "in" : "out", senderRole: from, type: m.type, text: m.text ?? null, payload: m.payload ?? {}, sentAt: at, createdAt: at })
      .returning();
    return row;
  }
  const productCard = (conv: Conv, secondsAgo: number, productId = "555") => message(conv, secondsAgo, { type: "product_card", payload: { productId } });

  const drafts = (conv: Conv) => db().select().from(schema.draft).where(eq(schema.draft.conversationId, conv.id)).orderBy(schema.draft.createdAt);
  const convOf = async (conv: Conv) => (await db().select().from(schema.conversation).where(eq(schema.conversation.id, conv.id)))[0];
  const lastCall = () => draftCalls.at(-1)!;
  const lastPayload = () => JSON.parse(lastCall().messages.find((m) => m.role === "user")!.content) as { latest_buyer_message: string; conversation: Array<{ type: string; text: string }> };
  const lastSystem = () => lastCall().messages.find((m) => m.role === "system")!.content;
  const draftJobs = () => enqueue.mock.calls.filter((c) => c[0] === "draft.generate") as Array<[string, unknown, { singletonKey: string; startAfter: number }]>;
  const after = Math.ceil(NON_TEXT_QUIET_MS / 1000) + 5;

  it("开关关着：只发商品卡、图片、表情都照旧转人工「非文本消息」，不等 90 秒", async () => {
    await setSwitch(false);
    for (const m of [{ type: "product_card" as const, payload: { productId: "555" } }, { type: "image" as const, payload: { url: IMAGE_OK } }, { type: "sticker" as const }]) {
      const conv = await conversation();
      await message(conv, 10, m);
      await generateDraft({ conversationId: conv.id, mode: "assist" });
      expect(await drafts(conv)).toEqual([]);
      expect(await convOf(conv)).toMatchObject({ handlingState: "awaiting_human", handoffReason: "non_text" });
    }
    expect(draftJobs()).toEqual([]);
    expect(draftCalls).toEqual([]);
  });

  it("开关开着，只发商品卡不满 90 秒：不出稿、不转人工、不发消息，每 6 秒回来看一次，最后一次按剩余时间", async () => {
    const conv = await conversation();
    await productCard(conv, 10);
    await generateDraft({ conversationId: conv.id, mode: "auto" });
    expect(await drafts(conv)).toEqual([]);
    expect(await convOf(conv)).toMatchObject({ handlingState: "bot", handoffReason: null });
    expect(platformSends).toBe(0);
    expect(draftJobs()).toEqual([["draft.generate", { conversationId: conv.id, mode: "auto" }, { singletonKey: conv.id, startAfter: 6 }]]);

    enqueue.mockClear();
    const late = await conversation();
    await productCard(late, NON_TEXT_QUIET_MS / 1000 - 2);
    await generateDraft({ conversationId: late.id, mode: "assist" });
    expect(await drafts(late)).toEqual([]);
    expect(draftJobs()[0][2].startAfter).toBeGreaterThanOrEqual(1);
    expect(draftJobs()[0][2].startAfter).toBeLessThanOrEqual(2);
  });

  it("商品卡之后 30 秒补了文字：文字满 6 秒就按文字出一份草稿，商品卡作为上下文；90 秒时再醒来不出第二份", async () => {
    const conv = await conversation();
    await productCard(conv, 40);
    const text = await message(conv, 10, { type: "text", text: "Boleh guna dengan Mac?" });
    await generateDraft({ conversationId: conv.id, mode: "assist" });
    const [d] = await drafts(conv);
    expect(d).toMatchObject({ status: "generated", triggerMessageId: text.id });
    const p = lastPayload();
    expect(p.latest_buyer_message).toBe("Boleh guna dengan Mac?");
    expect(p.conversation.find((m) => m.type === "product_card")?.text).toBe("[商品卡] 买家发来本店商品：OBSBOT Tiny 2 4K Webcam；价格 1299.00–1499.00 MYR");
    expect(lastSystem()).toContain("买家这次发来的是商品卡、订单卡或图片");
    expect(lastSystem().trimEnd().endsWith("不夹用别的语言。")).toBe(true);

    await generateDraft({ conversationId: conv.id, mode: "assist" });
    expect(await drafts(conv)).toHaveLength(1);
    expect(draftCalls).toHaveLength(1);
  });

  it("只发商品卡满 90 秒：卡片转成文字交给模型出稿，会话仍由 AI 接待", async () => {
    const conv = await conversation();
    const card = await productCard(conv, after);
    await generateDraft({ conversationId: conv.id, mode: "assist" });
    const [d] = await drafts(conv);
    expect(d).toMatchObject({ status: "generated", triggerMessageId: card.id });
    expect(d.text).toContain("OBSBOT Tiny 2 4K Webcam");
    expect(lastPayload().latest_buyer_message).toBe("[商品卡] 买家发来本店商品：OBSBOT Tiny 2 4K Webcam；价格 1299.00–1499.00 MYR");
    expect(lastCall().images).toEqual([]);
    expect(await convOf(conv)).toMatchObject({ handlingState: "bot" });
  });

  it("只发商品卡、模型置信度低于阈值：按「置信度低于阈值」转人工", async () => {
    await db().update(schema.devAiStub).set({ next: "low_confidence", sticky: false }).where(eq(schema.devAiStub.id, 1));
    const conv = await conversation();
    await productCard(conv, after);
    await generateDraft({ conversationId: conv.id, mode: "assist" });
    expect(await drafts(conv)).toEqual([]);
    expect(await convOf(conv)).toMatchObject({ handlingState: "awaiting_human", handoffReason: "low_confidence" });
  });

  it("商品卡上的商品查不到名称：等满 90 秒后转人工「非文本消息」，不调模型", async () => {
    const conv = await conversation();
    await productCard(conv, after, "no-such-product");
    await generateDraft({ conversationId: conv.id, mode: "assist" });
    expect(draftCalls).toEqual([]);
    expect(await convOf(conv)).toMatchObject({ handlingState: "awaiting_human", handoffReason: "non_text" });
  });

  it("只发订单卡满 90 秒：订单号、状态、商品与物流写进给模型的说明；订单不在本店订单里就转人工", async () => {
    const conv = await conversation();
    await message(conv, after, { type: "order_card", payload: { orderId: "SN20261201A" } });
    await generateDraft({ conversationId: conv.id, mode: "assist" });
    expect(await drafts(conv)).toHaveLength(1);
    expect(lastPayload().latest_buyer_message).toBe(
      "[订单卡] 买家发来订单：订单号 SN20261201A；状态 SHIPPED；下单时间 2026-12-18 10:00；金额 1299.00 MYR；商品 OBSBOT Tiny 2 4K Webcam (Black) × 1；运单 MY123456（J&T）；最新物流 2026-12-20 11:00 Departed from sorting centre",
    );

    const unknown = await conversation();
    await message(unknown, after, { type: "order_card", payload: { orderId: "SN-UNKNOWN" } });
    await generateDraft({ conversationId: unknown.id, mode: "assist" });
    expect(await convOf(unknown)).toMatchObject({ handlingState: "awaiting_human", handoffReason: "non_text" });
  });

  it("只发图片满 90 秒：图片转成 data URL 交给模型，出一份草稿", async () => {
    const conv = await conversation();
    const img = await message(conv, after, { type: "image", payload: { url: IMAGE_OK } });
    await generateDraft({ conversationId: conv.id, mode: "assist" });
    const [d] = await drafts(conv);
    expect(d).toMatchObject({ status: "generated", triggerMessageId: img.id });
    expect(d.text).toContain("（替身看了 1 张图片）");
    expect(lastCall().images).toEqual([`data:image/png;base64,${PNG.toString("base64")}`]);
    expect(lastPayload().latest_buyer_message).toBe("[图片] 买家发来图片，没有配文字，见附图");
    expect(lastSystem()).toContain("买家这次发来的是商品卡、订单卡或图片");
  });

  it("只发图片但取不回来，或当前模型不收图片：转人工「非文本消息」，不调模型", async () => {
    const gone = await conversation();
    await message(gone, after, { type: "image", payload: { url: IMAGE_GONE } });
    await generateDraft({ conversationId: gone.id, mode: "assist" });
    expect(await convOf(gone)).toMatchObject({ handlingState: "awaiting_human", handoffReason: "non_text" });

    vision.on = false;
    const blind = await conversation();
    await message(blind, after, { type: "image", payload: { url: IMAGE_OK } });
    await generateDraft({ conversationId: blind.id, mode: "assist" });
    expect(await convOf(blind)).toMatchObject({ handlingState: "awaiting_human", handoffReason: "non_text" });
    expect(draftCalls).toEqual([]);
  });

  it("图片之后补了文字：按文字出稿并带上图片；图片取不回来时照常按文字出稿", async () => {
    const conv = await conversation();
    await message(conv, 40, { type: "image", payload: { url: IMAGE_OK } });
    const text = await message(conv, 10, { type: "text", text: "Kenapa lampu ni berkelip?" });
    await generateDraft({ conversationId: conv.id, mode: "assist" });
    expect((await drafts(conv))[0]).toMatchObject({ status: "generated", triggerMessageId: text.id });
    expect(lastCall().images).toHaveLength(1);
    expect(lastPayload().latest_buyer_message).toBe("Kenapa lampu ni berkelip?");

    const gone = await conversation();
    await message(gone, 40, { type: "image", payload: { url: IMAGE_GONE } });
    await message(gone, 10, { type: "text", text: "Kenapa lampu ni berkelip?" });
    await generateDraft({ conversationId: gone.id, mode: "assist" });
    expect(await drafts(gone)).toHaveLength(1);
    expect(lastCall().images).toEqual([]);
    expect(await convOf(gone)).toMatchObject({ handlingState: "bot" });
  });

  it("图片、商品卡之后平台机器人先回了一句，买家再补文字：图片和卡片说明照样交给模型；补表情时按图片出稿", async () => {
    const conv = await conversation();
    await productCard(conv, 45);
    await message(conv, 40, { type: "image", payload: { url: IMAGE_OK } });
    await message(conv, 39, { type: "text", text: "I received your image. Please describe your question.", from: "platform_bot" });
    const text = await message(conv, 10, { type: "text", text: "Pasang kamera jadi macam ni, macam mana?" });
    await generateDraft({ conversationId: conv.id, mode: "assist" });
    expect((await drafts(conv))[0]).toMatchObject({ status: "generated", triggerMessageId: text.id });
    expect(lastCall().images).toHaveLength(1);
    expect(lastPayload().conversation.find((m) => m.type === "product_card")?.text).toContain("OBSBOT Tiny 2 4K Webcam");

    const sticker = await conversation();
    const image = await message(sticker, after + 30, { type: "image", payload: { url: IMAGE_OK } });
    await message(sticker, after + 29, { type: "text", text: "I received your image.", from: "platform_bot" });
    await message(sticker, after, { type: "sticker" });
    await generateDraft({ conversationId: sticker.id, mode: "assist" });
    expect((await drafts(sticker))[0]).toMatchObject({ triggerMessageId: image.id });
  });

  it("图片自带文字：不等 90 秒，停手 6 秒就带图出稿", async () => {
    const conv = await conversation();
    await message(conv, 10, { type: "image", text: "Ini rosak ke?", payload: { url: IMAGE_OK } });
    await generateDraft({ conversationId: conv.id, mode: "assist" });
    expect(await drafts(conv)).toHaveLength(1);
    expect(lastCall().images).toHaveLength(1);
    expect(lastPayload().latest_buyer_message).toBe("Ini rosak ke?");
  });

  it("只发表情：不出稿、不转人工、不再排任务，会话仍由 AI 接待", async () => {
    const conv = await conversation();
    await message(conv, 10, { type: "sticker", payload: { url: "https://img.test/s.png" } });
    await generateDraft({ conversationId: conv.id, mode: "auto" });
    expect(await drafts(conv)).toEqual([]);
    expect(draftCalls).toEqual([]);
    expect(enqueue).not.toHaveBeenCalled();
    expect(platformSends).toBe(0);
    expect(await convOf(conv)).toMatchObject({ handlingState: "bot", handoffReason: null });
  });

  it("文字后面跟一个表情：按那句文字出稿；AI 已经回过之后再来的表情不出稿", async () => {
    const conv = await conversation();
    const text = await message(conv, 20, { type: "text", text: "Ada stok warna hitam?" });
    await message(conv, 10, { type: "sticker" });
    await generateDraft({ conversationId: conv.id, mode: "assist" });
    expect((await drafts(conv))[0]).toMatchObject({ status: "generated", triggerMessageId: text.id });

    const replied = await conversation();
    await message(replied, 60, { type: "text", text: "Ada stok warna hitam?" });
    await message(replied, 40, { type: "text", text: "Ada, stok sedia.", from: "ai" });
    await message(replied, 10, { type: "sticker" });
    await generateDraft({ conversationId: replied.id, mode: "auto" });
    expect(await drafts(replied)).toEqual([]);
    expect(await convOf(replied)).toMatchObject({ handlingState: "bot" });
  });

  it("商品卡后面跟一个表情：从表情到达起再等 90 秒，等完按商品卡出稿", async () => {
    const conv = await conversation();
    const card = await productCard(conv, after + 30);
    await message(conv, 20, { type: "sticker" });
    await generateDraft({ conversationId: conv.id, mode: "assist" });
    expect(await drafts(conv)).toEqual([]);
    expect(draftJobs()).toHaveLength(1);

    await db().update(schema.message).set({ createdAt: new Date(Date.now() - after * 1000) }).where(and(eq(schema.message.conversationId, conv.id), eq(schema.message.type, "sticker")));
    await generateDraft({ conversationId: conv.id, mode: "assist" });
    expect((await drafts(conv))[0]).toMatchObject({ triggerMessageId: card.id });
  });

  it("视频、退货卡、物流卡、优惠券卡、其他类型：停手 6 秒就转人工「非文本消息」；auto 模式先发安抚句", async () => {
    for (const type of ["video", "return_card", "logistics_card", "coupon_card", "other"] as const) {
      const conv = await conversation();
      await message(conv, 10, { type, payload: {} });
      await generateDraft({ conversationId: conv.id, mode: "assist" });
      expect(await convOf(conv)).toMatchObject({ handlingState: "awaiting_human", handoffReason: "non_text" });
    }
    expect(draftCalls).toEqual([]);
    expect(draftJobs()).toEqual([]);

    const auto = await conversation();
    await message(auto, 10, { type: "video", payload: {} });
    await generateDraft({ conversationId: auto.id, mode: "auto" });
    expect(await convOf(auto)).toMatchObject({ handlingState: "awaiting_human", handoffReason: "non_text" });
    expect(platformSends).toBe(1);
  });

  it("影子模式不受开关影响：最后一条是图片不出影子回复", async () => {
    const conv = await conversation("awaiting_human");
    await message(conv, after, { type: "image", payload: { url: IMAGE_OK } });
    await generateDraft({ conversationId: conv.id, mode: "shadow" });
    expect(await drafts(conv)).toEqual([]);
    expect(draftCalls).toEqual([]);
  });

  it("接待设置：开关随店铺模式一起读写，请求里不带时保持原值", async () => {
    await setSwitch(false);
    expect((await getReception(ctx)).shops.find((s) => s.shopId === shopId)).toMatchObject({ modeInHours: "assist", readNonText: false });
    expect(await saveModes(ctx, { shops: [{ shopId, modeInHours: "assist", modeOffHours: "assist", readNonText: true }] })).toMatchObject({ changed: 1 });
    expect((await getReception(ctx)).shops.find((s) => s.shopId === shopId)).toMatchObject({ readNonText: true });
    const [log] = await db()
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.merchantId, merchantId), eq(schema.auditLog.action, "reception_mode_changed")));
    expect(log.summary).toBe("打开「马来店」的「AI 读图片和卡片」");

    expect(await saveModes(ctx, { shops: [{ shopId, modeInHours: "shadow", modeOffHours: "assist" }] })).toMatchObject({ changed: 1 });
    expect((await getReception(ctx)).shops.find((s) => s.shopId === shopId)).toMatchObject({ modeInHours: "shadow", readNonText: true });
  });
});
