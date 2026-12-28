// 平台规则全量检查与命中（FLOW-QUALITY、REQ-OPS-001）。要数据库：
// 没被抽中的段也查：客服发的站外引导算本人、AI 发的算 AI、没人回复的「12 小时未回复」算没人；结束不满 12 小时、回补段不查；
// 通知按算谁的发给本人与组长、管理员；重复查不重复记、不重复通知；查满一批时只推进到这批最后一段。
// 组长列表只含负责店铺，员工 403；辅导只对客服的命中、自己的命中 403、关过的再关 409；报判错改成误判并写审计；
// 客服异议只对本人未关闭的命中，只通知一次；样本复核判「规则误判」时同段命中一并关闭；本人的命中出现在「我的质检」。
// 怎么跑：set -a && . ./.env && set +a && pnpm exec vitest run src/server/quality/hits.test.ts；造的商户、账号在 afterAll 删除。
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { qualityReviewBody } from "@/contracts/quality";
import { can, permissionsFor, type Role } from "@/lib/permissions";

describe.skipIf(!process.env.DATABASE_URL)("平台规则全量检查与命中（需要数据库）", async () => {
  const { db, pool, schema } = await import("@/server/db/client");
  const { encrypt } = await import("@/server/core/crypto");
  const { provisionMerchant } = await import("@/server/merchants/provision");
  const { Problem } = await import("@/server/http/problem");
  const { coachHit, disputeHit, getHit, listHits, reportHit, scanRuleHits } = await import("./hits");
  const { myQuality, qualitySummary, reviewSample } = await import("./service");
  type MemberContext = import("@/server/auth/context").MemberContext;
  type Merchant = typeof schema.merchant.$inferSelect;

  const TZ = "Asia/Kuala_Lumpur";
  const MIN = 60_000;
  const now = new Date();
  const BASE = now.getTime() - 2 * 24 * 3600_000;
  const WHATSAPP = "Please add me on WhatsApp +60 12-345 6789, it is faster there.";
  const userIds: string[] = [];
  let merchant: Merchant;
  let admin: MemberContext;
  let lead: MemberContext;
  let agent1: MemberContext;
  let agent2: MemberContext;
  let shopA = "";
  const seg = { agent: "", ai: "", none: "", own: "", open: "", sampled: "", recent: "", backfilled: "" };

  function ctxFor(m: Merchant, membershipId: string, userId: string, role: Role, shopIds: string[] | null, name: string): MemberContext {
    const isOwner = role === "admin" && m.ownerUserId === userId;
    return {
      requestId: "req_test",
      ip: "127.0.0.1",
      userAgent: null,
      user: { id: userId, name, email: `${userId}@test.invalid`, twoFactorEnabled: false },
      session: { id: "s", createdAt: new Date() },
      merchant: m,
      membership: { id: membershipId, role, status: "active" },
      isOwner,
      shopIds,
      twoFactorRequired: false,
      actor: { kind: "member", merchantId: m.id, membershipId, userId, name, requestId: "req_test" },
      can: (p) => can(role, isOwner, p),
      permissions: permissionsFor(role, isOwner),
    };
  }

  async function addMember(role: Role, name: string, shopIds: string[]) {
    const userId = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id: userId, name, email: `${userId}@test.invalid` });
    userIds.push(userId);
    const [m] = await db().insert(schema.membership).values({ merchantId: merchant.id, userId, role }).returning();
    await db().insert(schema.membershipShop).values(shopIds.map((shopId) => ({ membershipId: m.id, shopId })));
    return ctxFor(merchant, m.id, userId, role, shopIds, name);
  }

  async function problemOf(p: Promise<unknown>): Promise<{ type: string; detail: string | undefined }> {
    try {
      await p;
    } catch (e) {
      if (e instanceof Problem) return { type: e.type, detail: e.detail };
      throw e;
    }
    throw new Error("没有抛出 Problem");
  }

  /** 一段会话：买家问一句；reply 给出时一分钟后本方回复。endedAt 默认两天前 */
  async function makeSegment(minute: number, reply: { role: "agent" | "ai"; by?: string; text: string } | null, opts: { endReason?: "resolved" | "idle"; backfilled?: boolean; at?: number } = {}) {
    const start = new Date(opts.at ?? BASE + minute * MIN);
    const [conv] = await db()
      .insert(schema.conversation)
      .values({ merchantId: merchant.id, shopId: shopA, platform: "shopee", externalConversationId: `c-${randomUUID()}`, buyerExternalId: `b-${randomUUID()}`, buyerName: `Buyer ${minute}`, handlingState: "closed" })
      .returning();
    const [s] = await db()
      .insert(schema.segment)
      .values({ merchantId: merchant.id, conversationId: conv.id, stage: "presale", startedAt: start, firstBuyerAt: start, endedAt: new Date(start.getTime() + 5 * MIN), endReason: opts.endReason ?? "resolved", backfilled: opts.backfilled ?? false })
      .returning();
    const base = { merchantId: merchant.id, conversationId: conv.id, segmentId: s.id, type: "text" as const };
    await db()
      .insert(schema.message)
      .values({ ...base, externalMessageId: `m-${randomUUID()}`, direction: "in", senderRole: "buyer", text: "Can I pay outside Shopee?", sentAt: start });
    if (reply) {
      await db()
        .insert(schema.message)
        .values({ ...base, externalMessageId: `m-${randomUUID()}`, direction: "out", senderRole: reply.role, sentBy: reply.by ?? null, sendStatus: "sent", text: reply.text, sentAt: new Date(start.getTime() + MIN) });
    }
    return { segmentId: s.id, conversationId: conv.id, endedAt: new Date(start.getTime() + 5 * MIN) };
  }

  const hitsOf = (segmentId: string) => db().select().from(schema.qualityRuleHit).where(eq(schema.qualityRuleHit.segmentId, segmentId));
  const hitOf = async (segmentId: string) => (await hitsOf(segmentId))[0];
  const notices = (membershipId: string) =>
    db()
      .select()
      .from(schema.notification)
      .where(and(eq(schema.notification.membershipId, membershipId), inArray(schema.notification.event, ["quality_rule_hit", "quality_result"])));
  const cursor = async () => (await db().select().from(schema.qualityRuleScan).where(eq(schema.qualityRuleScan.merchantId, merchant.id)))[0];
  const resetCursor = () => db().delete(schema.qualityRuleScan).where(eq(schema.qualityRuleScan.merchantId, merchant.id));

  beforeAll(async () => {
    const ownerId = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id: ownerId, name: "命中测试管理员", email: `${ownerId}@test.invalid` });
    userIds.push(ownerId);
    const created = await db().transaction((tx) => provisionMerchant(tx, { name: "命中测试商户", timezone: TZ, ownerUserId: ownerId }));
    merchant = created.merchant;
    admin = ctxFor(merchant, created.membership.id, ownerId, "admin", null, "命中测试管理员");

    const [app] = await db()
      .insert(schema.platformApp)
      .values({ merchantId: merchant.id, platform: "shopee", appKey: `app-${randomUUID()}`, secretEnc: encrypt("secret"), apiHost: "http://platform.test", region: "sg", status: "verified" })
      .returning();
    const caps = { chat: true, orders: true, piiMasked: false, productScope: false, cards: [], coupons: false, endSession: false, maxTextLength: 500 };
    const [shop] = await db()
      .insert(schema.shop)
      .values({ merchantId: merchant.id, platformAppId: app.id, platform: "shopee", externalShopId: `s-${randomUUID()}`, name: "命中 A 店", market: "MY", accessTokenEnc: encrypt("t"), capabilities: caps })
      .returning();
    shopA = shop.id;

    lead = await addMember("lead", "命中测试组长", [shopA]);
    agent1 = await addMember("agent", "命中测试员工一", [shopA]);
    agent2 = await addMember("agent", "命中测试员工二", [shopA]);

    seg.agent = (await makeSegment(0, { role: "agent", by: agent1.membership.id, text: WHATSAPP })).segmentId;
    seg.ai = (await makeSegment(10, { role: "ai", text: WHATSAPP })).segmentId;
    seg.none = (await makeSegment(20, null, { endReason: "idle" })).segmentId;
    seg.own = (await makeSegment(30, { role: "agent", by: lead.membership.id, text: WHATSAPP })).segmentId;
    seg.open = (await makeSegment(40, { role: "agent", by: agent1.membership.id, text: WHATSAPP })).segmentId;
    seg.sampled = (await makeSegment(50, { role: "agent", by: agent1.membership.id, text: WHATSAPP })).segmentId;
    // 不查：结束不满 12 小时的、回补段
    seg.recent = (await makeSegment(0, { role: "agent", by: agent1.membership.id, text: WHATSAPP }, { at: now.getTime() - 60 * MIN })).segmentId;
    seg.backfilled = (await makeSegment(60, { role: "agent", by: agent1.membership.id, text: WHATSAPP }, { backfilled: true })).segmentId;
  });

  afterAll(async () => {
    if (merchant) await db().delete(schema.merchant).where(eq(schema.merchant.id, merchant.id));
    if (userIds.length) await db().delete(schema.user).where(inArray(schema.user.id, userIds));
    await pool().end();
  });

  it("查满一批时只推进到这批最后一段的结束时间，下一轮接着查", async () => {
    expect(await scanRuleHits(merchant, now, 2)).toEqual({ segments: 2, hits: 2 });
    const [a] = await db().select({ endedAt: schema.segment.endedAt }).from(schema.segment).where(eq(schema.segment.id, seg.ai));
    expect((await cursor()).scannedTo.getTime()).toBe(a.endedAt!.getTime());
    // 下一轮从第二段的结束时间起，第二段再查一次但不重复记
    expect(await scanRuleHits(merchant, now, 2)).toEqual({ segments: 2, hits: 1 });
    await resetCursor();
    await db().delete(schema.qualityRuleHit).where(eq(schema.qualityRuleHit.merchantId, merchant.id));
    await db().delete(schema.notification).where(eq(schema.notification.merchantId, merchant.id));
  });

  it("全量检查：没抽中的段也查，按发出的人记命中并通知；不满 12 小时与回补段不查；查到现在往前 12 小时", async () => {
    expect(await scanRuleHits(merchant, now)).toEqual({ segments: 6, hits: 6 });
    expect(await hitOf(seg.agent)).toMatchObject({ rule: "off_platform", side: "agent", memberId: agent1.membership.id, senderRole: "agent", status: "open", shopId: shopA });
    expect(await hitOf(seg.ai)).toMatchObject({ rule: "off_platform", side: "ai", memberId: null, senderRole: "ai" });
    expect(await hitOf(seg.none)).toMatchObject({ rule: "no_reply_12h", side: "none", memberId: null, senderRole: "buyer" });
    expect(await hitsOf(seg.recent)).toEqual([]);
    expect(await hitsOf(seg.backfilled)).toEqual([]);
    expect((await cursor()).scannedTo.getTime()).toBe(now.getTime() - 12 * 3600_000);

    // 员工一：本人三段（agent、open、sampled）；组长：员工一的三段、没人回复的一段，加上本人发的那段；管理员：AI 那段
    expect((await notices(agent1.membership.id)).map((n) => n.link)).toEqual(["/quality", "/quality", "/quality"]);
    expect(await notices(lead.membership.id)).toHaveLength(5);
    const adminNotes = await notices(admin.membership.id);
    expect(adminNotes.some((n) => n.title.startsWith("质检：AI 回复命中平台规则"))).toBe(true);
    expect(await notices(agent2.membership.id)).toEqual([]);
  });

  it("重复查不重复记、不重复通知；游标已到头时一段不查", async () => {
    expect(await scanRuleHits(merchant, now)).toEqual({ segments: 0, hits: 0 });
    const before = (await notices(agent1.membership.id)).length;
    await resetCursor();
    expect(await scanRuleHits(merchant, now)).toEqual({ segments: 6, hits: 0 });
    expect(await notices(agent1.membership.id)).toHaveLength(before);
  });

  it("列表：组长看负责店铺的命中、可辅导的只有客服的，员工 403；待处理数与未关闭一致", async () => {
    expect(await problemOf(listHits(agent1, { status: "open", weeks: 1 }))).toMatchObject({ type: "forbidden" });
    const l = await listHits(lead, { status: "open", weeks: 1 });
    expect(l.items).toHaveLength(6);
    expect(l.counts).toEqual({ open: 6, total: 6 });
    const agentHit = l.items.find((x) => x.memberId === agent1.membership.id)!;
    expect(agentHit).toMatchObject({ side: "agent", memberName: "命中测试员工一", canCoach: true, canReport: true });
    expect(l.items.find((x) => x.side === "ai")).toMatchObject({ canCoach: false, canReport: true });
    expect(l.items.find((x) => x.memberId === lead.membership.id)).toMatchObject({ canCoach: false, canReport: false });
    expect(l.items.map((x) => x.id)).toContain((await hitOf(seg.agent)).id);
    expect((await qualitySummary(lead)).openHits).toBe(6);
  });

  it("辅导与报判错：只有客服的命中能辅导、自己的 403、关过的 409；报判错改成误判；都写审计", async () => {
    const agentHit = await hitOf(seg.agent);
    const aiHit = await hitOf(seg.ai);
    const noneHit = await hitOf(seg.none);
    const ownHit = await hitOf(seg.own);

    expect(await problemOf(coachHit(agent1, agentHit.id))).toMatchObject({ type: "forbidden" });
    expect(await problemOf(coachHit(lead, aiHit.id))).toMatchObject({ type: "not-allowed", detail: "只有客服发出的命中能标一对一辅导。" });
    expect(await problemOf(coachHit(lead, ownHit.id))).toMatchObject({ type: "forbidden", detail: "自己的命中由其他能复核的人或管理员处理。" });
    expect(await coachHit(admin, ownHit.id)).toMatchObject({ status: "coached", closedByName: "命中测试管理员" });

    expect(await coachHit(lead, agentHit.id)).toMatchObject({ status: "coached", closedByName: "命中测试组长", canCoach: false, canReport: false });
    expect(await problemOf(coachHit(admin, agentHit.id))).toMatchObject({ type: "not-allowed", detail: "这条命中已经关闭了。" });
    expect(await reportHit(lead, noneHit.id)).toMatchObject({ status: "dismissed" });

    const logs = await db()
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.merchantId, merchant.id), inArray(schema.auditLog.targetId, [agentHit.id, noneHit.id, ownHit.id])));
    expect(logs.map((x) => x.action).sort()).toEqual(["quality.rule_coached", "quality.rule_coached", "quality.rule_reported"]);
    expect((await listHits(lead, { status: "all", weeks: 1 })).counts).toEqual({ open: 3, total: 5 });
  });

  it("客服异议：只对本人未关闭的命中，通知组长一次；别人的 404；详情带原文", async () => {
    const openHit = await hitOf(seg.open);
    const before = (await notices(lead.membership.id)).length;
    const first = await disputeHit(agent1, openHit.id);
    expect(first.disputedAt).not.toBeNull();
    expect((await disputeHit(agent1, openHit.id)).disputedAt).toBe(first.disputedAt);
    expect(await notices(lead.membership.id)).toHaveLength(before + 1);

    expect((await problemOf(disputeHit(agent2, openHit.id))).type).toBe("not-found");
    expect(await problemOf(disputeHit(agent1, (await hitOf(seg.agent)).id))).toMatchObject({ type: "not-allowed" });

    const d = await getHit(agent1, openHit.id);
    expect(d.transcript.map((m) => m.from)).toEqual(["buyer", "agent"]);
    expect((await problemOf(getHit(agent2, openHit.id))).type).toBe("not-found");
  });

  it("样本复核判「规则误判」时同段命中一并关闭；本人的命中出现在「我的质检」，误判的不算", async () => {
    const [segRow] = await db().select().from(schema.segment).where(eq(schema.segment.id, seg.sampled));
    const hit = await hitOf(seg.sampled);
    const [sample] = await db()
      .insert(schema.qualitySample)
      .values({
        merchantId: merchant.id,
        shopId: shopA,
        conversationId: segRow.conversationId,
        segmentId: seg.sampled,
        memberId: agent1.membership.id,
        day: hit.day,
        segmentEndedAt: segRow.endedAt!,
        ruleHits: [{ rule: "off_platform", messageId: hit.messageId, senderRole: "agent", excerpt: hit.excerpt, at: hit.at.toISOString() }],
        ruleCheckedAt: now,
      })
      .returning();
    await reviewSample(lead, sample.id, qualityReviewBody.parse({ version: 1, rule: "dismissed", fact: "correct", attribution: null, note: "" }));
    expect(await hitOf(seg.sampled)).toMatchObject({ status: "dismissed", closedByName: "命中测试组长" });

    const mine = await myQuality(agent1);
    expect(mine.hits.map((h) => h.id).sort()).toEqual([(await hitOf(seg.agent)).id, (await hitOf(seg.open)).id].sort());
    expect(mine.totals.ruleHits).toBe(2);
    expect(mine.hits.every((h) => !h.canCoach && !h.canReport)).toBe(true);
  });
});
