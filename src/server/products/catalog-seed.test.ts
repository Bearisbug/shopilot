// 需要数据库：DATABASE_URL 未设置时跳过。
// 产品库：整理清单可重复跑、不动人工关联与确认过的套装、能还原；套装算到其中的主产品；导入规格；套装确认与权限。
import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { productBundleBody, type ProductBundle } from "@/contracts/products";
import { can, permissionsFor, type Role } from "@/lib/permissions";
import { OBSBOT_CATALOG } from "../../../scripts/data/obsbot-catalog";

vi.mock("@/server/jobs/boss", () => ({ enqueue: vi.fn(async () => null) }));

describe("整理好的清单", () => {
  it("编码、套装不重复，套装里的编码都在清单里，每个套装至少一个主产品", () => {
    const codes = OBSBOT_CATALOG.products.flatMap((x) => x.variants.flatMap((v) => [...v.codes, ...(v.hidden ?? [])]));
    expect(new Set(codes).size).toBe(codes.length);
    const skus = OBSBOT_CATALOG.bundles.map((x) => x.sku);
    expect(new Set(skus).size).toBe(skus.length);
    for (const x of OBSBOT_CATALOG.bundles) {
      expect(x.items.every((i) => codes.includes(i.code)), x.sku).toBe(true);
      expect(x.items.some((i) => i.role === "main"), x.sku).toBe(true);
    }
  });
});

