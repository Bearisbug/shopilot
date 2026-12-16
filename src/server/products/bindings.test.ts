// 需要数据库：DATABASE_URL 未设置时跳过（set -a && . ./.env && set +a && pnpm exec vitest run src/server/products/bindings）。
// 店铺卖家 SKU 关联（API-KB-046、API-KB-047）：查询把目录、近 270 天订单和留着的人工关联按店铺、卖家 SKU 合并；
// 保存整批生效或整批拒绝；认产品时人工关联压过物料编码，同步目录、重新导入、删除产品之后仍是这个顺序。
// 只调契约里的公开函数；每个用例自建商户，结束时一并删除。
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { and, asc, count, eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { productPatch, skuBindingBody, skuBindingQuery, type SkuBindingBody, type SkuBindingItem, type SkuBindingList } from "@/contracts/products";
import { can, permissionsFor, type Role } from "@/lib/permissions";

const { enqueue } = vi.hoisted(() => ({ enqueue: vi.fn(async () => null) }));
vi.mock("@/server/jobs/boss", () => ({ enqueue }));

describe("卖家 SKU 关联：契约与接口权限", () => {
  it("查询默认看未关联的、从头取 50 条，每页最多 100 条；保存一批 1 至 100 组，产品为空表示解除", () => {
    expect(skuBindingQuery.parse({})).toMatchObject({ state: "unmapped", offset: 0, limit: 50 });
    // 路由给的查询参数都是字符串
    expect(skuBindingQuery.parse({ q: "x2", shopId: randomUUID(), state: "manual", offset: "20", limit: "100" })).toMatchObject({ state: "manual", offset: 20, limit: 100 });
    expect([{ limit: "101" }, { state: "bogus" }].map((q) => skuBindingQuery.safeParse(q).success)).toEqual([false, false]);
    const batch = (n: number) => ({ items: Array.from({ length: n }, (_, i) => ({ shopId: randomUUID(), sku: `SKU-${i}`, productId: i ? randomUUID() : null, expectedManualProductId: i ? null : randomUUID() })) });
    expect([0, 1, 100, 101].map((n) => skuBindingBody.safeParse(batch(n)).success)).toEqual([false, true, true, false]);
  });

  it("查询和保存两个接口都要求 products.manage（只有管理员有），并按契约校验参数", async () => {
    expect((["admin", "lead", "agent"] as Role[]).map((r) => can(r, false, "products.manage"))).toEqual([true, false, false]);
    const src = await readFile(path.resolve(import.meta.dirname, "../../app/api/v1/products/sku-bindings/route.ts"), "utf8");
    expect([...src.matchAll(/export const (GET|POST|PUT|PATCH|DELETE) = route\(/g)].map((m) => m[1]).sort()).toEqual(["GET", "PUT"]);
    expect(src.match(/perm: "products\.manage"/g) ?? []).toHaveLength(2);
    expect(src).not.toMatch(/auth: "(public|session)"/);
    expect(src).toMatch(/query:\s*skuBindingQuery\b/);
    expect(src).toMatch(/body:\s*skuBindingBody\b/);
  });
});

describe.skipIf(!process.env.DATABASE_URL)("卖家 SKU 关联（需要数据库）", { timeout: 60_000 }, async () => {
  const { db, pool, schema } = await import("@/server/db/client");
  const { encrypt } = await import("@/server/core/crypto");
  const { provisionMerchant } = await import("@/server/merchants/provision");
  const { Problem } = await import("@/server/http/problem");
  const dict = await import("./dictionary");
  const { listSkuBindings, saveSkuBindings } = await import("./bindings");
  type MemberContext = import("@/server/auth/context").MemberContext;
  type Shop = typeof schema.shop.$inferSelect;

  const link = schema.productSkuBinding;
  const userIds: string[] = [];
  const merchantIds: string[] = [];
  const caps = { chat: true, orders: true, piiMasked: false, productScope: true, cards: [], coupons: false, endSession: false, maxTextLength: 500 };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const key = (i: { shopId: string; sku: string }) => `${i.shopId}|${i.sku}`;
  const k = (shop: Shop, sku: string) => key({ shopId: shop.id, sku });

  /** 一个隔离商户：管理员上下文、按名字建的店（第一家 MY，其余 TH）、导入的产品（物料编码 → id） */
  async function world(shopNames: string[] = [], csv = "") {
    const userId = `test-${randomUUID()}`;
    const name = "SKU 管理员";
    await db().insert(schema.user).values({ id: userId, name, email: `${userId}@test.invalid` });
    userIds.push(userId);
    const { merchant, membership } = await db().transaction((tx) => provisionMerchant(tx, { name: "SKU 关联", timezone: "Asia/Kuala_Lumpur", ownerUserId: userId }));
    merchantIds.push(merchant.id);
    const ctx: MemberContext = {
      requestId: "req_test",
      ip: "127.0.0.1",
      userAgent: null,
      user: { id: userId, name, email: `${userId}@test.invalid`, twoFactorEnabled: false },
      session: { id: "s", createdAt: new Date() },
      merchant,
      membership: { id: membership.id, role: "admin", status: "active" },
      isOwner: true,
      shopIds: null,
      twoFactorRequired: false,
      actor: { kind: "member", merchantId: merchant.id, membershipId: membership.id, userId, name, requestId: "req_test" },
      can: (p) => can("admin", true, p),
      permissions: permissionsFor("admin", true),
    };
    const [app] = await db()
      .insert(schema.platformApp)
      .values({ merchantId: merchant.id, platform: "tiktok", appKey: `app-${randomUUID()}`, secretEnc: encrypt("secret"), region: "sg", status: "verified" })
      .returning();
    const shops: Shop[] = [];
    for (const [i, shopName] of shopNames.entries()) {
      const [s] = await db()
        .insert(schema.shop)
        .values({ merchantId: merchant.id, platformAppId: app.id, platform: "tiktok", externalShopId: `s-${randomUUID()}`, shopCipher: "c", name: shopName, market: i ? "TH" : "MY", accessTokenEnc: encrypt("t"), refreshTokenEnc: encrypt("r"), accessExpiresAt: new Date(Date.now() + 86_400_000), capabilities: caps })
        .returning();
      shops.push(s);
    }
    if (csv) await dict.importProducts(ctx, csv);
    const products = Object.fromEntries((await dict.listProducts(ctx, {})).items.map((p) => [p.code, p.id]));
    return { ctx, merchantId: merchant.id, shops, products };
  }

  /** 往店铺目录里加商品（不删已有的），一行一个平台商品：[平台商品号, 卖家 SKU 原文, 商品标题] */
  async function listings(shop: Shop, rows: Array<[ext: string, sku: string, title?: string]>) {
    await dict.writeListings(shop, rows.map(([productId, sku]) => ({ productId, skus: [sku] })), true);
    const titled = rows.flatMap(([externalProductId, , name]) => (name ? [{ merchantId: shop.merchantId, shopId: shop.id, externalProductId, status: "ok" as const, name }] : []));
    if (titled.length) await db().insert(schema.productInfo).values(titled);
  }

  /** 一笔已完成的订单，一行商品、数量 1；secrets 是订单号、买家号、买家名，接口里一个都不该出现 */
  async function order(shop: Shop, sellerSku: string, o: { name?: string; daysAgo?: number } = {}) {
    const [externalOrderId, buyer, buyerName] = ["ORD", "BUYER", "NAME"].map((p) => `${p}-${randomUUID()}`);
    await db()
      .insert(schema.order)
      .values({
        merchantId: shop.merchantId,
        shopId: shop.id,
        platform: shop.platform,
        externalOrderId,
        buyerExternalId: buyer,
        buyerName,
        platformStatus: "COMPLETED",
        statusGroup: "completed",
        totalAmount: "10.00",
        currency: "MYR",
        items: [{ name: o.name ?? "订单商品", sellerSku, qty: 1, unitPrice: "10.00" }],
        platformCreatedAt: new Date(Date.now() - (o.daysAgo ?? 1) * 86_400_000),
      });
    return { buyer, secrets: [externalOrderId, buyer, buyerName] };
  }

  /** 和路由一样先过 zod（查询参数都是字符串）；不写时看全部状态、一页 100 条 */
  const list = (ctx: MemberContext, q: Record<string, string> = {}) => listSkuBindings(ctx, skuBindingQuery.parse({ state: "all", limit: "100", ...q }));
  const save = async (ctx: MemberContext, items: SkuBindingBody["items"]) => saveSkuBindings(ctx, skuBindingBody.parse({ items }));
  /** 保存时的一项选择：产品为空是解除；expected 是上次读到的人工关联 */
  const choice = (shop: Shop, sku: string, productId: string | null, expectedManualProductId: string | null = null) => ({ shopId: shop.id, sku, productId, expectedManualProductId });
  const at = (r: SkuBindingList, shop: Shop, sku: string) => r.items.find((i) => i.shopId === shop.id && i.sku === sku);
  /** 按商品卡（平台商品号）或订单（买家号）认产品 */
  const identify = (shop: Shop, by: { card?: string; buyer?: string }) =>
    dict.identifyProductsWithBasis({ merchantId: shop.merchantId, shopId: shop.id, buyerExternalId: by.buyer ?? "nobody", productCardIds: by.card ? [by.card] : [], buyerTexts: [] });
  const bound = (merchantId: string) => db().select().from(link).where(eq(link.merchantId, merchantId)).orderBy(asc(link.shopId), asc(link.sku));
  const audits = async (merchantId: string) => (await db().select({ n: count() }).from(schema.auditLog).where(eq(schema.auditLog.merchantId, merchantId)))[0].n;

  /** 路由把 Problem 和 zod 校验失败都转成响应：这里取同一个响应码，和会给到前端的文字 */
  async function rejected(p: Promise<unknown>): Promise<{ status: number; text: string }> {
    try {
      await p;
    } catch (e) {
      if (e instanceof Problem) return { status: e.status, text: JSON.stringify([e.title, e.detail, e.extra]) };
      if (e instanceof ZodError) return { status: 422, text: JSON.stringify(e.issues) };
      throw e;
    }
    throw new Error("没有被拒绝");
  }

  /** 每个状态筛出来的正好是「全部」里符合该状态的那些（未关联含有建议的）；有人工关联的以它为准，已关联的不给建议 */
  async function expectStates(ctx: MemberContext) {
    const all = await list(ctx);
    const rule: Record<string, (i: SkuBindingItem) => boolean> = {
      unmapped: (i) => i.productId === null,
      suggested: (i) => i.productId === null && i.suggestion !== null,
      manual: (i) => i.manualProductId !== null,
      automatic: (i) => i.productId !== null && i.manualProductId === null,
    };
    for (const [state, keep] of Object.entries(rule)) {
      const r = await list(ctx, { state });
      expect(r.items.map(key).sort(), state).toEqual(all.items.filter(keep).map(key).sort());
      expect(r.total, state).toBe(r.items.length);
    }
    expect(all.items.filter((i) => (i.manualProductId && i.productId !== i.manualProductId) || (i.productId && i.suggestion))).toEqual([]);
    return all;
  }

  afterAll(async () => {
    if (merchantIds.length) await db().delete(schema.merchant).where(inArray(schema.merchant.id, merchantIds));
    if (userIds.length) await db().delete(schema.user).where(inArray(schema.user.id, userIds));
    await pool().end();
  });

  it("查询：目录和近 270 天订单按店铺、卖家 SKU 合并，只在订单里出现的也列出；能按店铺、关键词、状态筛选和翻页；不带买家和订单号", async () => {
    const w = await world(["店甲", "店乙"], "HOUSE-A,Zephyr 云台相机\nTRIPOD-9,Falcon 三脚架");
    const [s1, s2] = w.shops;
    const tripod = w.products["TRIPOD-9"];
    await listings(s1, [
      ["x-1", "duo-1", "双店共用款 黑"],
      ["x-2", "DUO-1", "双店共用款 白"],
      ["x-3", " tripod-9 ", "自动对应款"],
    ]);
    await listings(s2, [["x-1", "DUO-1"]]);
    const { secrets } = await order(s1, " duo-1 ");
    await order(s1, "DUO-1");
    await order(s2, "duo-1");
    await order(s2, "Tripod-9");
    await order(s1, "ord-only", { name: "只在订单里的商品", daysAgo: 200 });
    // 超过 270 天的订单不算数，只有这种订单的 SKU 不列出
    await order(s1, "ord-only", { daysAgo: 300 });
    await order(s1, "old-only", { daysAgo: 300 });

    const all = await expectStates(w.ctx);
    expect([all.total, all.items.length]).toEqual([5, 5]);
    expect(at(all, s1, "DUO-1")).toMatchObject({ listingCount: 2, orderCount: 2, productId: null, manualProductId: null });
    expect(at(all, s2, "DUO-1")).toMatchObject({ listingCount: 1, orderCount: 1, productId: null, manualProductId: null });
    expect(at(all, s1, "ORD-ONLY")).toMatchObject({ listingCount: 0, orderCount: 1, productId: null, examples: expect.arrayContaining(["只在订单里的商品"]) });
    expect(at(all, s1, "TRIPOD-9")).toMatchObject({ listingCount: 1, orderCount: 0, productId: tripod, manualProductId: null, suggestion: null, examples: expect.arrayContaining(["自动对应款"]) });
    expect(at(all, s2, "TRIPOD-9")).toMatchObject({ listingCount: 0, orderCount: 1, productId: tripod, manualProductId: null });
    expect(at(all, s1, "OLD-ONLY")).toBeUndefined();
    expect(all.shops).toHaveLength(2);
    expect(all.shops).toEqual(expect.arrayContaining(w.shops.map((s) => expect.objectContaining({ id: s.id, name: s.name, platform: "tiktok", market: s.market }))));
    for (const secret of secrets) expect(JSON.stringify(all)).not.toContain(secret);

    // 不带参数：默认只看还没关联的
    expect((await listSkuBindings(w.ctx, skuBindingQuery.parse({}))).items.map(key).sort()).toEqual([k(s1, "DUO-1"), k(s1, "ORD-ONLY"), k(s2, "DUO-1")].sort());
    expect((await list(w.ctx, { shopId: s2.id })).items.map(key).sort()).toEqual([k(s2, "DUO-1"), k(s2, "TRIPOD-9")].sort());
    expect(await list(w.ctx, { q: "ORD-ON" })).toMatchObject({ items: [{ shopId: s1.id, sku: "ORD-ONLY" }], total: 1 });
    const pages = await Promise.all([0, 2, 4].map((offset) => list(w.ctx, { limit: "2", offset: String(offset) })));
    expect(pages.map((p) => [p.items.length, p.total])).toEqual([[2, 5], [2, 5], [1, 5]]);
    expect(pages.flatMap((p) => p.items.map(key))).toEqual(all.items.map(key));
  });

  it("建议：商品标题只指向一个产品的名称、别名或物料编码时给建议并标出线索，指向两个产品或没有线索时留空；只看不确认什么都不改", async () => {
    const w = await world(["店甲"], "HOUSE-A,Zephyr 云台相机,微风一号\nHOUSE-B,Quartz 直播补光灯,石英灯王\nKX900,Falcon 三脚架");
    const [s1] = w.shops;
    const { "HOUSE-A": A, "HOUSE-B": B, KX900: C } = w.products;
    await listings(s1, [
      ["g-1", "MY-NAME", "Zephyr 云台相机"],
      ["g-2", "MY-ALIAS", "石英灯王"],
      // 标题就是物料编码，卖家 SKU 是编码后面多了分隔符
      ["g-3", "KX900--", "KX900"],
      ["g-4", "MY-MULTI", "Zephyr 云台相机 配 Quartz 直播补光灯"],
      ["g-5", "MY-NONE", "完全无关的标题"],
    ]);
    await order(s1, "my-order", { name: "Quartz 直播补光灯" });

    const all = await expectStates(w.ctx);
    expect(Object.fromEntries(all.items.map((i) => [i.sku, i.suggestion]))).toMatchObject({
      "MY-NAME": { productId: A, via: "name" },
      "MY-ALIAS": { productId: B, via: "alias" },
      "KX900--": { productId: C, via: "code" },
      "MY-ORDER": { productId: B, via: "name" },
      "MY-MULTI": null,
      "MY-NONE": null,
    });
    expect(all.items.map((i) => i.productId ?? i.manualProductId)).toEqual(Array(6).fill(null));
    expect(await bound(w.merchantId)).toEqual([]);
    expect((await dict.unmappedListings(w.ctx)).total).toBe(5);
    expect((await dict.listProducts(w.ctx, {})).items.map((p) => p.listingCount)).toEqual([0, 0, 0]);

    // 管理员确认其中一条后才生效；已关联的不再给建议
    expect(await save(w.ctx, [choice(s1, "MY-NAME", A)])).toEqual({ changed: 1 });
    expect(at(await list(w.ctx), s1, "MY-NAME")).toMatchObject({ productId: A, manualProductId: A, suggestion: null });
  });

  it("建议不乱给：名称、别名或物料编码只是标题里更长单词的开头，标题只有它的开头或只有名称的第一个词，或者标题同时指向两个产品，都留空给管理员选", async () => {
    const w = await world(["店甲"], "KX900,Falcon\nHOUSE-A,云台相机,Zephyr;微风一号;旗舰款\nHOUSE-B,Quartz 直播补光灯,石英灯王;旗舰款");
    const [s1] = w.shops;
    await listings(s1, [
      // 对照：标题就是产品名称
      ["p-0", "OK-NAME", "Falcon"],
      // 名称、别名、物料编码只是标题里一个更长单词的开头
      ["p-1", "PRE-NAME", "Falconry 驯鹰手套"],
      ["p-2", "PRE-ALIAS", "Zephyrus 游戏本支架"],
      ["p-3", "KX9000", "KX9000 加长支架"],
      // 标题只有别名的前几个字母，或只有名称的第一个词
      ["p-4", "PRE-SHORT", "Zeph 手机壳"],
      ["p-5", "PRE-WORD", "Quartz 手表"],
      // 指向两个产品：名称加别名、两个别名、两个产品共用的别名
      ["p-6", "MULTI-MIX", "Falcon 送 Zephyr"],
      ["p-7", "MULTI-CN", "Falcon 送 石英灯王"],
      ["p-8", "MULTI-ALIAS", "石英灯王 配 微风一号"],
      ["p-9", "MULTI-SAME", "旗舰款"],
    ]);
    await order(s1, "ord-pre", { name: "Falconry 驯鹰手套" });

    const all = await expectStates(w.ctx);
    expect(Object.fromEntries(all.items.map((i) => [i.sku, i.suggestion]))).toMatchObject({
      "OK-NAME": { productId: w.products.KX900, via: "name" },
      "PRE-NAME": null,
      "PRE-ALIAS": null,
      KX9000: null,
      "PRE-SHORT": null,
      "PRE-WORD": null,
      "MULTI-MIX": null,
      "MULTI-CN": null,
      "MULTI-ALIAS": null,
      "MULTI-SAME": null,
      "ORD-PRE": null,
    });
    expect(all.items.map((i) => i.productId ?? i.manualProductId)).toEqual(Array(11).fill(null));
    expect(await bound(w.merchantId)).toEqual([]);
  });

  it("批量确认：只改勾选的两项，另一家店的同一个 SKU 不受影响、可以另选产品；不新增产品，商品卡和订单随之认到所选产品；改选后换成新产品", async () => {
    const w = await world(["店甲", "店乙"], "HOUSE-A,Zephyr 云台相机\nHOUSE-B,Quartz 直播补光灯");
    const [s1, s2] = w.shops;
    const { "HOUSE-A": A, "HOUSE-B": B } = w.products;
    await listings(s1, [["x-1", "duo-1"], ["x-2", "DUO-1"]]);
    await listings(s2, [["x-1", "DUO-1"]]);
    const [b1, bo, b2] = [await order(s1, " duo-1 "), await order(s1, "ord-only"), await order(s2, "duo-1")].map((o) => o.buyer);
    const logged = await audits(w.merchantId);

    expect(await save(w.ctx, [choice(s1, "DUO-1", A), choice(s1, "ORD-ONLY", A)])).toEqual({ changed: 2 });
    const all = await expectStates(w.ctx);
    expect(at(all, s1, "DUO-1")).toMatchObject({ productId: A, manualProductId: A });
    expect(at(all, s1, "ORD-ONLY")).toMatchObject({ productId: A, manualProductId: A });
    expect(at(all, s2, "DUO-1")).toMatchObject({ productId: null, manualProductId: null });
    expect(await audits(w.merchantId)).toBeGreaterThan(logged);
    expect(await dict.listProducts(w.ctx, {})).toMatchObject({ total: 2, items: [{ id: A, listingCount: 2 }, { id: B, listingCount: 0 }] });
    expect(await dict.unmappedListings(w.ctx)).toMatchObject({ total: 1, shops: [{ shop: { id: s2.id } }] });
    expect(await identify(s1, { card: "x-1" })).toMatchObject({ ids: [A], basis: "card" });
    expect(await identify(s1, { buyer: b1 })).toMatchObject({ ids: [A], basis: "order" });
    expect(await identify(s1, { buyer: bo })).toMatchObject({ ids: [A], basis: "order" });
    expect(await identify(s2, { card: "x-1" })).toMatchObject({ ids: [], basis: null });
    expect(await identify(s2, { buyer: b2 })).toMatchObject({ ids: [], basis: null });

    // 店乙给同一个 SKU 选另一个产品，两家店各认各的
    expect(await save(w.ctx, [choice(s2, "DUO-1", B)])).toEqual({ changed: 1 });
    expect(await identify(s2, { card: "x-1" })).toMatchObject({ ids: [B], basis: "card" });
    expect(await identify(s2, { buyer: b2 })).toMatchObject({ ids: [B], basis: "order" });
    expect(await identify(s1, { buyer: b1 })).toMatchObject({ ids: [A], basis: "order" });

    // 改选：带上刚读到的人工关联
    expect(await save(w.ctx, [choice(s1, "DUO-1", B, A)])).toEqual({ changed: 1 });
    expect(at(await list(w.ctx), s1, "DUO-1")).toMatchObject({ productId: B, manualProductId: B });
    expect(await identify(s1, { card: "x-2" })).toMatchObject({ ids: [B], basis: "card" });
    expect((await dict.listProducts(w.ctx, {})).items.map((p) => p.listingCount)).toEqual([0, 3]);
  });

  it("一批里混进别家的店、别家的产品、没见过的编码，或规范化后重复的编码：整批 422，关联、目录和审计都不动，也不带出别家的名字；查询只看得到自己的店", async () => {
    const w = await world(["店甲"], "HOUSE-A,Zephyr 云台相机\nHOUSE-B,Quartz 直播补光灯");
    const other = await world(["别家机密店"], "HOUSE-A,别家机密产品");
    const [s1] = w.shops;
    const { "HOUSE-A": A, "HOUSE-B": B } = w.products;
    await listings(s1, [["x-1", "DUO-1"], ["x-2", "KEEP-1"]]);
    await listings(other.shops[0], [["x-1", "DUO-1"]]);
    await save(w.ctx, [choice(s1, "KEEP-1", A)]);
    const before = { bound: await bound(w.merchantId), audits: await audits(w.merchantId) };

    const ok = choice(s1, "DUO-1", A);
    const bad = [
      choice(other.shops[0], "DUO-1", A), // 别家的店
      choice(s1, "KEEP-1", other.products["HOUSE-A"], A), // 别家的产品
      choice(s1, "NEVER-SEEN", A), // 没见过的编码
      choice(s1, " duo-1 ", B), // 规范化后和第一项是同一个编码
    ];
    for (const item of bad) {
      const r = await rejected(save(w.ctx, [ok, item]));
      expect(r.status, item.sku).toBe(422);
      expect(r.text).not.toContain("别家机密");
    }
    expect(await bound(w.merchantId)).toEqual(before.bound);
    expect(await bound(other.merchantId)).toEqual([]);
    expect(await audits(w.merchantId)).toBe(before.audits);
    expect(await identify(s1, { card: "x-1" })).toMatchObject({ ids: [], basis: null });

    const mine = await list(w.ctx);
    expect(mine.shops.map((s) => s.id)).toEqual([s1.id]);
    expect(mine.items.map((i) => i.shopId)).toEqual([s1.id, s1.id]);
    const foreign = await list(w.ctx, { shopId: other.shops[0].id }).catch((e: unknown) => e);
    if (foreign instanceof Problem) expect([404, 422]).toContain(foreign.status);
    else expect(foreign).toMatchObject({ items: [], total: 0 });
  });

  it("两人读到同一个原值：先保存的生效，原样重试不重复写；用旧值另选或解除的整批 409，同批别的项也不落；刷新后带现值可以改选、解除", async () => {
    const w = await world(["店甲"], "HOUSE-A,Zephyr 云台相机\nHOUSE-B,Quartz 直播补光灯");
    const [s1] = w.shops;
    const { "HOUSE-A": A, "HOUSE-B": B } = w.products;
    await listings(s1, [["x-1", "DUO-1"], ["x-2", "KEEP-1"]]);

    // 提交的编码带空白和小写，按规范化后的编码存
    const first = [choice(s1, " duo-1 ", A)];
    expect(await save(w.ctx, first)).toEqual({ changed: 1 });
    const before = { bound: await bound(w.merchantId), audits: await audits(w.merchantId) };
    expect(before.bound).toMatchObject([{ merchantId: w.merchantId, shopId: s1.id, sku: "DUO-1", productId: A }]);
    expect(await save(w.ctx, first)).toEqual({ changed: 0 });

    for (const stale of [choice(s1, "DUO-1", B), choice(s1, "DUO-1", null, B)]) {
      expect((await rejected(save(w.ctx, [choice(s1, "KEEP-1", B), stale]))).status).toBe(409);
    }
    expect(await bound(w.merchantId)).toEqual(before.bound);
    expect(await audits(w.merchantId)).toBe(before.audits);

    expect(at(await list(w.ctx), s1, "DUO-1")).toMatchObject({ productId: A, manualProductId: A });
    expect(await save(w.ctx, [choice(s1, "DUO-1", B, A)])).toEqual({ changed: 1 });
    expect(await save(w.ctx, [choice(s1, "DUO-1", null, B)])).toEqual({ changed: 1 });
    expect(await save(w.ctx, [choice(s1, "DUO-1", null, B)])).toEqual({ changed: 0 });
    expect(await bound(w.merchantId)).toEqual([]);
  });

  it("同步目录、重新导入清单、重算对应之后人工关联都还在，并且压过物料编码相同的产品；解除后才按物料编码自动对应；目录里消失的 SKU 留着人工记录，解除后不再列出", async () => {
    const w = await world(["店甲"], "HOUSE-A,Zephyr 云台相机");
    const [s1] = w.shops;
    const A = w.products["HOUSE-A"];
    await listings(s1, [["x-1", "DUO-1"], ["x-2", "GONE-1"]]);
    const { buyer } = await order(s1, "duo-1");
    expect(await save(w.ctx, [choice(s1, "DUO-1", A), choice(s1, "GONE-1", A)])).toEqual({ changed: 2 });

    // 完整同步：GONE-1 下架，DUO-1 多了一个平台商品
    await dict.writeListings(s1, [{ productId: "x-1", skus: ["DUO-1"] }, { productId: "x-9", skus: [" duo-1 "] }], false);
    // 重新导入：新增一个物料编码正好等于这个 SKU 的产品，原产品改名
    await dict.importProducts(w.ctx, "DUO-1,编码相同的产品\nHOUSE-A,Zephyr 云台相机二代");
    await dict.recomputeListings(w.merchantId);
    const D = (await dict.listProducts(w.ctx, { q: "编码相同" })).items[0].id;

    let all = await list(w.ctx);
    expect(at(all, s1, "DUO-1")).toMatchObject({ productId: A, manualProductId: A, listingCount: 2, orderCount: 1 });
    expect(at(all, s1, "GONE-1")).toMatchObject({ productId: A, manualProductId: A, listingCount: 0, orderCount: 0 });
    expect(await identify(s1, { card: "x-9" })).toMatchObject({ ids: [A], basis: "card" });
    expect(await identify(s1, { buyer })).toMatchObject({ ids: [A], basis: "order" });

    expect(await save(w.ctx, [choice(s1, "DUO-1", null, A), choice(s1, "GONE-1", null, A)])).toEqual({ changed: 2 });
    all = await list(w.ctx);
    expect(at(all, s1, "DUO-1")).toMatchObject({ productId: D, manualProductId: null });
    expect(at(all, s1, "GONE-1")).toBeUndefined();
    expect(await identify(s1, { card: "x-9" })).toMatchObject({ ids: [D], basis: "card" });
    expect(await identify(s1, { buyer })).toMatchObject({ ids: [D], basis: "order" });
  });

  it("删除人工关联指向的产品：关联跟着移除，SKU 回到按物料编码自动对应，对不上编码的回到未关联；删除店铺时它的关联一并移除", async () => {
    const w = await world(["店甲", "店乙"], "TARGET-1,人工选的产品\nDUO-1,编码对得上的产品");
    const [s1, s2] = w.shops;
    const { "TARGET-1": T, "DUO-1": D } = w.products;
    await listings(s1, [["x-1", "duo-1"], ["x-2", "FREE-1"]]);
    await listings(s2, [["x-1", "FREE-1"]]);
    const { buyer } = await order(s1, "DUO-1");
    expect(await identify(s1, { card: "x-1" })).toMatchObject({ ids: [D], basis: "card" });
    expect(await save(w.ctx, [choice(s1, "DUO-1", T), choice(s1, "FREE-1", T), choice(s2, "FREE-1", D)])).toEqual({ changed: 3 });
    expect(await identify(s1, { card: "x-1" })).toMatchObject({ ids: [T], basis: "card" });
    expect(await identify(s1, { buyer })).toMatchObject({ ids: [T], basis: "order" });

    await dict.deleteProduct(w.ctx, T);
    expect((await bound(w.merchantId)).map(key)).toEqual([k(s2, "FREE-1")]);
    const all = await list(w.ctx);
    expect(at(all, s1, "DUO-1")).toMatchObject({ productId: D, manualProductId: null });
    expect(at(all, s1, "FREE-1")).toMatchObject({ productId: null, manualProductId: null });
    expect(await identify(s1, { card: "x-1" })).toMatchObject({ ids: [D], basis: "card" });
    expect(await identify(s1, { buyer })).toMatchObject({ ids: [D], basis: "order" });

    await db().delete(schema.shop).where(eq(schema.shop.id, s2.id));
    expect(await bound(w.merchantId)).toEqual([]);
  });

  it("同时保存同一项：选了不同产品的只有一个生效，另一个整批 409；选了同一个产品的两个都成功，只写一次", async () => {
    const w = await world(["店甲"], "HOUSE-A,Zephyr 云台相机\nHOUSE-B,Quartz 直播补光灯");
    const [s1] = w.shops;
    const targets = [w.products["HOUSE-A"], w.products["HOUSE-B"]];
    await listings(s1, [["x-1", "RACE-1"], ["x-2", "SAME-1"]]);

    const race = await Promise.allSettled(targets.map((id) => save(w.ctx, [choice(s1, "RACE-1", id)])));
    const won = race.findIndex((r) => r.status === "fulfilled");
    expect(race[won]).toMatchObject({ value: { changed: 1 } });
    expect(race[1 - won]).toMatchObject({ status: "rejected", reason: { status: 409 } });
    expect(await bound(w.merchantId)).toMatchObject([{ sku: "RACE-1", productId: targets[won] }]);

    const same = await Promise.all([0, 1].map(() => save(w.ctx, [choice(s1, "SAME-1", targets[0])])));
    expect(same.map((r) => r.changed).sort()).toEqual([0, 1]);
    expect((await bound(w.merchantId)).map((r) => r.sku)).toEqual(["RACE-1", "SAME-1"]);
  });

  it("保存和同步目录、重新导入、重算对应同时进行：不管谁先谁后，结束时人工关联都在并且生效", async () => {
    const w = await world(["店甲"], "HOUSE-A,Zephyr 云台相机");
    const [s1] = w.shops;
    const A = w.products["HOUSE-A"];
    const rounds = [0, 1, 2];
    const catalog = rounds.map((i) => ({ productId: `y-${i}`, skus: [`SYNC-${i}`] }));
    await dict.writeListings(s1, catalog, false);
    for (const i of rounds) {
      await Promise.all([
        save(w.ctx, [choice(s1, `SYNC-${i}`, A)]),
        dict.writeListings(s1, catalog, false),
        // 导入一个物料编码正好等于这个 SKU 的产品，和人工关联抢同一个商品
        dict.importProducts(w.ctx, `SYNC-${i},编码相同的产品 ${i}`),
        dict.recomputeListings(w.merchantId),
      ]);
      expect(await identify(s1, { card: `y-${i}` }), `第 ${i} 轮`).toMatchObject({ ids: [A], basis: "card" });
    }
    expect((await bound(w.merchantId)).map((r) => [r.sku, r.productId])).toEqual(rounds.map((i) => [`SYNC-${i}`, A]));
  });

  /** 带颜色的一项选择：expectedColor 是上次读到的颜色 */
  const colored = (shop: Shop, sku: string, productId: string | null, expectedManualProductId: string | null, color: string | null, expectedColor: string | null) => ({
    ...choice(shop, sku, productId, expectedManualProductId),
    color,
    expectedColor,
  });
  const colorOf = async (merchantId: string) => Object.fromEntries((await bound(merchantId)).map((r) => [r.sku, [r.productId, r.color]]));
  const savedColors = async (merchantId: string) =>
    (await db().select({ data: schema.auditLog.data }).from(schema.auditLog).where(and(eq(schema.auditLog.merchantId, merchantId), eq(schema.auditLog.action, "sku_bindings_saved")))).flatMap(
      (r) => (r.data?.items as Array<{ sku: string; fromColor: string | null; toColor: string | null }>) ?? [],
    );

  it("系列和类目：产品修改保存、不传的字段不动、传空清除；重新导入和同步目录不覆盖；同一产品关联多条编码时共用", async () => {
    const w = await world(["店甲"], "OB-MEET2,MEET 2");
    const [s1] = w.shops;
    const M = w.products["OB-MEET2"];
    const patch = (body: Record<string, unknown>) => dict.updateProduct(w.ctx, M, productPatch.parse(body));
    expect((await patch({ series: " MEET ", category: "网络摄像头" })).product).toMatchObject({ id: M, name: "MEET 2", series: "MEET", category: "网络摄像头" });
    expect((await patch({ name: "OBSBOT MEET 2" })).product).toMatchObject({ name: "OBSBOT MEET 2", series: "MEET", category: "网络摄像头" });

    await dict.importProducts(w.ctx, "OB-MEET2,MEET 2 新名\nOB-TAIL2,Tail 2");
    await listings(s1, [["m-1", "MEET2-GREY"], ["m-2", "MEET2-BLACK"]]);
    await dict.writeListings(s1, [{ productId: "m-1", skus: ["MEET2-GREY"] }, { productId: "m-2", skus: ["MEET2-BLACK"] }], false);
    await save(w.ctx, [colored(s1, "MEET2-GREY", M, null, "灰色", null), colored(s1, "MEET2-BLACK", M, null, "黑色", null)]);
    const all = await dict.listProducts(w.ctx, {});
    expect(all.total).toBe(2);
    expect(all.items.find((p) => p.id === M)).toMatchObject({ name: "MEET 2 新名", series: "MEET", category: "网络摄像头", listingCount: 2 });
    expect(all.items.find((p) => p.id !== M)).toMatchObject({ series: null, category: null });

    expect((await patch({ series: "", category: null })).product).toMatchObject({ series: null, category: null, name: "MEET 2 新名" });
    expect(await colorOf(w.merchantId)).toEqual({ "MEET2-GREY": [M, "灰色"], "MEET2-BLACK": [M, "黑色"] });
  });

  it("颜色：建议和已保存分开给，只看不落库；确认后各存各的颜色；原样重试不写审计；旧请求不传颜色保留；改选产品不沿用；解除一并移除", async () => {
    const w = await world(["店甲", "店乙"], "OB-MEET2,MEET 2\nOB-TAIL2,Tail 2");
    const [s1, s2] = w.shops;
    const { "OB-MEET2": M, "OB-TAIL2": T } = w.products;
    await listings(s1, [["m-1", "MEET2-GREY", "OBSBOT Meet 2 Grey"], ["m-2", "meet2-black"], ["m-3", "MEET20-GREY"], ["m-4", "MEET2"]]);
    await listings(s2, [["m-1", "MEET2-GREY"]]);

    let all = await expectStates(w.ctx);
    expect(at(all, s1, "MEET2-GREY")).toMatchObject({ productId: null, manualProductId: null, suggestion: { productId: M, via: "name" }, color: null, suggestedColor: "灰色" });
    expect(at(all, s1, "MEET2-BLACK")).toMatchObject({ productId: null, suggestion: { productId: M, via: "name" }, color: null, suggestedColor: "黑色" });
    expect(at(all, s1, "MEET20-GREY")).toMatchObject({ productId: null, suggestion: null, color: null, suggestedColor: "灰色" });
    expect(at(all, s1, "MEET2")).toMatchObject({ suggestion: { productId: M, via: "name" }, suggestedColor: null });
    expect(await bound(w.merchantId)).toEqual([]);
    expect((await dict.listProducts(w.ctx, {})).items.map((p) => p.listingCount)).toEqual([0, 0]);

    expect(await save(w.ctx, [colored(s1, "MEET2-GREY", M, null, "灰色", null), colored(s1, " meet2-black ", M, null, "黑色", null)])).toEqual({ changed: 2 });
    all = await expectStates(w.ctx);
    expect(at(all, s1, "MEET2-GREY")).toMatchObject({ productId: M, manualProductId: M, suggestion: null, color: "灰色", suggestedColor: null });
    expect(at(all, s1, "MEET2-BLACK")).toMatchObject({ productId: M, manualProductId: M, color: "黑色", suggestedColor: null });
    // 另一家店的同一个编码不受影响
    expect(at(all, s2, "MEET2-GREY")).toMatchObject({ productId: null, color: null, suggestedColor: "灰色" });
    const products = await dict.listProducts(w.ctx, {});
    expect(products).toMatchObject({ total: 2, items: [{ id: M, listingCount: 2 }, { id: T, listingCount: 0 }] });
    expect(await savedColors(w.merchantId)).toEqual(
      expect.arrayContaining([expect.objectContaining({ sku: "MEET2-GREY", fromColor: null, toColor: "灰色" }), expect.objectContaining({ sku: "MEET2-BLACK", fromColor: null, toColor: "黑色" })]),
    );

    // 原样重试、旧请求不带颜色：都不改，不写审计
    const logged = await audits(w.merchantId);
    expect(await save(w.ctx, [colored(s1, "MEET2-GREY", M, null, "灰色", null)])).toEqual({ changed: 0 });
    expect(await save(w.ctx, [choice(s1, "MEET2-GREY", M, M), choice(s1, "MEET2-BLACK", M, M)])).toEqual({ changed: 0 });
    expect(await audits(w.merchantId)).toBe(logged);
    expect(await colorOf(w.merchantId)).toEqual({ "MEET2-BLACK": [M, "黑色"], "MEET2-GREY": [M, "灰色"] });

    // 只改颜色、清掉颜色
    expect(await save(w.ctx, [colored(s1, "MEET2-GREY", M, M, "深灰色", "灰色")])).toEqual({ changed: 1 });
    expect(await save(w.ctx, [colored(s1, "MEET2-GREY", M, M, null, "深灰色")])).toEqual({ changed: 1 });
    expect(await save(w.ctx, [colored(s1, "MEET2-GREY", M, M, "灰色", null)])).toEqual({ changed: 1 });

    // 改选产品不带颜色：不沿用旧颜色；解除：颜色随关联删除，又回到只有建议
    expect(await save(w.ctx, [choice(s1, "MEET2-GREY", T, M)])).toEqual({ changed: 1 });
    expect(await save(w.ctx, [choice(s1, "MEET2-BLACK", null, M)])).toEqual({ changed: 1 });
    expect(await colorOf(w.merchantId)).toEqual({ "MEET2-GREY": [T, null] });
    all = await list(w.ctx);
    expect(at(all, s1, "MEET2-GREY")).toMatchObject({ productId: T, color: null, suggestedColor: "灰色" });
    expect(at(all, s1, "MEET2-BLACK")).toMatchObject({ productId: null, manualProductId: null, color: null, suggestedColor: "黑色", suggestion: { productId: M } });

    // 改选产品同时选颜色
    expect(await save(w.ctx, [colored(s1, "MEET2-GREY", M, T, "灰色", null)])).toEqual({ changed: 1 });
    expect(await colorOf(w.merchantId)).toEqual({ "MEET2-GREY": [M, "灰色"] });

    // 解除后不带颜色重新关联：不找回原来的黑色
    expect(await save(w.ctx, [choice(s1, "MEET2-BLACK", M, null)])).toEqual({ changed: 1 });
    expect(at(await list(w.ctx), s1, "MEET2-BLACK")).toMatchObject({ productId: M, manualProductId: M, color: null, suggestedColor: "黑色" });

    // 两家店的同一个编码各存各的颜色：一家改色、冲突、改选、解除，另一家不动
    expect(await save(w.ctx, [colored(s2, "MEET2-GREY", M, null, "银色", null)])).toEqual({ changed: 1 });
    expect(await save(w.ctx, [colored(s1, "MEET2-GREY", M, M, "深灰色", "灰色")])).toEqual({ changed: 1 });
    expect((await rejected(save(w.ctx, [colored(s1, "MEET2-GREY", M, M, "白色", "灰色")]))).status).toBe(409);
    expect(await save(w.ctx, [choice(s1, "MEET2-GREY", T, M)])).toEqual({ changed: 1 });
    expect(await save(w.ctx, [choice(s1, "MEET2-GREY", null, T)])).toEqual({ changed: 1 });
    all = await list(w.ctx);
    expect(at(all, s2, "MEET2-GREY")).toMatchObject({ productId: M, manualProductId: M, color: "银色", suggestedColor: null });
    expect(at(all, s1, "MEET2-GREY")).toMatchObject({ productId: null, manualProductId: null, color: null });
  });

  it("颜色的同步与导入：重新导入、同步目录、重算对应、删除别的产品之后颜色都还在", async () => {
    const w = await world(["店甲"], "OB-MEET2,MEET 2\nOB-TAIL2,Tail 2");
    const [s1] = w.shops;
    const { "OB-MEET2": M, "OB-TAIL2": T } = w.products;
    await listings(s1, [["m-1", "MEET2-GREY"]]);
    await save(w.ctx, [colored(s1, "MEET2-GREY", M, null, "灰色", null)]);

    await dict.writeListings(s1, [{ productId: "m-1", skus: ["MEET2-GREY"] }, { productId: "m-9", skus: ["meet2-grey"] }], false);
    await dict.importProducts(w.ctx, "OB-MEET2,MEET 2 改名\nMEET2-GREY,编码相同的产品");
    await dict.recomputeListings(w.merchantId);
    await dict.deleteProduct(w.ctx, T);
    expect(await colorOf(w.merchantId)).toEqual({ "MEET2-GREY": [M, "灰色"] });
    expect(at(await list(w.ctx), s1, "MEET2-GREY")).toMatchObject({ productId: M, color: "灰色", listingCount: 2 });
  });

  it("颜色校验与并发：读到的颜色过期整批 409、同批别的项也不落；没有产品却设颜色、缺读到的颜色、超长都 422；两人同时改颜色只有一个生效", async () => {
    const w = await world(["店甲"], "OB-MEET2,MEET 2");
    const other = await world(["别家店"], "OB-X,别家产品");
    const [s1] = w.shops;
    const M = w.products["OB-MEET2"];
    await listings(s1, [["c-1", "COL-1"], ["c-2", "COL-2"], ["c-3", "COL-3"]]);
    expect(await save(w.ctx, [colored(s1, "COL-1", M, null, "灰色", null)])).toEqual({ changed: 1 });
    // 管理员甲把灰色改成黑色；乙还拿着灰色
    expect(await save(w.ctx, [colored(s1, "COL-1", M, M, "黑色", "灰色")])).toEqual({ changed: 1 });
    const before = { bound: await bound(w.merchantId), audits: await audits(w.merchantId) };

    for (const stale of [
      colored(s1, "COL-1", M, M, "白色", "灰色"),
      colored(s1, "COL-1", M, M, null, "灰色"),
      colored(s1, "COL-1", null, M, null, "灰色"),
      { ...choice(s1, "COL-1", null, M), expectedColor: "灰色" },
      colored(s1, "COL-1", M, null, "银色", "黑色"),
    ]) {
      expect((await rejected(save(w.ctx, [colored(s1, "COL-2", M, null, "黑色", null), stale]))).status, JSON.stringify(stale)).toBe(409);
    }
    const invalid = [
      { ...choice(s1, "COL-2", null, null), color: "灰色", expectedColor: null },
      { ...choice(s1, "COL-2", M, null), color: "灰色" },
      colored(s1, "COL-2", M, null, "色".repeat(41), null),
      colored(s1, "COL-2", other.products["OB-X"], null, "灰色", null),
      colored(other.shops[0], "COL-2", M, null, "灰色", null),
    ];
    for (const bad of invalid) expect((await rejected(save(w.ctx, [colored(s1, "COL-3", M, null, "黑色", null), bad as SkuBindingBody["items"][number]]))).status, JSON.stringify(bad)).toBe(422);
    expect(await bound(w.merchantId)).toEqual(before.bound);
    expect(await audits(w.merchantId)).toBe(before.audits);

    // 拿着旧颜色、但提交的正是现在的颜色：没有改动，不算冲突
    expect(await save(w.ctx, [colored(s1, "COL-1", M, M, "黑色", "灰色")])).toEqual({ changed: 0 });

    const race = await Promise.allSettled(["红色", "蓝色"].map((c) => save(w.ctx, [colored(s1, "COL-1", M, M, c, "黑色")])));
    const won = race.findIndex((r) => r.status === "fulfilled");
    expect(race[won]).toMatchObject({ value: { changed: 1 } });
    expect(race[1 - won]).toMatchObject({ status: "rejected", reason: { status: 409 } });
    expect((await colorOf(w.merchantId))["COL-1"]).toEqual([M, ["红色", "蓝色"][won]]);
  });

  it("lockProductMerchant：同一商户的事务排队，别的商户不用等", async () => {
    const [a, b] = [await world(), await world()];
    const done: string[] = [];
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    let entered = () => {};
    const locked = new Promise<void>((r) => (entered = r));
    const run = (name: string, merchantId: string, inside?: () => Promise<void>) =>
      db().transaction(async (tx) => {
        await dict.lockProductMerchant(merchantId, tx);
        await inside?.();
        done.push(name);
      });
    const first = run("first", a.merchantId, async () => {
      entered();
      await held;
    });
    await Promise.race([locked, first]);
    const second = run("second", a.merchantId);
    const other = run("other", b.merchantId);
    try {
      await Promise.race([other, sleep(5_000)]);
      await sleep(150);
      expect(done).toEqual(["other"]);
    } finally {
      release();
      await Promise.allSettled([first, second, other]);
    }
    expect(done).toEqual(["other", "first", "second"]);
  });
});
