// 新手指南（REQ-GUIDE-001、API-GUIDE-001、API-GUIDE-002）。
// 不要数据库：路由文件导出 GET、PATCH，都是 auth: "member" 且不带 perm；请求体一次只改一件事。
// 不要数据库：三份清单的项 ID 不重复，每项所在页面的权限该角色都有。
// 要数据库，员工：新员工默认展开、全部未做；没有负责店铺时会话类五项为 blocked、不能跳过；
// 认领、发草稿、插快捷回复、提交学习都按真实记录打勾；查看订单走完引导才算；我的质检有待读结果时必须点「我知道了」；
// 跳过算进度；全部完成写完成时间；显示状态跨请求保留；上线前已有的成员身份迁移为已关闭。
// 组长按本人的转交、审核、复核打勾，没有待处理的时走完引导就算；没有负责店铺时只剩审核能做。管理员按商户现状打勾，谁做的都算。
// 别的角色的项不能跳过、不能记引导；换角色后各看各的清单，原来的进度还在。迁移 0040 给当时的组长、管理员补已关闭，不动别人。
// 怎么跑：set -a && . ./.env && set +a && pnpm exec vitest run src/server/guide（没有 DATABASE_URL 时只跑前两组）。
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { eq, inArray, sql as rawSql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GUIDE_TASKS, guideBody, type GuideState, type GuideTaskId } from "@/contracts/guide";
import { can, permissionsFor, type Permission, type Role } from "@/lib/permissions";

