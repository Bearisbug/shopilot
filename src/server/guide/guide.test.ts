// 员工新手指南（REQ-GUIDE-001、API-GUIDE-001、API-GUIDE-002）。
// 不要数据库：路由文件导出 GET、PATCH，都是 auth: "member" 且不带 perm；请求体一次只改一件事。
// 要数据库：组长、管理员 403；新员工默认展开、全部未做；没有负责店铺时会话类五项为 blocked、不能跳过；
// 认领、发草稿、插快捷回复、提交学习都按真实记录打勾；查看订单走完引导才算；我的质检有待读结果时必须点「我知道了」；
// 跳过算进度；全部完成写完成时间；显示状态跨请求保留；上线前已有的成员身份迁移为已关闭。
// 怎么跑：set -a && . ./.env && set +a && pnpm exec vitest run src/server/guide（没有 DATABASE_URL 时只跑前两组）。
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { guideBody, type GuideState } from "@/contracts/guide";
import { can, permissionsFor, type Role } from "@/lib/permissions";

describe("新手指南的路由文件", () => {
  it("GET、PATCH 都只要求登录成员，不带 perm，角色在服务里校验", async () => {
    const src = await readFile(path.resolve(import.meta.dirname, "../../app/api/v1/me/guide/route.ts"), "utf8");
    expect(src.match(/export const (GET|POST|PUT|PATCH|DELETE) = route\(/g)).toEqual(["export const GET = route(", "export const PATCH = route("]);
    expect(src.match(/auth: "member"/g)).toHaveLength(2);
    expect(src).not.toMatch(/perm:/);
  });
});

describe("新手指南请求体（guideBody）", () => {
  it("一次只改显示状态、跳过一项或记一项引导；只有查看订单、我的质检能记引导", () => {
    expect(guideBody.safeParse({ view: "collapsed" }).success).toBe(true);
    expect(guideBody.safeParse({ skip: "claim" }).success).toBe(true);
    expect(guideBody.safeParse({ toured: "orders" }).success).toBe(true);
    expect(guideBody.safeParse({ toured: "quality" }).success).toBe(true);
    expect(guideBody.safeParse({ toured: "claim" }).success).toBe(false);
    expect(guideBody.safeParse({ view: "hidden" }).success).toBe(false);
    expect(guideBody.safeParse({ skip: "nope" }).success).toBe(false);
    expect(guideBody.safeParse({ view: "open", skip: "claim" }).success).toBe(false);
    expect(guideBody.safeParse({}).success).toBe(false);
  });
});

describe.skipIf(!process.env.DATABASE_URL)("新手指南（需要数据库）", async () => {
  const { db, pool, schema } = await import("@/server/db/client");
  const { encrypt } = await import("@/server/core/crypto");
  const { provisionMerchant } = await import("@/server/merchants/provision");
  const { Problem } = await import("@/server/http/problem");
  const { getGuide, updateGuide } = await import("./service");
  type MemberContext = import("@/server/auth/context").MemberContext;
  type Merchant = typeof schema.merchant.$inferSelect;

  const userIds: string[] = [];
  let merchant: Merchant;
  let admin: MemberContext;
  let shopId = "";

  function ctxFor(membershipId: string, userId: string, role: Role, shopIds: string[] | null, name: string): MemberContext {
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

  async function addMember(role: Role, name: string, shopIds: string[]) {
    const userId = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id: userId, name, email: `${userId}@test.invalid` });
    userIds.push(userId);
    const [m] = await db().insert(schema.membership).values({ merchantId: merchant.id, userId, role }).returning();
    if (shopIds.length) await db().insert(schema.membershipShop).values(shopIds.map((id) => ({ membershipId: m.id, shopId: id })));
    return ctxFor(m.id, userId, role, shopIds, name);
  }

  async function problemOf(p: Promise<unknown>) {
    try {
      await p;
    } catch (e) {
      if (e instanceof Problem) return { type: e.type, detail: e.detail };
      throw e;
    }
    throw new Error("没有抛出 Problem");
  }

  const statusOf = (s: GuideState) => Object.fromEntries(s.tasks.map((t) => [t.id, t.status]));

  async function conversation(by: string | null) {
    const [c] = await db()
      .insert(schema.conversation)
      .values({ merchantId: merchant.id, shopId, platform: "shopee", externalConversationId: `c-${randomUUID()}`, buyerExternalId: "b", buyerName: "Buyer", handlingState: "human", claimedBy: by })
      .returning();
    return c;
  }

  async function sample(memberId: string, extra: Partial<typeof schema.qualitySample.$inferInsert>) {
    const c = await conversation(memberId);
    const now = new Date();
    const [seg] = await db()
      .insert(schema.segment)
      .values({ merchantId: merchant.id, conversationId: c.id, stage: "presale", startedAt: now, firstBuyerAt: now, endedAt: now, endReason: "resolved", openMode: "off", humanReplied: true, firstClaimedBy: memberId })
      .returning();
    const [row] = await db()
      .insert(schema.qualitySample)
      .values({ merchantId: merchant.id, shopId, conversationId: c.id, segmentId: seg.id, memberId, day: "2026-12-01", segmentEndedAt: now, ruleCheckedAt: now, ...extra })
      .returning();
    return row.id;
  }

  beforeAll(async () => {
    const ownerId = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id: ownerId, name: "指南测试管理员", email: `${ownerId}@test.invalid` });
    userIds.push(ownerId);
    const made = await db().transaction((tx) => provisionMerchant(tx, { name: "指南测试商户", timezone: "Asia/Kuala_Lumpur", ownerUserId: ownerId }));
    merchant = made.merchant;
    admin = ctxFor(made.membership.id, ownerId, "admin", null, "指南测试管理员");
    const caps = { chat: true, orders: true, piiMasked: false, productScope: false, cards: [], coupons: false, endSession: false, maxTextLength: 500 };
    const [app] = await db()
      .insert(schema.platformApp)
      .values({ merchantId: merchant.id, platform: "shopee", appKey: `app-${randomUUID()}`, secretEnc: encrypt("secret"), apiHost: "http://platform.test", region: "sg", status: "verified" })
      .returning();
    const [s] = await db()
      .insert(schema.shop)
      .values({ merchantId: merchant.id, platformAppId: app.id, platform: "shopee", externalShopId: `s-${randomUUID()}`, name: "指南店", market: "MY", accessTokenEnc: encrypt("t"), capabilities: caps })
      .returning();
    shopId = s.id;
  });

  afterAll(async () => {
    if (merchant) await db().delete(schema.merchant).where(eq(schema.merchant.id, merchant.id));
    if (userIds.length) await db().delete(schema.user).where(inArray(schema.user.id, userIds));
    await pool().end();
  });

  it("组长、管理员读写都是 403", async () => {
    const lead = await addMember("lead", "指南测试组长", [shopId]);
    for (const ctx of [admin, lead]) {
      expect(await problemOf(getGuide(ctx))).toEqual({ type: "forbidden", detail: "新手指南只给员工使用。" });
      expect(await problemOf(updateGuide(ctx, { view: "open" }))).toMatchObject({ type: "forbidden" });
    }
  });

  it("新员工默认展开，六项都没做，没有完成时间", async () => {
    const agent = await addMember("agent", "新员工", [shopId]);
    const s = await getGuide(agent);
    expect(s.view).toBe("open");
    expect(s.tasks.map((t) => t.id)).toEqual(["claim", "draft", "quick_reply", "orders", "learn", "quality"]);
    expect(s.tasks.every((t) => t.status === "todo")).toBe(true);
    expect(s.completedAt).toBeNull();
  });

  it("没有负责店铺时会话类五项是 blocked、不能跳过，质检照常；分到店后恢复", async () => {
    const agent = await addMember("agent", "没店的员工", []);
    expect(statusOf(await getGuide(agent))).toEqual({ claim: "blocked", draft: "blocked", quick_reply: "blocked", orders: "blocked", learn: "blocked", quality: "todo" });
    expect(await problemOf(updateGuide(agent, { skip: "claim" }))).toEqual({ type: "not-allowed", detail: "这一项要等组长给你分配店铺后才能做。" });
    // 全部能做的都跳过了也不算完成：等店的项还在
    const s = await updateGuide(agent, { skip: "quality" });
    expect(s.completedAt).toBeNull();
    const withShop = { ...agent, shopIds: [shopId] };
    expect(statusOf(await getGuide(withShop)).claim).toBe("todo");
  });

  it("认领、发草稿、插快捷回复、提交学习按真实记录打勾；只点按钮不算", async () => {
    const agent = await addMember("agent", "动手的员工", [shopId]);
    const me = agent.membership.id;
    const c = await conversation(me);
    // 别人的认领、被忽略的草稿不算
    await db().insert(schema.auditLog).values({ merchantId: merchant.id, actorMembershipId: admin.membership.id, actorSource: "page", module: "workbench", action: "conversation_claimed", summary: "x" });
    await db().insert(schema.draft).values({ merchantId: merchant.id, conversationId: c.id, mode: "assist", text: "x", confidence: 0.8, status: "ignored", disposedBy: me, model: "t", latencyMs: 1 });
    expect(statusOf(await getGuide(agent))).toMatchObject({ claim: "todo", draft: "todo", quick_reply: "todo", learn: "todo" });

    await db().insert(schema.auditLog).values({ merchantId: merchant.id, actorMembershipId: me, actorSource: "page", module: "workbench", action: "conversation_claimed", summary: "x" });
    await db().insert(schema.draft).values({ merchantId: merchant.id, conversationId: c.id, mode: "assist", text: "x", confidence: 0.8, status: "edited_sent", disposedBy: me, model: "t", latencyMs: 1 });
    const [qr] = await db().insert(schema.quickReply).values({ merchantId: merchant.id, title: "问候", stage: "any", text: "你好" }).returning();
    await db().insert(schema.quickReplyUse).values({ merchantId: merchant.id, quickReplyId: qr.id, memberId: me });
    await db()
      .insert(schema.learningTask)
      .values({ merchantId: merchant.id, shopId, conversationId: c.id, source: "member", submittedBy: me, messages: [], productStatus: "none", stage: "presale" });
    expect(statusOf(await getGuide(agent))).toMatchObject({ claim: "done", draft: "done", quick_reply: "done", learn: "done", orders: "todo" });
  });

  it("确认一张「待我确认」的卡也算学习这项", async () => {
    const agent = await addMember("agent", "确认卡的员工", [shopId]);
    await db()
      .insert(schema.experienceCard)
      .values({ merchantId: merchant.id, title: "卡", stage: "any", conditions: ["买家问运费"], conditionMode: "any", steps: [], source: "agent", confirmedBy: agent.membership.id });
    expect(statusOf(await getGuide(agent)).learn).toBe("done");
  });

  it("查看订单走完引导才算；记两次不重复", async () => {
    const agent = await addMember("agent", "看订单的员工", [shopId]);
    await updateGuide(agent, { toured: "orders" });
    const s = await updateGuide(agent, { toured: "orders" });
    expect(statusOf(s).orders).toBe("done");
    const [row] = await db().select().from(schema.memberGuide).where(eq(schema.memberGuide.membershipId, agent.membership.id));
    expect(row.toured).toEqual(["orders"]);
  });

  it("我的质检：有待读结果时走完引导不算，点了「我知道了」才算；没有要读的走完引导就算", async () => {
    const a = await addMember("agent", "有结果的员工", [shopId]);
    const id = await sample(a.membership.id, { reviewedAt: new Date(), reviewFact: "incorrect", reviewAttribution: "person", reviewNote: "运费说错了" });
    expect(statusOf(await updateGuide(a, { toured: "quality" })).quality).toBe("todo");
    await db().update(schema.qualitySample).set({ readAt: new Date() }).where(eq(schema.qualitySample.id, id));
    expect(statusOf(await getGuide(a)).quality).toBe("done");

    const b = await addMember("agent", "没结果的员工", [shopId]);
    await sample(b.membership.id, { reviewedAt: new Date(), reviewFact: "correct" });
    expect(statusOf(await getGuide(b)).quality).toBe("todo");
    expect(statusOf(await updateGuide(b, { toured: "quality" })).quality).toBe("done");
  });

  it("跳过只对没做的项生效；全部做完或跳过后写完成时间，之后不变", async () => {
    const agent = await addMember("agent", "跳过的员工", [shopId]);
    for (const id of ["claim", "draft", "quick_reply", "learn", "quality"] as const) await updateGuide(agent, { skip: id });
    let s = await getGuide(agent);
    expect(statusOf(s)).toMatchObject({ claim: "skipped", quality: "skipped", orders: "todo" });
    expect(s.completedAt).toBeNull();
    s = await updateGuide(agent, { toured: "orders" });
    expect(statusOf(s).orders).toBe("done");
    expect(s.completedAt).not.toBeNull();
    const again = await getGuide(agent);
    expect(again.completedAt).toBe(s.completedAt);
    // 跳过后又真做了，显示为完成
    await db().insert(schema.auditLog).values({ merchantId: merchant.id, actorMembershipId: agent.membership.id, actorSource: "page", module: "workbench", action: "conversation_claimed", summary: "x" });
    expect(statusOf(await getGuide(agent)).claim).toBe("done");
  });

  it("收起、关闭、重新打开跨请求保留", async () => {
    const agent = await addMember("agent", "收起的员工", [shopId]);
    expect((await updateGuide(agent, { view: "collapsed" })).view).toBe("collapsed");
    expect((await getGuide(agent)).view).toBe("collapsed");
    expect((await updateGuide(agent, { view: "closed" })).view).toBe("closed");
    expect((await updateGuide(agent, { view: "open" })).view).toBe("open");
  });

  it("迁移给上线前已有的成员身份补「已关闭」行，老员工不自动弹出", async () => {
    const sql = await readFile(path.resolve(import.meta.dirname, "../../../drizzle/0033_member_guide.sql"), "utf8");
    expect(sql).toMatch(/INSERT INTO "member_guide" \("membership_id", "merchant_id", "view"\) SELECT "id", "merchant_id", 'closed' FROM "membership"/);
  });
});
