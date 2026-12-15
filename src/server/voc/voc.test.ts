// 买家之声（FLOW-VOC、REQ-OPS-002）：周切分、突增、认产品、纠错合并、分享白名单、契约与接口权限；
// 需要数据库的部分覆盖员工无权、组长只算负责店铺、认产品、纠错重算、跟踪专题、分享网页脱敏与停止。
// 需要数据库的部分在 DATABASE_URL 未设置时跳过（set -a && . ./.env && set +a && pnpm exec vitest run src/server/voc）；造的商户、账号在 afterAll 删除。
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { addWeeks, format } from "date-fns";
import { and, count, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  VOC_NO_PRODUCT,
  vocCorrectionBody,
  vocQuery,
  vocSegmentQuery,
  vocShareBody,
  vocTopicBody,
  type VocCategoryRow,
  type VocMarketRow,
  type VocOverview,
  type VocProductRow,
  type VocShare,
  type VocShareView,
  type VocStage,
  type VocWeek,
} from "@/contracts/voc";
import { can, permissionsFor, type Role } from "@/lib/permissions";
import type { MessagePayload, OrderItem } from "@/server/db/schema";
import { SHARE_TITLE, completeWeeks, effectiveLabels, listingKey, localDay, normalizeCorrection, perThousand, productsOfItems, spikeOf, thisMonday, toShareView, weekIndex, weeksBetween } from "./calc";

const KL = "Asia/Kuala_Lumpur";
/** 吉隆坡 2026-12-15 周二 11:00 */
const NOW = new Date("2026-12-15T03:00:00Z");

describe("周切分（商户时区，周一开始）", () => {
  it("completeWeeks 取最近 n 个完整周，最早的在前，本周不算；按商户时区判断今天是星期几", () => {
    expect(completeWeeks(KL, 4, NOW)).toEqual([
      { start: "2026-11-16", label: "11-16" },
      { start: "2026-11-23", label: "11-23" },
      { start: "2026-11-30", label: "11-30" },
      { start: "2026-12-07", label: "12-07" },
    ]);
    // UTC 12-13 16:30 在吉隆坡已是周一 00:30：上一周已过完；同一时刻按 UTC 还是周日
    const mondayInKl = new Date("2026-12-13T16:30:00Z");
    expect(completeWeeks(KL, 1, mondayInKl)[0].start).toBe("2026-12-07");
    expect(completeWeeks("UTC", 1, mondayInKl)[0].start).toBe("2026-11-30");
  });

  it("weeksBetween 从起始日所在周起，截止到本周一（本周不算），最多 max 周", () => {
    const until = thisMonday(KL, NOW);
    expect(format(until, "yyyy-MM-dd")).toBe("2026-12-14");
    expect(weeksBetween(KL, "2026-11-18", until, 26).map((w) => w.start)).toEqual(["2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07"]);
    expect(weeksBetween(KL, "2026-11-18", until, 2).map((w) => w.start)).toEqual(["2026-11-30", "2026-12-07"]);
    expect(weeksBetween(KL, "2026-12-14", until, 26)).toEqual([]);
  });

  it("weekIndex 返回某天落在第几周；早于第一周或落在最后一周之后返回 -1", () => {
    const weeks = completeWeeks(KL, 4, NOW);
    const days = ["2026-11-15", "2026-11-16", "2026-11-22", "2026-11-23", "2026-12-13", "2026-12-14"];
    expect(days.map((d) => weekIndex(d, weeks))).toEqual([-1, 0, 0, 1, 3, -1]);
  });
});

describe("突增判定（按最后一周）", () => {
  it("前 4 周不足时不判；本周 ≥10 且 ≥ 前 4 周平均的 2 倍才算；基线 0、本周 10 算，本周 9 不算", () => {
    expect(spikeOf([0, 0, 0, 30])).toBeNull();
    expect(spikeOf([0, 0, 0, 0, 10])).toEqual({ count: 10, base: 0, state: "observe" });
    expect(spikeOf([0, 0, 0, 0, 9])).toBeNull();
    expect(spikeOf([5, 5, 5, 5, 10])).toEqual({ count: 10, base: 5, state: "observe" });
    expect(spikeOf([6, 6, 6, 6, 11])).toBeNull();
  });

  it("连续两周都算标 confirm，只有本周算标 observe", () => {
    expect(spikeOf([2, 2, 2, 2, 12, 20])).toEqual({ count: 20, base: 4.5, state: "confirm" });
    expect(spikeOf([2, 2, 2, 2, 4, 20])).toEqual({ count: 20, base: 2.5, state: "observe" });
  });
});

describe("按订单商品认产品与每千单", () => {
  const idx = {
    byCode: new Map([
      ["SKU-A", "pA"],
      ["SKU-B", "pB"],
    ]),
    byListing: new Map([
      [listingKey("shop1", "L-1"), "pC"],
      [listingKey("shop1", "L-2"), "pA"],
    ]),
  };
  const item = (x: Partial<OrderItem>): OrderItem => ({ name: "商品", qty: 1, unitPrice: "10.00", ...x });

  it("卖家 SKU 对上物料编码优先，其次本店商品目录；去重保序，对不上返回空数组", () => {
    const items = [item({ sellerSku: " SKU-B ", productId: "L-1" }), item({ sellerSku: "UNKNOWN", productId: "L-1" }), item({ sellerSku: "SKU-B" }), item({ productId: "L-2" })];
    expect(productsOfItems(items, "shop1", idx)).toEqual(["pB", "pC", "pA"]);
    // 商品目录按店铺区分：别的店同一个平台商品编号对不上
    expect(productsOfItems([item({ productId: "L-1" })], "shop2", idx)).toEqual([]);
    expect(productsOfItems([item({ sellerSku: "", productId: "L-9" }), item({})], "shop1", idx)).toEqual([]);
  });

  it("每千单：订单不足 20 单为空", () => {
    expect(perThousand(3, 19)).toBeNull();
    expect(perThousand(3, 200)).toBe(15);
  });
});

