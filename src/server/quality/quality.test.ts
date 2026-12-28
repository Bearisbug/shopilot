// 质检复核服务与接口（FLOW-QUALITY、REQ-OPS-001）。
// 不要数据库：复核提交校验（答错要选归属、非答错不选归属、答错或确认违规要写说明、说明字数上限、版本号）；16 个路由文件导出的方法、auth: "member" 且不带 perm。
// 要数据库：员工调列表、概览、复核、初判都 403；组长只看负责店铺、读别的店 404；有规则命中不判规则、没命中却判规则、纯人工段归给 AI 都 422；
// 组长复核自己被抽到的样本 403；已初判过再触发 409；保存后记复核人、时间、版本 +1 并写审计，旧版本再提交 409；
// 员工的本人结果只含自己已复核的、需要关注的判定正确，读别人或自己未复核的样本 404；概览里未复核和「没有依据」都不进正确率，没有复核时正确率为 null。
// 复核后的改进动作：归本人通知客服；归 AI 记进问题清单、通知管理员，原样发出草稿的客服收到提示；归知识生成学习任务（入队被替换），同一归属再保存不重复生成；
// 「我知道了」只记第一次；AI 问题处理一次；被抽对象是 AI 时只能归知识或 AI；待复核数员工为 0。
// 怎么跑：set -a && . ./.env && set +a && pnpm exec vitest run src/server/quality（没有 DATABASE_URL 时只跑前两组）；造的商户、账号在 afterAll 删除。
// 预先为 dueWeeks 的每一周插 quality_week 行，打开列表与概览时不再抽样，样本全部直接插入。
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const { enqueue } = vi.hoisted(() => ({ enqueue: vi.fn(async () => "job") }));
vi.mock("@/server/jobs/boss", () => ({ enqueue }));
import { QUALITY_NOTE_MAX, qualityReviewBody, type QualityReviewBody } from "@/contracts/quality";
import { shiftDay } from "./sampling";
import { can, permissionsFor, type Role } from "@/lib/permissions";

describe("复核提交校验（qualityReviewBody）", () => {
  const base = { version: 1, rule: null, fact: "correct", attribution: null, note: "" };
  const issue = (b: unknown) => qualityReviewBody.safeParse(b).error?.issues[0];

  it("答对、没有依据不用写说明；答错要选归属并写说明；确认违规要写说明；说明最多 500 字；版本是正整数", () => {
    expect(qualityReviewBody.safeParse(base).success).toBe(true);
    expect(qualityReviewBody.safeParse({ ...base, fact: "no_basis" }).success).toBe(true);
    expect(qualityReviewBody.safeParse({ ...base, fact: "incorrect", attribution: "knowledge", note: "运费说错了" }).success).toBe(true);
    expect(qualityReviewBody.safeParse({ ...base, rule: "dismissed" }).success).toBe(true);

    expect(issue({ ...base, fact: "incorrect", note: "运费说错了" })).toMatchObject({ path: ["attribution"], message: "答错了要选这个错该谁来改。" });
    expect(issue({ ...base, attribution: "person" })).toMatchObject({ path: ["attribution"], message: "只有答错了才选归属。" });
    expect(issue({ ...base, fact: "incorrect", attribution: "person", note: "  " })).toMatchObject({ path: ["note"], message: "答错或确认违规时写一句说明，客服会看到。" });
    expect(issue({ ...base, rule: "confirmed", note: "" })).toMatchObject({ path: ["note"], message: "答错或确认违规时写一句说明，客服会看到。" });
    expect(issue({ ...base, note: "字".repeat(QUALITY_NOTE_MAX + 1) })).toMatchObject({ path: ["note"], message: `说明最多 ${QUALITY_NOTE_MAX} 个字。` });
    expect(qualityReviewBody.safeParse({ ...base, note: "字".repeat(QUALITY_NOTE_MAX) }).success).toBe(true);
    expect(qualityReviewBody.safeParse({ ...base, version: 0 }).success).toBe(false);
    expect(qualityReviewBody.safeParse({ ...base, attribution: "boss" }).success).toBe(false);
    expect(qualityReviewBody.safeParse({ ...base, fact: undefined }).success).toBe(false);
  });
});

