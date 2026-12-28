// 今日看板（DESIGN API-DASH-008）与考核目标线（API-DASH-009）：提交校验、员工无权、最后保存生效并写审计（EVT:assessment_target_updated）、
// 三种角色的统计范围、待办与团队、样本不足时比率为 null。
// 需要数据库的部分在 DATABASE_URL 未设置时跳过（set -a && . ./.env && set +a && pnpm exec vitest run src/server/today）；造的商户、账号在 afterAll 删除。
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { TZDate } from "@date-fns/tz";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assessmentTargetsBody } from "@/contracts/today";
import { can, permissionsFor, type Role } from "@/lib/permissions";

describe("考核目标线提交校验（API-DASH-009）", () => {
  const body = (metric: string, targetValue: number | null, platform = "shopee") => ({ targets: [{ platform, metric, targetValue }] });
  const ok = (b: unknown) => assessmentTargetsBody.safeParse(b).success;

  it("首响上限是 1 到 86400 的整数秒，回复率下限在 0 到 1 之间，null 表示清空；不合规的整单拒绝", () => {
    expect(ok(body("first_reply_avg_sec", 300))).toBe(true);
    expect(ok(body("first_reply_avg_sec", null))).toBe(true);
    expect(ok(body("replied_12h_rate", 0.95, "tiktok"))).toBe(true);
    expect(ok(body("replied_12h_rate", 0))).toBe(true);
    expect(ok(body("replied_12h_rate", 1))).toBe(true);
    for (const v of [0, -3, 1.5, 86_401]) expect(ok(body("first_reply_avg_sec", v))).toBe(false);
    for (const v of [-0.1, 1.2]) expect(ok(body("replied_12h_rate", v))).toBe(false);
    expect(ok({ targets: [] })).toBe(false);
    expect(ok(body("first_reply_avg_sec", 300, "lazada"))).toBe(false);
    expect(assessmentTargetsBody.safeParse(body("replied_12h_rate", 1.5)).error?.issues[0]).toMatchObject({ path: ["targets", 0, "targetValue"], message: "12 小时回复率下限要在 0 到 1 之间。" });
  });
});

