// 订单发货时间：两个平台的订单归一化取出揽收时间；同步不把已拿到的发货时间冲掉；回填任务分批、可重跑、平台没给的留空不再重查；
// 买家之声的发货订单按发货那天计，缺发货时间的按下单那天兜底并计数。
// 需要数据库的部分在 DATABASE_URL 未设置时跳过（set -a && . ./.env && set +a && pnpm exec vitest run src/server/orders/ship-backfill.test.ts）；造的商户、账号在 afterAll 删除。
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { normalizeShopeeOrder } from "@/server/platforms/shopee";
import { normalizeTiktokOrder } from "@/server/platforms/tiktok";
import type { NormalizedOrder } from "@/server/platforms/types";

const { details, unavailable } = vi.hoisted(() => ({ details: vi.fn<(sns: string[]) => Promise<NormalizedOrder[]>>(), unavailable: new Set<string>() }));
vi.mock(import("@/server/platforms/shopee"), async (orig) => ({ ...(await orig()), shopeeOrderDetails: (_app: unknown, _auth: unknown, sns: string[]) => details(sns) }));
vi.mock(import("@/server/platforms/clients"), async (orig) => {
  const m = await orig();
  return {
    ...m,
    withShop: (async (shopId: string, fn: (c: unknown) => Promise<unknown>) => {
      if (unavailable.has(shopId)) throw new m.ShopUnavailableError(shopId, "auth_expired");
      return fn({ platform: "shopee", app: {}, auth: {} });
    }) as typeof m.withShop,
  };
});

describe("订单归一化带发货时间", () => {
  it("Shopee 取 pickup_done_time，没揽收时平台给 0 记为空", () => {
    const base = { order_sn: "251", order_status: "SHIPPED", total_amount: 5, currency: "MYR", create_time: 1 };
    expect(normalizeShopeeOrder({ ...base, pickup_done_time: 1765000000 }).shippedAt).toEqual(new Date(1765000000 * 1000));
    expect(normalizeShopeeOrder({ ...base, order_status: "READY_TO_SHIP", pickup_done_time: 0 }).shippedAt).toBeNull();
  });

  it("TikTok 取 collection_time（转运输中），没有时为空", () => {
    const base = { id: "581", status: "IN_TRANSIT", payment: { total_amount: "10", currency: "THB" }, line_items: [], create_time: 1, rts_time: 1764990000 };
    expect(normalizeTiktokOrder({ ...base, collection_time: 1765000000 }).shippedAt).toEqual(new Date(1765000000 * 1000));
    expect(normalizeTiktokOrder({ ...base, status: "AWAITING_COLLECTION", collection_time: 0 }).shippedAt).toBeNull();
  });
});