describe("质检接口的路由文件", () => {
  it("看自己的结果要 data.own，看负责店铺的要 dashboard.view；首页提醒数按人算，只要求登录", async () => {
    const api = path.resolve(import.meta.dirname, "../../app/api/v1/quality");
    const expected: Record<string, [method: string, perm: string | null]> = {
      "samples/route.ts": ["GET", "dashboard.view"],
      "samples/[id]/route.ts": ["GET", "data.own"],
      "samples/[id]/review/route.ts": ["PUT", "data.own"],
      "samples/[id]/fact-check/route.ts": ["POST", "dashboard.view"],
      "overview/route.ts": ["GET", "dashboard.view"],
      "mine/route.ts": ["GET", "data.own"],
      "judgements/route.ts": ["GET", "data.own"],
      "samples/[id]/read/route.ts": ["POST", "data.own"],
      "hits/route.ts": ["GET", "dashboard.view"],
      "hits/[id]/route.ts": ["GET", "data.own"],
      "hits/[id]/coach/route.ts": ["POST", "dashboard.view"],
      "hits/[id]/report/route.ts": ["POST", "dashboard.view"],
      "hits/[id]/dispute/route.ts": ["POST", "data.own"],
      "ai-issues/route.ts": ["GET", "dashboard.view"],
      "ai-issues/[id]/resolve/route.ts": ["POST", "dashboard.view"],
      "summary/route.ts": ["GET", null],
    };
    for (const [file, [method, perm]] of Object.entries(expected)) {
      const src = await readFile(path.join(api, file), "utf8");
      expect(src.match(/export const (GET|POST|PUT|PATCH|DELETE) = route\(/g), file).toEqual([`export const ${method} = route(`]);
      expect(src.match(/auth: "member"/g), file).toHaveLength(1);
      expect(src.match(/perm: "([^"]+)"/)?.[1] ?? null, file).toBe(perm);
    }
  });
});

describe.skipIf(!process.env.DATABASE_URL)("质检复核（需要数据库）", async () => {
  const { db, pool, schema } = await import("@/server/db/client");
  const { encrypt } = await import("@/server/core/crypto");
  const { provisionMerchant } = await import("@/server/merchants/provision");
  const { Problem } = await import("@/server/http/problem");
  const { dueWeeks, localWeekStart } = await import("./sampling");
  const { getSample, listAiIssues, listSamples, markSampleRead, myQuality, qualityOverview, qualitySummary, resolveAiIssue, reviewSample, runFactCheck } = await import("./service");
  type MemberContext = import("@/server/auth/context").MemberContext;
  type Merchant = typeof schema.merchant.$inferSelect;

  const TZ = "Asia/Kuala_Lumpur";
  const MIN = 60_000;
  /** 两天前那天当地 10 点：所有样本落在同一天、同一周 */
  const twoDaysAgo = new TZDate(Date.now() - 2 * 24 * 3600_000, TZ);
  const BASE = new TZDate(twoDaysAgo.getFullYear(), twoDaysAgo.getMonth(), twoDaysAgo.getDate(), 10, 0, 0, TZ).getTime();
  const WEEK = localWeekStart(new Date(BASE), TZ);
  const userIds: string[] = [];
  let merchantId = "";
  let admin: MemberContext;
  let lead: MemberContext;
  let agent1: MemberContext;
  let agent2: MemberContext;
  let shopA = "";
  let shopB = "";
  const ids = { a1: "", a2: "", a3: "", b1: "", l1: "" };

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

  /** 取出抛出的 Problem 的类型、说明与附加字段 */
  async function problemOf(p: Promise<unknown>): Promise<{ type: string; detail: string | undefined; extra: Record<string, unknown> | undefined }> {
    try {
      await p;
    } catch (e) {
      if (e instanceof Problem) return { type: e.type, detail: e.detail, extra: e.extra };
      throw e;
    }
    throw new Error("没有抛出 Problem");
  }

  const body = (b: Partial<QualityReviewBody>): QualityReviewBody => qualityReviewBody.parse({ version: 1, rule: null, fact: "correct", attribution: null, note: "", ...b });

  /** 一段已结束的会话：买家问一句，本方回一句；draft 给出时这句回复由 AI 草稿发出 */
  async function closedSegment(shopId: string, platform: "shopee" | "tiktok", minute: number, by: string, buyerName: string, draft?: "sent" | "edited_sent") {
    const start = new Date(BASE + minute * MIN);
    const end = new Date(BASE + (minute + 5) * MIN);
    const [conv] = await db()
      .insert(schema.conversation)
      .values({ merchantId, shopId, platform, externalConversationId: `c-${randomUUID()}`, buyerExternalId: "b", buyerName, handlingState: "closed", claimedBy: by, lastBuyerAt: start, lastAgentAt: end })
      .returning();
    const [seg] = await db()
      .insert(schema.segment)
      .values({ merchantId, conversationId: conv.id, stage: "presale", startedAt: start, firstBuyerAt: start, endedAt: end, endReason: "resolved", openMode: draft ? "assist" : "off", humanReplied: true, firstClaimedBy: by })
      .returning();
    await db()
      .insert(schema.message)
      .values({ merchantId, conversationId: conv.id, segmentId: seg.id, externalMessageId: `m-${randomUUID()}`, direction: "in", senderRole: "buyer", type: "text", text: "运费多少？", sentAt: start });
    const [reply] = await db()
      .insert(schema.message)
      .values({ merchantId, conversationId: conv.id, segmentId: seg.id, externalMessageId: `m-${randomUUID()}`, direction: "out", senderRole: "agent", sentBy: by, sendStatus: "sent", type: "text", text: "包邮", sentAt: new Date(start.getTime() + 2 * MIN) })
      .returning();
    if (draft) {
      await db()
        .insert(schema.draft)
        .values({ merchantId, conversationId: conv.id, segmentId: seg.id, mode: "assist", text: "包邮", confidence: 0.8, status: draft, disposedBy: by, sentMessageId: reply.id, model: "test", latencyMs: 1 });
    }
    return { conversationId: conv.id, segmentId: seg.id, endedAt: end, replyId: reply.id };
  }

  async function addSample(shopId: string, memberId: string, seg: Awaited<ReturnType<typeof closedSegment>>, extra: Partial<typeof schema.qualitySample.$inferInsert> = {}) {
    const [row] = await db()
      .insert(schema.qualitySample)
      .values({
        merchantId,
        shopId,
        conversationId: seg.conversationId,
        segmentId: seg.segmentId,
        memberId,
        day: format(new TZDate(seg.endedAt.getTime(), TZ), "yyyy-MM-dd"),
        segmentEndedAt: seg.endedAt,
        ruleCheckedAt: new Date(),
        ...extra,
      })
      .returning();
    return row.id;
  }

  const noticesOf = (membershipId: string, event: string) =>
    db()
      .select()
      .from(schema.notification)
      .where(and(eq(schema.notification.membershipId, membershipId), eq(schema.notification.event, event as typeof schema.notification.$inferSelect.event)));

  beforeAll(async () => {
    const ownerId = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id: ownerId, name: "质检测试管理员", email: `${ownerId}@test.invalid` });
    userIds.push(ownerId);
    const { merchant, membership } = await db().transaction((tx) => provisionMerchant(tx, { name: "质检测试商户", timezone: TZ, ownerUserId: ownerId }));
    merchantId = merchant.id;
    admin = ctxFor(merchant, membership.id, ownerId, "admin", null, "质检测试管理员");

    const caps = { chat: true, orders: true, piiMasked: false, productScope: false, cards: [], coupons: false, endSession: false, maxTextLength: 500 };
    const [app] = await db()
      .insert(schema.platformApp)
      .values({ merchantId, platform: "shopee", appKey: `app-${randomUUID()}`, secretEnc: encrypt("secret"), apiHost: "http://platform.test", region: "sg", status: "verified" })
      .returning();
    const addShop = async (name: string) => {
      const [s] = await db()
        .insert(schema.shop)
        .values({ merchantId, platformAppId: app.id, platform: "shopee", externalShopId: `s-${randomUUID()}`, name, market: "MY", accessTokenEnc: encrypt("t"), capabilities: caps })
        .returning();
      return s.id;
    };
    shopA = await addShop("质检 A 店");
    shopB = await addShop("质检 B 店");

    lead = await addMember(merchant, "lead", "质检测试组长", [shopA]);
    agent1 = await addMember(merchant, "agent", "质检测试员工一", [shopA]);
    agent2 = await addMember(merchant, "agent", "质检测试员工二", [shopA]);

    // 这些周都算已抽过，打开列表与概览时不再从会话里抽
    const due = dueWeeks(new Date(), TZ);
    if (due.length) await db().insert(schema.qualityWeek).values(due.map((weekStart) => ({ merchantId, weekStart, cap: 40 }))).onConflictDoNothing();

    const s1 = await closedSegment(shopA, "shopee", 0, agent1.membership.id, "Buyer A1");
    ids.a1 = await addSample(shopA, agent1.membership.id, s1, {
      ruleHits: [{ rule: "off_platform", messageId: s1.replyId, senderRole: "agent", excerpt: "加我 WhatsApp", at: new Date(BASE).toISOString() }],
    });
    const s2 = await closedSegment(shopA, "shopee", 10, agent1.membership.id, "Buyer A2", "sent");
    ids.a2 = await addSample(shopA, agent1.membership.id, s2, {
      factStatus: "checked",
      factVerdict: "fail",
      factReason: "问答写的是满 50 包邮，回复说全部包邮",
      factMessageId: s2.replyId,
      factEvidence: [{ n: 1, qaId: randomUUID(), question: "运费多少", answer: "满 50 包邮" }],
      factModel: "test",
      factCheckedAt: new Date(),
    });
    const s3 = await closedSegment(shopA, "shopee", 20, agent2.membership.id, "Buyer A3");
    ids.a3 = await addSample(shopA, agent2.membership.id, s3, { factStatus: "no_basis", factCheckedAt: new Date() });
    const sb = await closedSegment(shopB, "shopee", 30, agent2.membership.id, "Buyer B1");
    ids.b1 = await addSample(shopB, agent2.membership.id, sb);
    const sl = await closedSegment(shopA, "shopee", 40, lead.membership.id, "Buyer L1");
    ids.l1 = await addSample(shopA, lead.membership.id, sl, { factStatus: "failed", factError: "检索超时" });
  });

  afterAll(async () => {
    if (merchantId) await db().delete(schema.merchant).where(eq(schema.merchant.id, merchantId));
    if (userIds.length) await db().delete(schema.user).where(inArray(schema.user.id, userIds));
    await pool().end();
  });

  it("员工调列表、概览、复核、初判都是 403", async () => {
    for (const run of [
      () => listSamples(agent1, { view: "todo", weeks: 1 }),
      () => qualityOverview(agent1, WEEK),
      () => listAiIssues(agent1, "open"),
      () => reviewSample(agent1, ids.a3, body({ fact: "correct" })),
      () => runFactCheck(agent1, ids.a1),
    ]) {
      expect(await problemOf(run())).toMatchObject({ type: "forbidden", detail: "你没有质检复核的权限，需要时请联系管理员。" });
    }
  });

  it("组长只看负责的 A 店，按会话段结束时间倒序；管理员看全部；读 B 店、不存在或格式不对的样本 404", async () => {
    const l = await listSamples(lead, { view: "todo", weeks: 1 });
    expect(l.items.map((x) => x.id)).toEqual([ids.l1, ids.a3, ids.a2, ids.a1]);
    expect(new Set(l.items.map((x) => x.shop.id))).toEqual(new Set([shopA]));
    expect(l.counts).toEqual({ todo: 4, done: 0 });
    const a1 = l.items.find((x) => x.id === ids.a1)!;
    expect(a1).toMatchObject({ buyerName: "Buyer A1", memberName: "质检测试员工一", ruleHits: 1, fact: { status: "pending", verdict: null }, review: null });
    expect(l.items.find((x) => x.id === ids.a2)!.fact).toEqual({ status: "checked", verdict: "fail", confidence: null });

    const a = await listSamples(admin, { view: "todo", weeks: 1 });
    expect(a.items).toHaveLength(5);
    expect(a.items.map((x) => x.id)).toContain(ids.b1);

    for (const id of [ids.b1, randomUUID(), "not-a-uuid"]) expect((await problemOf(getSample(lead, id))).type).toBe("not-found");
    expect((await problemOf(reviewSample(lead, ids.b1, body({ fact: "correct" })))).type).toBe("not-found");
  });

  it("还没有复核时正确率为 null；待复核里分出 AI 判不合格的与没检查过的", async () => {
    const o = await qualityOverview(lead, WEEK);
    expect(o.scopeLabel).toBe("负责的 1 家店");
    expect(o.week).toBe(WEEK);
    expect(o.totals).toMatchObject({ sampled: 4, reviewed: 0, pending: 4, pendingRandom: 4, pendingFocus: 0, correct: 0, incorrect: 0, noBasis: 0 });
    expect(o.correctRate).toBeNull();
    expect(o.progress).toMatchObject({ sampled: 4, reviewed: 0, minutes: 6 });
    expect(o.weekly).toHaveLength(4);
    expect(o.weekly.at(-1)).toEqual({ week: WEEK, ruleHits: 0, correct: 0, judged: 0, unsampledFails: 0 });
    expect(o.aiVsHuman).toMatchObject({ weeks: 4, ai: { total: 0, rate: null }, human: { total: 0, rate: null }, overlap: true });
    const names = o.members.map((m) => m.name);
    expect(names).toEqual([...names].sort((x, y) => x.localeCompare(y, "zh")));
    expect(o.members.find((m) => m.memberId === agent1.membership.id)).toMatchObject({ sampled: 2, reviewed: 0 });
    expect(o.sampling).toEqual({ perPerson: 5, aiPerShop: 5, reviewerCap: 40, settleHours: 12 });

    const all = await qualityOverview(admin, WEEK);
    expect(all.scopeLabel).toBe("全部店铺");
    expect(all.totals.sampled).toBe(5);
    expect(await problemOf(qualityOverview(admin, shiftDay(WEEK, 1)))).toMatchObject({ type: "validation" });
  });

  it("详情：AI 草稿原样发出的回复建议归 AI；纯人工段不给 AI 选项；自己被抽到的不能复核", async () => {
    const d2 = await getSample(lead, ids.a2);
    expect(d2.transcript.map((m) => [m.from, m.source, m.senderName])).toEqual([
      ["buyer", null, "Buyer A2"],
      ["agent", "ai_draft_as_is", "质检测试员工一"],
    ]);
    expect(d2.attributions).toEqual(["person", "team", "knowledge", "ai"]);
    expect(d2.suggestedAttribution).toBe("ai");
    expect(d2.factDetail).toMatchObject({ status: "checked", verdict: "fail", messageId: d2.transcript[1].id });
    expect(d2.factDetail.evidence).toHaveLength(1);
    expect(d2).toMatchObject({ version: 1, canReview: true, cannotReviewReason: null, transcriptTruncated: false });

    const d1 = await getSample(lead, ids.a1);
    expect(d1.attributions).toEqual(["person", "team", "knowledge"]);
    expect(d1.suggestedAttribution).toBe("person");
    expect(d1.rules).toHaveLength(1);
    expect(d1.transcript[1].source).toBe("human");

    expect(await getSample(lead, ids.l1)).toMatchObject({ canReview: false, cannotReviewReason: "自己被抽到的会话由其他能复核的人或管理员复核" });
    expect(await getSample(admin, ids.l1)).toMatchObject({ canReview: true, cannotReviewReason: null });
  });

  it("复核校验：有命中要判规则、没命中不判、纯人工段不能归 AI、自己的样本 403、已初判过再触发 409", async () => {
    const noRule = await problemOf(reviewSample(lead, ids.a1, body({ fact: "correct" })));
    expect(noRule.type).toBe("validation");
    expect(noRule.extra).toEqual({ fields: { rule: "要选一项" } });

    const extraRule = await problemOf(reviewSample(lead, ids.a3, body({ rule: "dismissed", fact: "correct" })));
    expect(extraRule).toMatchObject({ type: "validation", detail: "没有平台规则命中，不用判。" });

    const ai = await problemOf(reviewSample(lead, ids.a1, body({ rule: "dismissed", fact: "incorrect", attribution: "ai", note: "回答错了运费" })));
    expect(ai).toMatchObject({ type: "validation", detail: "这段没有 AI 发出的回复，不能归给 AI。" });

    const self = await problemOf(reviewSample(lead, ids.l1, body({ fact: "correct" })));
    expect(self).toMatchObject({ type: "forbidden", detail: "自己被抽到的会话由其他能复核的人或管理员复核。" });

    expect(await problemOf(runFactCheck(lead, ids.a2))).toMatchObject({ type: "not-allowed", detail: "这条已经初判过。" });
    // 没有依据的刚判过（10 分钟内），再手动触发也不调模型
    expect(await problemOf(runFactCheck(lead, ids.a3))).toMatchObject({ type: "not-allowed", detail: "这条刚判过，10 分钟后再试。" });

    // 校验没过的都没有写进去
    const [row] = await db().select().from(schema.qualitySample).where(eq(schema.qualitySample.id, ids.a1));
    expect(row).toMatchObject({ reviewedAt: null, version: 1 });
  });

  it("保存复核：记复核人、时间，版本加一，写审计；拿旧版本再提交 409", async () => {
    const before = Date.now();
    const d = await reviewSample(lead, ids.a1, body({ rule: "confirmed", fact: "incorrect", attribution: "person", note: "引导买家加 WhatsApp，下次在平台里回复。" }));
    expect(d.review).toMatchObject({ rule: "confirmed", fact: "incorrect", attribution: "person", note: "引导买家加 WhatsApp，下次在平台里回复。", reviewerName: "质检测试组长" });
    expect(new Date(d.review!.reviewedAt).getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(d.version).toBe(2);

    const [row] = await db().select().from(schema.qualitySample).where(eq(schema.qualitySample.id, ids.a1));
    expect(row).toMatchObject({ reviewedBy: lead.membership.id, reviewedByName: "质检测试组长", version: 2 });

    const logs = await db()
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.merchantId, merchantId), eq(schema.auditLog.action, "quality.reviewed"), eq(schema.auditLog.targetId, ids.a1)));
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ module: "team", targetType: "quality_sample", actorMembershipId: lead.membership.id });
    expect(logs[0].data).toEqual({ rule: "confirmed", fact: "incorrect", attribution: "person", previous: { rule: null, fact: null, attribution: null } });

    // 归本人：通知客服本人，改进动作记下已通知
    expect(row.followUp).toMatchObject({ attribution: "person", learningTaskId: null, aiIssueId: null, notifiedMember: true });
    expect(await noticesOf(agent1.membership.id, "quality_result")).toHaveLength(1);

    const stale = await problemOf(reviewSample(admin, ids.a1, body({ version: 1, rule: "dismissed", fact: "correct" })));
    expect(stale).toMatchObject({ type: "conflict", detail: "这条样本刚被别人复核过，请看最新结果。" });
  });

  it("员工的本人结果：只有自己已复核的，答错归本人或确认违规要关注；读别人或自己未复核的样本 404", async () => {
    const mine = await myQuality(agent1);
    expect(mine.items.map((x) => x.id)).toEqual([ids.a1]);
    expect(mine.items[0]).toMatchObject({ needsAttention: true, buyerName: "Buyer A1", review: { fact: "incorrect", attribution: "person" } });
    expect(mine.items[0].rules).toHaveLength(1);
    expect(mine.totals).toEqual({ sampled: 2, reviewed: 1, correct: 0, incorrect: 1, noBasis: 0, ruleHits: 0, needsAttention: 1, unread: 1 });
    expect(mine.items[0]).toMatchObject({ source: "random", replySource: null, readAt: null });
    expect(mine.correctRate).toBe(0);
    expect(mine.weeks).toBe(4);
    expect(mine.hits).toEqual([]);

    const other = await myQuality(agent2);
    expect(other.items).toEqual([]);
    expect(other.correctRate).toBeNull();

    expect(await getSample(agent1, ids.a1)).toMatchObject({ canReview: false, cannotReviewReason: "你只能查看结果" });
    expect((await problemOf(getSample(agent1, ids.a2))).type).toBe("not-found");
    expect((await problemOf(getSample(agent1, ids.a3))).type).toBe("not-found");
  });

  it("概览：答对 1、答错 1、没有依据 1、未复核 1 时正确率是 50%；已复核列表按复核时间倒序", async () => {
    const d2 = await reviewSample(admin, ids.a2, body({ fact: "correct" }));
    expect(d2.review).toMatchObject({ fact: "correct", attribution: null, note: null, reviewerName: "质检测试管理员" });
    await reviewSample(admin, ids.a3, body({ fact: "no_basis", note: "   " }));

    const o = await qualityOverview(lead, WEEK);
    expect(o.totals).toMatchObject({ sampled: 4, reviewed: 3, pending: 1, pendingRandom: 1, correct: 1, incorrect: 1, noBasis: 1 });
    expect(o.correctRate).toBe(0.5);
    expect(o.attribution).toEqual({ person: 1, team: 0, knowledge: 0, ai: 0 });
    expect(o.weekly.at(-1)).toMatchObject({ week: WEEK, correct: 1, judged: 2 });
    // a2 是原样发出的 AI 草稿答对，算 AI；a1 被抽的是客服、初判没指出哪句，算人工
    expect(o.aiVsHuman.ai).toMatchObject({ pass: 1, total: 1, rate: 1 });
    expect(o.aiVsHuman.human).toMatchObject({ pass: 0, total: 1, rate: 0 });
    expect(o.members.find((m) => m.memberId === agent1.membership.id)).toMatchObject({ sampled: 2, reviewed: 2, correct: 1, incorrect: 1 });
    expect(o.members.find((m) => m.memberId === agent2.membership.id)).toMatchObject({ sampled: 1, reviewed: 1, noBasis: 1 });

    const done = await listSamples(lead, { view: "done", weeks: 1 });
    expect(done.items.map((x) => x.id)).toEqual([ids.a3, ids.a2, ids.a1]);
    expect(done.counts).toEqual({ todo: 1, done: 3 });
  });

  it("调岗后读不到原店铺的样本与原文：员工的本人结果与详情、组长的列表与详情都只限当前负责的店铺", async () => {
    // 员工一从 A 店调到 B 店：A 店里自己已复核的样本不再出现在本人结果里，详情 404
    const movedAgent = { ...agent1, shopIds: [shopB] };
    const mine = await myQuality(movedAgent);
    expect(mine.items).toEqual([]);
    expect(mine.totals).toMatchObject({ reviewed: 0, needsAttention: 0 });
    expect(mine.correctRate).toBeNull();
    expect((await problemOf(getSample(movedAgent, ids.a1))).type).toBe("not-found");
    // 调回 A 店又能看到
    expect((await myQuality(agent1)).items.map((x) => x.id)).toContain(ids.a1);

    // 没有负责店铺时什么都看不到
    const idle = { ...agent1, shopIds: [] };
    expect((await myQuality(idle)).items).toEqual([]);
    expect((await problemOf(getSample(idle, ids.a1))).type).toBe("not-found");

    // 组长从 A 店调到 B 店：列表只剩 B 店，A 店的样本详情 404，本人在 A 店被抽的也不再给
    const movedLead = { ...lead, shopIds: [shopB] };
    const todo = await listSamples(movedLead, { view: "todo", weeks: 1 });
    const done = await listSamples(movedLead, { view: "done", weeks: 1 });
    expect(new Set([...todo.items, ...done.items].map((x) => x.shop.id))).toEqual(new Set([shopB]));
    expect((await problemOf(getSample(movedLead, ids.a1))).type).toBe("not-found");
    expect((await problemOf(reviewSample(movedLead, ids.a2, body({ fact: "correct" })))).type).toBe("not-found");
    expect((await myQuality(movedLead)).items.every((x) => x.shop.id === shopB)).toBe(true);

    // 管理员不受影响
    expect((await getSample(admin, ids.a1)).shop.id).toBe(shopA);
  });

  it("并发手动初判、手动和自动初判撞上：每条只检索一次，重复手动请求返回 409", async () => {
    const { factCheckSample } = await import("./fact-check");
    const qa = await import("@/server/knowledge/qa-retrieve");
    const retrieve = vi.spyOn(qa, "retrieveQa").mockResolvedValue({ latencyMs: 1, error: null, stage: null, productIds: [], hits: [], merged: [] });
    try {
      const manual = await Promise.allSettled([runFactCheck(lead, ids.a1), runFactCheck(admin, ids.a1)]);
      expect(retrieve).toHaveBeenCalledOnce();
      expect(manual.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(manual.find((r) => r.status === "rejected")?.reason).toMatchObject({ status: 409, code: "fact_recheck_too_soon" });

      retrieve.mockClear();
      const [auto, user] = await Promise.allSettled([factCheckSample(ids.b1), runFactCheck(admin, ids.b1)]);
      expect(auto.status).toBe("fulfilled");
      if (user.status === "rejected") expect(user.reason).toMatchObject({ status: 409, code: "fact_recheck_too_soon" });
      expect(retrieve).toHaveBeenCalledOnce();
      expect((await getSample(admin, ids.b1)).fact.status).toBe("no_basis");
    } finally {
      retrieve.mockRestore();
    }
  });

  it("归 AI：记进 AI 问题清单、通知管理员，原样发出草稿的客服收到提示；处理一次后再处理 409，员工 403", async () => {
    const seg = await closedSegment(shopA, "shopee", 60, agent2.membership.id, "Buyer A5", "sent");
    const id = await addSample(shopA, agent2.membership.id, seg, { factStatus: "checked", factVerdict: "fail", factMessageId: seg.replyId, factCheckedAt: new Date() });
    const d = await reviewSample(lead, id, body({ fact: "incorrect", attribution: "ai", note: "运费要按满 50 包邮回答" }));
    expect(d.followUp).toMatchObject({ attribution: "ai", notifiedMember: true });
    expect(d.replySource).toBe("ai_draft_as_is");

    const [issue] = await db().select().from(schema.qualityAiIssue).where(eq(schema.qualityAiIssue.sampleId, id));
    expect(issue).toMatchObject({ id: d.followUp!.aiIssueId, question: "运费多少？", reply: "包邮", replySource: "ai_draft_as_is", note: "运费要按满 50 包邮回答", status: "open", createdByName: "质检测试组长" });
    expect(await noticesOf(admin.membership.id, "quality_ai_issue")).toHaveLength(1);
    const [hint] = await noticesOf(agent2.membership.id, "quality_result");
    expect(hint.body).toContain("AI 草稿");

    const list = await listAiIssues(lead, "open");
    expect(list.items.map((x) => x.id)).toEqual([issue.id]);
    expect(list.counts).toEqual({ open: 1, resolved: 0 });
    expect((await qualityOverview(lead, WEEK)).aiIssuesOpen).toBe(1);

    expect(await problemOf(resolveAiIssue(agent1, issue.id))).toMatchObject({ type: "forbidden" });
    expect(await resolveAiIssue(lead, issue.id)).toMatchObject({ status: "resolved", resolvedByName: "质检测试组长" });
    expect(await problemOf(resolveAiIssue(admin, issue.id))).toMatchObject({ type: "not-allowed" });
    expect((await listAiIssues(lead, "open")).items).toEqual([]);
  });

  it("归知识：用会话里的买家问题与回复生成学习任务并入队；同一归属再保存不重复生成", async () => {
    enqueue.mockClear();
    const seg = await closedSegment(shopA, "shopee", 70, agent2.membership.id, "Buyer A6");
    const id = await addSample(shopA, agent2.membership.id, seg);
    const d = await reviewSample(lead, id, body({ fact: "incorrect", attribution: "knowledge", note: "问答里没写偏远地区运费" }));
    expect(d.followUp).toMatchObject({ attribution: "knowledge", learningError: null, notifiedMember: false });
    const taskId = d.followUp!.learningTaskId!;
    const [task] = await db().select().from(schema.learningTask).where(eq(schema.learningTask.id, taskId));
    expect(task).toMatchObject({ conversationId: seg.conversationId, source: "member", submittedBy: lead.membership.id, note: "质检复核：问答里没写偏远地区运费", testQuestion: "运费多少？" });
    expect(enqueue).toHaveBeenCalledWith("learning.analyze", { taskId }, { singletonKey: taskId });

    await reviewSample(lead, id, body({ version: d.version, fact: "incorrect", attribution: "knowledge", note: "改一下说明" }));
    expect(await db().select().from(schema.learningTask).where(eq(schema.learningTask.conversationId, seg.conversationId))).toHaveLength(1);

    // 「我知道了」：本人已复核的样本才记，只记第一次；别人、未复核的 404
    const first = await markSampleRead(agent2, id);
    expect((await markSampleRead(agent2, id)).readAt).toBe(first.readAt);
    expect((await problemOf(markSampleRead(agent1, id))).type).toBe("not-found");
    expect((await problemOf(markSampleRead(agent2, ids.b1))).type).toBe("not-found");
    expect((await myQuality(agent2)).items.find((x) => x.id === id)?.readAt).toBe(first.readAt);
  });

  it("被抽对象是 AI 时只能归知识或 AI；待复核数组长与列表一致、员工为 0", async () => {
    const seg = await closedSegment(shopA, "shopee", 80, agent2.membership.id, "Buyer A7");
    const id = await addSample(shopA, agent2.membership.id, seg, { subject: "ai", memberId: null });
    const d = await getSample(lead, id);
    expect(d.attributions).toEqual(["knowledge", "ai"]);
    expect(d.suggestedAttribution).toBe("ai");
    expect(await problemOf(reviewSample(lead, id, body({ fact: "incorrect", attribution: "person", note: "说错了" })))).toMatchObject({ type: "validation", detail: "被抽的是 AI，只能归到知识或 AI。" });

    const todo = await listSamples(lead, { view: "todo", weeks: 4 });
    expect(await qualitySummary(lead)).toEqual({ todo: todo.counts.todo, openHits: 0 });
    expect(await qualitySummary(agent1)).toEqual({ todo: 0, openHits: 0 });
  });
});