describe("纠错合并", () => {
  const auto = { categoryId: "cat-ai", productId: "prod-ai" };

  it("normalizeCorrection：和原标签相同的项不记，全部相同返回 null；productId: null 表示改成未识别产品", () => {
    expect(normalizeCorrection(auto, { categoryId: "cat-ai", productId: "prod-ai", notBuyer: false })).toBeNull();
    expect(normalizeCorrection(auto, { notBuyer: false })).toBeNull();
    expect(normalizeCorrection(auto, { categoryId: "cat-new", productId: "prod-ai", notBuyer: false })).toEqual({ categoryId: "cat-new", productSet: false, productId: null, notBuyer: false });
    expect(normalizeCorrection(auto, { productId: null, notBuyer: false })).toEqual({ categoryId: null, productSet: true, productId: null, notBuyer: false });
    expect(normalizeCorrection(auto, { productId: "prod-new", notBuyer: false })).toEqual({ categoryId: null, productSet: true, productId: "prod-new", notBuyer: false });
    expect(normalizeCorrection(auto, { categoryId: "cat-ai", notBuyer: true })).toEqual({ categoryId: null, productSet: false, productId: null, notBuyer: true });
    // 原本就没认出产品，再选「未识别产品」不算改
    expect(normalizeCorrection({ categoryId: "cat-ai", productId: null }, { productId: null, notBuyer: false })).toBeNull();
  });

  it("effectiveLabels：没改的项沿用原标签，notBuyer 让 excluded 为 true", () => {
    expect(effectiveLabels(auto, null)).toEqual({ categoryId: "cat-ai", productId: "prod-ai", excluded: false });
    expect(effectiveLabels(auto, normalizeCorrection(auto, { productId: null, notBuyer: false }))).toEqual({ categoryId: "cat-ai", productId: null, excluded: false });
    expect(effectiveLabels(auto, normalizeCorrection(auto, { categoryId: "cat-new", notBuyer: true }))).toEqual({ categoryId: "cat-new", productId: "prod-ai", excluded: true });
  });
});

describe("分享内容白名单（toShareView）", () => {
  it("只输出白名单字段：编号与多余字段一概不带，名称查不到的类别、产品不出现，产品为空显示「未识别产品」，标题按类型固定", () => {
    const weeks = [{ start: "2026-11-30", label: "11-30", note: "week-secret" }, { start: "2026-12-07", label: "12-07" }] as VocWeek[];
    const categories = [
      { categoryId: "cat-known", weekly: [1, 2], total: 3, prevTotal: 1, conversationIds: ["conv-secret"] },
      { categoryId: "cat-unnamed", weekly: [0, 5], total: 5, prevTotal: null },
      { categoryId: "cat-zero", weekly: [0, 0], total: 0, prevTotal: 2 },
    ] as VocCategoryRow[];
    const products = [
      { productId: "prod-known", weekly: [1, 1], total: 2, prevTotal: null, orders: 400, perThousand: 5, byCategory: { "cat-known": 2 } },
      { productId: null, weekly: [2, 2], total: 4, prevTotal: 1, orders: 0, perThousand: null, byCategory: { "cat-known": 4 } },
      { productId: "prod-unnamed", weekly: [0, 1], total: 1, prevTotal: null, orders: 0, perThousand: null, byCategory: {} },
    ] as VocProductRow[];
    const markets = [
      { market: "MY", label: "马来西亚", weekly: [3, 4], total: 7, prevTotal: 2, presale: 3, presaleOrdered: 1, byCategory: { "cat-known": 3 }, shopName: "shop-secret" },
      { market: "TH", label: "泰国", weekly: [0, 0], total: 0, prevTotal: 1, presale: 0, presaleOrdered: 0, byCategory: {} },
    ] as VocMarketRow[];
    const view = toShareView({
      kind: "summary",
      periodLabel: "2026-11-30 至 2026-12-13（2 周）",
      filterLabel: null,
      generatedAt: NOW,
      weeks,
      total: 9,
      prevTotal: 4,
      categories,
      products,
      markets,
      categoryNames: { "cat-known": "物流查询", "cat-zero": "开票" },
      productNames: { "prod-known": "降噪耳机 X1" },
    });
    expect(view).toStrictEqual({
      title: SHARE_TITLE.summary,
      kind: "summary",
      periodLabel: "2026-11-30 至 2026-12-13（2 周）",
      filterLabel: null,
      generatedAt: "2026-12-15T03:00:00.000Z",
      weeks: [
        { start: "2026-11-30", label: "11-30" },
        { start: "2026-12-07", label: "12-07" },
      ],
      total: 9,
      prevTotal: 4,
      categories: [{ name: "物流查询", weekly: [1, 2], total: 3 }],
      products: [
        { name: "降噪耳机 X1", total: 2, perThousand: 5 },
        { name: "未识别产品", total: 4, perThousand: null },
      ],
      markets: [{ label: "马来西亚", total: 7, presale: 3, presaleOrdered: 1 }],
    });
    const json = JSON.stringify(view);
    for (const s of ["cat-known", "cat-unnamed", "prod-known", "prod-unnamed", "conv-secret", "week-secret", "shop-secret", '"byCategory"', '"orders"']) expect(json, `分享内容不能带 ${s}`).not.toContain(s);
    const topic = toShareView({ kind: "topic", periodLabel: "", filterLabel: "产品：降噪耳机 X1", generatedAt: NOW, weeks: [], total: 0, prevTotal: null, categories: [], products: [], markets: [], categoryNames: {}, productNames: {} });
    expect(topic.title).toBe(SHARE_TITLE.topic);
  });
});