describe.skipIf(!process.env.DATABASE_URL)("产品库（需要数据库）", { timeout: 60_000 }, async () => {
  const { db, pool, schema } = await import("@/server/db/client");
  const { encrypt } = await import("@/server/core/crypto");
  const { provisionMerchant } = await import("@/server/merchants/provision");
  const dict = await import("./dictionary");
  const lib = await import("./library");
  const { applyCatalog, planCatalog, planSize, restoreCatalog } = await import("./catalog-seed");
  const { listSkuBindings, saveSkuBindings } = await import("./bindings");
  const { loadSegments, ordersByProduct, shippedDaily, shippedOfProducts, skuIndex } = await import("@/server/voc/service");
  type MemberContext = import("@/server/auth/context").MemberContext;
  const P = schema.product;
  const B = schema.productBundle;
  const userIds: string[] = [];
  const merchantIds: string[] = [];
  const caps = { chat: true, orders: true, piiMasked: false, productScope: true, cards: [], coupons: false, endSession: false, maxTextLength: 500 };

  async function world(csv = "") {
    const userId = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id: userId, name: "管理员", email: `${userId}@test.invalid` });
    userIds.push(userId);
    const { merchant, membership } = await db().transaction((tx) => provisionMerchant(tx, { name: "产品库", timezone: "Asia/Kuala_Lumpur", ownerUserId: userId }));
    merchantIds.push(merchant.id);
    const ctxOf = (role: Role, shopIds: string[] | null = null): MemberContext => ({
      requestId: "req_test", ip: "127.0.0.1", userAgent: null,
      user: { id: userId, name: "管理员", email: `${userId}@test.invalid`, twoFactorEnabled: false },
      session: { id: "s", createdAt: new Date() }, merchant,
      membership: { id: membership.id, role, status: "active" }, isOwner: role === "admin", shopIds, twoFactorRequired: false,
      actor: { kind: "member", merchantId: merchant.id, membershipId: membership.id, userId, name: "管理员", requestId: "req_test" },
      can: (p) => can(role, false, p), permissions: permissionsFor(role, false),
    });
    const [app] = await db().insert(schema.platformApp).values({ merchantId: merchant.id, platform: "tiktok", appKey: `app-${randomUUID()}`, secretEnc: encrypt("secret") }).returning();
    const shops = await db()
      .insert(schema.shop)
      .values(["MY", "TH"].map((market) => ({ merchantId: merchant.id, platform: "tiktok" as const, platformAppId: app.id, externalShopId: `shop-${randomUUID()}`, name: `店 ${market}`, market, currency: "MYR", capabilities: caps })))
      .returning();
    if (csv) await dict.importProducts(ctxOf("admin"), csv);
    const idOf = async (code: string) => (await db().select({ id: P.id }).from(P).where(and(eq(P.merchantId, merchant.id), eq(P.code, code))))[0]?.id;
    const order = async (shop: typeof shops[number], skus: string[], day = 3) => {
      const at = new Date(Date.now() - day * 86_400_000);
      await db().insert(schema.order).values({ merchantId: merchant.id, platform: "tiktok", shopId: shop.id, externalOrderId: `o-${randomUUID()}`, buyerExternalId: `b-${randomUUID()}`, platformStatus: "SHIPPED", statusGroup: "shipped", currency: "MYR", totalAmount: "10.00", items: skus.map((s) => ({ name: "商品", qty: 1, unitPrice: "10.00", sellerSku: s })), platformCreatedAt: at, platformUpdatedAt: at, shippedAt: at });
    };
    const list = (shop: typeof shops[number], skus: string[]) => dict.writeListings(shop, skus.map((sku, i) => ({ productId: `ext-${i}-${sku}`, skus: [sku] })), false);
    lib.clearUsage();
    return { merchant, ctx: ctxOf("admin"), ctxOf, shops, idOf, order, list };
  }
  const span = { start: new Date(Date.now() - 20 * 86_400_000), end: new Date(Date.now() + 86_400_000) };
  const sum = (m: ReadonlyMap<string, number>) => [...m.values()].reduce((a, x) => a + x, 0);

  afterAll(async () => {
    for (const id of merchantIds) await db().delete(schema.merchant).where(eq(schema.merchant.id, id));
    for (const id of userIds) await db().delete(schema.user).where(eq(schema.user.id, id));
    await pool().end();
  });

  // 和现网一样：一个颜色一行、短编码也各占一行，遥控器叫错了名字
  const OLD = "P.B.1.00023,OBSBOT Meet-2 Grey\nP.B.1.00024,OBSBOT Meet-2 White\nP.B.1.00040,OBSBOT Tiny 3\nT3Y5M,OBSBOT Tiny 3\nP.B.2.00024,OBSBOT Tail Air\nP.B.2.00037,OBSBOT Vox\nX-OLD,停产的线";

  it("整理清单：预览不写库；写完再跑没有改动；产品编号不变，人工关联和确认过的套装不动；没提到的行保持原样；能还原", async () => {
    const w = await world(OLD);
    const before = await db().select().from(P).where(eq(P.merchantId, w.merchant.id)).orderBy(asc(P.code));
    const white = (await w.idOf("P.B.1.00024"))!;
    const old = (await w.idOf("X-OLD"))!;
    await w.list(w.shops[0], ["T3Y5M", "P.B.1.00024*1;P.B.2.00037*1", "T2RC"]);
    await saveSkuBindings(w.ctx, { items: [{ shopId: w.shops[0].id, sku: "T3Y5M", productId: old, expectedManualProductId: null }] });
    await lib.saveBundle(w.ctx, { sku: "t2rc", name: "人定的", items: [{ productId: white, qty: 2, role: "main" }], expected: null });

    const plan = await planCatalog(w.merchant.id, OBSBOT_CATALOG);
    expect(await db().select().from(P).where(eq(P.merchantId, w.merchant.id)).orderBy(asc(P.code))).toEqual(before);
    expect(plan.changeProducts.find((c) => c.key === "P.B.2.00024")).toMatchObject({ before: { name: "OBSBOT Tail Air", kind: "main" }, after: { name: "Tail 智能遥控器", kind: "accessory" } });
    expect(plan.notes).toEqual(expect.arrayContaining(["清单里没提到，保持原样：X-OLD 停产的线", "有人确认过，不动：套装 T2RC"]));
    // 清单里没有的短编码行不新建，旧编码 P.B.2.00021 补上
    expect(plan.addProducts.map((x) => x.code)).toContain("P.B.2.00021");
    expect(plan.addProducts.map((x) => x.code)).not.toContain("T2Y5M");

    const { restore } = await applyCatalog(w.merchant.id, OBSBOT_CATALOG);
    expect(planSize(await planCatalog(w.merchant.id, OBSBOT_CATALOG))).toBe(0);
    expect(planSize((await applyCatalog(w.merchant.id, OBSBOT_CATALOG)).plan)).toBe(0);
    const grey = (await w.idOf("P.B.1.00023"))!;
    const [row] = await db().select().from(P).where(eq(P.id, white));
    expect(row).toMatchObject({ parentId: grey, attrs: [{ name: "颜色", value: "云朵白" }], name: "OBSBOT Meet 2" });
    const listed = Object.fromEntries((await db().select({ sku: schema.productListing.sku, id: schema.productListing.productId }).from(schema.productListing).where(eq(schema.productListing.merchantId, w.merchant.id))).map((x) => [x.sku, x.id]));
    expect(listed).toEqual({ T3Y5M: old, "P.B.1.00024*1;P.B.2.00037*1": grey, T2RC: grey });
    expect((await db().select().from(B).where(and(eq(B.merchantId, w.merchant.id), eq(B.sku, "T2RC"))))[0]).toMatchObject({ name: "人定的", state: "confirmed" });
    const products = (await dict.listProducts(w.ctx, {})).items;
    expect(products.find((x) => x.id === grey)).toMatchObject({ name: "OBSBOT Meet 2", codes: ["P.B.1.00023", "P.B.1.00024", "P.B.1.00025"] });
    expect(products.find((x) => x.name === "OBSBOT Vox")!.codes).toEqual(["P.B.2.00037"]);
    // 旧链接指着规格行也打开产品本身
    expect((await dict.productDetail(w.ctx, white)).product.id).toBe(grey);

    const r = await restoreCatalog(restore);
    expect(r.kept).toEqual([]);
    const strip = (xs: typeof before) => xs.map((x) => ({ ...x, updatedAt: null }));
    expect(strip(await db().select().from(P).where(eq(P.merchantId, w.merchant.id)).orderBy(asc(P.code)))).toEqual(strip(before));
    expect((await db().select().from(B).where(eq(B.merchantId, w.merchant.id))).map((x) => x.sku)).toEqual(["T2RC"]);
  });

  it("买家之声：套装算到里面的主产品，配件不算；选几款时含任一款就算、一单只算一次；人工关联先于套装", async () => {
    const w = await world(OLD);
    await applyCatalog(w.merchant.id, OBSBOT_CATALOG);
    const [my, th] = w.shops;
    const [meet, tiny3, tiny2l, se, vox, cable] = (await Promise.all(["P.B.1.00023", "P.B.1.00040", "P.B.1.00022", "P.B.1.00027", "P.B.2.00037", "M.E.H.00109"].map(w.idOf))) as string[];
    await w.order(my, ["P.B.1.00024*1;P.B.2.00037*1;M.E.H.00109*1"]);
    await w.order(my, ["T2L+MSB"]);
    await w.order(my, ["P.B.1.00023", "T3Y5M"]);
    await w.order(my, ["P.B.2.00021"]);
    await w.order(my, ["M.E.H.00109"]);
    await w.order(my, ["ZUHE-UNKNOWN"]);
    await w.order(th, ["T3Y5M"]);
    await saveSkuBindings(w.ctx, { items: [{ shopId: th.id, sku: "T3Y5M", productId: vox, expectedManualProductId: null }] });
    const scope = { merchantId: w.merchant.id, tz: w.merchant.timezone, shopIds: null };
    const idx = await skuIndex(w.merchant.id);
    const orders = await ordersByProduct(scope, span, idx);
    expect(Object.fromEntries(orders)).toEqual({ [meet]: 2, [tiny2l]: 1, [se]: 1, [tiny3]: 1, [vox]: 2, [cable]: 1 });
    const shipped = await shippedDaily(scope, span, idx);
    expect(sum(shippedOfProducts(shipped, [meet, tiny3]))).toBe(2);
    expect(sum(shippedOfProducts(shipped, [tiny2l, se]))).toBe(1);
    expect(sum(shippedOfProducts(shipped, [meet, tiny3, tiny2l, se, vox, cable]))).toBe(6);
    expect(sum(shipped.all)).toBe(7);
    expect((await loadSegments(scope, span)).segs).toEqual([]);

    // 卖家 SKU 关联：能拆的套装算自动对应，不再列进没对应的
    const open = await listSkuBindings(w.ctx, { state: "unmapped", offset: 0, limit: 50 });
    expect(open.items.map((x) => x.sku)).toEqual(["ZUHE-UNKNOWN"]);
    const auto = await listSkuBindings(w.ctx, { state: "automatic", offset: 0, limit: 50 });
    expect(auto.items.find((x) => x.sku === "T2L+MSB")!.productId).toBe(tiny2l);
  });

  it("套装页：要处理的在前；确认后全部店铺都按它算，再改要带上次的时间；只有管理员能确认；只算负责的店", async () => {
    const w = await world(OLD);
    await applyCatalog(w.merchant.id, OBSBOT_CATALOG);
    const [my, th] = w.shops;
    await w.list(my, ["P.B.1.00024*1;S.A.1.00010*1", "NEW-KIT", "P.B.1.00023*1;NOPE*1", "T2L+M2A"]);
    await w.list(th, ["NEW-KIT"]);
    await w.order(my, ["NEW-KIT"]);
    lib.clearUsage();
    const page = await lib.productBundles(w.ctx, { filter: "todo", offset: 0 });
    expect(page.items.map((x) => [x.sku, x.state])).toEqual([["NEW-KIT", "unknown"], ["P.B.1.00023*1;NOPE*1", "unknown"], ["T2L+M2A", "pending"]]);
    expect(page.items[0]).toMatchObject({ orders: 1, linkCount: { shopee: 0, tiktok: 2 }, updatedAt: null });
    expect(page.items[1]).toMatchObject({ note: "产品库里没有 NOPE*1", items: [{ name: "OBSBOT Meet 2" }] });
    // 没出现过的短编码套装不列
    expect(page.counts).toEqual({ todo: 3, all: 4 });
    expect((await lib.productBundles(w.ctxOf("lead", [th.id]), { filter: "all", offset: 0 })).items.map((x) => x.sku)).toEqual(["NEW-KIT"]);

    const white = (await w.idOf("P.B.1.00024"))!;
    const body = productBundleBody.parse({ sku: "new-kit", name: "双支装", items: [{ productId: white, qty: 2, role: "main" }], expected: null });
    await expect(lib.saveBundle(w.ctxOf("lead"), body)).rejects.toMatchObject({ type: "forbidden" });
    await expect(lib.saveBundle(w.ctx, { ...body, items: [{ productId: randomUUID(), qty: 1, role: "main" }] })).rejects.toMatchObject({ type: "validation" });
    await lib.saveBundle(w.ctx, body);
    await expect(lib.saveBundle(w.ctx, body)).rejects.toMatchObject({ code: "bundle_stale" });
    const done = (await lib.productBundles(w.ctx, { filter: "all", q: "双支", offset: 0 })).items[0] as ProductBundle;
    expect(done).toMatchObject({ sku: "NEW-KIT", state: "confirmed", items: [{ productId: white, qty: 2, name: "OBSBOT Meet 2", attrs: [{ name: "颜色", value: "云朵白" }] }] });
    await lib.saveBundle(w.ctx, { ...body, name: "两支装", expected: done.updatedAt });
    expect((await db().selectDistinct({ id: schema.productListing.productId }).from(schema.productListing).where(and(eq(schema.productListing.merchantId, w.merchant.id), eq(schema.productListing.sku, "NEW-KIT")))).map((x) => x.id)).toEqual([await w.idOf("P.B.1.00023")]);
    // 装在确认过的套装里的产品删不掉
    await expect(dict.deleteProduct(w.ctx, white)).rejects.toMatchObject({ code: "product_in_use" });
  });

  it("导入带规格的清单：同名的归成一款，几个属性按顺序；不带规格再导不拆开、不改名；系列、类型记在产品上", async () => {
    const sizes = ["S", "M", "L", "XL"];
    const colors = ["黑色", "白色", "雾蓝"];
    const csv = ["编码,名称,别名,规格,系列,类型", ...colors.flatMap((c, i) => sizes.map((s) => `TEE-${i}-${s},基础 T 恤,,颜色:${c};尺码:${s},T 恤,主产品`)), "HANGER,木衣架,,,,配件"].join("\n");
    const w = await world(csv);
    const page = await lib.productLibrary(w.ctx, { kind: "main", offset: 0 });
    expect(page).toMatchObject({ total: 1, hasSeries: true, counts: { main: 1, accessory: 1, bundles: 0, todo: 0 } });
    expect(page.items[0].variants).toHaveLength(12);
    expect(page.items[0].variants[3]).toMatchObject({ attrs: [{ name: "颜色", value: "黑色" }, { name: "尺码", value: "XL" }], codes: ["TEE-0-XL"] });
    expect((await lib.productLibrary(w.ctx, { kind: "main", q: "雾蓝", offset: 0 })).total).toBe(1);
    expect((await lib.productLibrary(w.ctx, { kind: "main", q: "tee-2-xl", offset: 0 })).total).toBe(1);
    const again = await dict.importProducts(w.ctx, "TEE-1-M,基础 T 恤 白 M\nTEE-9-S,基础 T 恤,,颜色:红色;尺码:S");
    expect(again).toMatchObject({ created: 1, updated: 0, errors: [] });
    const products = (await dict.listProducts(w.ctx, {})).items;
    expect(products.map((x) => [x.name, x.codes.length])).toEqual([["木衣架", 1], ["基础 T 恤", 13]]);
    expect((await dict.importProducts(w.ctx, "A,甲,,颜色黑\nB,乙,,,,别的")).errors.map((x) => x.line)).toEqual([1, 2]);
  });

  it("没有系列、编码带 + 或 * 的商户：整串认、不误拆；多件装数量留着，订单只算一单", async () => {
    const w = await world("10023,手机壳\n10024,钢化膜\n10023+10024,壳膜二合一\n2*1M,数据线\nSERUM-30,精华,,容量:30 ml\nSERUM-50,精华,,容量:50 ml");
    const [my] = w.shops;
    await w.order(my, ["10023+10024"]);
    await w.order(my, ["SERUM-50*3"]);
    await w.order(my, ["10024+10023", "SERUM-30"]);
    lib.clearUsage();
    const page = await lib.productLibrary(w.ctx, { kind: "main", offset: 0 });
    expect(page).toMatchObject({ hasSeries: false, counts: { main: 5, accessory: 0, bundles: 2, todo: 0 } });
    const by = Object.fromEntries(page.items.map((x) => [x.name, x.variants.map((v) => [v.orders, v.bundled])]));
    expect(by).toEqual({ 手机壳: [[1, 1]], 钢化膜: [[1, 1]], 壳膜二合一: [[1, 0]], 数据线: [[0, 0]], 精华: [[1, 0], [1, 1]] });
    const bundles = await lib.productBundles(w.ctx, { filter: "all", offset: 0 });
    expect(bundles.items.map((x) => [x.sku, x.name])).toEqual([["10024+10023", "钢化膜 + 手机壳 套装"], ["SERUM-50*3", "精华 × 3"]]);
    const orders = await ordersByProduct({ merchantId: w.merchant.id, tz: w.merchant.timezone, shopIds: null }, span, await skuIndex(w.merchant.id));
    expect(orders.get((await w.idOf("SERUM-30"))!)).toBe(2);
  });
});
