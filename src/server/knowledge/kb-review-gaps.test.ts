// 知识库评审补齐的规则：分支「结束」与话术的校验、语言版本的 stub 比对、抽查取样（不需要数据库）；
// 学习任务交客服确认、交给组长、超时转交、抽查看过，客服补语言版本，快捷回复三级范围与使用次数，产品档案与详情，同一问题聚类（需要数据库，AI_MODE=stub）。
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { zCardContent, type LearningMessage } from "@/contracts/cards";
import { sampledCard } from "@/contracts/kb-policy";
import { can, permissionsFor, type Role } from "@/lib/permissions";
import { stubCompare } from "./qa-variants";
import { simInputOf } from "./retest";

const { enqueue } = vi.hoisted(() => ({ enqueue: vi.fn<(...args: unknown[]) => Promise<null>>(async () => null) }));
vi.mock("@/server/jobs/boss", () => ({ enqueue }));

const content = (steps: unknown[]) => ({ title: "退款流程", stage: "aftersale", markets: ["ALL"], conditions: ["买家要退款"], conditionMode: "all", steps, tips: null });

describe("经验卡契约", () => {
  it("分支可以「结束」，不带跳转步号；跳到第几步的照旧要步号", () => {
    const r = zCardContent.parse(content([{ text: "确认订单", branches: [{ when: "已解决", action: "end", goto: 2 }] }, { text: "退款" }]));
    expect(r.steps[0].branches).toEqual([{ when: "已解决", action: "end" }]);
    expect(zCardContent.safeParse(content([{ text: "确认订单", branches: [{ when: "x", action: "goto" }] }])).success).toBe(false);
  });
  it("每步话术同一种语言只能一条，超过 500 字不收", () => {
    const ok = zCardContent.safeParse(content([{ text: "确认订单", scripts: [{ lang: "en", text: "Hi {买家称呼}" }, { lang: "th", text: "สวัสดี" }] }]));
    expect(ok.success).toBe(true);
    expect(zCardContent.safeParse(content([{ text: "a", scripts: [{ lang: "en", text: "x" }, { lang: "en", text: "y" }] }])).success).toBe(false);
    expect(zCardContent.safeParse(content([{ text: "a", scripts: [{ lang: "en", text: "x".repeat(501) }] }])).success).toBe(false);
  });
});

describe("语言版本 stub 比对", () => {
  it("比数字：两边一样即一致；缺的、多的各列一条；回译是原文加标记", () => {
    expect(stubCompare("7 天内可退，运费 10 元", "Refund within 7 days, shipping 10")).toMatchObject({ consistent: true, diffs: [] });
    const r = stubCompare("7 天内可退", "Refund within 14 days");
    expect(r.consistent).toBe(false);
    expect(r.diffs).toEqual(["主回复里有「7」，这一版没有", "这一版写了「14」，主回复里没有"]);
    expect(r.back).toBe("【回译】Refund within 14 days");
  });
});

describe("同题合成任务的模拟出稿", () => {
  it("只用主段：合进来的其他买家的话不进对话，问题取主段最后一句", () => {
    const m = (id: string, from: LearningMessage["from"], text: string) => ({ id, from, type: "text", text, at: "2026-12-20T00:00:00.000Z", selected: false });
    const r = simInputOf({ testQuestion: null, messages: [m("1", "buyer", "耳机充不进电"), m("2", "seller", "换根线试试"), m("merged-x", "system", "（同一问题的第 2 段会话）"), m("3", "buyer", "别人的问题")] });
    expect(r.question).toBe("耳机充不进电");
    expect(r.conversation.map((t) => t.text)).toEqual(["耳机充不进电"]);
  });
});

describe("抽查取样", () => {
  it("按卡 id 固定取样：同一张卡结果不变，1000 张里抽到的约 30%", () => {
    const ids = Array.from({ length: 1000 }, () => randomUUID());
    expect(ids.map((id) => sampledCard(id))).toEqual(ids.map((id) => sampledCard(id)));
    const n = ids.filter((id) => sampledCard(id)).length;
    expect(n).toBeGreaterThan(240);
    expect(n).toBeLessThan(360);
  });
});

