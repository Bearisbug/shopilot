// 在已初始化的测试库内用事务造数据，断言后回滚。
import { afterAll, describe, expect, it } from "vitest";
import { buyerMatches, searchQuery } from "@/contracts/search";
import type { MemberContext } from "@/server/auth/context";
import { db, pool, schema, type Tx } from "@/server/db/client";
import { buyerHits } from "./service";
import { can, type Permission } from "@/lib/permissions";

class Rollback extends Error {}

async function fixture(check: (tx: Tx, shop: typeof schema.shop.$inferSelect, ctx: MemberContext) => Promise<void>) {
  try {
    await db().transaction(async (tx) => {
      const [shop] = await tx.select().from(schema.shop).limit(1);
      const ctx = { merchant: { id: shop.merchantId }, membership: { id: crypto.randomUUID(), role: "lead", status: "active" }, shopIds: [shop.id], can: (p: Permission) => can("lead", false, p) } as unknown as MemberContext;
      await check(tx, shop, ctx);
      throw new Rollback();
    });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
}

function order(shop: typeof schema.shop.$inferSelect, buyerName: string, buyerExternalId: string | null, age = 0): typeof schema.order.$inferInsert {
  return {
    merchantId: shop.merchantId, shopId: shop.id, platform: shop.platform,
    externalOrderId: crypto.randomUUID(), buyerName, buyerExternalId, platformStatus: "COMPLETED",
    statusGroup: "completed", totalAmount: "19.90", currency: "MYR", platformCreatedAt: new Date(Date.now() - age),
  };
}

it("平台和店铺仅可限定买家搜索，不能静默扩大范围", () => {
  const scope = { q: "客户", shopId: crypto.randomUUID(), platform: "shopee" };
  expect(searchQuery.safeParse({ ...scope, type: "buyer" }).success).toBe(true);
  expect(searchQuery.safeParse(scope).success).toBe(false);
  expect(searchQuery.safeParse({ ...scope, type: "buyer", shopId: "all" }).success).toBe(false);
  expect(searchQuery.safeParse({ q: "a" }).success).toBe(false);
});

describe.skipIf(!process.env.DATABASE_URL)("买家搜索（API-SEARCH-001）", () => {
  afterAll(() => pool().end());

  it("同店订单号命中已结束会话，受限成员只得到可见订单，未授权店铺和其他商户无结果", () =>
    fixture(async (tx, shop, ctx) => {
      const buyer = crypto.randomUUID();
      const [chat] = await tx.insert(schema.conversation).values({
        shopId: shop.id, merchantId: shop.merchantId, platform: shop.platform,
        buyerName: "closed-" + buyer, buyerExternalId: buyer, externalConversationId: crypto.randomUUID(), handlingState: "closed",
      }).returning();
      const [older] = await tx.insert(schema.order).values([order(shop, chat.buyerName, buyer, 5000), order(shop, chat.buyerName, buyer)]).returning();
      const query = { q: older.externalOrderId.toUpperCase(), type: "buyer" as const };
      const result = await buyerHits(ctx, query, tx);
      expect(result).toMatchObject({ total: 1, withChat: 1, orderBuyers: [], items: [{ conversationId: chat.id, orderCount: 2, matchedOrder: { id: older.id } }] });
      const employee = { ...ctx, can: (p: Permission) => can("agent", false, p), membership: { ...ctx.membership, role: "agent" as const } };
      expect(await buyerHits(employee, query, tx)).toMatchObject({ total: 1, withChat: 0, items: [], orderBuyers: [{ orderId: older.id }] });
      expect(await buyerHits(employee, { ...query, q: chat.externalConversationId }, tx)).toMatchObject({ total: 0 });
      expect((await buyerHits({ ...ctx, shopIds: [] }, { ...query, shopId: shop.id }, tx)).total).toBe(0);
      expect((await buyerHits({ ...ctx, merchant: { ...ctx.merchant, id: crypto.randomUUID() } }, query, tx)).total).toBe(0);
      expect((await buyerHits(ctx, { ...query, platform: shop.platform === "shopee" ? "tiktok" : "shopee" }, tx)).total).toBe(0);
    }));

  it("只有订单时按买家标识去重，缺失标识的同名订单独立，% 和 _ 按字面匹配", () =>
    fixture(async (tx, shop, ctx) => {
      const q = crypto.randomUUID() + "%_";
      const id = crypto.randomUUID();
      const [recent, , other, a, b] = await tx.insert(schema.order).values([
        order(shop, q, id), order(shop, q, id, 5000), order(shop, q, crypto.randomUUID()),
        order(shop, q, null), order(shop, q, null), order(shop, q.replace("%_", "AB"), id),
      ]).returning();
      const result = await buyerHits(ctx, { q: q.toUpperCase(), type: "buyer", shopId: shop.id }, tx);
      expect(result.items).toEqual([]);
      expect(result.total).toBe(4);
      expect(result.orderBuyers.map((x) => x.orderId).sort()).toEqual([recent.id, other.id, a.id, b.id].sort());
    }));

  it("未提供昵称和标识的订单仍可查，完整订单号优先，单查会话排除该订单", () =>
    fixture(async (tx, shop, ctx) => {
      const q = crypto.randomUUID();
      const id = crypto.randomUUID();
      const [chat] = await tx.insert(schema.conversation).values({
        shopId: shop.id, merchantId: shop.merchantId, platform: shop.platform,
        buyerName: "other", buyerExternalId: id, externalConversationId: crypto.randomUUID(), handlingState: "bot",
      }).returning();
      const [exact] = await tx.insert(schema.order).values([
        { ...order(shop, "", null, 5000), buyerName: null, externalOrderId: q },
        { ...order(shop, "other", id), externalOrderId: q + "-extra" },
      ]).returning();
      const { items, orderBuyers } = await buyerHits(ctx, { q, type: "buyer" }, tx);
      const hits = buyerMatches({ conversations: items, orderBuyers });
      expect(hits).toMatchObject([{ orderId: exact.id, buyerName: null }, { conversationId: chat.id }]);
      expect(await buyerHits(ctx, { q, type: "conversation" }, tx)).toMatchObject({ total: 1, withChat: 1, orderBuyers: [] });
    }));

  it("只有会话也可按买家名找到，不产生空的订单入口", () =>
    fixture(async (tx, shop, ctx) => {
      const q = crypto.randomUUID();
      const [chat] = await tx.insert(schema.conversation).values({
        shopId: shop.id, merchantId: shop.merchantId, platform: shop.platform,
        buyerName: q, buyerExternalId: crypto.randomUUID(), externalConversationId: crypto.randomUUID(), handlingState: "bot",
      }).returning();
      const result = await buyerHits(ctx, { q, type: "buyer" }, tx);
      expect(result).toMatchObject({ total: 1, withChat: 1, orderBuyers: [], items: [{ conversationId: chat.id, orderCount: 0 }] });
      expect(result.items[0].matchedOrder).toBeUndefined();
    }));
});