describe("买家之声契约", () => {
  const UUID = randomUUID();

  it("vocQuery：统计时段只能 4、8、12 周（默认 8），市场是两位大写代码，产品是编号或「未识别产品」", () => {
    expect(vocQuery.parse({})).toEqual({ weeks: 8 });
    expect([4, 8, 12, "12"].map((w) => vocQuery.safeParse({ weeks: w }).data?.weeks)).toEqual([4, 8, 12, 12]);
    for (const w of [1, 6, 13, "abc"]) expect(vocQuery.safeParse({ weeks: w }).success, `weeks=${w}`).toBe(false);
    expect(vocQuery.safeParse({ market: "MY" }).success).toBe(true);
    for (const m of ["my", "MYS", "M"]) expect(vocQuery.safeParse({ market: m }).success, `market=${m}`).toBe(false);
    expect(vocQuery.safeParse({ productId: VOC_NO_PRODUCT }).success).toBe(true);
    expect(vocQuery.safeParse({ productId: UUID }).success).toBe(true);
    expect(vocQuery.safeParse({ productId: "abc" }).success).toBe(false);
  });

  it("vocTopicBody：目标是产品、问题类别、市场三选一，不收多余字段；标题 1 到 40 个字，起始周 YYYY-MM-DD", () => {
    const ok = (target: unknown, extra: Record<string, unknown> = {}) => vocTopicBody.safeParse({ title: "耳机左耳无声跟踪", target, fromWeek: "2026-11-30", ...extra }).success;
    const product = { kind: "product", productId: UUID };
    expect(ok(product)).toBe(true);
    expect(ok({ kind: "category", categoryId: UUID })).toBe(true);
    expect(ok({ kind: "market", market: "TH" })).toBe(true);
    expect(ok({ kind: "shop", shopId: UUID })).toBe(false);
    expect(ok({ kind: "product" })).toBe(false);
    expect(ok({ kind: "market", market: "th" })).toBe(false);
    expect(ok(undefined)).toBe(false);
    expect(ok(product, { shopIds: [UUID] })).toBe(false);
    expect(ok(product, { fromWeek: "2026/11/30" })).toBe(false);
    expect(ok(product, { title: "   " })).toBe(false);
    expect(ok(product, { title: "字".repeat(41) })).toBe(false);
    expect(ok(product, { title: "字".repeat(40) })).toBe(true);
  });

  it("vocCorrectionBody：notBuyer 默认 false，productId 可为 null；vocShareBody：汇总默认 8 周，专题必须给专题编号", () => {
    expect(vocCorrectionBody.parse({})).toEqual({ notBuyer: false });
    expect(vocCorrectionBody.parse({ productId: null })).toEqual({ productId: null, notBuyer: false });
    expect(vocCorrectionBody.safeParse({ categoryId: "abc" }).success).toBe(false);
    expect(vocShareBody.parse({ kind: "summary", title: "汇总" })).toEqual({ kind: "summary", title: "汇总", weeks: 8 });
    expect(vocShareBody.safeParse({ kind: "topic", title: "专题" }).success).toBe(false);
  });
});