describe.skipIf(!process.env.DATABASE_URL)("知识库评审补齐（需要数据库）", { timeout: 120_000 }, async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "shopilot-kb-gaps-test-"));
  process.env.DATA_DIR = dataDir;
  process.env.KNOWLEDGE_MODE = "stub";
  process.env.AI_MODE = "stub";
  const { db, pool, schema } = await import("@/server/db/client");
  const { encrypt } = await import("@/server/core/crypto");
  const { provisionMerchant } = await import("@/server/merchants/provision");
  const { Problem } = await import("@/server/http/problem");
  const learning = await import("./learning");
  const analyze = await import("./learning-analyze");
  const confirm = await import("./learning-confirm");
  const cards = await import("./cards");
  const qa = await import("./qa");
  const variants = await import("./qa-variants");
  const quick = await import("@/server/reception/quick-replies");
  const dict = await import("@/server/products/dictionary");
  type MemberContext = import("@/server/auth/context").MemberContext;
  type Merchant = MemberContext["merchant"];

  const userIds: string[] = [];
  const merchantIds: string[] = [];
  let admin: MemberContext;
  let lead: MemberContext;
  let agent: MemberContext;
  let agent2: MemberContext;
  let other: MemberContext;
  let shopMy = "";
  let shopTh = "";
  let savedAiStub: typeof schema.devAiStub.$inferSelect | undefined;

  function ctxFor(merchant: Merchant, membershipId: string, userId: string, role: Role, shopIds: string[] | null, name: string, isOwner = false): MemberContext {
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

  async function addMember(merchant: Merchant, role: Role, name: string, shopIds: string[]) {
    const userId = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id: userId, name, email: `${userId}@test.invalid` });
    userIds.push(userId);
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

  beforeAll(async () => {
    [savedAiStub] = await db().select().from(schema.devAiStub).where(eq(schema.devAiStub.id, 1));
    await db().insert(schema.devAiStub).values({ id: 1, next: "normal", sticky: false }).onConflictDoUpdate({ target: schema.devAiStub.id, set: { next: "normal", sticky: false } });
    const userId = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id: userId, name: "补齐管理员", email: `${userId}@test.invalid` });
    userIds.push(userId);
    const res = await db().transaction((tx) => provisionMerchant(tx, { name: "知识库补齐测试", timezone: "Asia/Kuala_Lumpur", ownerUserId: userId }));
    merchantIds.push(res.merchant.id);
    admin = ctxFor(res.merchant, res.membership.id, userId, "admin", null, "补齐管理员", true);
    const [app] = await db()
      .insert(schema.platformApp)
      .values({ merchantId: res.merchant.id, platform: "shopee", appKey: `app-${randomUUID()}`, secretEnc: encrypt("secret"), apiHost: "http://shopee.test", region: "sg", status: "verified" })
      .returning();
    const caps = { chat: true, orders: true, piiMasked: false, productScope: true, cards: [], coupons: false, endSession: false, maxTextLength: 500 };
    const [my] = await db().insert(schema.shop).values({ merchantId: res.merchant.id, platformAppId: app.id, platform: "shopee", externalShopId: `s-${randomUUID()}`, name: "Shopee MY", market: "MY", capabilities: caps }).returning();
    const [th] = await db().insert(schema.shop).values({ merchantId: res.merchant.id, platformAppId: app.id, platform: "shopee", externalShopId: `s-${randomUUID()}`, name: "Shopee TH", market: "TH", capabilities: caps }).returning();
    shopMy = my.id;
    shopTh = th.id;
    lead = await addMember(res.merchant, "lead", "补齐组长", [shopMy]);
    agent = await addMember(res.merchant, "agent", "补齐员工", [shopMy]);
    agent2 = await addMember(res.merchant, "agent", "补齐员工二", [shopMy]);
    other = await addMember(res.merchant, "agent", "泰国员工", [shopTh]);
    await dict.importProducts(admin, "物料编码,名称\nTL2-B,OBSBOT Tail 2");
  });

  afterAll(async () => {
    const restoreAi = savedAiStub ? { next: savedAiStub.next, sticky: savedAiStub.sticky, lastRequest: savedAiStub.lastRequest } : { next: "normal" as const, sticky: false, lastRequest: null };
    await db().insert(schema.devAiStub).values({ id: 1, ...restoreAi }).onConflictDoUpdate({ target: schema.devAiStub.id, set: restoreAi });
    if (merchantIds.length) await db().delete(schema.merchant).where(inArray(schema.merchant.id, merchantIds));
    if (userIds.length) await db().delete(schema.user).where(inArray(schema.user.id, userIds));
    await pool().end();
    await rm(dataDir, { recursive: true, force: true });
  });

  /** 员工认领的会话里提交学习并分析完：新卡落待审核 */
  async function pendingTaskBy(by: MemberContext, buyer: string) {
    const merchantId = by.merchant.id;
    const [conv] = await db()
      .insert(schema.conversation)
      .values({ merchantId, shopId: shopMy, platform: "shopee", externalConversationId: `c-${randomUUID()}`, buyerExternalId: `b-${randomUUID()}`, buyerName: "buyer.test", handlingState: "human", claimedBy: by.membership.id })
      .returning();
    const [seg] = await db().insert(schema.segment).values({ merchantId, conversationId: conv.id, stage: "aftersale", startedAt: new Date(Date.now() - 600_000), firstBuyerAt: new Date(Date.now() - 600_000) }).returning();
    await db().update(schema.conversation).set({ currentSegmentId: seg.id }).where(eq(schema.conversation.id, conv.id));
    const ids: string[] = [];
    for (const [i, [role, text]] of ([["buyer", buyer], ["agent", "先换一根线试试"]] as const).entries()) {
      const [m] = await db()
        .insert(schema.message)
        .values({ merchantId, conversationId: conv.id, segmentId: seg.id, direction: role === "buyer" ? "in" : "out", senderRole: role, type: "text", text, sentAt: new Date(Date.now() - (300 - i * 60) * 1000) })
        .returning();
      ids.push(m.id);
    }
    const t = await learning.submitLearning(by, conv.id, { messageIds: ids, note: "新卡" });
    await analyze.analyzeLearning({ taskId: t.task.id });
    return (await learning.getLearning(admin, t.task.id)).task;
  }

  it("学习任务交客服确认：提交人本人确认，同事看不到；员工驳回要选原因；复测后确认发布写确认人与抽查", async () => {
    const t = await pendingTaskBy(agent, "耳机充不进电");
    expect(t).toMatchObject({ status: "pending_review", assignee: { id: agent.membership.id, name: "补齐员工" }, waitingDays: 0, leadReason: null });
    expect((await learning.listLearning(admin, { lane: "agents", limit: 20 })).items.map((x) => x.id)).toContain(t.id);
    expect((await learning.listLearning(admin, { lane: "mine", limit: 20 })).items.map((x) => x.id)).not.toContain(t.id);
    const mine = await learning.listLearning(agent, { lane: "agents", limit: 20 });
    expect(mine.items.map((x) => x.id)).toEqual([t.id]);
    expect(mine.lanes.agents).toBe(1);
    expect((await problemOf(learning.getLearning(agent2, t.id))).status).toBe(404);
    expect((await problemOf(learning.closeLearning(agent, t.id, { version: t.version, result: "rejected" }))).status).toBe(422);

    const retested = (await learning.retestLearning(agent, t.id, { version: t.version, card: t.proposal! })).task;
    expect(retested.retest?.passed).toBe(true);
    const done = (await learning.publishLearning(agent, t.id, { version: retested.version, card: retested.proposal! })).task;
    const [card] = await db().select().from(schema.experienceCard).where(eq(schema.experienceCard.id, done.publishedCard!.id));
    expect(card).toMatchObject({ confirmedBy: agent.membership.id, sampled: sampledCard(card.id) });
    // 发布后员工仍能在「你处理过的」里看到
    expect((await learning.listLearning(agent, { lane: "done", limit: 20 })).items.map((x) => x.id)).toContain(t.id);

    // 抽查：不在抽查里的卡 409；在的标看过，抽查数随之变
    if (!card.sampled) await db().update(schema.experienceCard).set({ sampled: true }).where(eq(schema.experienceCard.id, card.id));
    const before = await cards.listCards(admin, { sample: "1", limit: 20 });
    expect(before.items.map((c) => c.id)).toContain(card.id);
    expect(before.sample.unseen).toBeGreaterThanOrEqual(1);
    const seen = await cards.markSampleSeen(admin, card.id);
    expect(seen.card.sampleSeenAt).not.toBeNull();
    expect((await cards.listCards(admin, { sample: "1", limit: 20 })).sample.unseen).toBe(before.sample.unseen - 1);
  });

  it("管本国内容的组长：确认自己提交的新卡一样进抽查；不能借复测改别人手里的共用卡", async () => {
    const own = await pendingTaskBy(lead, "云台不回中");
    expect(own.assignee?.id).toBe(lead.membership.id);
    const retested = (await learning.retestLearning(lead, own.id, { version: own.version, card: own.proposal! })).task;
    const done = (await learning.publishLearning(lead, own.id, { version: retested.version, card: retested.proposal! })).task;
    const [card] = await db().select().from(schema.experienceCard).where(eq(schema.experienceCard.id, done.publishedCard!.id));
    expect(card).toMatchObject({ confirmedBy: lead.membership.id, sampled: sampledCard(card.id) });

    const theirs = await pendingTaskBy(agent2, "遥控器连不上");
    expect((await problemOf(learning.retestLearning(lead, theirs.id, { version: theirs.version, card: theirs.proposal!, targetCardId: card.id }))).code).toBe("kb_shared_content");
    expect((await learning.getLearning(admin, theirs.id)).task).toMatchObject({ version: theirs.version, targetCard: null });
    await learning.closeLearning(admin, theirs.id, { version: theirs.version, result: "rejected", reason: "测试" });
  });

  it("交给组长：确认人选原因转走，原因写进 leadReason；已经在组长手里的再转 409", async () => {
    const t = await pendingTaskBy(agent, "云台连不上手机");
    const r = (await learning.escalateLearning(agent, t.id, { version: t.version, reason: "不了解这个流程" })).task;
    expect(r).toMatchObject({ assignee: null, leadReason: "补齐员工 确认不了：不了解这个流程" });
    expect((await learning.listLearning(admin, { lane: "mine", limit: 20 })).items.map((x) => x.id)).toContain(t.id);
    expect((await problemOf(learning.escalateLearning(admin, t.id, { version: r.version, reason: "其他" }))).status).toBe(409);
    // 员工转走后在自己的列表里还能看到（读），但不能再处理
    expect((await learning.listLearning(agent, { limit: 50 })).items.map((x) => x.id)).toContain(t.id);
    expect((await problemOf(learning.retestLearning(agent, t.id, { version: r.version, card: r.proposal! }))).status).toBe(404);
  });

  it("超时：交给客服满 2 个工作日没确认，转给组长并写原因", async () => {
    const t = await pendingTaskBy(agent2, "录不了声音");
    await db().update(schema.learningTask).set({ assignedAt: new Date(Date.now() - 10 * 86_400_000) }).where(eq(schema.learningTask.id, t.id));
    const fresh = await pendingTaskBy(agent2, "镜头起雾");
    await confirm.escalateOverdue();
    const [late] = await db().select().from(schema.learningTask).where(eq(schema.learningTask.id, t.id));
    expect(late).toMatchObject({ assigneeId: null, leadReason: "补齐员工二 超过 2 个工作日没确认，转给组长" });
    const [kept] = await db().select().from(schema.learningTask).where(eq(schema.learningTask.id, fresh.id));
    expect(kept.assigneeId).toBe(agent2.membership.id);
  });

  it("客服补语言版本：只能补自己站点的语言；一致即生效、不一致要说明交组长；组长只审自己国家的语言；组长写的版本客服不能改", async () => {
    const created = await qa.createQa(admin, { questions: ["多久能退款"], answer: "7 天内退款", answerVariants: [{ lang: "th", text: "คืนเงินภายใน 7 วัน" }], productIds: [], stage: "aftersale", markets: ["ALL"], tags: [] });
    const id = created.qa.id;
    const lone = await qa.createQa(admin, { questions: ["运费谁出"], answer: "7 天内退货运费我们出", answerVariants: [], productIds: [], stage: "aftersale", markets: ["ALL"], tags: [] });
    expect((await problemOf(variants.submitQaVariant(agent, id, "th", { text: "คืนเงินภายใน 7 วัน" }))).status).toBe(422);
    expect((await problemOf(variants.submitQaVariant(other, id, "th", { text: "7 วัน" }))).code).toBe("not_yours");

    const live = (await variants.submitQaVariant(agent, id, "ms", { text: "Bayaran balik dalam 7 hari" })).qa;
    expect(live.answerVariants.find((v) => v.lang === "ms")).toMatchObject({ status: "live", seen: false, by: agent.membership.id, back: "【回译】Bayaran balik dalam 7 hari" });

    expect((await problemOf(variants.submitQaVariant(other, lone.qa.id, "th", { text: "คืนเงินภายใน 14 วัน" }))).status).toBe(422);
    const review = (await variants.submitQaVariant(other, lone.qa.id, "th", { text: "คืนเงินภายใน 14 วัน", note: "泰国站是 14 天" })).qa;
    expect(review.answerVariants.find((v) => v.lang === "th")).toMatchObject({ status: "review", note: "泰国站是 14 天" });
    expect(await variants.variantReviewCount(admin.merchant.id)).toBe(1);
    // 组长只负责马来西亚站，泰语版归能改共用内容的人审
    expect((await problemOf(variants.reviewQaVariant(lead, lone.qa.id, "th", { action: "approve" }))).status).toBe(403);
    const returned = (await variants.reviewQaVariant(admin, lone.qa.id, "th", { action: "return", reason: "数字和主回复不一致" })).qa;
    expect(returned.answerVariants.find((v) => v.lang === "th")).toMatchObject({ status: "returned", returnReason: "数字和主回复不一致" });
    expect((await problemOf(variants.reviewQaVariant(admin, lone.qa.id, "th", { action: "approve" }))).status).toBe(409);
    const seen = (await variants.reviewQaVariant(lead, id, "ms", { action: "seen" })).qa;
    expect(seen.answerVariants.find((v) => v.lang === "ms")).toMatchObject({ seen: true });
    expect(await variants.variantReviewCount(admin.merchant.id)).toBe(0);
  });

  it("快捷回复三级范围：员工只能加自己的；组长的全组按负责店铺可见；自己的只有本人看到；用一次记一次", async () => {
    expect((await problemOf(quick.createQuickReply(agent, { title: "员工全组", stage: "any", text: "x", scope: "team" }))).status).toBe(403);
    expect((await problemOf(quick.createQuickReply(admin, { title: "管理员全组", stage: "any", text: "x", scope: "team" }))).status).toBe(403);
    const mine = await quick.createQuickReply(agent, { title: "员工自己的", stage: "any", text: "您好" });
    expect(mine).toMatchObject({ scope: "personal", mine: true, canEdit: true });
    const team = await quick.createQuickReply(lead, { title: "组长全组", stage: "any", text: "请稍等" });
    expect(team.scope).toBe("team");
    const all = await quick.createQuickReply(admin, { title: "全商户", stage: "any", text: "谢谢" });
    expect(all.scope).toBe("merchant");

    const titles = async (c: MemberContext) => (await quick.listQuickReplies(c)).items.map((x) => x.title);
    expect(await titles(agent)).toEqual(["全商户", "组长全组", "员工自己的"]);
    expect(await titles(agent2)).toEqual(["全商户", "组长全组"]);
    expect(await titles(other)).toEqual(["全商户"]);
    expect((await problemOf(quick.updateQuickReply(agent2, team.id, { title: "改一下" }))).status).toBeGreaterThanOrEqual(403);
    // 「看全部并改派」被收回后，以前加给全组的不能再改
    const limited: MemberContext = { ...lead, can: (p) => p !== "wb.team" && lead.can(p) };
    expect((await problemOf(quick.updateQuickReply(limited, team.id, { title: "改一下" }))).status).toBe(403);
    expect((await problemOf(quick.deleteQuickReply(limited, team.id))).status).toBe(403);

    await quick.recordQuickReplyUse(agent, all.id);
    await quick.recordQuickReplyUse(agent2, all.id);
    expect((await quick.listQuickReplies(admin)).items.find((x) => x.id === all.id)?.weekUses).toBe(2);
  });

  it("产品档案：管理员写卖点、参数、不能说的话；详情带常见问题；员工能读", async () => {
    const [prod] = await db().select().from(schema.product).where(eq(schema.product.merchantId, admin.merchant.id)).limit(1);
    const u = await dict.updateProduct(admin, prod.id, { points: [{ text: "4K 画质", src: "官网" }], params: [{ k: "重量", v: "190g" }], dontSay: [{ bad: "防水", fix: "防溅水" }] });
    expect(u.product).toMatchObject({ points: [{ text: "4K 画质" }], params: [{ k: "重量", v: "190g" }], dontSay: [{ bad: "防水", fix: "防溅水" }] });
    const q = await qa.createQa(admin, { questions: ["Tail 2 重多少"], answer: "190g", answerVariants: [], productIds: [prod.id], stage: "presale", markets: ["ALL"], tags: [] });
    const d = await dict.productDetail(agent, prod.id);
    expect(d.product.id).toBe(prod.id);
    expect(d.qa.map((x) => x.id)).toContain(q.qa.id);
    expect(d.listings).toEqual([]);
  });

  it("同一问题聚类：同店铺、同阶段、意思相近的合成一类；阶段不同、店铺不同都不合", async () => {
    const groups = await analyze.clusterCandidates([
      { stage: "aftersale", shopId: "a", text: "耳机充不进电怎么办" },
      { stage: "aftersale", shopId: "a", text: "耳机充不进电怎么办？" },
      { stage: "presale", shopId: "a", text: "耳机充不进电怎么办" },
      { stage: "aftersale", shopId: "b", text: "耳机充不进电怎么办" },
      { stage: "aftersale", shopId: "a", text: "什么时候发货" },
    ]);
    expect(groups.map((g) => g.length)).toEqual([2, 1, 1, 1]);
  });

  it("从卡某一步加的快捷回复跟着步骤走：前面插入一步后改到新步号", async () => {
    const steps = [
      { text: "确认订单号", branches: [], qaIds: [] },
      { text: "请买家发照片", branches: [], qaIds: [], scripts: [{ lang: "en" as const, text: "Please send a photo" }] },
    ];
    const content = { title: "破损处理", productIds: [], stage: "aftersale" as const, markets: ["ALL" as const], tags: [], conditions: ["买家说收到破损"], conditionMode: "all" as const, steps, tips: null, qaIds: [] };
    const created = await cards.createCard(admin, content);
    const q = await quick.createQuickReply(admin, { title: "破损发照片", stage: "aftersale", sourceCardId: created.card.id, sourceStep: 2 });
    await cards.updateCard(admin, created.card.id, { version: created.card.version, card: { ...content, steps: [{ text: "先安抚买家", branches: [], qaIds: [] }, ...steps] } });
    const [row] = await db().select().from(schema.quickReply).where(eq(schema.quickReply.id, q.id));
    expect(row.sourceStep).toBe(3);
    expect((await quick.listQuickReplies(admin)).items.find((x) => x.id === q.id)).toMatchObject({ text: "Please send a photo", source: { label: "经验卡《破损处理》第 3 步" } });
  });
});
