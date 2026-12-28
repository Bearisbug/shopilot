// 知识库只读视图（REQ-OPS-003）：两个只读路由的鉴权、查询参数校验（不需要数据库）；
// 员工按本人可服务站点只看已发布的问答与经验卡且不带管理字段、管理员不限站点、跨商户隔离、按 ID 阶段关键字筛选、游标分页（需要数据库）。
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { zCardContent } from "@/contracts/cards";
import type { QaBody } from "@/contracts/knowledge";
import { libraryQuery, type LibraryQuery } from "@/contracts/knowledge-library";
import { can, permissionsFor, type Role } from "@/lib/permissions";

const { enqueue } = vi.hoisted(() => ({ enqueue: vi.fn<(...args: unknown[]) => Promise<null>>(async () => null) }));
vi.mock("@/server/jobs/boss", () => ({ enqueue }));

const QA_KEYS = ["id", "questions", "answer", "answerVariants", "products", "stage", "markets", "tags", "version"];
const CARD_KEYS = ["id", "title", "products", "stage", "markets", "tags", "conditions", "conditionMode", "steps", "qa", "tips"];
const sorted = (a: string[]) => [...a].sort();
const keysOf = (x: object) => sorted(Object.keys(x));

describe("知识库只读视图：路由与查询参数", () => {
  it("问答、经验卡两个只读路由都只导出 GET，要求登录成员与 wb.handle", async () => {
    const root = path.resolve(import.meta.dirname, "../../app/api/v1/knowledge/library");
    const head = "export const GET = route({";
    for (const f of ["qa/route.ts", "cards/route.ts"]) {
      const src = await readFile(path.join(root, f), "utf8");
      expect(src.match(/^export .*$/gm)?.map((l) => l.slice(0, head.length)), f).toEqual([head]);
      expect(src.match(/auth: "[^"]+"/g), f).toEqual(['auth: "member"']);
      expect(src.match(/perm: "[^"]+"/g), f).toEqual(['perm: "wb.handle"']);
    }
  });

  it("三种角色都有 wb.handle；员工没有 knowledge.manage", () => {
    expect((["admin", "lead", "agent"] as Role[]).map((r) => can(r, false, "wb.handle"))).toEqual([true, true, true]);
    expect(can("agent", false, "knowledge.manage")).toBe(false);
  });

  it("查询参数：id 必须是 UUID，q 最多 200 字，limit 默认 30", () => {
    expect(libraryQuery.parse({})).toEqual({ limit: 30 });
    const id = randomUUID();
    expect(libraryQuery.parse({ id }).id).toBe(id);
    expect(libraryQuery.safeParse({ id: "not-a-uuid" }).success).toBe(false);
    expect(libraryQuery.parse({ q: "问".repeat(200) }).q).toHaveLength(200);
    expect(libraryQuery.safeParse({ q: "问".repeat(201) }).success).toBe(false);
    expect(libraryQuery.parse({ limit: "5" }).limit).toBe(5);
    expect(libraryQuery.parse({ missing: "th" }).missing).toBe("th");
    expect(libraryQuery.safeParse({ missing: "fr" }).success).toBe(false);
  });
});

describe.skipIf(!process.env.DATABASE_URL)("知识库只读视图（需要数据库）", async () => {
  process.env.KNOWLEDGE_MODE = "stub";
  process.env.AI_MODE = "stub";
  const { db, pool, schema } = await import("@/server/db/client");
  const { encrypt } = await import("@/server/core/crypto");
  const { provisionMerchant } = await import("@/server/merchants/provision");
  const { Problem } = await import("@/server/http/problem");
  const qaSvc = await import("./qa");
  const cards = await import("./cards");
  const lib = await import("./library");
  type MemberContext = import("@/server/auth/context").MemberContext;
  type Merchant = typeof schema.merchant.$inferSelect;

  const userIds: string[] = [];
  const merchantIds: string[] = [];

  function ctxFor(merchant: Merchant, membershipId: string, userId: string, role: Role, shopIds: string[] | null): MemberContext {
    const isOwner = role === "admin" && merchant.ownerUserId === userId;
    return {
      requestId: "req_test",
      ip: "127.0.0.1",
      userAgent: null,
      user: { id: userId, name: `测试${role}`, email: `${userId}@test.invalid`, twoFactorEnabled: false },
      session: { id: "s", createdAt: new Date() },
      merchant,
      membership: { id: membershipId, role, status: "active" },
      isOwner,
      shopIds,
      twoFactorRequired: false,
      actor: { kind: "member", merchantId: merchant.id, membershipId, userId, name: `测试${role}`, requestId: "req_test" },
      can: (p) => can(role, isOwner, p),
      permissions: permissionsFor(role, isOwner),
    };
  }

  /** 建商户（所有者是管理员）和一名员工；员工负责哪些店铺按场景传入 */
  async function newMerchant(name: string) {
    const ownerId = `test-${randomUUID()}`;
    const agentId = `test-${randomUUID()}`;
    await db()
      .insert(schema.user)
      .values([
        { id: ownerId, name, email: `${ownerId}@test.invalid` },
        { id: agentId, name: `${name}员工`, email: `${agentId}@test.invalid` },
      ]);
    userIds.push(ownerId, agentId);
    const res = await db().transaction((tx) => provisionMerchant(tx, { name, timezone: "Asia/Kuala_Lumpur", ownerUserId: ownerId }));
    merchantIds.push(res.merchant.id);
    const [m] = await db().insert(schema.membership).values({ merchantId: res.merchant.id, userId: agentId, role: "agent" }).returning();
    return {
      admin: ctxFor(res.merchant, res.membership.id, ownerId, "admin", null),
      agent: (shopIds: string[]) => ctxFor(res.merchant, m.id, agentId, "agent", shopIds),
    };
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

  const EMPTY = { items: [], hasShops: false, markets: [], nextCursor: null };
  let admin: MemberContext;
  let agentOf: (shopIds: string[]) => MemberContext;
  const shops = { MY: "", TH: "", VN: "", US: "" };
  let productId = "";
  const qa = { all: "", my: "", th: "", vn: "", myArchived: "", myPending: "" };
  const card = { my: "", th: "", myArchived: "" };

  beforeAll(async () => {
    const m = await newMerchant("知识库只读测试");
    admin = m.admin;
    agentOf = m.agent;
    const merchantId = admin.merchant.id;

    const [app] = await db()
      .insert(schema.platformApp)
      .values({ merchantId, platform: "tiktok", appKey: `app-${randomUUID()}`, secretEnc: encrypt("secret"), region: "sg", status: "verified" })
      .returning();
    const caps = { chat: true, orders: true, piiMasked: false, productScope: true, cards: [], coupons: false, endSession: false, maxTextLength: 500 };
    const addShop = async (market: string, status: "connected" | "disconnected" = "connected") => {
      const [s] = await db()
        .insert(schema.shop)
        .values({ merchantId, platformAppId: app.id, platform: "tiktok", externalShopId: `s-${randomUUID()}`, shopCipher: "c", name: `TikTok ${market}`, market, status, accessTokenEnc: encrypt("t"), refreshTokenEnc: encrypt("r"), accessExpiresAt: new Date(Date.now() + 86_400_000), capabilities: caps })
        .returning();
      return s.id;
    };
    shops.MY = await addShop("MY");
    // 店铺站点存成小写也按大写认
    shops.TH = await addShop("th");
    shops.VN = await addShop("VN", "disconnected");
    // 不在知识库站点表里的站点：只看适用全部站点的内容
    shops.US = await addShop("US");

    const [p] = await db().insert(schema.product).values({ merchantId, code: "TL2-B", name: "OBSBOT Tail 2" }).returning();
    productId = p.id;

    const qaBody = (over: Partial<QaBody>): QaBody => ({ questions: ["问"], answer: "答", answerVariants: [], productIds: [], stage: "any", markets: ["ALL"], tags: [], ...over });
    const addQa = async (over: Partial<QaBody>) => (await qaSvc.createQa(admin, qaBody(over))).qa.id;
    qa.all = await addQa({ questions: ["保修多久"], answer: "整机保修 12 个月。" });
    qa.my = await addQa({
      questions: ["马来西亚站发什么快递", "MY 站用哪家物流"],
      answer: "马来西亚站用 J&T 发货。",
      answerVariants: [{ lang: "en", text: "We ship with J&T in Malaysia." }],
      productIds: [productId],
      stage: "presale",
      markets: ["MY"],
      tags: ["物流"],
    });
    qa.th = await addQa({ questions: ["泰国站发什么快递"], answer: "泰国站用 Flash Express 发货。", stage: "insale", markets: ["TH"] });
    qa.vn = await addQa({ questions: ["越南站发什么快递"], answer: "越南站用 GHN 发货。", stage: "aftersale", markets: ["VN"] });
    qa.myArchived = await addQa({ questions: ["马来西亚站旧运费"], answer: "旧运费已停用。", markets: ["MY"] });
    await qaSvc.archiveQa(admin, qa.myArchived, 1);
    const [pending] = await db()
      .insert(schema.knowledgeQa)
      .values({ merchantId, questions: ["马来西亚站能货到付款吗"], answer: "可以货到付款。", stage: "presale", markets: ["MY"], status: "pending", source: "import" })
      .returning();
    qa.myPending = pending.id;

    const addCard = async (over: Record<string, unknown>) =>
      (await cards.createCard(admin, zCardContent.parse({ title: "卡", stage: "any", markets: ["ALL"], conditions: ["条件"], conditionMode: "any", steps: [{ text: "步骤" }], ...over }))).card.id;
    card.my = await addCard({
      title: "马来西亚站买家问物流时效",
      productIds: [productId],
      stage: "presale",
      markets: ["MY"],
      tags: ["物流"],
      conditions: ["买家问多久能到货"],
      tips: "先安抚再查单",
      steps: [
        { text: "查订单物流", branches: [{ when: "超过 7 天没到", action: "handoff" }], qaIds: [qa.my, qa.th] },
        // 挂的是已下架的问答：谁都看不到
        { text: "告知预计到达时间", qaIds: [qa.myArchived] },
      ],
    });
    card.th = await addCard({ title: "泰国站买家问物流时效", stage: "insale", markets: ["TH"], conditions: ["买家问泰国站多久到"], steps: [{ text: "查物流", qaIds: [qa.th] }] });
    card.myArchived = await addCard({ title: "马来西亚站旧活动", markets: ["MY"], conditions: ["买家问旧活动"] });
    await cards.archiveCard(admin, card.myArchived, 1);
  });

  afterAll(async () => {
    if (merchantIds.length) await db().delete(schema.merchant).where(inArray(schema.merchant.id, merchantIds));
    if (userIds.length) await db().delete(schema.user).where(inArray(schema.user.id, userIds));
    await pool().end();
  });

  it("员工只看本人可服务站点（负责且没断开的店铺）的已发布问答，不带管理字段", async () => {
    const page = await lib.libraryQa(agentOf([shops.MY, shops.VN]), { limit: 30 });
    expect(page.markets).toEqual(["MY"]);
    expect(page.nextCursor).toBeNull();
    expect(page.items.map((x) => x.id).sort()).toEqual(sorted([qa.all, qa.my]));
    for (const item of page.items) expect(keysOf(item), item.id).toEqual(sorted(QA_KEYS));
    const my = page.items.find((x) => x.id === qa.my)!;
    expect(my).toEqual({
      id: qa.my,
      questions: ["马来西亚站发什么快递", "MY 站用哪家物流"],
      answer: "马来西亚站用 J&T 发货。",
      answerVariants: [{ lang: "en", text: "We ship with J&T in Malaysia." }],
      products: [{ id: productId, name: "OBSBOT Tail 2" }],
      stage: "presale",
      markets: ["MY"],
      tags: ["物流"],
      version: 1,
    });
    expect(keysOf(my.products[0])).toEqual(["id", "name"]);
    expect(page.items.find((x) => x.id === qa.all)?.products).toEqual([]);
  });

  it("员工的经验卡只列本人站点的已发布卡；步骤上挂的问答只留已发布且本人站点可用的", async () => {
    const page = await lib.libraryCards(agentOf([shops.MY, shops.VN]), { limit: 30 });
    expect(page.markets).toEqual(["MY"]);
    expect(page.items.map((x) => x.id)).toEqual([card.my]);
    const [c] = page.items;
    expect(keysOf(c)).toEqual(sorted(CARD_KEYS));
    expect(c).toMatchObject({
      title: "马来西亚站买家问物流时效",
      products: [{ id: productId, name: "OBSBOT Tail 2" }],
      stage: "presale",
      markets: ["MY"],
      tags: ["物流"],
      conditions: ["买家问多久能到货"],
      conditionMode: "any",
      tips: "先安抚再查单",
    });
    expect(keysOf(c.products[0])).toEqual(["id", "name"]);
    expect(c.steps[0]).toMatchObject({ text: "查订单物流", branches: [{ when: "超过 7 天没到", action: "handoff" }] });
    expect(c.steps.map((s) => s.qaIds)).toEqual([[qa.my], []]);
    expect(c.qa).toEqual([{ id: qa.my, question: "马来西亚站发什么快递", langs: ["en"] }]);
  });

  it("没有负责店铺的员工什么都看不到；店铺站点知识库不认得的只看全部站点的；只负责 TH 店的看不到 MY 内容", async () => {
    // 没负责店铺；只负责已断开的店
    for (const shopIds of [[], [shops.VN]]) {
      const ctx = agentOf(shopIds);
      expect(await lib.libraryQa(ctx, { limit: 30 }), shopIds.join()).toEqual(EMPTY);
      expect(await lib.libraryCards(ctx, { limit: 30 }), shopIds.join()).toEqual(EMPTY);
    }
    const us = agentOf([shops.US]);
    const usQa = await lib.libraryQa(us, { limit: 30 });
    expect(usQa).toMatchObject({ hasShops: true, markets: [] });
    expect(usQa.items.map((x) => x.id)).toEqual([qa.all]);
    expect((await lib.libraryCards(us, { limit: 30 })).items).toEqual([]);
    const th = agentOf([shops.TH]);
    const qaPage = await lib.libraryQa(th, { limit: 30 });
    expect(qaPage.markets).toEqual(["TH"]);
    expect(qaPage.items.map((x) => x.id).sort()).toEqual(sorted([qa.all, qa.th]));
    const cardPage = await lib.libraryCards(th, { limit: 30 });
    expect(cardPage.items.map((x) => x.id)).toEqual([card.th]);
    expect(cardPage.items[0].qa).toEqual([{ id: qa.th, question: "泰国站发什么快递", langs: [] }]);
  });

  it("管理员不限站点：看到全部已发布的问答与经验卡，看不到已下架与待审核", async () => {
    const qaPage = await lib.libraryQa(admin, { limit: 30 });
    expect(qaPage).toMatchObject({ hasShops: true, markets: null });
    expect(qaPage.items.map((x) => x.id).sort()).toEqual(sorted([qa.all, qa.my, qa.th, qa.vn]));
    const cardPage = await lib.libraryCards(admin, { limit: 30 });
    expect(cardPage.markets).toBeNull();
    expect(cardPage.items.map((x) => x.id).sort()).toEqual(sorted([card.my, card.th]));
    // 步骤上挂的 TH 问答留着，已下架的问答照样去掉
    const my = cardPage.items.find((x) => x.id === card.my)!;
    expect(my.steps.map((s) => s.qaIds)).toEqual([[qa.my, qa.th], []]);
    expect(my.qa.map((x) => x.id)).toEqual([qa.my, qa.th]);
  });

  it("另一个商户的成员看不到本商户的内容，即使负责店铺里塞了本商户的店铺", async () => {
    const other = await newMerchant("另一个商户");
    const intruder = other.agent([shops.MY, shops.TH]);
    expect(await lib.libraryQa(intruder, { limit: 30 })).toEqual(EMPTY);
    expect(await lib.libraryCards(intruder, { limit: 30 })).toEqual(EMPTY);
    expect((await lib.libraryQa(other.admin, { limit: 30 })).items).toEqual([]);
    expect((await lib.libraryCards(other.admin, { limit: 30 })).items).toEqual([]);
    expect((await lib.libraryQa(other.admin, { limit: 30, id: qa.all })).items).toEqual([]);
    expect((await lib.libraryCards(other.admin, { limit: 30, id: card.my })).items).toEqual([]);
  });

  it("按 ID、阶段、关键字筛选：售前连同全部阶段一起列，关键字匹配问答的问法与回复、经验卡的标题与调用条件", async () => {
    const me = agentOf([shops.MY]);
    const qaIds = async (query: Omit<LibraryQuery, "limit">) => (await lib.libraryQa(me, { limit: 30, ...query })).items.map((x) => x.id).sort();
    const cardIds = async (query: Omit<LibraryQuery, "limit">) => (await lib.libraryCards(me, { limit: 30, ...query })).items.map((x) => x.id).sort();

    expect(await qaIds({ id: qa.th })).toEqual([]);
    expect(await qaIds({ id: qa.myPending })).toEqual([]);
    expect(await qaIds({ id: qa.my })).toEqual([qa.my]);
    expect(await qaIds({ stage: "presale" })).toEqual(sorted([qa.all, qa.my]));
    expect(await qaIds({ stage: "aftersale" })).toEqual([qa.all]);
    expect(await qaIds({ stage: "any" })).toEqual([qa.all]);
    expect(await qaIds({ q: "J&T" })).toEqual([qa.my]);
    expect(await qaIds({ q: "保修" })).toEqual([qa.all]);
    expect(await qaIds({ q: "Flash" })).toEqual([]);
    // % 按字面匹配，不当通配符
    expect(await qaIds({ q: "%" })).toEqual([]);

    expect(await cardIds({ id: card.th })).toEqual([]);
    expect(await cardIds({ id: card.my })).toEqual([card.my]);
    expect(await cardIds({ q: "多久能到货" })).toEqual([card.my]);
    expect(await cardIds({ q: "物流时效" })).toEqual([card.my]);
    expect(await cardIds({ stage: "presale" })).toEqual([card.my]);
    expect(await cardIds({ stage: "aftersale" })).toEqual([]);
  });

  it("按更新时间倒序游标分页，两页不重复；分页参数无效报 validation", async () => {
    const me = agentOf([shops.MY]);
    const p1 = await lib.libraryQa(me, { limit: 1 });
    expect(p1.items).toHaveLength(1);
    expect(p1.nextCursor).toEqual(expect.any(String));
    const p2 = await lib.libraryQa(me, { limit: 1, cursor: p1.nextCursor! });
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
    // MY 问答比 ALL 问答建得晚，排在前面
    expect([p1.items[0].id, p2.items[0].id]).toEqual([qa.my, qa.all]);

    const c1 = await lib.libraryCards(admin, { limit: 1 });
    expect(c1.nextCursor).toEqual(expect.any(String));
    const c2 = await lib.libraryCards(admin, { limit: 1, cursor: c1.nextCursor! });
    expect(c2.nextCursor).toBeNull();
    expect([c1.items[0].id, c2.items[0].id]).toEqual([card.th, card.my]);

    const malformed = Buffer.from(JSON.stringify(["昨天", qa.all])).toString("base64url");
    // 格式对、日期不存在
    const badDate = (at: string) => Buffer.from(JSON.stringify([at, qa.all])).toString("base64url");
    for (const cursor of ["不是游标", malformed, Buffer.from(JSON.stringify(["2026-12-15T10:00:00.000000", "1".repeat(36)])).toString("base64url"), badDate("2026-12-15T10:00:00.1.2"), badDate("2026-13-40T00:00:00"), badDate("2026-02-30T00:00:00.000000")]) {
      expect(await problemOf(lib.libraryQa(me, { limit: 30, cursor })), cursor).toMatchObject({ type: "validation", status: 422 });
      expect(await problemOf(lib.libraryCards(me, { limit: 30, cursor })), cursor).toMatchObject({ type: "validation", status: 422 });
    }
  });

  it("缺语言版本：只有退回的也算缺、等审的不算；第一页带全部与缺本人各语言的数量，翻页和按 ID 不带", async () => {
    const setVariants = (id: string, answerVariants: (typeof schema.knowledgeQa.$inferSelect)["answerVariants"]) => db().update(schema.knowledgeQa).set({ answerVariants }).where(eq(schema.knowledgeQa.id, id));
    await setVariants(qa.th, [{ lang: "th", text: "ส่งด้วย Flash", by: randomUUID(), status: "returned", returnReason: "数字写错了" }]);
    await setVariants(qa.all, [{ lang: "th", text: "รับประกัน 12 เดือน", by: randomUUID(), status: "review" }]);
    try {
      const th = agentOf([shops.TH]);
      const page = await lib.libraryQa(th, { limit: 30 });
      expect(page.counts).toEqual({ all: 2, missing: { th: 1 } });
      expect((await lib.libraryQa(th, { limit: 30, missing: "th" })).items.map((x) => x.id)).toEqual([qa.th]);
      // 关键词、阶段一起算进数量
      expect((await lib.libraryQa(th, { limit: 30, q: "保修" })).counts).toEqual({ all: 1, missing: { th: 0 } });
      const p1 = await lib.libraryQa(th, { limit: 1 });
      expect((await lib.libraryQa(th, { limit: 1, cursor: p1.nextCursor! })).counts).toBeUndefined();
      expect((await lib.libraryQa(th, { limit: 30, id: qa.th })).counts).toBeUndefined();
      // 管理员不限站点：没有「本人能补的语言」
      expect((await lib.libraryQa(admin, { limit: 30 })).counts).toEqual({ all: 4, missing: {} });
    } finally {
      await setVariants(qa.th, []);
      await setVariants(qa.all, []);
    }
  });
});