describe("今日看板与考核目标线的权限", () => {
  it("今日看板三种角色都能看；考核目标线给组长与管理员，GET、PUT 都要求 assessment.manage", async () => {
    for (const role of ["admin", "lead", "agent"] as const) expect(can(role, false, "today.view")).toBe(true);
    expect([can("admin", false, "assessment.manage"), can("lead", false, "assessment.manage"), can("agent", false, "assessment.manage")]).toEqual([true, true, false]);
    const api = path.resolve(import.meta.dirname, "../../app/api/v1");
    const targets = await readFile(path.join(api, "assessment-targets/route.ts"), "utf8");
    expect(targets.match(/export const (GET|POST|PUT|PATCH|DELETE) = route\(/g)).toEqual(["export const GET = route(", "export const PUT = route("]);
    expect(targets.match(/auth: "member",\s+perm: "assessment\.manage"/g)).toHaveLength(2);
    const board = await readFile(path.join(api, "today/route.ts"), "utf8");
    expect(board.match(/export const (GET|POST|PUT|PATCH|DELETE) = route\(/g)).toEqual(["export const GET = route("]);
    expect(board).toMatch(/auth: "member",\s+perm: "today\.view"/);
  });
});

describe.skipIf(!process.env.DATABASE_URL)("今日看板与考核目标线（需要数据库）", async () => {
  const { db, pool, schema } = await import("@/server/db/client");
  const { encrypt } = await import("@/server/core/crypto");
  const { provisionMerchant } = await import("@/server/merchants/provision");
  const { Problem } = await import("@/server/http/problem");
  const { today } = await import("./service");
  const { assessmentTargets, saveAssessmentTargets } = await import("./targets");
  type MemberContext = import("@/server/auth/context").MemberContext;
  type Merchant = typeof schema.merchant.$inferSelect;

  const TZ = "Asia/Kuala_Lumpur";
  const MIN = 60_000;
  const userIds: string[] = [];
  let merchantId = "";
  let admin: MemberContext;
  let lead: MemberContext;
  let agent: MemberContext;
  let shopA = "";
  const queue: Record<"q45" | "q700" | "q360", string> = { q45: "", q700: "", q360: "" };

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
    const ownerId = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id: ownerId, name: "看板测试管理员", email: `${ownerId}@test.invalid` });
    userIds.push(ownerId);
    const { merchant, membership } = await db().transaction((tx) => provisionMerchant(tx, { name: "今日看板测试商户", timezone: TZ, ownerUserId: ownerId }));
    merchantId = merchant.id;
    admin = ctxFor(merchant, membership.id, ownerId, "admin", null, "看板测试管理员");

    const caps = { chat: true, orders: true, piiMasked: false, productScope: false, cards: [], coupons: false, endSession: false, maxTextLength: 500 };
    const apps = new Map<string, string>();
    const addShop = async (platform: "shopee" | "tiktok", name: string, extra: Partial<typeof schema.shop.$inferInsert> = {}) => {
      if (!apps.has(platform)) {
        const [app] = await db()
          .insert(schema.platformApp)
          .values({ merchantId, platform, appKey: `app-${randomUUID()}`, secretEnc: encrypt("secret"), apiHost: "http://platform.test", region: "sg", status: "verified" })
          .returning();
        apps.set(platform, app.id);
      }
      const [shop] = await db()
        .insert(schema.shop)
        .values({ merchantId, platformAppId: apps.get(platform)!, platform, externalShopId: `s-${randomUUID()}`, name, market: "MY", accessTokenEnc: encrypt("t"), capabilities: caps, ...extra })
        .returning();
      return shop.id;
    };
    // Shopee 店铺指标里平台给的聊天回复率目标（百分数）：取未断开店铺的最高值作预填，断开的店不算
    const metric = (target: number) => ({ platformLabel: "Shopee 聊天回复率", basis: "账户健康当期值，不随周期变化", responseRate: 90, target });
    shopA = await addShop("shopee", "Today Shopee MY", { metrics: { "7d": metric(80), "30d": metric(85) } });
    const shopB = await addShop("tiktok", "Today TikTok MY");
    await addShop("shopee", "Today Shopee 已断开", { status: "disconnected", metrics: { "7d": metric(95) } });

    lead = await addMember(merchant, "lead", "看板测试组长", [shopA]);
    agent = await addMember(merchant, "agent", "看板测试员工", [shopA]);
    const agent2 = await addMember(merchant, "agent", "看板测试员工二", [shopA]);

    const local = new TZDate(Date.now(), TZ);
    const dayStart = new TZDate(local.getFullYear(), local.getMonth(), local.getDate(), 0, 0, 0, TZ).getTime();
    const now = Date.now();
    /** 今天（商户时区）0 点到现在之间的一刻，f 取 0 到 1 */
    const inToday = (f: number) => new Date(dayStart + Math.floor((now - dayStart) * f));

    /** 今天开始并已结束的一段：claimedBy 认领并在几分钟内回复，或 AI 自动接待并独立解决 */
    const closedSegment = async (shopId: string, platform: "shopee" | "tiktok", f: number, by: { claimedBy: string } | "ai") => {
      const start = inToday(f);
      const reply = inToday(f + 0.05);
      const claimedBy = by === "ai" ? null : by.claimedBy;
      const [conv] = await db()
        .insert(schema.conversation)
        .values({ merchantId, shopId, platform, externalConversationId: `c-${randomUUID()}`, buyerExternalId: "b", buyerName: "Buyer", handlingState: "closed", claimedBy, lastBuyerAt: start, lastAgentAt: reply })
        .returning();
      const [seg] = await db()
        .insert(schema.segment)
        .values({
          merchantId,
          conversationId: conv.id,
          stage: "presale",
          startedAt: start,
          firstBuyerAt: start,
          endedAt: reply,
          endReason: "resolved",
          openMode: by === "ai" ? "auto" : "off",
          aiReplied: by === "ai",
          aiResolved: by === "ai",
          humanReplied: !!claimedBy,
          firstHumanReplyAt: claimedBy ? reply : null,
          firstClaimedBy: claimedBy,
        })
        .returning();
      await db().update(schema.conversation).set({ currentSegmentId: seg.id }).where(eq(schema.conversation.id, conv.id));
      const msg = (senderRole: "buyer" | "agent" | "ai", sentAt: Date) => ({
        merchantId,
        conversationId: conv.id,
        segmentId: seg.id,
        externalMessageId: `m-${randomUUID()}`,
        direction: senderRole === "buyer" ? ("in" as const) : ("out" as const),
        senderRole,
        sentBy: senderRole === "agent" ? claimedBy : null,
        sendStatus: senderRole === "buyer" ? null : ("sent" as const),
        type: "text" as const,
        text: "hi",
        sentAt,
      });
      await db().insert(schema.message).values([msg("buyer", start), msg(by === "ai" ? "ai" : "agent", reply)]);
    };
    // 店铺 A：员工 2 段、同事 1 段、AI 1 段；店铺 B（组长、员工都不负责）：AI 3 段
    await closedSegment(shopA, "shopee", 0.1, { claimedBy: agent.membership.id });
    await closedSegment(shopA, "shopee", 0.3, { claimedBy: agent.membership.id });
    await closedSegment(shopA, "shopee", 0.5, { claimedBy: agent2.membership.id });
    await closedSegment(shopA, "shopee", 0.7, "ai");
    for (const f of [0.2, 0.4, 0.6]) await closedSegment(shopB, "tiktok", f, "ai");

    /** 处理中的会话：messages 为 [角色, 几分钟前]，按时间先后给 */
    const handling = async (claimedBy: string, messages: Array<["buyer" | "agent", number]>) => {
      const at = (ago: number) => new Date(now - ago * MIN);
      const buyer = messages.filter(([r]) => r === "buyer");
      const agentMsgs = messages.filter(([r]) => r === "agent");
      const [conv] = await db()
        .insert(schema.conversation)
        .values({
          merchantId,
          shopId: shopA,
          platform: "shopee",
          externalConversationId: `c-${randomUUID()}`,
          buyerExternalId: "b",
          buyerName: `Waiting ${messages[0][1]}`,
          handlingState: "human",
          claimedBy,
          lastBuyerAt: at(buyer[buyer.length - 1][1]),
          lastAgentAt: agentMsgs.length ? at(agentMsgs[agentMsgs.length - 1][1]) : null,
        })
        .returning();
      await db()
        .insert(schema.message)
        .values(
          messages.map(([role, ago]) => ({
            merchantId,
            conversationId: conv.id,
            externalMessageId: `m-${randomUUID()}`,
            direction: role === "buyer" ? ("in" as const) : ("out" as const),
            senderRole: role,
            sentBy: role === "agent" ? claimedBy : null,
            sendStatus: role === "buyer" ? null : ("sent" as const),
            type: "text" as const,
            text: "hi",
            sentAt: at(ago),
          })),
        );
      return conv.id;
    };
    const me = agent.membership.id;
    queue.q45 = await handling(me, [["buyer", 45]]);
    // 800 分钟前回过一次，之后买家连发两条：从 700 分钟前那条起算，还剩 20 分钟
    queue.q700 = await handling(me, [["buyer", 800], ["agent", 750], ["buyer", 700], ["buyer", 690]]);
    queue.q360 = await handling(me, [["buyer", 360]]);
    await handling(me, [["buyer", 100], ["agent", 90]]); // 已回复，不在队列
    await handling(agent2.membership.id, [["buyer", 500]]); // 同事名下
    await db().insert(schema.draft).values({ merchantId, conversationId: queue.q360, mode: "assist", text: "草稿", confidence: 0.8, status: "generated", model: "test", latencyMs: 1 });
  });

  afterAll(async () => {
    if (merchantId) await db().delete(schema.merchant).where(eq(schema.merchant.id, merchantId));
    if (userIds.length) await db().delete(schema.user).where(inArray(schema.user.id, userIds));
    await pool().end();
  });

  it("三种角色的范围：管理员看全部店，组长只看负责店铺，员工只看本人认领的段；考核目标线只给组长与管理员", async () => {
    const [a, l, g] = await Promise.all([today(admin), today(lead), today(agent)]);
    const segments = (r: typeof a) => r.metrics.find((m) => m.key === "segments")?.value;

    expect(a).toMatchObject({ role: "admin", shopCount: 2, scopeLabel: "全部 2 家店", assessmentProgress: null });
    expect(a.shops.map((s) => [s.name, s.segments])).toEqual([
      ["Today Shopee MY", 4],
      ["Today TikTok MY", 3],
    ]);
    expect(segments(a)).toBe(7);
    expect(a.aiSummary.aiResolved).toBe(4);
    expect(a.assessmentTargets).toHaveLength(6);
    // AI 用量只给管理员：新商户本期还没用过
    expect(a.usage).toMatchObject({ used: 0, perDay: 0 });
    expect(a.usage!.remaining).toBe(a.usage!.total);
    expect([l.usage, g.usage]).toEqual([null, null]);

    expect(l).toMatchObject({ role: "lead", shopCount: 1, scopeLabel: "负责 1 家店" });
    // 组长考核负责店铺的 AI 独立解决率：只有 1 段，还没设目标；管理员看每位组长
    expect(l.assessmentProgress).toEqual([{ platform: "shopee", metric: "ai_resolution_rate", target: null, actual: null, sample: 1, status: "no_target" }]);
    expect(a.leads).toEqual([{ membershipId: lead.membership.id, name: "看板测试组长", shopCount: 1, assessment: l.assessmentProgress }]);
    expect([l.leads, g.leads]).toEqual([null, null]);
    expect(l.shops.map((s) => [s.name, s.segments])).toEqual([["Today Shopee MY", 4]]);
    expect(segments(l)).toBe(4);
    expect(l.aiSummary.aiResolved).toBe(1);
    expect(l.assessmentTargets).toHaveLength(6);

    // 员工：同事认领的段与 AI 段都不算；指标按本月
    expect(g).toMatchObject({ role: "agent", shopCount: 1, scopeLabel: "负责 1 家店 · 只看本人", assessmentTargets: null });
    expect(g.shops.map((s) => [s.name, s.segments])).toEqual([["Today Shopee MY", 2]]);
    expect(segments(g)).toBe(2);
    expect(g.aiSummary).toMatchObject({ aiResolved: 0, recent: [], monthValue: null });
    // 员工只负责 Shopee 店：考核进度只列 Shopee 两项，还没设目标线
    expect(g.assessmentProgress?.map((p) => [p.platform, p.metric, p.status])).toEqual([
      ["shopee", "first_reply_avg_sec", "no_target"],
      ["shopee", "replied_12h_rate", "no_target"],
    ]);
  });

  it("等我回复：只算本人名下等回复的会话，最急一条从最早一条未回买家消息起算 12 小时", async () => {
    const g = await today(agent);
    const mine = g.todos.find((t) => t.key === "my_waiting");
    expect(mine).toMatchObject({ count: 3, href: "/wb?view=mine" });
    expect(mine?.detail).toMatch(/最急一条还剩 (19|20) 分/);
    expect(g.todos.find((t) => t.key === "my_drafts")?.count).toBe(1);
  });

  it("待办按角色给：员工四格带待我确认的知识，组长五格带质检与买家之声，管理员四格带平台指标", async () => {
    const [a, l, g] = await Promise.all([today(admin), today(lead), today(agent)]);
    expect(g.todos.map((t) => t.key)).toEqual(["my_waiting", "my_drafts", "my_tickets", "my_confirm"]);
    expect(l.todos.map((t) => t.key)).toEqual(["unclaimed_overdue", "review_backlog", "tickets_due", "quality_review", "voc_unclaimed"]);
    expect(a.todos.map((t) => t.key)).toEqual(["shop_health", "platform_below", "unmapped_products", "knowledge_backlog"]);
    expect([g.quality?.kind, l.quality?.kind, a.quality?.kind]).toEqual(["mine", "team", "team"]);
  });

  it("团队只给组长：负责店铺的成员按手上等回复的会话排，算出快超时的；本月带考核进度，组长本人看 AI 独立解决率", async () => {
    const [a, l, g] = await Promise.all([today(admin), today(lead), today(agent)]);
    expect([a.people, g.people]).toEqual([null, null]);
    expect(l.people?.[0]).toMatchObject({ membershipId: agent.membership.id, waiting: 3, late: 0, soon: 1, segments: 2 });
    expect(l.people?.map((p) => p.waiting)).toEqual([...(l.people ?? [])].map((p) => p.waiting).sort((x, y) => y - x));
    expect(l.people?.some((p) => p.membershipId === admin.membership.id)).toBe(false);
    // 员工只负责 Shopee 店，本月就是今天这 2 段；与员工自己看到的考核进度一致
    expect(l.people?.[0].month).toMatchObject({ segments: 2, replied12h: { num: 2, den: 2, rate: null }, quality: { pass: 0, total: 0 } });
    expect(l.people?.[0].month.assessment).toEqual(g.assessmentProgress);
    expect(l.people?.find((p) => p.membershipId === lead.membership.id)?.month.assessment).toEqual(l.assessmentProgress);
  });

  it("知识库只给组长、AI 帮我只给员工：缺口按负责店铺里 AI 没把握转人工的段归类", async () => {
    const [conv] = await db().select({ id: schema.conversation.id }).from(schema.conversation).where(eq(schema.conversation.id, queue.q45));
    const [seg] = await db()
      .insert(schema.segment)
      .values({ merchantId, conversationId: conv.id, stage: "presale", startedAt: new Date(Date.now() - MIN), openMode: "auto", aiReplied: true, handedOff: true, firstClaimedBy: agent.membership.id })
      .returning();
    await db().update(schema.conversation).set({ currentSegmentId: seg.id, handoffReason: "low_confidence" }).where(eq(schema.conversation.id, conv.id));
    try {
      const [a, l, g] = await Promise.all([today(admin), today(lead), today(agent)]);
      expect([a.knowledge, g.knowledge, a.aiHelp, l.aiHelp]).toEqual([null, null, null, null]);
      expect(l.knowledge).toEqual({ qaPublished: 0, cardsPublished: 0, added: 0, pending: 0, gaps: { segments: 1, items: [{ key: "none", label: "还没归类", count: 1 }] } });
      expect(l.aiSummary.handoffTop).toEqual([expect.objectContaining({ reason: "low_confidence", count: 1 })]);
      expect(g.aiHelp).toEqual({ draftsSent: 0, draftsEditedSent: 0, aiFirst: 1, asked: 0 });
    } finally {
      await db().update(schema.conversation).set({ currentSegmentId: null, handoffReason: null }).where(eq(schema.conversation.id, conv.id));
      await db().delete(schema.segment).where(eq(schema.segment.id, seg.id));
    }
  });

  it("引导销售额：下单前 7 天内最后人工回复的人算一单；付款前取消的不算 GMV，付款后取消与已退的只从净额里去掉", async () => {
    const HOUR = 60 * MIN;
    const now = Date.now();
    const me = agent.membership.id;
    const mate = (await today(lead)).people!.find((p) => p.name === "看板测试员工二")!.membershipId;
    const buyer = `gmv-${randomUUID()}`;
    const [conv] = await db().insert(schema.conversation).values({ merchantId, shopId: shopA, platform: "shopee", externalConversationId: buyer, buyerExternalId: buyer, buyerName: "GMV", handlingState: "closed" }).returning();
    const reply = (sentBy: string, ago: number) => ({ merchantId, conversationId: conv.id, externalMessageId: `m-${randomUUID()}`, direction: "out" as const, senderRole: "agent" as const, sentBy, sendStatus: "sent" as const, type: "text" as const, text: "hi", sentAt: new Date(now - ago * HOUR) });
    await db().insert(schema.message).values([reply(me, 200), reply(me, 30), reply(mate, 10)]);
    const order = (ago: number, total: string, extra: Partial<typeof schema.order.$inferInsert> = {}) => ({
      merchantId, shopId: shopA, platform: "shopee" as const, externalOrderId: `o-${randomUUID()}`, buyerExternalId: buyer, platformStatus: "COMPLETED", statusGroup: "completed" as const, totalAmount: total, currency: "CNY", payment: { paidAt: new Date(now).toISOString() }, platformCreatedAt: new Date(now - ago * HOUR), ...extra,
    });
    const orders = [
      order(20, "100"),
      order(20, "50", { statusGroup: "cancelled" }),
      order(20, "7", { statusGroup: "cancelled", payment: null }),
      order(20, "9", { statusGroup: "unpaid", payment: null }),
      order(20, "30", { externalOrderId: `${buyer}-r` }),
      order(5, "1000"), // 同事最后回复
      order(31, "5000"), // 上一次回复在 7 天以前
    ];
    await db().insert(schema.order).values(orders);
    await db().insert(schema.afterSale).values([
      { merchantId, shopId: shopA, platform: "shopee", kind: "return", externalId: "r1", externalOrderId: `${buyer}-r`, platformStatus: "ACCEPTED", amount: "10", currency: "CNY" },
      { merchantId, shopId: shopA, platform: "shopee", kind: "return", externalId: "r2", externalOrderId: `${buyer}-r`, platformStatus: "CANCELLED", amount: "20", currency: "CNY" },
    ]);
    try {
      const { guidedSales } = await import("./sales");
      const s = await guidedSales(lead, { start: new Date(now - 40 * HOUR), end: new Date(now + HOUR) });
      expect(s.of(me)).toMatchObject({ orders: 3, gmv: { cny: 180 }, net: { cny: 120 } });
      expect(s.of(mate)).toMatchObject({ orders: 1, gmv: { cny: 1000 }, net: { cny: 1000 } });
      expect(s.total).toMatchObject({ orders: 4, gmv: { cny: 1180 } });
      expect((await guidedSales({ ...lead, shopIds: [randomUUID()] }, { start: new Date(now - 40 * HOUR), end: new Date(now) })).total.orders).toBe(0);
    } finally {
      await db().delete(schema.afterSale).where(eq(schema.afterSale.merchantId, merchantId));
      await db().delete(schema.order).where(eq(schema.order.merchantId, merchantId));
      await db().delete(schema.conversation).where(eq(schema.conversation.id, conv.id));
    }
  });

  it("按店铺对比与按人统计：范围跟着调用者和所选店铺走；看不到的店 404；没接过会话但手上有未结工单的人也列出", async () => {
    const { dashboardPeople, dashboardShops } = await import("@/server/dashboard/breakdown");
    const { dashboard, narrowToShop } = await import("@/server/dashboard/service");
    const all = await dashboardShops(admin, { preset: "today" });
    expect(all.shops.map((s) => [s.name, s.segments, s.aiResolved.num])).toEqual([["Today Shopee MY", 4, 1], ["Today TikTok MY", 3, 3]]);
    expect((await dashboardShops(lead, { preset: "today" })).shops.map((s) => s.name)).toEqual(["Today Shopee MY"]);
    const shopB = all.shops[1].shopId;
    expect((await dashboard(narrowToShop(admin, shopB), { preset: "today" })).kpis.segments).toBe(3);
    expect(() => narrowToShop(lead, shopB)).toThrow(Problem);

    const due = (h: number) => new Date(Date.now() + h * 60 * MIN);
    const ticket = (assigneeId: string, status: "in_progress" | "resolved", dueAt: Date | null) => ({ merchantId, number: `T-${randomUUID().slice(0, 8)}`, type: "internal" as const, origin: "manual" as const, dedupeKey: `k-${randomUUID()}`, shopId: shopA, platform: "shopee" as const, status, dueAt, resolvedAt: status === "resolved" ? new Date(Date.now() - 90 * 86_400_000) : null, assigneeId });
    await db().insert(schema.ticket).values([ticket(lead.membership.id, "in_progress", due(-1)), ticket(lead.membership.id, "in_progress", due(5)), ticket(lead.membership.id, "in_progress", null), ticket(agent.membership.id, "resolved", null)]);
    try {
      const { people } = await dashboardPeople(admin, { preset: "today" });
      const of = (id: string) => people.find((p) => p.membershipId === id);
      expect(of(agent.membership.id)).toMatchObject({ role: "agent", segments: 2, openTickets: 0, overdueTickets: 0 });
      expect(of(lead.membership.id)).toMatchObject({ role: "lead", segments: 0, openTickets: 3, overdueTickets: 1 });
      expect(of(lead.membership.id)!.assessment!.map((p) => p.metric)).toEqual(["ai_resolution_rate"]);
      expect(people.map((p) => p.segments)).toEqual(people.map((p) => p.segments).sort((x, y) => y - x));
      // 只看另一家店：这几个人都没在那边接过会话，也没有工单
      expect((await dashboardPeople(admin, { preset: "today" }, shopB)).people).toEqual([]);
      await expect(dashboardPeople(lead, { preset: "today" }, shopB)).rejects.toThrow(Problem);
    } finally {
      await db().delete(schema.ticket).where(eq(schema.ticket.merchantId, merchantId));
    }
  });

  it("转化率：分母是本人人工回复过的买家（同店同一买家只算一个），分子是回复后 7 天内下单付款、且最后回复的是本人的", async () => {
    const { buyerConversion } = await import("./sales");
    const HOUR = 60 * MIN;
    const now = Date.now();
    const me = agent.membership.id;
    const mate = lead.membership.id;
    const convs: string[] = [];
    /** replies：谁、几小时前回；orders：几小时前下单、是否付款 */
    const buyer = async (replies: [string, number][], orders: [number, boolean][]) => {
      const key = `cv-${randomUUID()}`;
      const [conv] = await db().insert(schema.conversation).values({ merchantId, shopId: shopA, platform: "shopee", externalConversationId: key, buyerExternalId: key, buyerName: "CV", handlingState: "closed" }).returning();
      convs.push(conv.id);
      await db().insert(schema.message).values(replies.map(([sentBy, ago]) => ({ merchantId, conversationId: conv.id, externalMessageId: `m-${randomUUID()}`, direction: "out" as const, senderRole: "agent" as const, sentBy, sendStatus: "sent" as const, type: "text" as const, text: "hi", sentAt: new Date(now - ago * HOUR) })));
      if (orders.length)
        await db().insert(schema.order).values(orders.map(([ago, paid]) => ({ merchantId, shopId: shopA, platform: "shopee" as const, externalOrderId: `o-${randomUUID()}`, buyerExternalId: key, platformStatus: "X", statusGroup: paid ? ("completed" as const) : ("unpaid" as const), totalAmount: "10", currency: "CNY", platformCreatedAt: new Date(now - ago * HOUR) })));
    };
    await buyer([[me, 400], [me, 399]], [[390, true], [380, true]]); // 回两次、下两单，都只算一位
    await buyer([[me, 400]], [[390, false]]); // 没付款
    await buyer([[me, 400]], [[200, true]]); // 超过 7 天
    await buyer([[me, 400], [mate, 395]], [[390, true]]); // 同事最后回复，算同事
    await buyer([[me, 400]], [[300, true]]); // 范围结束后才下单，仍在 7 天内
    try {
      const of = await buyerConversion(lead, { start: new Date(now - 410 * HOUR), end: new Date(now - 350 * HOUR) });
      expect(of(me)).toMatchObject({ num: 2, den: 5 });
      expect(of(mate)).toMatchObject({ num: 1, den: 1 });
      const none = await buyerConversion({ ...lead, shopIds: [] }, { start: new Date(now - 410 * HOUR), end: new Date(now) });
      expect(none(me)).toMatchObject({ num: 0, den: 0 });
    } finally {
      await db().delete(schema.order).where(eq(schema.order.merchantId, merchantId));
      await db().delete(schema.conversation).where(inArray(schema.conversation.id, convs));
    }
  });

  it("知识贡献：提交与审核按本月算，用量按名下知识算；用过 3 次且原样发出率到 80% 才算有效贡献", async () => {
    const me = agent.membership.id;
    const [card] = await db().insert(schema.experienceCard).values({ merchantId, title: "卡", stage: "any", conditions: ["x"], conditionMode: "all", steps: [], source: "member", createdBy: lead.membership.id, publishedAt: new Date() }).returning();
    const [qa] = await db().insert(schema.knowledgeQa).values({ merchantId, questions: ["q"], answer: "a", stage: "any", status: "published", source: "import", reviewedBy: lead.membership.id, reviewedAt: new Date(), publishedAt: new Date() }).returning();
    const [task] = await db()
      .insert(schema.learningTask)
      .values({ merchantId, shopId: shopA, conversationId: queue.q45, source: "member", submittedBy: me, messages: [], productStatus: "none", stage: "any", status: "published", result: "new_card", reviewedBy: lead.membership.id, reviewedAt: new Date(), publishedCardId: card.id })
      .returning();
    const draft = (status: "sent" | "edited_sent" | "superseded", byCard: boolean) => ({ merchantId, conversationId: queue.q360, mode: "assist" as const, text: "t", confidence: 0.9, status, model: "test", latencyMs: 1, ...(byCard ? { cardId: card.id } : { citations: [{ n: 1, kind: "qa" as const, qaId: qa.id, name: "q" }] }) });
    const drafts = await db()
      .insert(schema.draft)
      .values([draft("sent", true), draft("sent", true), draft("sent", true), draft("superseded", true), draft("sent", false), draft("sent", false), draft("edited_sent", false)])
      .returning({ id: schema.draft.id });
    try {
      const [l, g] = await Promise.all([today(lead), today(agent)]);
      expect(l.knowledgeCredit).toBeNull();
      expect(g.knowledgeCredit).toMatchObject({ card: { submitted: 1, reviewed: 0, owned: 1, used: 3, valid: 1 }, qa: { submitted: 0, reviewed: 0, owned: 0, used: 0, valid: 0 } });
      // 组长：卡从学习任务发布，算审核不算提交；问答 3 次里改过 1 次，不到 80%
      expect(l.people?.find((p) => p.membershipId === lead.membership.id)?.month.knowledge).toMatchObject({ card: { submitted: 0, reviewed: 1, owned: 1, used: 3, valid: 1 }, qa: { submitted: 0, reviewed: 1, owned: 1, used: 3, asIs: { num: 2, den: 3 }, valid: 0 } });
    } finally {
      await db().delete(schema.draft).where(inArray(schema.draft.id, drafts.map((d) => d.id)));
      await db().delete(schema.learningTask).where(eq(schema.learningTask.id, task.id));
      await db().delete(schema.experienceCard).where(eq(schema.experienceCard.id, card.id));
      await db().delete(schema.knowledgeQa).where(eq(schema.knowledgeQa.id, qa.id));
    }
  });

  it("平台指标：回复率低于目标、店铺表现没达标的店计入管理员待办，没有目标或没有值的不算", async () => {
    const [before] = await db().select({ metrics: schema.shop.metrics }).from(schema.shop).where(eq(schema.shop.id, shopA));
    const kpi = (met: boolean | null) => ({ value: met === null ? null : 1, target: 5, comparator: "<", unit: 2, met });
    const metric = { platformLabel: "Shopee 聊天回复率", basis: "", responseRate: 64, target: 70, kpis: { lateShipmentRate: kpi(false), cancellationRate: kpi(true), returnRefundRate: kpi(null) } };
    await db().update(schema.shop).set({ metrics: { "7d": metric } }).where(eq(schema.shop.id, shopA));
    try {
      const a = await today(admin);
      expect(a.shops.find((s) => s.shopId === shopA)).toMatchObject({ platformRate: { value: 64, target: 70, below: true }, kpisBelow: ["迟发率"] });
      expect(a.todos.find((t) => t.key === "platform_below")).toMatchObject({ count: 1, detail: "Today Shopee MY 回复率、迟发率" });
    } finally {
      await db().update(schema.shop).set({ metrics: before.metrics }).where(eq(schema.shop.id, shopA));
    }
  });

  it("考核目标线：六项都在、没保存过的 Shopee 回复率带预填；最后保存生效；同一项重复提交 422；值变了才写审计", async () => {
    const keys = (list: Awaited<ReturnType<typeof assessmentTargets>>) => list.map((x) => `${x.platform}:${x.metric}`);
    const initial = await assessmentTargets(merchantId);
    expect(keys(initial)).toEqual(["shopee:first_reply_avg_sec", "shopee:replied_12h_rate", "shopee:ai_resolution_rate", "tiktok:first_reply_avg_sec", "tiktok:replied_12h_rate", "tiktok:ai_resolution_rate"]);
    expect(initial.map((x) => [x.targetValue, x.suggestedValue, x.updatedByName])).toEqual([
      [null, null, null],
      [null, 0.85, null],
      [null, null, null],
      [null, null, null],
      [null, null, null],
      [null, null, null],
    ]);

    const dup = { platform: "shopee" as const, metric: "first_reply_avg_sec" as const, targetValue: 60 };
    expect(await problemOf(saveAssessmentTargets(admin, { targets: [dup, { ...dup, targetValue: 90 }] }))).toMatchObject({ status: 422, type: "validation" });

    // 组长只能改 12 小时回复率，带了别的项整单拒绝
    for (const metric of ["first_reply_avg_sec", "ai_resolution_rate"] as const)
      expect(await problemOf(saveAssessmentTargets(lead, { targets: [{ platform: "shopee", metric: "replied_12h_rate", targetValue: 0.5 }, { platform: "shopee", metric, targetValue: 1 }] }))).toMatchObject({ status: 403 });
    await saveAssessmentTargets(lead, { targets: [{ platform: "shopee", metric: "replied_12h_rate", targetValue: 0.9 }] });
    await saveAssessmentTargets(admin, { targets: [{ platform: "shopee", metric: "first_reply_avg_sec", targetValue: 300 }] });
    const { targets } = await saveAssessmentTargets(admin, {
      targets: [
        { platform: "shopee", metric: "first_reply_avg_sec", targetValue: 240 },
        { platform: "shopee", metric: "replied_12h_rate", targetValue: 0.9 },
      ],
    });
    expect(keys(targets)).toEqual(keys(initial));
    expect(targets.slice(0, 2).map((x) => [x.targetValue, x.suggestedValue, x.updatedByName])).toEqual([
      [240, null, "看板测试管理员"],
      [0.9, null, "看板测试管理员"],
    ]);

    const audits = await db()
      .select({ by: schema.auditLog.actorMembershipId, summary: schema.auditLog.summary, data: schema.auditLog.data })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.merchantId, merchantId), eq(schema.auditLog.action, "assessment_target_updated")));
    const who = (id: string | null) => (id === lead.membership.id ? "lead" : id === admin.membership.id ? "admin" : id);
    const rows = audits.map((r) => ({ by: who(r.by), ...r.data }));
    expect(rows).toHaveLength(3);
    expect(rows).toEqual(
      expect.arrayContaining([
        { by: "admin", platform: "shopee", metric: "first_reply_avg_sec", before: null, after: 300 },
        { by: "lead", platform: "shopee", metric: "replied_12h_rate", before: null, after: 0.9 },
        { by: "admin", platform: "shopee", metric: "first_reply_avg_sec", before: 300, after: 240 },
      ]),
    );
    expect(audits.map((r) => r.summary)).toContain("考核目标线：Shopee 人工首响上限 300 秒 → 240 秒");
  });

  it("样本不足：本月本人 12 小时回复率分母不到 10 时为 null，考核进度记为样本不足、不给实际值", async () => {
    const g = await today(agent);
    expect(g.metrics.find((m) => m.key === "replied_12h_rate")).toMatchObject({ value: null, sample: 2 });
    expect(g.assessmentProgress).toEqual([
      expect.objectContaining({ platform: "shopee", metric: "first_reply_avg_sec", target: 240, actual: null, status: "insufficient" }),
      { platform: "shopee", metric: "replied_12h_rate", target: 0.9, actual: null, sample: 2, status: "insufficient" },
    ]);
    // 组长、管理员按近 7 天，团队样本同样不到 10
    const l = await today(lead);
    expect(l.metrics.find((m) => m.key === "replied_12h_rate")).toMatchObject({ value: null, sample: 4 });
    expect(l.shops[0].replied12h).toMatchObject({ num: 4, den: 4, rate: null });
  });
});
