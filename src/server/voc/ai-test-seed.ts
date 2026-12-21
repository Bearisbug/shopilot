// 周简报与提问的连库测试共用的数据（brief.test.ts、ask.test.ts）：一个商户、两家店（马来西亚 Shopee、泰国 TikTok）、两个产品，
// 最近 12 个完整周的段、发货订单、售后单与抽取结果。最后一周「Tiny 2 的 A 类问题」突增；数都是固定的，测试按这里的常量核对。
import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { ISSUE_EXTRACT_VERSION, type IssueFacets } from "@/contracts/issues";
import { can, permissionsFor, type Role } from "@/lib/permissions";
import type { MemberContext } from "@/server/auth/context";
import { encrypt } from "@/server/core/crypto";
import { db, schema } from "@/server/db/client";
import { categoriesOf } from "@/server/issues/categories";
import { provisionMerchant } from "@/server/merchants/provision";
import { completeWeeks, localDay } from "./calc";

export const SEED_TZ = "Asia/Kuala_Lumpur";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** 最后一周 A 类 · Tiny 2：店铺甲 14 段（其中 1 段和第 1 段问同一单，去重后 13），店铺乙 4 段 */
export const LAST = { aShopA: 14, aShopB: 4, aDeduped: 17, refundA: 6, refundB: 2, exchangeA: 2, orders: 10, afterSales: 2, handoffA: 8, bShopB: 2, complain: 5, rival: 3, need: 3 } as const;
/** 之前 11 周每周：A 类 · Tiny 2 店铺甲 2 段；B 类 · Tiny 2 Pro 店铺乙 1 段（售前） */
export const BEFORE = { aShopA: 2, bShopB: 1 } as const;
/** 每家店每周发货 */
export const SHIPPED_PER_WEEK = 50;

type Member = { ctx: MemberContext; userId: string };

export type Seed = {
  merchant: typeof schema.merchant.$inferSelect;
  admin: MemberContext;
  lead: MemberContext;
  agent: MemberContext;
  shopA: string;
  shopB: string;
  P1: string;
  P2: string;
  catA: { id: string; name: string };
  catB: { id: string; name: string };
  needId: string;
  competitorId: string;
  /** 最后一个完整周的周一 */
  week: string;
  cleanup: () => Promise<void>;
};

function ctxFor(merchant: Seed["merchant"], membershipId: string, userId: string, role: Role, shopIds: string[] | null): MemberContext {
  const isOwner = role === "admin" && merchant.ownerUserId === userId;
  return {
    requestId: "req_test",
    ip: "127.0.0.1",
    userAgent: null,
    user: { id: userId, name: role, email: `${userId}@test.invalid`, twoFactorEnabled: false },
    session: { id: "s", createdAt: new Date() },
    merchant,
    membership: { id: membershipId, role, status: "active" },
    isOwner,
    shopIds,
    twoFactorRequired: false,
    actor: { kind: "member", merchantId: merchant.id, membershipId, userId, name: role, requestId: "req_test" },
    can: (p) => can(role, isOwner, p),
    permissions: permissionsFor(role, isOwner),
  };
}

type SegSpec = { shopId: string; at: Date; categoryId: string; listing?: string; orderNo?: string; appeal?: string; handedOff?: boolean; stage?: "presale" | "insale" | "aftersale"; facets?: IssueFacets };