describe("新手指南的路由文件", () => {
  it("GET、PATCH 都只要求登录成员，不带 perm，角色在服务里校验", async () => {
    const src = await readFile(path.resolve(import.meta.dirname, "../../app/api/v1/me/guide/route.ts"), "utf8");
    expect(src.match(/export const (GET|POST|PUT|PATCH|DELETE) = route\(/g)).toEqual(["export const GET = route(", "export const PATCH = route("]);
    expect(src.match(/auth: "member"/g)).toHaveLength(2);
    expect(src).not.toMatch(/perm:/);
  });
});

describe("三种角色的清单", () => {
  // 每项「带我去」的页面和要做的操作用到的权限
  const NEEDS: Record<GuideTaskId, Permission> = {
    claim: "wb.handle",
    draft: "wb.handle",
    quick_reply: "wb.handle",
    orders: "orders.use",
    learn: "wb.handle",
    quality: "wb.handle",
    lead_scope: "dashboard.view",
    lead_assign: "wb.transfer",
    lead_review: "knowledge.manage",
    lead_check: "knowledge.manage",
    lead_quality: "wb.team",
    lead_dashboard: "dashboard.view",
    admin_shop: "shops.manage",
    admin_team: "team.manage",
    admin_heads: "team.manage",
    admin_products: "products.manage",
    admin_knowledge: "knowledge.manage",
    admin_mode: "reception.manage",
    admin_feishu: "settings.manage",
  };

  it("项 ID 在角色之间不重复；每项用到的权限该角色都有（管理员按不是所有者算）", () => {
    const all = Object.values(GUIDE_TASKS).flat();
    expect(new Set(all).size).toBe(all.length);
    for (const role of ["agent", "lead", "admin"] as const) for (const id of GUIDE_TASKS[role]) expect(can(role, false, NEEDS[id]), `${role} ${id}`).toBe(true);
  });
});

describe("新手指南请求体（guideBody）", () => {
  it("一次只改显示状态、跳过一项或记一项引导；只有靠看就算的项能记引导", () => {
    expect(guideBody.safeParse({ view: "collapsed" }).success).toBe(true);
    expect(guideBody.safeParse({ skip: "claim" }).success).toBe(true);
    expect(guideBody.safeParse({ toured: "orders" }).success).toBe(true);
    expect(guideBody.safeParse({ toured: "quality" }).success).toBe(true);
    expect(guideBody.safeParse({ toured: "claim" }).success).toBe(false);
    expect(guideBody.safeParse({ toured: "lead_dashboard" }).success).toBe(true);
    expect(guideBody.safeParse({ toured: "lead_assign" }).success).toBe(false);
    expect(guideBody.safeParse({ toured: "admin_shop" }).success).toBe(false);
    expect(guideBody.safeParse({ skip: "admin_shop" }).success).toBe(true);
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
    const sql = await readFile(path.resolve(import.meta.dirname, "../../../drizzle/0035_member_guide.sql"), "utf8");
    expect(sql).toMatch(/INSERT INTO "member_guide" \("membership_id", "merchant_id", "view"\) SELECT "id", "merchant_id", 'closed' FROM "membership"/);
  });

  it("组长默认展开六项；转交按本人的审计打勾，别人的不算；自己手写的问答不算审核", async () => {
    const lead = await addMember("lead", "新组长", [shopId]);
    const me = lead.membership.id;
    const s = await getGuide(lead);
    expect(s).toMatchObject({ role: "lead", view: "open", completedAt: null });
    expect(statusOf(s)).toEqual({ lead_scope: "todo", lead_assign: "todo", lead_review: "todo", lead_check: "todo", lead_quality: "todo", lead_dashboard: "todo" });

    const base = { merchantId: merchant.id, actorSource: "page", module: "workbench", summary: "x" } as const;
    await db().insert(schema.auditLog).values({ ...base, actorMembershipId: admin.membership.id, action: "conversation_reassigned" });
    await db().insert(schema.knowledgeQa).values({ merchantId: merchant.id, questions: ["手写"], answer: "a", stage: "any", status: "published", source: "manual", createdBy: me, reviewedBy: me });
    expect(statusOf(await getGuide(lead))).toMatchObject({ lead_assign: "todo", lead_review: "todo" });

    await db().insert(schema.auditLog).values({ ...base, actorMembershipId: me, action: "conversation_reassigned" });
    await db().insert(schema.knowledgeQa).values({ merchantId: merchant.id, questions: ["候选"], answer: "a", stage: "any", status: "rejected", source: "import", reviewedBy: me });
    // 别人处理的不算本人的
    await db().insert(schema.knowledgeOp).values({ merchantId: merchant.id, memberId: admin.membership.id, kind: "archive", title: "x", undo: [] as never });
    expect(statusOf(await getGuide(lead)).lead_check).toBe("todo");
    await db().insert(schema.knowledgeChange).values({ merchantId: merchant.id, submittedBy: me, title: "x", change: {} as never, base: {} as never });
    await sample(admin.membership.id, { reviewedAt: new Date(), reviewFact: "correct", reviewedBy: me });
    expect(statusOf(await getGuide(lead))).toEqual({ lead_scope: "todo", lead_assign: "done", lead_review: "done", lead_check: "done", lead_quality: "done", lead_dashboard: "todo" });
    await updateGuide(lead, { toured: "lead_scope" });
    const all = await updateGuide(lead, { toured: "lead_dashboard" });
    expect(all.tasks.every((t) => t.status === "done")).toBe(true);
    expect(all.completedAt).not.toBeNull();
  });

  it("组长：有待审、待复核时走完引导不算；没有时走完就算，自己被抽到的不算在内", async () => {
    const lead = await addMember("lead", "看引导的组长", [shopId]);
    const [qa] = await db().insert(schema.knowledgeQa).values({ merchantId: merchant.id, questions: ["待审"], answer: "a", stage: "any", status: "pending", source: "import" }).returning();
    const mine = await sample(lead.membership.id, {});
    const other = await sample(admin.membership.id, {});
    await updateGuide(lead, { toured: "lead_review" });
    expect(statusOf(await updateGuide(lead, { toured: "lead_quality" }))).toMatchObject({ lead_review: "todo", lead_quality: "todo" });
    await db().update(schema.knowledgeQa).set({ status: "archived" }).where(eq(schema.knowledgeQa.id, qa.id));
    await db().update(schema.qualitySample).set({ reviewedAt: new Date(), reviewFact: "correct", reviewedBy: admin.membership.id }).where(eq(schema.qualitySample.id, other));
    expect(statusOf(await getGuide(lead))).toMatchObject({ lead_review: "done", lead_quality: "done" });
    await db().delete(schema.qualitySample).where(eq(schema.qualitySample.id, mine));
  });

  it("组长：有没处理的重复内容时走完检查的引导不算，处理完才算；没有知识库权限的组长不列审核和检查", async () => {
    const lead = await addMember("lead", "看检查的组长", [shopId]);
    const [pair] = await db().insert(schema.knowledgePair).values({ merchantId: merchant.id, kind: "qa", aId: randomUUID(), bId: randomUUID(), similarity: 0.9, aHash: "a", bHash: "b" }).returning();
    expect(statusOf(await updateGuide(lead, { toured: "lead_check" })).lead_check).toBe("todo");
    await db().update(schema.knowledgePair).set({ status: "distinct" }).where(eq(schema.knowledgePair.id, pair.id));
    expect(statusOf(await getGuide(lead)).lead_check).toBe("done");
    const limited: MemberContext = { ...lead, can: (p) => p !== "knowledge.manage" && can("lead", false, p) };
    expect((await getGuide(limited)).tasks.map((t) => t.id)).toEqual(["lead_scope", "lead_assign", "lead_quality", "lead_dashboard"]);
    expect((await problemOf(updateGuide(limited, { toured: "lead_check" }))).type).toBe("not-allowed");
  });

  it("没有负责店铺的组长：和店铺有关的五项等管理员分配，审核照常可做", async () => {
    const lead = await addMember("lead", "没店的组长", []);
    expect(statusOf(await getGuide(lead))).toEqual({ lead_scope: "blocked", lead_assign: "blocked", lead_review: "todo", lead_check: "blocked", lead_quality: "blocked", lead_dashboard: "blocked" });
    expect(await problemOf(updateGuide(lead, { skip: "lead_assign" }))).toEqual({ type: "not-allowed", detail: "这一项要等管理员给你分配店铺后才能做。" });
  });

  describe("管理员", () => {
    let fresh: MemberContext;
    let platformAppId = "";

    beforeAll(async () => {
      const userId = `test-${randomUUID()}`;
      await db().insert(schema.user).values({ id: userId, name: "新商户管理员", email: `${userId}@test.invalid` });
      userIds.push(userId);
      const made = await db().transaction((tx) => provisionMerchant(tx, { name: "指南新商户", timezone: "Asia/Kuala_Lumpur", ownerUserId: userId }));
      fresh = { ...ctxFor(made.membership.id, userId, "admin", null, "新商户管理员"), merchant: made.merchant };
    });
    afterAll(async () => {
      await db().delete(schema.merchant).where(eq(schema.merchant.id, fresh.merchant.id));
    });

    it("新建商户的管理员默认展开七项，都是待做，没有等分配店铺的项", async () => {
      const s = await getGuide(fresh);
      expect(s).toMatchObject({ role: "admin", view: "open", completedAt: null });
      expect(s.tasks.map((t) => t.id)).toEqual(["admin_shop", "admin_team", "admin_heads", "admin_products", "admin_knowledge", "admin_mode", "admin_feishu"]);
      expect(s.tasks.every((t) => t.status === "todo")).toBe(true);
    });

    it("只差一步的不算：断开的店铺、不带店铺或过期的邀请、待审的问答、没开 AI 的店铺、没设群的飞书", async () => {
      const merchantId = fresh.merchant.id;
      const [app] = await db()
        .insert(schema.platformApp)
        .values({ merchantId, platform: "shopee", appKey: `app-${randomUUID()}`, secretEnc: encrypt("secret"), apiHost: "http://platform.test", region: "sg", status: "verified" })
        .returning();
      platformAppId = app.id;
      const caps = { chat: true, orders: true, piiMasked: false, productScope: false, cards: [], coupons: false, endSession: false, maxTextLength: 500 };
      const [off] = await db().insert(schema.shop).values({ merchantId, platformAppId, platform: "shopee", externalShopId: `s-${randomUUID()}`, name: "断开的店", market: "MY", status: "disconnected", capabilities: caps }).returning();
      await db().insert(schema.shopReception).values({ shopId: off.id, merchantId });
      const invite = { merchantId, email: "x@test.invalid", role: "agent" as const, status: "pending" as const };
      await db()
        .insert(schema.invitation)
        .values([
          { ...invite, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 1e6) },
          { ...invite, tokenHash: randomUUID(), expiresAt: new Date(Date.now() - 1e6), shopIds: [off.id] },
        ]);
      await db().insert(schema.knowledgeQa).values({ merchantId, questions: ["q"], answer: "a", stage: "any", status: "pending", source: "import" });
      await db().insert(schema.feishuIntegration).values({ merchantId, method: "webhook" });
      expect((await getGuide(fresh)).tasks.every((t) => t.status === "todo")).toBe(true);
    });

    it("商户里已经有的都算完成，不看是谁做的；全部完成写时间，之后断开店铺也不变", async () => {
      const merchantId = fresh.merchant.id;
      const caps = { chat: true, orders: true, piiMasked: false, productScope: false, cards: [], coupons: false, endSession: false, maxTextLength: 500 };
      const [s] = await db().insert(schema.shop).values({ merchantId, platformAppId, platform: "shopee", externalShopId: `s-${randomUUID()}`, name: "新店", market: "MY", accessTokenEnc: encrypt("t"), capabilities: caps }).returning();
      expect(statusOf(await getGuide(fresh))).toMatchObject({ admin_shop: "done", admin_heads: "todo", admin_mode: "todo" });
      await db().insert(schema.marketHead).values({ merchantId, market: "MY", platform: "shopee", membershipId: fresh.membership.id });
      expect(statusOf(await getGuide(fresh)).admin_heads).toBe("done");
      await db().insert(schema.shopReception).values({ shopId: s.id, merchantId, modeInHours: "assist" });
      await db().insert(schema.invitation).values({ merchantId, email: "y@test.invalid", role: "lead", tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 1e6), shopIds: [s.id] });
      await db().insert(schema.product).values({ merchantId, code: "G-1", name: "产品" });
      await db().insert(schema.knowledgeQa).values({ merchantId, questions: ["q"], answer: "a", stage: "any", status: "published", source: "manual" });
      await db().insert(schema.feishuTarget).values({ merchantId, kind: "webhook", name: "客服群" });
      const done = await getGuide(fresh);
      expect(done.tasks.every((t) => t.status === "done")).toBe(true);
      expect(done.completedAt).not.toBeNull();
      await db().update(schema.shop).set({ status: "disconnected" }).where(eq(schema.shop.id, s.id));
      const later = await getGuide(fresh);
      expect(statusOf(later).admin_shop).toBe("todo");
      expect(later.completedAt).toBe(done.completedAt);
    });
  });

  it("别的角色的项不能跳过，也不能记引导", async () => {
    const lead = await addMember("lead", "越界的组长", [shopId]);
    const detail = "这一项不在你当前角色的新手指南里，请刷新页面。";
    expect(await problemOf(updateGuide(lead, { skip: "admin_shop" }))).toEqual({ type: "not-allowed", detail });
    expect(await problemOf(updateGuide(lead, { skip: "claim" }))).toEqual({ type: "not-allowed", detail });
    expect(await problemOf(updateGuide(admin, { toured: "lead_scope" }))).toEqual({ type: "not-allowed", detail });
  });

  it("换角色后看新角色的清单，显示状态与完成时间各记各的，换回来进度还在", async () => {
    const agent = await addMember("agent", "升职的员工", [shopId]);
    for (const id of ["claim", "draft", "quick_reply", "learn", "quality"] as const) await updateGuide(agent, { skip: id });
    await updateGuide(agent, { toured: "orders" });
    const before = await updateGuide(agent, { view: "closed" });
    expect(before.completedAt).not.toBeNull();

    const lead: MemberContext = { ...agent, membership: { ...agent.membership, role: "lead" }, can: (p) => can("lead", false, p) };
    const s = await getGuide(lead);
    expect(s).toMatchObject({ role: "lead", view: "open", completedAt: null });
    expect(s.tasks.map((t) => t.id)).toEqual([...GUIDE_TASKS.lead]);
    expect(s.tasks.every((t) => t.status === "todo")).toBe(true);
    await updateGuide(lead, { skip: "lead_assign" });
    await updateGuide(lead, { view: "collapsed" });

    expect(await getGuide(agent)).toEqual(before);
    expect(await getGuide(lead)).toMatchObject({ view: "collapsed", completedAt: null });
    expect(statusOf(await getGuide(lead)).lead_assign).toBe("skipped");
  });

  it("迁移 0040 给当时的组长、管理员补已关闭，有没有行都补，不动员工和已有进度", async () => {
    const withRow = await addMember("lead", "有行的组长", [shopId]);
    const noRow = await addMember("lead", "没行的组长", [shopId]);
    const boss = await addMember("admin", "没行的管理员", []);
    const agent = await addMember("agent", "没行的员工", [shopId]);
    await updateGuide(withRow, { skip: "lead_assign" });
    const file = await readFile(path.resolve(import.meta.dirname, "../../../drizzle/0040_guide_roles.sql"), "utf8");
    const inserts = file.split("--> statement-breakpoint").filter((x) => x.includes("INSERT INTO"));
    expect(inserts).toHaveLength(2);
    // 只对这个测试商户执行，不碰库里别的成员
    for (const x of inserts) await db().execute(rawSql.raw(x.replace(' WHERE "role"', ` WHERE "merchant_id" = '${merchant.id}' AND "role"`)));
    expect(await getGuide(withRow)).toMatchObject({ view: "closed" });
    expect(statusOf(await getGuide(withRow)).lead_assign).toBe("skipped");
    expect((await getGuide(noRow)).view).toBe("closed");
    expect((await getGuide(boss)).view).toBe("closed");
    expect((await getGuide(agent)).view).toBe("open");
  });
});
