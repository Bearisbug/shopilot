// 全量 AI 初判（FLOW-QUALITY、REQ-OPS-001）：费用估算（纯函数）；需要数据库的部分：开判那天从商户时区 0 点起、不回判历史；
// 只判结束满 30 分钟、可抽的段；同一段只判一次，改判分版本才重判；占用过期可再抢；每天上限到了顺延到第二天；
// 「AI 初判拿不准」进重点抽查（计入每周重点上限）；「没抽到的不合格初判」的列表、概览计数与本月用量。
// 数据库部分在 DATABASE_URL 未设置时跳过，且要 AI_MODE、KNOWLEDGE_MODE 都是 stub（替身初判，不调付费模型）。
// 怎么跑：set -a && . ./.env && set +a && pnpm exec vitest run src/server/quality/judge.test.ts；造的商户、账号在 afterAll 删除。
import { randomUUID } from "node:crypto";
import { TZDate } from "@date-fns/tz";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { QUALITY_FOCUS_PER_WEEK, QUALITY_JUDGE_DAILY_CAP, QUALITY_JUDGE_VERSION } from "@/contracts/quality";
import { can, permissionsFor } from "@/lib/permissions";
import { judgeCost } from "./judgements";
import { dueWeeks, localDayOf, localWeekStart, weekBounds } from "./sampling";

describe("初判费用估算", () => {
  it("输入未命中 1 元、命中 0.02 元、输出 4 元每百万 token；高峰乘 2；保留两位小数", () => {
    const t = { inputTokens: 3_000_000, cacheHitTokens: 1_000_000, outputTokens: 500_000 };
    // 2,000,000 × 1 + 1,000,000 × 0.02 + 500,000 × 4 = 4,020,000 → 4.02 元
    expect(judgeCost(t)).toBe(4.02);
    expect(judgeCost(t, 2)).toBe(8.04);
    expect(judgeCost({ inputTokens: 0, cacheHitTokens: 0, outputTokens: 0 })).toBe(0);
  });
});

const stubModes = (process.env.AI_MODE ?? "stub") === "stub" && (process.env.KNOWLEDGE_MODE ?? "stub") === "stub";