export async function seedVocAi(label: string): Promise<Seed> {
  const userIds: string[] = [];
  const newUser = async () => {
    const id = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id, name: label, email: `${id}@test.invalid` });
    userIds.push(id);
    return id;
  };
  const ownerId = await newUser();
  const { merchant, membership } = await db().transaction((tx) => provisionMerchant(tx, { name: label, timezone: SEED_TZ, ownerUserId: ownerId }));
  const merchantId = merchant.id;
  const admin = ctxFor(merchant, membership.id, ownerId, "admin", null);

  const caps = { chat: true, orders: true, piiMasked: false, productScope: false, cards: [], coupons: false, endSession: false, maxTextLength: 500 };
  const addShop = async (platform: "shopee" | "tiktok", name: string, market: string) => {
    const [app] = await db().insert(schema.platformApp).values({ merchantId, platform, appKey: `app-${randomUUID()}`, secretEnc: encrypt("secret"), apiHost: "http://platform.test", region: "sg", status: "verified" }).returning();
    const [shop] = await db()
      .insert(schema.shop)
      .values({ merchantId, platformAppId: app.id, platform, externalShopId: `s-${randomUUID()}`, name, market, accessTokenEnc: encrypt("t"), capabilities: caps })
      .returning();
    return shop.id;
  };
  const shopA = await addShop("shopee", "店铺甲 MY", "MY");
  const shopB = await addShop("tiktok", "店铺乙 TH", "TH");
  const addMember = async (role: Role, shopIds: string[]): Promise<Member> => {
    const userId = await newUser();
    const [m] = await db().insert(schema.membership).values({ merchantId, userId, role }).returning();
    await db().insert(schema.membershipShop).values(shopIds.map((shopId) => ({ membershipId: m.id, shopId })));
    return { ctx: ctxFor(merchant, m.id, userId, role, shopIds), userId };
  };
  const lead = (await addMember("lead", [shopA])).ctx;
  const agent = (await addMember("agent", [shopA])).ctx;

  const [c1, c2] = await categoriesOf(merchantId);
  const products = await db()
    .insert(schema.product)
    .values([
      { merchantId, code: "T2", name: "Tiny 2", category: "网络摄像头" },
      { merchantId, code: "T2P", name: "Tiny 2 Pro", category: "网络摄像头" },
    ])
    .returning();
  const P1 = products.find((p) => p.code === "T2")!.id;
  const P2 = products.find((p) => p.code === "T2P")!.id;
  await db()
    .insert(schema.productListing)
    .values([
      { merchantId, shopId: shopA, externalProductId: "L-T2", sku: "T2", productId: P1 },
      { merchantId, shopId: shopB, externalProductId: "L-T2B", sku: "T2", productId: P1 },
      { merchantId, shopId: shopB, externalProductId: "L-T2PB", sku: "T2P", productId: P2 },
    ]);
  const [need] = await db().insert(schema.vocNeed).values({ merchantId, name: "自动跟踪", key: "自动跟踪" }).returning();
  const [rival] = await db().insert(schema.vocCompetitor).values({ merchantId, name: "Insta360", key: "insta360" }).returning();

  const weeks = completeWeeks(SEED_TZ, 16);
  const week = weeks[weeks.length - 1].start;
  /** 倒数第 k 周（0 = 最后一周）第 d 天 h 点（商户时区） */
  const at = (k: number, d: number, h = 10) => new Date(localDay(weeks[weeks.length - 1 - k].start, SEED_TZ).getTime() + d * DAY + h * HOUR);

  const complain: IssueFacets = { features: [{ id: null, name: "自动对焦", attitude: "complain" }], needs: [], competitors: [] };
  const segs: SegSpec[] = [];
  for (let k = 1; k <= 11; k++) {
    for (let i = 0; i < BEFORE.aShopA; i++) segs.push({ shopId: shopA, at: at(k, 1 + i * 2), categoryId: c1.id, listing: "L-T2", stage: "insale", facets: k <= 3 && i === 0 ? complain : undefined });
    segs.push({ shopId: shopB, at: at(k, 4), categoryId: c2.id, listing: "L-T2PB", stage: "presale" });
  }
  for (let i = 0; i < LAST.aShopA; i++) {
    const orderNo = i < LAST.orders ? `T2-${i}` : i === LAST.orders ? "T2-0" : undefined;
    const facets: IssueFacets | undefined =
      i < LAST.complain
        ? complain
        : i < LAST.complain + LAST.rival
          ? { features: [], needs: [], competitors: [{ id: rival.id, aspects: ["画质"], lean: "them", quote: null, quoteZh: null }] }
          : i < LAST.complain + LAST.rival + LAST.need
            ? { features: [], needs: [{ id: need.id, verdict: "unknown", quote: null, quoteZh: null }], competitors: [] }
            : undefined;
    segs.push({
      shopId: shopA,
      at: at(0, i % 6, 9 + (i % 8)),
      categoryId: c1.id,
      listing: orderNo ? undefined : "L-T2",
      orderNo,
      appeal: i < LAST.refundA ? "refund" : i < LAST.refundA + LAST.exchangeA ? "exchange" : "howto",
      handedOff: i < LAST.handoffA,
      stage: orderNo ? "aftersale" : "insale",
      facets,
    });
  }
  for (let i = 0; i < LAST.aShopB; i++) segs.push({ shopId: shopB, at: at(0, 2 + i, 11), categoryId: c1.id, listing: "L-T2B", appeal: i < LAST.refundB ? "refund" : "progress", stage: "insale" });
  for (let i = 0; i < LAST.bShopB; i++) segs.push({ shopId: shopB, at: at(0, 3 + i, 15), categoryId: c2.id, listing: "L-T2PB", stage: "presale" });

  const platformOf = (shopId: string) => (shopId === shopA ? ("shopee" as const) : ("tiktok" as const));
  const convs = await db()
    .insert(schema.conversation)
    .values(segs.map((s, i) => ({ merchantId, shopId: s.shopId, platform: platformOf(s.shopId), externalConversationId: `c-${randomUUID()}`, buyerExternalId: `buyer-${i}`, buyerName: `买家${i}`, handlingState: "closed" as const, lastBuyerAt: s.at, lastMessageAt: s.at })))
    .returning({ id: schema.conversation.id });
  const rows = await db()
    .insert(schema.segment)
    .values(
      segs.map((s, i) => ({
        merchantId,
        conversationId: convs[i].id,
        stage: s.stage ?? ("insale" as const),
        startedAt: s.at,
        firstBuyerAt: s.at,
        endedAt: new Date(s.at.getTime() + HOUR / 2),
        endReason: "resolved" as const,
        handedOff: s.handedOff ?? false,
        issueSummary: `总结 ${i}`,
        issueCategoryId: s.categoryId,
        issueAppeal: s.appeal ?? null,
        issueFacets: s.facets ?? { features: [], needs: [], competitors: [] },
        issueExtractVersion: ISSUE_EXTRACT_VERSION,
        issueExtractedAt: new Date(s.at.getTime() + HOUR),
      })),
    )
    .returning({ id: schema.segment.id });
  await db()
    .insert(schema.message)
    .values(
      segs.flatMap((s, i) => {
        const base = { merchantId, conversationId: convs[i].id, segmentId: rows[i].id, direction: "in" as const, senderRole: "buyer" as const };
        const card = s.orderNo
          ? [{ ...base, externalMessageId: `m-${randomUUID()}`, type: "order_card" as const, text: null, payload: { orderId: s.orderNo }, sentAt: s.at }]
          : s.listing
            ? [{ ...base, externalMessageId: `m-${randomUUID()}`, type: "product_card" as const, text: null, payload: { productId: s.listing }, sentAt: s.at }]
            : [];
        return [...card, { ...base, externalMessageId: `m-${randomUUID()}`, type: "text" as const, text: `The camera keeps disconnecting, case ${i}`, payload: null, sentAt: new Date(s.at.getTime() + 60_000) }];
      }),
    );

  // 发货：每家店每周 50 单 Tiny 2（问题率的分母）；最后一周被问到的 10 单另记，其中 2 单有售后单
  const order = (shopId: string, ext: string, shippedAt: Date) => ({
    merchantId,
    shopId,
    platform: platformOf(shopId),
    externalOrderId: ext,
    buyerExternalId: `ob-${ext}`,
    platformStatus: "COMPLETED",
    statusGroup: "completed" as const,
    totalAmount: "100.00",
    currency: shopId === shopA ? "MYR" : "THB",
    items: [{ name: "Tiny 2", sellerSku: "T2", qty: 1, unitPrice: "100.00" }],
    platformCreatedAt: new Date(shippedAt.getTime() - DAY),
    shippedAt,
  });
  const shipped = weeks.flatMap((_, k) => [shopA, shopB].flatMap((shopId) => Array.from({ length: SHIPPED_PER_WEEK }, (_, i) => order(shopId, `ship-${k}-${shopId.slice(0, 8)}-${i}`, at(k, i % 7, 8)))));
  shipped.push(...Array.from({ length: LAST.orders }, (_, i) => order(shopA, `T2-${i}`, at(1, 3))));
  for (let i = 0; i < shipped.length; i += 500) await db().insert(schema.order).values(shipped.slice(i, i + 500));
  await db()
    .insert(schema.afterSale)
    .values(Array.from({ length: LAST.afterSales }, (_, i) => ({ merchantId, shopId: shopA, platform: "shopee" as const, kind: "return" as const, externalId: `rt-${i}`, externalOrderId: `T2-${i}`, platformStatus: "REQUESTED", amount: "100.00", currency: "MYR" })));

  return {
    merchant,
    admin,
    lead,
    agent,
    shopA,
    shopB,
    P1,
    P2,
    catA: { id: c1.id, name: c1.name },
    catB: { id: c2.id, name: c2.name },
    needId: need.id,
    competitorId: rival.id,
    week,
    cleanup: async () => {
      await db().delete(schema.merchant).where(inArray(schema.merchant.id, [merchantId]));
      await db().delete(schema.user).where(inArray(schema.user.id, userIds));
    },
  };
}