describe("买家之声接口的权限", () => {
  it("员工没有看板权限；/api/v1/voc 下每个接口都要求登录成员且带 dashboard.view", async () => {
    expect([can("admin", false, "dashboard.view"), can("lead", false, "dashboard.view"), can("agent", false, "dashboard.view")]).toEqual([true, true, false]);
    const dir = path.resolve(import.meta.dirname, "../../app/api/v1/voc");
    const expected: Record<string, string[]> = {
      "route.ts": ["GET"],
      "segments/route.ts": ["GET"],
      "segments/[id]/route.ts": ["GET"],
      "segments/[id]/correction/route.ts": ["DELETE", "PUT"],
      "topics/route.ts": ["GET", "POST"],
      "topics/[id]/route.ts": ["GET"],
      "topics/[id]/stop/route.ts": ["POST"],
      "shares/route.ts": ["GET", "POST"],
      "shares/[id]/revoke/route.ts": ["POST"],
    };
    const files = (await readdir(dir, { recursive: true }))
      .map((f) => f.split(path.sep).join("/"))
      .filter((f) => f.endsWith("route.ts"))
      .sort();
    expect(files).toEqual(Object.keys(expected).sort());
    for (const [file, methods] of Object.entries(expected)) {
      const src = await readFile(path.join(dir, file), "utf8");
      expect([...src.matchAll(/export const (GET|POST|PUT|PATCH|DELETE) = route\(/g)].map((m) => m[1]).sort(), file).toEqual(methods);
      expect(src.match(/auth: "member",\s+perm: "dashboard\.view"/g) ?? [], file).toHaveLength(methods.length);
      expect(src, file).not.toMatch(/auth: "(public|session)"/);
    }
  });
});

describe.skipIf(!process.env.DATABASE_URL)("买家之声（需要数据库）", async () => {
  const { db, pool, schema } = await import("@/server/db/client");
  const { encrypt } = await import("@/server/core/crypto");
  const { provisionMerchant } = await import("@/server/merchants/provision");
  const { categoriesOf } = await import("@/server/issues/categories");
  const { Problem } = await import("@/server/http/problem");
  const { vocScope, vocOverview, vocSegments, vocSegment, saveVocCorrection, clearVocCorrection } = await import("./service");
  const { listVocTopics, createVocTopic, vocTopicReport, stopVocTopic } = await import("./topics");
  const { listVocShares, createVocShare, revokeVocShare, publicVocShare } = await import("./shares");
  type MemberContext = import("@/server/auth/context").MemberContext;
  type Merchant = typeof schema.merchant.$inferSelect;
  type Category = Awaited<ReturnType<typeof categoriesOf>>[number];

  const TZ = KL;
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;
  const Q = vocQuery.parse({});
  /** 故意写进测试数据的敏感内容：分享网页里一个都不能出现 */
  const S = {
    buyer: "敏感买家阿明娜",
    buyerExt: "敏感买家号",
    shopA: "敏感店铺甲 Shopee MY",
    shopB: "敏感店铺乙 TikTok TH",
    orderNo: "ORD-SECRET",
    text: "敏感原文：左耳完全没声音",
    summary: "敏感总结：耳机左耳无声",
    topicTitle: "敏感专题标题：X2 左耳无声",
    shareTitle: "敏感分享标题：上周买家反馈",
  };
  const userIds: string[] = [];
  const merchantIds: string[] = [];
  const convIds: string[] = [];
  const segIds: string[] = [];
  let merchantId = "";
  let admin: MemberContext;
  let lead: MemberContext;
  let agent: MemberContext;
  let shopA = "";
  let shopB = "";
  let P1 = "";
  let P2 = "";
  let catA: Category;
  let catB: Category;
  let catC: Category;
  let otherCategoryId = "";
  let otherProductId = "";
  let topicP2 = "";
  const seg = { card: "", order: "", after: "", none: "", b: "", unextracted: "" };
  /** 最近一个完整周：造的段都落在这一周的周三、周四（商户时区） */
  const lastWeek = completeWeeks(TZ, 1)[0];
  const lastWed = (hours: number) => new Date(localDay(lastWeek.start, TZ).getTime() + 2 * DAY + hours * HOUR);

  const catTotal = (o: VocOverview, id: string) => o.categories.find((c) => c.categoryId === id)?.total ?? 0;
  const prodTotal = (o: VocOverview, id: string | null) => o.products.find((p) => p.productId === id)?.total ?? 0;
  const byCategoryId = (rows: VocCategoryRow[]) => [...rows].sort((x, y) => x.categoryId.localeCompare(y.categoryId));

  function ctxFor(merchant: Merchant, membershipId: string, userId: string, role: Role, shopIds: string[] | null, name: string): MemberContext {
    const isOwner = role === "admin" && merchant.ownerUserId === userId;
    return {
      requestId: "req_test",
      ip: "127.0.0.1",
      userAgent: null,
      user: { id: userId, name, email: `${userId}@test.invalid`, twoFactorEnabled: false },
      session: { id: "s", createdAt: new Date() },
      merchant,
      membership: { id: membershipId, role, status: "active" },
      isOwner,
      shopIds,
      twoFactorRequired: false,
      actor: { kind: "member", merchantId: merchant.id, membershipId, userId, name, requestId: "req_test" },
      can: (p) => can(role, isOwner, p),
      permissions: permissionsFor(role, isOwner),
    };
  }

  async function newUser(name: string) {
    const id = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id, name, email: `${id}@test.invalid` });
    userIds.push(id);
    return id;
  }

  async function addMember(merchant: Merchant, role: Role, name: string, shopIds: string[]) {
    const userId = await newUser(name);
    const [m] = await db().insert(schema.membership).values({ merchantId: merchant.id, userId, role }).returning();
    await db().insert(schema.membershipShop).values(shopIds.map((shopId) => ({ membershipId: m.id, shopId })));
    return ctxFor(merchant, m.id, userId, role, shopIds, name);
  }

  async function problemOf(p: Promise<unknown>): Promise<InstanceType<typeof Problem>> {
    try {
      await p;
    } catch (e) {
      if (e instanceof Problem) return e;
      throw e;
    }
    throw new Error("没有抛出 Problem");
  }

  type Msg = { role: "buyer" | "agent"; minute: number; type?: "text" | "product_card" | "order_card"; payload?: MessagePayload };
  /** 一个会话一段；买家名、买家号、总结、文字消息都带敏感串和 key */
  async function addSegment(key: string, o: { shopId: string; platform: "shopee" | "tiktok"; stage: VocStage; at: Date; categoryId: string | null; messages?: Msg[] }): Promise<string> {
    const [conv] = await db()
      .insert(schema.conversation)
      .values({ merchantId, shopId: o.shopId, platform: o.platform, externalConversationId: `c-${randomUUID()}`, buyerExternalId: `${S.buyerExt}-${key}`, buyerName: `${S.buyer}-${key}`, handlingState: "closed", lastBuyerAt: o.at, lastMessageAt: o.at })
      .returning();
    const extracted = o.categoryId !== null;
    const [s] = await db()
      .insert(schema.segment)
      .values({
        merchantId,
        conversationId: conv.id,
        stage: o.stage,
        startedAt: o.at,
        firstBuyerAt: o.at,
        endedAt: new Date(o.at.getTime() + 30 * MIN),
        endReason: "resolved",
        issueSummary: extracted ? `${S.summary}-${key}` : null,
        issueCategoryId: o.categoryId,
        issueExtractedAt: extracted ? new Date(o.at.getTime() + 40 * MIN) : null,
      })
      .returning();
    await db().update(schema.conversation).set({ currentSegmentId: s.id }).where(eq(schema.conversation.id, conv.id));
    const msgs: Msg[] = o.messages ?? [{ role: "buyer", minute: 0 }];
    await db()
      .insert(schema.message)
      .values(
        msgs.map((m) => ({
          merchantId,
          conversationId: conv.id,
          segmentId: s.id,
          externalMessageId: `m-${randomUUID()}`,
          direction: m.role === "buyer" ? ("in" as const) : ("out" as const),
          senderRole: m.role,
          sendStatus: m.role === "buyer" ? null : ("sent" as const),
          type: m.type ?? ("text" as const),
          text: (m.type ?? "text") === "text" ? `${S.text}-${key}` : null,
          payload: m.payload ?? null,
          sentAt: new Date(o.at.getTime() + m.minute * MIN),
        })),
      );
    convIds.push(conv.id);
    segIds.push(s.id);
    return s.id;
  }

  async function addOrder(o: { shopId: string; platform: "shopee" | "tiktok"; externalOrderId: string; buyerKey: string; sellerSku: string; at: Date }) {
    await db()
      .insert(schema.order)
      .values({
        merchantId,
        shopId: o.shopId,
        platform: o.platform,
        externalOrderId: o.externalOrderId,
        buyerExternalId: `${S.buyerExt}-${o.buyerKey}`,
        buyerName: `${S.buyer}-${o.buyerKey}`,
        platformStatus: "COMPLETED",
        statusGroup: "completed",
        totalAmount: "99.00",
        currency: "MYR",
        items: [{ name: "降噪耳机", sellerSku: o.sellerSku, qty: 1, unitPrice: "99.00" }],
        platformCreatedAt: o.at,
      });
  }

  /** 分享网页的内容里不能有测试数据里的任何敏感串与内部编号 */
  function expectNoLeak(view: VocShareView) {
    const json = JSON.stringify(view);
    const banned: Record<string, string> = {
      买家名: S.buyer,
      买家平台编号: S.buyerExt,
      店铺甲名: S.shopA,
      店铺乙名: S.shopB,
      订单号: S.orderNo,
      消息原文: S.text,
      段的一句话总结: S.summary,
      专题标题: S.topicTitle,
      分享标题: S.shareTitle,
      工作台链接: "/wb/",
      网址: "://",
    };
    for (const [what, s] of Object.entries(banned)) expect(json, `分享内容不能带${what}`).not.toContain(s);
    const ids: Record<string, string[]> = { 会话编号: convIds, 段编号: segIds, 店铺编号: [shopA, shopB], 商户编号: [merchantId], 产品编号: [P1, P2], 类别编号: [catA.id, catB.id] };
    for (const [what, list] of Object.entries(ids)) for (const id of list) expect(json, `分享内容不能带${what} ${id}`).not.toContain(id);
  }

  async function openShare(token: string): Promise<VocShareView> {
    const r = await publicVocShare(token);
    if (r.state !== "ok") throw new Error(`分享网页打不开：${r.state}`);
    return r.view;
  }
  const tokenOf = (s: VocShare) => s.url.slice(s.url.lastIndexOf("/") + 1);

  beforeAll(async () => {
    const ownerId = await newUser("买家之声测试管理员");
    const { merchant, membership } = await db().transaction((tx) => provisionMerchant(tx, { name: "买家之声测试商户", timezone: TZ, ownerUserId: ownerId }));
    merchantId = merchant.id;
    merchantIds.push(merchant.id);
    admin = ctxFor(merchant, membership.id, ownerId, "admin", null, "买家之声测试管理员");

    // 别家商户：它的问题类别、产品不能拿来纠错或建专题
    const otherOwner = await newUser("别家商户管理员");
    const other = await db().transaction((tx) => provisionMerchant(tx, { name: "买家之声别家商户", timezone: TZ, ownerUserId: otherOwner }));
    merchantIds.push(other.merchant.id);
    otherCategoryId = (await categoriesOf(other.merchant.id))[0].id;
    const [op] = await db().insert(schema.product).values({ merchantId: other.merchant.id, code: "OTHER-1", name: "别家产品" }).returning();
    otherProductId = op.id;

    const caps = { chat: true, orders: true, piiMasked: false, productScope: false, cards: [], coupons: false, endSession: false, maxTextLength: 500 };
    const addShop = async (platform: "shopee" | "tiktok", name: string, market: string) => {
      const [app] = await db()
        .insert(schema.platformApp)
        .values({ merchantId, platform, appKey: `app-${randomUUID()}`, secretEnc: encrypt("secret"), apiHost: "http://platform.test", region: "sg", status: "verified" })
        .returning();
      const [shop] = await db()
        .insert(schema.shop)
        .values({ merchantId, platformAppId: app.id, platform, externalShopId: `s-${randomUUID()}`, name, market, accessTokenEnc: encrypt("t"), capabilities: caps })
        .returning();
      return shop.id;
    };
    shopA = await addShop("shopee", S.shopA, "MY");
    shopB = await addShop("tiktok", S.shopB, "TH");
    lead = await addMember(merchant, "lead", "买家之声测试组长", [shopA]);
    agent = await addMember(merchant, "agent", "买家之声测试员工", [shopA]);

    [catA, catB, catC] = await categoriesOf(merchantId);
    const products = await db()
      .insert(schema.product)
      .values([
        { merchantId, code: "SKU-X1", name: "降噪耳机 X1" },
        { merchantId, code: "SKU-X2", name: "降噪耳机 X2" },
      ])
      .returning();
    P1 = products.find((p) => p.code === "SKU-X1")!.id;
    P2 = products.find((p) => p.code === "SKU-X2")!.id;
    await db().insert(schema.productListing).values({ merchantId, shopId: shopA, externalProductId: "L-X1", sku: "SKU-X1", productId: P1 });

    // 店铺 A：商品卡 → X1；订单卡 → X2；售后段没卡，靠 30 天前本店那一单 → X2；没卡没单 → 未识别；另有一段还没提取问题
    seg.card = await addSegment("card", {
      shopId: shopA,
      platform: "shopee",
      stage: "presale",
      at: lastWed(10),
      categoryId: catA.id,
      messages: [
        { role: "buyer", minute: 0 },
        { role: "buyer", minute: 1, type: "product_card", payload: { productId: "L-X1" } },
        { role: "agent", minute: 5 },
      ],
    });
    seg.order = await addSegment("order", {
      shopId: shopA,
      platform: "shopee",
      stage: "insale",
      at: lastWed(11),
      categoryId: catA.id,
      messages: [
        { role: "buyer", minute: 0, type: "order_card", payload: { orderId: `${S.orderNo}-240901` } },
        { role: "buyer", minute: 1 },
      ],
    });
    seg.after = await addSegment("after", { shopId: shopA, platform: "shopee", stage: "aftersale", at: lastWed(12), categoryId: catA.id });
    seg.none = await addSegment("none", { shopId: shopA, platform: "shopee", stage: "presale", at: lastWed(13), categoryId: catB.id });
    seg.unextracted = await addSegment("unextracted", { shopId: shopA, platform: "shopee", stage: "presale", at: lastWed(15), categoryId: null });
    // 店铺 B：组长、员工都不负责
    seg.b = await addSegment("b", { shopId: shopB, platform: "tiktok", stage: "presale", at: lastWed(14), categoryId: catA.id });

    await addOrder({ shopId: shopA, platform: "shopee", externalOrderId: `${S.orderNo}-240901`, buyerKey: "order", sellerSku: "SKU-X2", at: new Date(lastWed(11).getTime() - 3 * DAY) });
    // 售后段的买家：30 天前在本店买过 X2；更近的一单在别的店、更晚的一单在段开始之后，都不能用来认产品
    await addOrder({ shopId: shopA, platform: "shopee", externalOrderId: `${S.orderNo}-LOOKBACK`, buyerKey: "after", sellerSku: "SKU-X2", at: new Date(lastWed(12).getTime() - 30 * DAY) });
    await addOrder({ shopId: shopB, platform: "tiktok", externalOrderId: `${S.orderNo}-SHOPB`, buyerKey: "after", sellerSku: "SKU-X1", at: new Date(lastWed(12).getTime() - 5 * DAY) });
    await addOrder({ shopId: shopA, platform: "shopee", externalOrderId: `${S.orderNo}-LATER`, buyerKey: "after", sellerSku: "SKU-X1", at: new Date(lastWed(12).getTime() + DAY) });
    // 商品卡那段的买家问完第二天在本店下单：售前「下单了」
    await addOrder({ shopId: shopA, platform: "shopee", externalOrderId: `${S.orderNo}-PRESALE`, buyerKey: "card", sellerSku: "SKU-X1", at: new Date(lastWed(10).getTime() + DAY) });
  });

  afterAll(async () => {
    if (merchantIds.length) await db().delete(schema.merchant).where(inArray(schema.merchant.id, merchantIds));
    if (userIds.length) await db().delete(schema.user).where(inArray(schema.user.id, userIds));
    await pool().end();
  });

  it("员工没有买家之声：总览、段列表、原文、纠错、专题、分享都抛 forbidden，纠错没有写进去", async () => {
    expect(await problemOf(Promise.resolve().then(() => vocScope(agent)))).toMatchObject({ status: 403, type: "forbidden", code: "voc_forbidden" });
    const calls: Array<[string, () => Promise<unknown>]> = [
      ["vocOverview", () => vocOverview(agent, Q)],
      ["vocSegments", () => vocSegments(agent, vocSegmentQuery.parse({}))],
      ["vocSegment", () => vocSegment(agent, seg.card)],
      ["saveVocCorrection", () => saveVocCorrection(agent, seg.card, vocCorrectionBody.parse({ notBuyer: true }))],
      ["listVocTopics", () => listVocTopics(agent)],
      ["listVocShares", () => listVocShares(agent)],
    ];
    for (const [name, call] of calls) expect(await problemOf(call()), name).toMatchObject({ status: 403, type: "forbidden" });
    expect((await vocSegment(admin, seg.card)).correction).toBeNull();
    expect(vocScope(lead)).toEqual({ merchantId, tz: TZ, shopIds: [shopA] });
    expect(vocScope(admin)).toEqual({ merchantId, tz: TZ, shopIds: null });
  });

  it("统计范围：管理员看全商户，组长只算负责店铺；只算已提取问题的段，未提取的单独计数；别家店的段组长看不到也改不了", async () => {
    const a = await vocOverview(admin, Q);
    const l = await vocOverview(lead, Q);
    expect(a.weeks.map((w) => w.start)).toEqual(completeWeeks(TZ, 8).map((w) => w.start));
    expect(a.totals).toMatchObject({ segments: 5, unextracted: 1, corrected: 0, excluded: 0, unmatchedProduct: 2 });
    expect(l.totals).toMatchObject({ segments: 4, unextracted: 1, corrected: 0, excluded: 0, unmatchedProduct: 1 });
    expect([catTotal(a, catA.id), catTotal(a, catB.id), catTotal(a, catC.id)]).toEqual([4, 1, 0]);
    expect([catTotal(l, catA.id), catTotal(l, catB.id), catTotal(l, catC.id)]).toEqual([3, 1, 0]);
    expect(l.categories.find((c) => c.categoryId === catA.id)?.weekly).toEqual([0, 0, 0, 0, 0, 0, 0, 3]);
    expect([prodTotal(a, P1), prodTotal(a, P2), prodTotal(a, null)]).toEqual([1, 2, 2]);
    expect([prodTotal(l, P1), prodTotal(l, P2), prodTotal(l, null)]).toEqual([1, 2, 1]);
    // 售前段 2 段，其中商品卡那段的买家问完第二天下了单
    const marketsOf = (o: VocOverview) =>
      o.markets
        .filter((m) => m.total > 0)
        .sort((x, y) => x.market.localeCompare(y.market))
        .map((m) => [m.market, m.total, m.presale, m.presaleOrdered]);
    expect(marketsOf(a)).toEqual([
      ["MY", 4, 2, 1],
      ["TH", 1, 1, 0],
    ]);
    expect(marketsOf(l)).toEqual([["MY", 4, 2, 1]]);

    const mine = await vocSegments(lead, vocSegmentQuery.parse({}));
    expect(mine.total).toBe(4);
    expect(mine.items.map((i) => i.segmentId).sort()).toEqual([seg.card, seg.order, seg.after, seg.none].sort());
    const all = await vocSegments(admin, vocSegmentQuery.parse({}));
    expect(all.total).toBe(5);
    expect(all.items.map((i) => i.segmentId)).toContain(seg.b);

    expect(await problemOf(vocSegment(lead, seg.b))).toMatchObject({ status: 404, type: "not-found" });
    expect(await problemOf(saveVocCorrection(lead, seg.b, vocCorrectionBody.parse({ notBuyer: true })))).toMatchObject({ status: 404, type: "not-found" });
    expect(await vocSegment(admin, seg.b)).toMatchObject({ segmentId: seg.b, shopName: S.shopB, market: "TH", platform: "tiktok", correction: null });
    expect(await problemOf(vocSegment(admin, seg.unextracted))).toMatchObject({ status: 404, type: "not-found" });
  });

  it("按产品、市场筛选：产品按认出的产品，「未识别产品」单独一格，市场按店铺所在市场", async () => {
    const segments = async (q: Record<string, unknown>) => (await vocOverview(admin, vocQuery.parse(q))).totals.segments;
    expect(await segments({ productId: P2 })).toBe(2);
    expect(await segments({ productId: VOC_NO_PRODUCT })).toBe(2);
    expect(await segments({ market: "TH" })).toBe(1);
    expect(await segments({ market: "MY", productId: P1 })).toBe(1);
    const list = await vocSegments(admin, vocSegmentQuery.parse({ productId: P2 }));
    expect(list.items.map((i) => i.segmentId).sort()).toEqual([seg.order, seg.after].sort());
  });

  it("认产品：商品卡 → 本店商品目录；订单卡 → 订单商品的卖家 SKU；售后段没卡取本店段开始前最近一单；都没有为空", async () => {
    const autoProduct = async (id: string) => (await vocSegment(admin, id)).auto.productId;
    expect(await autoProduct(seg.card)).toBe(P1);
    expect(await autoProduct(seg.order)).toBe(P2);
    expect(await autoProduct(seg.after)).toBe(P2);
    expect(await autoProduct(seg.none)).toBeNull();
  });

  it("追溯原文：组长能看负责店铺的段，带店铺、买家、总结，消息按时间先后", async () => {
    const d = await vocSegment(lead, seg.card);
    expect(d).toMatchObject({ segmentId: seg.card, shopName: S.shopA, market: "MY", platform: "shopee", buyerName: `${S.buyer}-card`, stage: "presale", summary: `${S.summary}-card`, categoryId: catA.id, productId: P1, correction: null });
    expect(d.messages.map((m) => [m.role, m.type])).toEqual([
      ["buyer", "text"],
      ["buyer", "product_card"],
      ["agent", "text"],
    ]);
    expect(d.messages[0].text).toBe(`${S.text}-card`);
    const at = d.messages.map((m) => Date.parse(m.at));
    expect(at).toEqual([...at].sort((x, y) => x - y));
  });

  it("纠错：保存后按改后标签重算，原类别那一格仍列出这段；「不是买家的问题」从统计剔除；改回原样或撤销即恢复；写审计；别家的类别、产品 422", async () => {
    const audits = async () => (await db().select({ n: count() }).from(schema.auditLog).where(eq(schema.auditLog.merchantId, merchantId)))[0].n;
    const base = await vocOverview(lead, Q);
    const auditsBefore = await audits();

    const moved = await saveVocCorrection(lead, seg.none, vocCorrectionBody.parse({ categoryId: catC.id }));
    expect(moved).toMatchObject({ segmentId: seg.none, categoryId: catC.id, auto: { categoryId: catB.id, productId: null }, correction: { categoryId: catC.id, productSet: false, notBuyer: false } });
    expect(await audits()).toBeGreaterThan(auditsBefore);
    let o = await vocOverview(lead, Q);
    expect([catTotal(o, catB.id), catTotal(o, catC.id)]).toEqual([catTotal(base, catB.id) - 1, catTotal(base, catC.id) + 1]);
    expect(o.totals).toMatchObject({ segments: 4, corrected: 1, excluded: 0 });
    const underOld = await vocSegments(lead, vocSegmentQuery.parse({ categoryId: catB.id }));
    expect(underOld.items.find((i) => i.segmentId === seg.none)).toMatchObject({ categoryId: catC.id, correction: { categoryId: catC.id } });
    expect((await vocSegments(lead, vocSegmentQuery.parse({ categoryId: catC.id }))).items.map((i) => i.segmentId)).toEqual([seg.none]);

    await saveVocCorrection(lead, seg.order, vocCorrectionBody.parse({ notBuyer: true }));
    o = await vocOverview(lead, Q);
    expect(o.totals).toMatchObject({ segments: 3, corrected: 2, excluded: 1 });
    expect(catTotal(o, catA.id)).toBe(catTotal(base, catA.id) - 1);
    expect(prodTotal(o, P2)).toBe(prodTotal(base, P2) - 1);

    // 提交的和原标签一样等于撤销
    expect(await saveVocCorrection(lead, seg.order, vocCorrectionBody.parse({ categoryId: catA.id, productId: P2 }))).toMatchObject({ categoryId: catA.id, productId: P2, correction: null });
    expect(await clearVocCorrection(lead, seg.none)).toMatchObject({ categoryId: catB.id, correction: null });
    o = await vocOverview(lead, Q);
    expect(o.totals).toEqual(base.totals);
    expect(byCategoryId(o.categories)).toEqual(byCategoryId(base.categories));

    // 改成「未识别产品」
    const baseAdmin = await vocOverview(admin, Q);
    expect(await saveVocCorrection(admin, seg.card, vocCorrectionBody.parse({ productId: null }))).toMatchObject({
      productId: null,
      auto: { productId: P1 },
      correction: { categoryId: null, productSet: true, productId: null, notBuyer: false },
    });
    o = await vocOverview(admin, Q);
    expect(o.totals.unmatchedProduct).toBe(baseAdmin.totals.unmatchedProduct + 1);
    expect(prodTotal(o, P1)).toBe(prodTotal(baseAdmin, P1) - 1);
    await clearVocCorrection(admin, seg.card);

    expect(await problemOf(saveVocCorrection(admin, seg.card, vocCorrectionBody.parse({ categoryId: otherCategoryId })))).toMatchObject({ status: 422, type: "validation" });
    expect(await problemOf(saveVocCorrection(admin, seg.card, vocCorrectionBody.parse({ productId: otherProductId })))).toMatchObject({ status: 422, type: "validation" });
    expect((await vocSegment(admin, seg.card)).correction).toBeNull();
  });

  it("人工纠正到的类别被删除后归入其他，不恢复 AI 原标签", async () => {
    const categories = await import("@/server/issues/categories");
    const extra = await categories.createIssueCategory(admin, "临时纠错类别");
    try {
      await saveVocCorrection(admin, seg.card, vocCorrectionBody.parse({ categoryId: extra.id }));
      await categories.deleteIssueCategory(admin, extra.id);
      const other = await categories.otherCategoryId(merchantId);
      expect(await vocSegment(admin, seg.card)).toMatchObject({ categoryId: other, correction: { categoryId: other } });
    } finally {
      await clearVocCorrection(admin, seg.card);
    }
  });

  it("跟踪专题：按产品建，逐周合计等于该产品的段数；目标不属于本商户、起始周晚于本周或早于 52 周前 422；组长不能停别人的专题，停过再停 409", async () => {
    const fromWeek = completeWeeks(TZ, 4)[0].start;
    const t = await createVocTopic(lead, vocTopicBody.parse({ title: S.topicTitle, target: { kind: "product", productId: P2 }, fromWeek }));
    topicP2 = t.id;
    expect(t).toMatchObject({ title: S.topicTitle, target: { kind: "product", productId: P2 }, fromWeek, stoppedAt: null, canStop: true });
    expect((await listVocTopics(lead)).items.map((x) => x.id)).toContain(t.id);

    const productSegments = prodTotal(await vocOverview(lead, Q), P2);
    expect(productSegments).toBe(2);
    const r = await vocTopicReport(lead, t.id);
    expect(r.weeks.map((w) => w.start)).toEqual(completeWeeks(TZ, 4).map((w) => w.start));
    expect(r.weekly.reduce((s, x) => s + x, 0)).toBe(productSegments);
    expect(r.total).toBe(productSegments);
    expect(await problemOf(vocTopicReport(admin, randomUUID()))).toMatchObject({ status: 404, type: "not-found" });

    const monday = thisMonday(TZ);
    const bad = (target: unknown, week = fromWeek) => createVocTopic(lead, vocTopicBody.parse({ title: "不合规专题", target, fromWeek: week }));
    const invalid = { status: 422, type: "validation" };
    expect(await problemOf(bad({ kind: "product", productId: otherProductId })), "别家产品").toMatchObject(invalid);
    expect(await problemOf(bad({ kind: "category", categoryId: otherCategoryId })), "别家类别").toMatchObject(invalid);
    expect(await problemOf(bad({ kind: "product", productId: P2 }, format(addWeeks(monday, 1), "yyyy-MM-dd"))), "下周起").toMatchObject(invalid);
    expect(await problemOf(bad({ kind: "product", productId: P2 }, format(addWeeks(monday, -53), "yyyy-MM-dd"))), "53 周前起").toMatchObject(invalid);

    const byAdmin = await createVocTopic(admin, vocTopicBody.parse({ title: "物流问题跟踪", target: { kind: "category", categoryId: catA.id }, fromWeek }));
    expect((await listVocTopics(lead)).items.find((x) => x.id === byAdmin.id)?.canStop).toBe(false);
    expect((await listVocTopics(admin)).items.find((x) => x.id === t.id)?.canStop).toBe(true);
    expect(await problemOf(stopVocTopic(lead, byAdmin.id))).toMatchObject({ status: 403, type: "forbidden" });
    const stopped = await stopVocTopic(admin, byAdmin.id);
    expect(stopped.stoppedAt).not.toBeNull();
    expect(stopped.canStop).toBe(false);
    expect(await problemOf(stopVocTopic(admin, byAdmin.id))).toMatchObject({ status: 409, type: "conflict" });
    const own = await createVocTopic(lead, vocTopicBody.parse({ title: "马来西亚跟踪", target: { kind: "market", market: "MY" }, fromWeek }));
    expect((await stopVocTopic(lead, own.id)).stoppedAt).not.toBeNull();
  });

  it("分享：汇总分享时定格、只含脱敏数字与名称；打开成功才计浏览；停止后打不开；乱写的链接找不到；专题分享每次打开重算", async () => {
    const summary = await createVocShare(admin, vocShareBody.parse({ kind: "summary", title: S.shareTitle, weeks: 8 }));
    expect(summary).toMatchObject({ kind: "summary", title: S.shareTitle, topicId: null, revokedAt: null, views: 0 });
    expect(summary.url).toMatch(/\/voc-share\/[^/?#]+$/);
    const summaryToken = tokenOf(summary);

    const v1 = await openShare(summaryToken);
    expect(v1).toMatchObject({ kind: "summary", title: SHARE_TITLE.summary, filterLabel: null, total: 5 });
    expect(v1.weeks.map((w) => w.start)).toEqual(completeWeeks(TZ, 8).map((w) => w.start));
    expect(Object.fromEntries(v1.categories.map((c) => [c.name, c.total]))).toEqual({ [catA.name]: 4, [catB.name]: 1 });
    expect(Object.fromEntries(v1.products.map((p) => [p.name, p.total]))).toEqual({ "降噪耳机 X1": 1, "降噪耳机 X2": 2, 未识别产品: 2 });
    expect(v1.markets.map((m) => m.total).sort((x, y) => x - y)).toEqual([1, 4]);
    expectNoLeak(v1);
    const viewsOf = async (ctx: MemberContext, id: string) => (await listVocShares(ctx)).items.find((s) => s.id === id)?.views;
    expect(await viewsOf(admin, summary.id)).toBe(1);

    const topicShare = await createVocShare(lead, vocShareBody.parse({ kind: "topic", title: S.shareTitle, topicId: topicP2 }));
    const topicToken = tokenOf(topicShare);
    const t1 = await openShare(topicToken);
    expect(t1).toMatchObject({ kind: "topic", title: SHARE_TITLE.topic, total: 2 });
    expectNoLeak(t1);
    // 组长只看自己建的分享，管理员看全商户
    expect((await listVocShares(lead)).items.map((s) => s.id)).toEqual([topicShare.id]);
    expect((await listVocShares(admin)).items.map((s) => s.id)).toEqual(expect.arrayContaining([summary.id, topicShare.id]));

    // 又进来一段 X2 的会话：专题分享重算，汇总分享不变
    await addOrder({ shopId: shopA, platform: "shopee", externalOrderId: `${S.orderNo}-NEW`, buyerKey: "new", sellerSku: "SKU-X2", at: new Date(lastWed(34).getTime() - 2 * DAY) });
    await addSegment("new", {
      shopId: shopA,
      platform: "shopee",
      stage: "insale",
      at: lastWed(34),
      categoryId: catA.id,
      messages: [{ role: "buyer", minute: 0, type: "order_card", payload: { orderId: `${S.orderNo}-NEW` } }],
    });
    const t2 = await openShare(topicToken);
    expect(t2.total).toBe(3);
    expectNoLeak(t2);
    const v2 = await openShare(summaryToken);
    expect(v2.total).toBe(5);
    expect(v2.categories).toEqual(v1.categories);
    expect(await viewsOf(admin, summary.id)).toBe(2);

    expect(await problemOf(revokeVocShare(lead, summary.id))).toMatchObject({ status: 403, type: "forbidden" });
    expect((await revokeVocShare(admin, summary.id)).revokedAt).not.toBeNull();
    expect(await publicVocShare(summaryToken)).toEqual({ state: "revoked" });
    expect(await viewsOf(admin, summary.id)).toBe(2);
    expect(await problemOf(revokeVocShare(admin, summary.id))).toMatchObject({ status: 409, type: "conflict" });
    expect(await publicVocShare(`missing-${randomUUID()}`)).toEqual({ state: "missing" });
    expect((await publicVocShare(topicToken)).state).toBe("ok");
  });

  it("分享人的权限变了：店铺变少后汇总链接打不开、专题只算还负责的店铺；分享人停用后打不开；管理员降成组长后全商户的汇总打不开", async () => {
    const merchant = admin.merchant;
    const both = await addMember(merchant, "lead", "买家之声测试组长二", [shopA, shopB]);
    const fromWeek = completeWeeks(TZ, 4)[0].start;
    const topic = await createVocTopic(both, vocTopicBody.parse({ title: S.topicTitle, target: { kind: "category", categoryId: catA.id }, fromWeek }));
    const summaryToken = tokenOf(await createVocShare(both, vocShareBody.parse({ kind: "summary", title: S.shareTitle, weeks: 8 })));
    const topicToken = tokenOf(await createVocShare(both, vocShareBody.parse({ kind: "topic", title: S.shareTitle, topicId: topic.id })));
    expect((await openShare(summaryToken)).total).toBe((await vocOverview(both, Q)).totals.segments);
    const before = await openShare(topicToken);
    expect(before.total).toBe((await vocTopicReport(both, topic.id)).total);

    // 不再负责店铺乙：汇总快照超出现在的范围，当作已停止；专题只算店铺甲（店铺乙那段 seg.b 是类别 A）
    await db()
      .delete(schema.membershipShop)
      .where(and(eq(schema.membershipShop.membershipId, both.membership.id), eq(schema.membershipShop.shopId, shopB)));
    const onlyA = ctxFor(merchant, both.membership.id, both.user.id, "lead", [shopA], both.user.name);
    expect(await publicVocShare(summaryToken)).toEqual({ state: "revoked" });
    const after = await openShare(topicToken);
    expect(after.total).toBe((await vocTopicReport(onlyA, topic.id)).total);
    expect(after.total).toBe(before.total - 1);
    expectNoLeak(after);

    // 停用：专题分享也打不开
    await db().update(schema.membership).set({ status: "disabled" }).where(eq(schema.membership.id, both.membership.id));
    expect(await publicVocShare(topicToken)).toEqual({ state: "revoked" });

    // 管理员分享的全商户汇总：降成只负责店铺甲的组长后打不开
    const name = "买家之声测试管理员二";
    const userId = await newUser(name);
    const [m] = await db().insert(schema.membership).values({ merchantId, userId, role: "admin" }).returning();
    const admin2 = ctxFor(merchant, m.id, userId, "admin", null, name);
    const adminToken = tokenOf(await createVocShare(admin2, vocShareBody.parse({ kind: "summary", title: S.shareTitle, weeks: 8 })));
    expect((await openShare(adminToken)).total).toBe((await vocOverview(admin, Q)).totals.segments);
    await db().update(schema.membership).set({ role: "lead" }).where(eq(schema.membership.id, m.id));
    await db().insert(schema.membershipShop).values({ membershipId: m.id, shopId: shopA });
    expect(await publicVocShare(adminToken)).toEqual({ state: "revoked" });
  });
});