describe.skipIf(!process.env.DATABASE_URL)("发货时间回填与统计口径（需要数据库）", async () => {
  const { db, pool, schema } = await import("@/server/db/client");
  const { encrypt } = await import("@/server/core/crypto");
  const { provisionMerchant } = await import("@/server/merchants/provision");
  const { upsertOrder } = await import("./mirror");
  const { backfillShippedAt } = await import("./ship-backfill");
  const { shippedDaily } = await import("@/server/voc/service");
  const { buildSkuIndex } = await import("@/server/voc/calc");
  type Shop = typeof schema.shop.$inferSelect;

  const TZ = "Asia/Kuala_Lumpur";
  const userIds: string[] = [];
  const merchantIds: string[] = [];
  let merchantId = "";
  let shop: Shop;
  let other: Shop;
  const noSleep = async () => {};

  const order = (externalOrderId: string, o: { group: "to_ship" | "shipped" | "completed" | "cancelled"; createdAt: Date; shippedAt?: Date | null; shopId?: string }) => ({
    merchantId,
    shopId: o.shopId ?? shop.id,
    platform: "shopee" as const,
    externalOrderId,
    platformStatus: o.group.toUpperCase(),
    statusGroup: o.group,
    totalAmount: "10.00",
    currency: "MYR",
    items: [{ name: "Tiny 2", sellerSku: "SKU-T2", qty: 1, unitPrice: "10.00" }],
    platformCreatedAt: o.createdAt,
    shippedAt: o.shippedAt ?? null,
  });
  const normalized = (externalOrderId: string, shippedAt: Date | null): NormalizedOrder => ({
    externalOrderId,
    buyerExternalId: null,
    buyerName: null,
    platformStatus: "COMPLETED",
    totalAmount: "10.00",
    currency: "MYR",
    items: [],
    shipByAt: null,
    recipient: null,
    tracking: null,
    deadlines: null,
    payment: null,
    createdAt: new Date(),
    updatedAt: null,
    shippedAt,
  });
  const rowOf = async (ext: string) => (await db().select().from(schema.order).where(eq(schema.order.externalOrderId, ext)))[0];

  beforeAll(async () => {
    const userId = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id: userId, name: "发货时间测试", email: `${userId}@test.invalid` });
    userIds.push(userId);
    const res = await db().transaction((tx) => provisionMerchant(tx, { name: "发货时间测试商户", timezone: TZ, ownerUserId: userId }));
    merchantId = res.merchant.id;
    merchantIds.push(merchantId);
    const [app] = await db()
      .insert(schema.platformApp)
      .values({ merchantId, platform: "shopee", appKey: `app-${randomUUID()}`, secretEnc: encrypt("secret"), region: "sg", status: "verified" })
      .returning();
    const caps = { chat: true, orders: true, piiMasked: false, productScope: false, cards: [], coupons: false, endSession: false, maxTextLength: 500 };
    const mk = async (name: string) =>
      (
        await db()
          .insert(schema.shop)
          .values({ merchantId, platformAppId: app.id, platform: "shopee", externalShopId: `s-${randomUUID()}`, name, market: "MY", accessTokenEnc: encrypt("t"), capabilities: caps })
          .returning()
      )[0];
    shop = await mk("发货时间测试店");
    other = await mk("授权失效的店");
  });

  afterAll(async () => {
    if (merchantIds.length) await db().delete(schema.merchant).where(inArray(schema.merchant.id, merchantIds));
    if (userIds.length) await db().delete(schema.user).where(inArray(schema.user.id, userIds));
    await pool().end();
  });

  it("同步覆盖订单时平台没再给发货时间，保留已存的", async () => {
    const ext = `keep-${randomUUID()}`;
    const at = new Date("2026-12-01T02:00:00Z");
    await upsertOrder(db(), shop, normalized(ext, at));
    await upsertOrder(db(), shop, normalized(ext, null));
    expect((await rowOf(ext)).shippedAt).toEqual(at);
  });

  it("回填：先只数不调平台；再按 50 单一批取详情，写发货时间，平台没给的留空并记查过；重跑不再调平台；拿不到凭证的店跳过", async () => {
    const now = Date.now();
    const old = new Date(now - 10 * 86_400_000);
    const ids = Array.from({ length: 52 }, (_, i) => `bf-${i}-${randomUUID()}`);
    await db()
      .insert(schema.order)
      .values([
        ...ids.map((ext) => order(ext, { group: "completed", createdAt: old })),
        order(`bf-to-ship-${randomUUID()}`, { group: "to_ship", createdAt: old }),
        order(`bf-too-old-${randomUUID()}`, { group: "completed", createdAt: new Date(now - 200 * 86_400_000) }),
        order(`bf-other-${randomUUID()}`, { group: "shipped", createdAt: old, shopId: other.id }),
      ]);
    unavailable.add(other.id);

    const plan = await backfillShippedAt({ shopId: shop.id, dryRun: true }, noSleep);
    expect(plan).toEqual([{ shop: "发货时间测试店", pending: 52, calls: 2, orders: 0, filled: 0, missing: 0 }]);
    expect(details).not.toHaveBeenCalled();

    // 平台给前 50 单里的偶数单发货时间；最后 2 单在第二批
    const shipped = new Date(now - 8 * 86_400_000);
    details.mockImplementation(async (sns) => sns.map((sn) => normalized(sn, Number(sn.split("-")[1]) % 2 === 0 ? shipped : null)));
    const [r] = await backfillShippedAt({ shopId: shop.id }, noSleep);
    expect(r).toMatchObject({ pending: 52, calls: 2, orders: 52, filled: 26, missing: 26 });
    expect(details.mock.calls.map((c) => c[0].length)).toEqual([50, 2]);
    expect((await rowOf(ids[0])).shippedAt).toEqual(shipped);
    const miss = await rowOf(ids[1]);
    expect(miss.shippedAt).toBeNull();
    expect(miss.shipCheckedAt).not.toBeNull();

    details.mockClear();
    const again = await backfillShippedAt({ shopId: shop.id }, noSleep);
    expect(again[0]).toMatchObject({ pending: 0, calls: 0, orders: 0 });
    expect(details).not.toHaveBeenCalled();

    const [skipped] = await backfillShippedAt({ shopId: other.id }, noSleep);
    expect(skipped).toMatchObject({ pending: 1, orders: 0, skipped: "店铺授权已失效，请到「店铺与连接」续期授权。" });
  });

  it("中途被限流：已查完的批记下，没查的留到重跑", async () => {
    const old = new Date(Date.now() - 20 * 86_400_000);
    const ids = Array.from({ length: 60 }, (_, i) => `rl-${i}-${randomUUID()}`);
    await db().insert(schema.order).values(ids.map((ext) => order(ext, { group: "completed", createdAt: old })));
    details.mockReset();
    details.mockImplementationOnce(async (sns) => sns.map((sn) => normalized(sn, old))).mockRejectedValueOnce(new Error("error_rate_limit"));
    const [first] = await backfillShippedAt({ shopId: shop.id }, noSleep);
    expect(first).toMatchObject({ pending: 60, calls: 1, orders: 50, skipped: "error_rate_limit" });
    details.mockImplementation(async (sns) => sns.map((sn) => normalized(sn, old)));
    const [second] = await backfillShippedAt({ shopId: shop.id }, noSleep);
    expect(second).toMatchObject({ pending: 10, calls: 1, orders: 10, filled: 10 });
  });

  it("买家之声发货订单：有发货时间按发货那天计（不看状态），缺的按下单那天计并记进兜底；没到发货的不算", async () => {
    // 独立的一家店，免得混进上面造的订单
    const [s] = await db().insert(schema.shop).values({ ...shop, id: undefined, externalShopId: `s-${randomUUID()}`, name: "口径测试店" }).returning();
    const day = (d: string, h = 4) => new Date(`${d}T0${h}:00:00Z`);
    await db()
      .insert(schema.order)
      .values([
        // 12-01 下单、12-03 发货：算 12-03
        order(`c1-${randomUUID()}`, { group: "completed", createdAt: day("2026-12-01"), shippedAt: day("2026-12-03"), shopId: s.id }),
        // 发货后又取消：有发货时间照样算
        order(`c2-${randomUUID()}`, { group: "cancelled", createdAt: day("2026-12-01"), shippedAt: day("2026-12-03"), shopId: s.id }),
        // 没有发货时间、状态到过发货：按下单那天 12-02，记进兜底
        order(`c3-${randomUUID()}`, { group: "shipped", createdAt: day("2026-12-02"), shopId: s.id }),
        // 没到发货：不算
        order(`c4-${randomUUID()}`, { group: "to_ship", createdAt: day("2026-12-02"), shopId: s.id }),
        // 下单在窗口前、发货在窗口内：算
        order(`c5-${randomUUID()}`, { group: "completed", createdAt: day("2026-10-01"), shippedAt: day("2026-12-04"), shopId: s.id }),
      ]);
    const idx = buildSkuIndex({ products: [{ id: "p-t2", code: "SKU-T2" }], bindings: [], listings: [] });
    const got = await shippedDaily({ merchantId, tz: TZ, shopIds: [s.id] }, { start: day("2026-12-01"), end: day("2026-12-08") }, idx);
    expect(Object.fromEntries(got.all)).toEqual({ "2026-12-02": 1, "2026-12-03": 2, "2026-12-04": 1 });
    expect(Object.fromEntries(got.approx)).toEqual({ "2026-12-02": 1 });
    expect(Object.fromEntries(got.byProduct.get("p-t2")!)).toEqual(Object.fromEntries(got.all));
  });
});