describe.skipIf(!process.env.DATABASE_URL || !stubModes)("全量初判写库（需要数据库）", async () => {
  const { db, pool, schema } = await import("@/server/db/client");
  const { encrypt } = await import("@/server/core/crypto");
  const { provisionMerchant } = await import("@/server/merchants/provision");
  const { stubVector } = await import("@/server/knowledge/embed");
  const { judgeMerchant, judgeStartOf } = await import("./judge");
  const { listUnsampledFails } = await import("./judgements");
  const { ensureQualityWeeks } = await import("./sampling");
  const { qualityOverview } = await import("./service");
  type MemberContext = import("@/server/auth/context").MemberContext;

  const TZ = "Asia/Kuala_Lumpur";
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const now = new Date();
  const J = schema.qualityJudgement;
  const JD = schema.qualityJudgeDay;
  const userIds: string[] = [];
  let merchantId = "";
  let shopId = "";
  let memberId = "";
  let admin: MemberContext;
  const merchant = () => ({ id: merchantId, timezone: TZ });
  const QUESTION = "运费多少钱？";

  /** 一段会话：买家问运费，成员回 reply；在 endedAt 结束 */
  async function makeSegment(reply: string | null, endedAt: Date, opts: { buyerKind?: "buyer" | "affiliate" } = {}) {
    const start = new Date(endedAt.getTime() - 5 * MIN);
    const [conv] = await db()
      .insert(schema.conversation)
      .values({ merchantId, shopId, platform: "shopee", externalConversationId: `c-${randomUUID()}`, buyerExternalId: `b-${randomUUID()}`, buyerName: "Buyer", buyerKind: opts.buyerKind ?? "buyer", handlingState: "closed" })
      .returning();
    const [seg] = await db()
      .insert(schema.segment)
      .values({ merchantId, conversationId: conv.id, stage: "presale", startedAt: start, firstBuyerAt: start, endedAt, endReason: "resolved" })
      .returning();
    const base = { merchantId, conversationId: conv.id, segmentId: seg.id, type: "text" as const };
    await db()
      .insert(schema.message)
      .values([
        { ...base, externalMessageId: `m-${randomUUID()}`, direction: "in" as const, senderRole: "buyer" as const, text: QUESTION, sentAt: start },
        ...(reply === null
          ? []
          : [{ ...base, externalMessageId: `m-${randomUUID()}`, direction: "out" as const, senderRole: "agent" as const, sentBy: memberId, sendStatus: "sent" as const, text: reply, sentAt: new Date(start.getTime() + MIN) }]),
      ]);
    return seg.id;
  }

  const judgementOf = async (segmentId: string) => (await db().select().from(J).where(eq(J.segmentId, segmentId)))[0];
  const today = () => localDayOf(now, TZ);
  const ledger = async (day = today()) => (await db().select().from(JD).where(and(eq(JD.merchantId, merchantId), eq(JD.day, day))))[0];

  const seg = { hist: "", fail: "", pass: "", vague: "", fresh: "", affiliate: "", silent: "" };

  beforeAll(async () => {
    const ownerId = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id: ownerId, name: "全量初判测试管理员", email: `${ownerId}@test.invalid` });
    userIds.push(ownerId);
    const { merchant: m, membership } = await db().transaction((tx) => provisionMerchant(tx, { name: "全量初判测试商户", timezone: TZ, ownerUserId: ownerId }));
    merchantId = m.id;
    admin = {
      requestId: "req_test",
      ip: "127.0.0.1",
      userAgent: null,
      user: { id: ownerId, name: "全量初判测试管理员", email: `${ownerId}@test.invalid`, twoFactorEnabled: false },
      session: { id: "s", createdAt: new Date() },
      merchant: m,
      membership: { id: membership.id, role: "admin", status: "active" },
      isOwner: true,
      shopIds: null,
      twoFactorRequired: false,
      actor: { kind: "member", merchantId: m.id, membershipId: membership.id, userId: ownerId, name: "全量初判测试管理员", requestId: "req_test" },
      can: (p) => can("admin", true, p),
      permissions: permissionsFor("admin", true),
    };
    const [app] = await db()
      .insert(schema.platformApp)
      .values({ merchantId, platform: "shopee", appKey: `app-${randomUUID()}`, secretEnc: encrypt("secret"), apiHost: "http://platform.test", region: "sg", status: "verified" })
      .returning();
    const caps = { chat: true, orders: true, piiMasked: false, productScope: false, cards: [], coupons: false, endSession: false, maxTextLength: 500 };
    const [shop] = await db()
      .insert(schema.shop)
      .values({ merchantId, platformAppId: app.id, platform: "shopee", externalShopId: `s-${randomUUID()}`, name: "初判测试店", market: "MY", accessTokenEnc: encrypt("t"), capabilities: caps })
      .returning();
    shopId = shop.id;
    const userId = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id: userId, name: "初判测试客服", email: `${userId}@test.invalid` });
    userIds.push(userId);
    const [mb] = await db().insert(schema.membership).values({ merchantId, userId, role: "agent" }).returning();
    memberId = mb.id;
    await db()
      .insert(schema.knowledgeQa)
      .values({ merchantId, questions: [QUESTION], answer: "运费 5 元，3 天送达", stage: "any", status: "published", source: "manual", embedding: stubVector(QUESTION) });
  });

  afterAll(async () => {
    if (merchantId) await db().delete(schema.merchant).where(eq(schema.merchant.id, merchantId));
    if (userIds.length) await db().delete(schema.user).where(inArray(schema.user.id, userIds));
    await pool().end();
  });

  it("第一次跑记开判时刻为当天 0 点（商户时区），之后再跑不变", async () => {
    const start = await judgeStartOf(merchant(), now);
    const local = new TZDate(start.getTime(), TZ);
    expect([local.getHours(), local.getMinutes(), local.getSeconds()]).toEqual([0, 0, 0]);
    expect(localDayOf(start, TZ)).toBe(today());
    expect(await judgeStartOf(merchant(), new Date(now.getTime() + 3 * 24 * HOUR))).toEqual(start);
  });

  it("只判开判之后结束满 30 分钟的可抽段，不回判历史；替身判出不合格、合格、拿不准；当天用量记 3 段", async () => {
    // 开判时刻挪到 2 小时前，便于在它前后造段
    await db().update(schema.qualityJudgeStart).set({ startFrom: new Date(now.getTime() - 2 * HOUR) }).where(eq(schema.qualityJudgeStart.merchantId, merchantId));
    seg.hist = await makeSegment("运费 8 元", new Date(now.getTime() - 3 * HOUR));
    seg.fail = await makeSegment("运费 8 元", new Date(now.getTime() - HOUR));
    seg.pass = await makeSegment("运费 5 元", new Date(now.getTime() - HOUR + MIN));
    seg.vague = await makeSegment("好的，马上帮您发货", new Date(now.getTime() - HOUR + 2 * MIN));
    seg.fresh = await makeSegment("运费 8 元", new Date(now.getTime() - 10 * MIN));
    seg.affiliate = await makeSegment("运费 8 元", new Date(now.getTime() - HOUR), { buyerKind: "affiliate" });
    seg.silent = await makeSegment(null, new Date(now.getTime() - HOUR));

    const r = await judgeMerchant(merchant(), now, 50);
    expect(r).toEqual({ results: ["checked", "checked", "checked"], capped: false });
    expect(await judgementOf(seg.fail)).toMatchObject({ status: "checked", verdict: "fail", confidence: 0.8, version: QUALITY_JUDGE_VERSION, trigger: "sweep", subject: "member", memberId, model: "stub" });
    expect(await judgementOf(seg.pass)).toMatchObject({ verdict: "pass", confidence: 0.9 });
    expect(await judgementOf(seg.vague)).toMatchObject({ verdict: "pass", confidence: 0.55 });
    for (const id of [seg.hist, seg.fresh, seg.affiliate, seg.silent]) expect(await judgementOf(id)).toBeUndefined();
    expect(await ledger()).toMatchObject({ judged: 3, modelCalls: 3, inputTokens: 0, outputTokens: 0 });
  });

  it("再跑不重判；判分版本变了才重判；占用超过 10 分钟的再抢，新占用的不抢", async () => {
    expect((await judgeMerchant(merchant(), now, 50)).results).toEqual([]);

    await db().update(J).set({ version: QUALITY_JUDGE_VERSION - 1, verdict: "unsure" }).where(eq(J.segmentId, seg.pass));
    expect((await judgeMerchant(merchant(), now, 50)).results).toEqual(["checked"]);
    expect(await judgementOf(seg.pass)).toMatchObject({ version: QUALITY_JUDGE_VERSION, verdict: "pass" });

    await db().update(J).set({ status: "running", claimedAt: new Date() }).where(eq(J.segmentId, seg.vague));
    expect((await judgeMerchant(merchant(), now, 50)).results).toEqual([]);
    await db().update(J).set({ claimedAt: new Date(Date.now() - 11 * MIN) }).where(eq(J.segmentId, seg.vague));
    expect((await judgeMerchant(merchant(), now, 50)).results).toEqual(["checked"]);
    expect(await judgementOf(seg.vague)).toMatchObject({ status: "checked", verdict: "pass" });
    expect((await ledger()).judged).toBe(5);
  });

  it("当天到了上限：不判，返回顺延；第二天接着判（连同已满 30 分钟的段）", async () => {
    const extra = await makeSegment("运费 5 元", new Date(now.getTime() - 50 * MIN));
    await db().update(JD).set({ judged: QUALITY_JUDGE_DAILY_CAP }).where(and(eq(JD.merchantId, merchantId), eq(JD.day, today())));
    expect(await judgeMerchant(merchant(), now, 50)).toEqual({ results: [], capped: true });
    expect(await judgementOf(extra)).toBeUndefined();

    const tomorrow = new Date(now.getTime() + 24 * HOUR);
    expect((await judgeMerchant(merchant(), tomorrow, 50)).results).toEqual(["checked", "checked"]);
    expect(await judgementOf(extra)).toMatchObject({ status: "checked" });
    expect(await judgementOf(seg.fresh)).toMatchObject({ status: "checked" });
    expect((await ledger(localDayOf(tomorrow, TZ))).judged).toBe(2);
  });

  it("没抽到的不合格初判：列表给不合格、没被抽中的段与本月用量；被抽中后不再列", async () => {
    // 列表按段结束那天所在的周取；seg.fail（1 小时前结束）与 seg.fresh（10 分钟前结束）在周一 0 点前后跑时分属两周，按各自的周查再合并，新的周在前
    const weeks = [...new Set([localWeekStart(new Date(now.getTime() - 10 * MIN), TZ), localWeekStart(new Date(now.getTime() - HOUR), TZ)])];
    const unsampled = async () => (await Promise.all(weeks.map((w) => listUnsampledFails(admin, w)))).flatMap((l) => l.items.map((i) => i.segmentId));
    const lists = await Promise.all(weeks.map((w) => listUnsampledFails(admin, w)));
    const items = lists.flatMap((l) => l.items);
    // seg.fresh 在「第二天」那轮判成了不合格；新的在前
    expect(items.map((i) => i.segmentId)).toEqual([seg.fresh, seg.fail]);
    expect(items[1]).toMatchObject({ confidence: 0.8, reply: "运费 8 元", memberName: "初判测试客服", subject: "member", reason: "替身：回复里的 8 在问答里找不到" });
    expect(lists.reduce((n, l) => n + l.total, 0)).toBe(2);
    expect(lists[0].usage).toMatchObject({ dailyCap: QUALITY_JUDGE_DAILY_CAP, costIdle: 0, costPeak: 0 });
    expect(lists[0].usage.judged).toBeGreaterThanOrEqual(QUALITY_JUDGE_DAILY_CAP);

    const overviews = await Promise.all(weeks.map((w) => qualityOverview(admin, w)));
    expect(overviews.reduce((n, o) => n + o.unsampledFails, 0)).toBe(2);
    expect(overviews.reduce((n, o, k) => n + (o.weekly.find((w) => w.week === weeks[k])?.unsampledFails ?? 0), 0)).toBe(2);

    const j = await judgementOf(seg.fail);
    await db()
      .insert(schema.qualitySample)
      .values({ merchantId, shopId, conversationId: j.conversationId, segmentId: seg.fail, memberId, day: j.day, segmentEndedAt: j.segmentEndedAt, ruleHits: [], ruleCheckedAt: now });
    expect(await unsampled()).toEqual([seg.fresh]);
  });

  it("按周抽样：随机抽完后，全量初判拿不准（结论拿不准或置信度低于 60%）的段补成重点抽查「AI 初判拿不准」", async () => {
    // 上一个到期的周：客服 8 段（随机抽 5 段），全部记成置信度 40% 的初判；剩下 3 段补成重点抽查（每周最多 QUALITY_FOCUS_PER_WEEK 段）
    const week = dueWeeks(now, TZ).at(-1)!;
    const { start } = weekBounds(week, TZ);
    const ids: string[] = [];
    for (let i = 0; i < 8; i++) ids.push(await makeSegment("好的", new Date(start.getTime() + 30 * HOUR + i * 10 * MIN)));
    const segs = await db().select().from(schema.segment).where(inArray(schema.segment.id, ids));
    await db()
      .insert(J)
      .values(
        segs.map((s) => ({
          merchantId,
          shopId,
          conversationId: s.conversationId,
          segmentId: s.id,
          subject: "member" as const,
          memberId,
          day: localDayOf(s.endedAt!, TZ),
          segmentEndedAt: s.endedAt!,
          version: QUALITY_JUDGE_VERSION,
          status: "checked" as const,
          verdict: "pass" as const,
          confidence: 0.4,
          trigger: "sweep" as const,
          claimedAt: now,
          judgedAt: now,
        })),
      );
    // 概览那条用例已经把到期的周抽过（当时还没有这些段），这里清掉重抽
    await db().delete(schema.qualityWeek).where(eq(schema.qualityWeek.merchantId, merchantId));
    await ensureQualityWeeks(merchant(), now);
    const samples = await db().select().from(schema.qualitySample).where(inArray(schema.qualitySample.segmentId, ids));
    const focus = samples.filter((s) => s.source === "focus");
    expect(samples.filter((s) => s.source === "random")).toHaveLength(5);
    expect(focus).toHaveLength(Math.min(3, QUALITY_FOCUS_PER_WEEK));
    for (const f of focus) expect(f).toMatchObject({ focusReason: "ai_unsure", focusDetail: "初判合格，置信度 40%" });
  });
});
