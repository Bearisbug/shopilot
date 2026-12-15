// 质检抽样（FLOW-QUALITY、REQ-OPS-001）。
// 纯函数：到期日按商户时区算（吉隆坡当地中午前后昨天是否到期、跨 UTC 日界、lookback 与结算小时数）；某天在商户时区的起止（含夏令时日）；
// 被抽的人取发客服消息最多的成员、并列取 id 小的；抽样每人不超过 perPerson、总数不超过 cap、轮转公平、同一随机序列结果相同且与候选顺序无关。
// 数据库：ensureQualityDays 抽中段数正确、每人不超过 5、排除回补段 / 只有 AI 回复的段 / 达人会话 / 客服消息全部发送失败的段、
// 多人回复的段归给发得最多的人、站外引导命中写进 ruleHits、quality_day 记可抽段数与抽中段数；第二次调用返回空数组、样本数不变。
// 需要数据库的部分在 DATABASE_URL 未设置时跳过（set -a && . ./.env && set +a && pnpm exec vitest run src/server/quality）；造的商户、账号在 afterAll 删除。
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { QUALITY_PER_PERSON } from "@/contracts/quality";
import { dayBounds, dueDays, ensureQualityDays, pickSamples, primaryMembers } from "./sampling";

const TZ = "Asia/Kuala_Lumpur";

/** 可复现的伪随机序列（mulberry32） */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 按「成员 → 段数」造候选 */
const cands = (spec: Record<string, number>) =>
  Object.entries(spec).flatMap(([memberId, n]) => Array.from({ length: n }, (_, i) => ({ segmentId: `${memberId}-s${i}`, memberId })));

const perMember = (picked: Array<{ memberId: string }>) => {
  const m = new Map<string, number>();
  for (const p of picked) m.set(p.memberId, (m.get(p.memberId) ?? 0) + 1);
  return m;
};

describe("到期日与某天的起止（商户时区）", () => {
  const week = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `2026-12-${String(from + i).padStart(2, "0")}`);

  it("吉隆坡当地 12:00 前昨天还没结算满 12 小时，12:00 起到期；只补最近 7 天，旧的在前", () => {
    // 2026-12-15 11:59 吉隆坡时间
    expect(dueDays(new Date("2026-12-15T03:59:00Z"), TZ)).toEqual(week(8, 13));
    // 2026-12-15 12:00 吉隆坡时间
    expect(dueDays(new Date("2026-12-15T04:00:00Z"), TZ)).toEqual(week(8, 14));
  });

  it("按商户时区切日：UTC 还是 14 日、吉隆坡已是 15 日凌晨时，以 15 日为今天", () => {
    // 2026-12-15 01:30 吉隆坡时间
    expect(dueDays(new Date("2026-12-14T17:30:00Z"), TZ)).toEqual(week(8, 13));
  });

  it("lookback 与结算小时数可改", () => {
    expect(dueDays(new Date("2026-12-15T04:00:00Z"), TZ, 3)).toEqual(["2026-12-12", "2026-12-13", "2026-12-14"]);
    // 结算 0 小时：当地 0 点一到昨天就到期
    expect(dueDays(new Date("2026-12-14T15:59:59Z"), TZ, 1, 0)).toEqual(["2026-12-13"]);
    expect(dueDays(new Date("2026-12-14T16:00:00Z"), TZ, 1, 0)).toEqual(["2026-12-14"]);
  });

  it("某天的起止是商户时区的 0 点到次日 0 点；夏令时那天只有 23 小时", () => {
    const b = dayBounds("2026-12-14", TZ);
    expect([b.start.toISOString(), b.end.toISOString()]).toEqual(["2026-12-13T16:00:00.000Z", "2026-12-14T16:00:00.000Z"]);
    const dst = dayBounds("2026-03-08", "America/New_York");
    expect([dst.start.toISOString(), dst.end.toISOString()]).toEqual(["2026-03-08T05:00:00.000Z", "2026-03-09T04:00:00.000Z"]);
  });
});

describe("被抽的人", () => {
  it("每段取发客服消息最多的成员，条数并列时取成员 id 字典序最小的", () => {
    const owner = primaryMembers([
      { segmentId: "s1", memberId: "b", n: 2 },
      { segmentId: "s1", memberId: "a", n: 2 },
      { segmentId: "s1", memberId: "c", n: 1 },
      { segmentId: "s2", memberId: "a", n: 1 },
      { segmentId: "s2", memberId: "c", n: 3 },
      { segmentId: "s3", memberId: "d", n: 1 },
    ]);
    expect(Object.fromEntries(owner)).toEqual({ s1: "a", s2: "c", s3: "d" });
  });
});

describe("抽样", () => {
  it("每人不超过 perPerson，不够的人全抽；同一段不重复", () => {
    const picked = pickSamples(cands({ m1: 8, m2: 3, m3: 6, m4: 1 }), { perPerson: 5, cap: 40, random: seeded(1) });
    expect(Object.fromEntries(perMember(picked))).toEqual({ m1: 5, m2: 3, m3: 5, m4: 1 });
    expect(new Set(picked.map((p) => p.segmentId)).size).toBe(picked.length);
  });

  it("总数不超过 cap；cap 小于人数 × perPerson 时轮转取，每人数目相差不超过 1", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const picked = pickSamples(cands({ a: 6, b: 6, c: 6, d: 6 }), { perPerson: 5, cap: 10, random: seeded(seed) });
      expect(picked).toHaveLength(10);
      const counts = [...perMember(picked).values()];
      expect(counts).toHaveLength(4);
      expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    }
    expect(pickSamples(cands({ a: 6, b: 6 }), { perPerson: 5, cap: 3, random: seeded(3) })).toHaveLength(3);
  });

  it("同一个随机序列结果相同，与候选的传入顺序无关", () => {
    const list = cands({ m1: 8, m2: 3, m3: 6, m4: 1 });
    const first = pickSamples(list, { perPerson: 5, cap: 12, random: seeded(42) });
    expect(pickSamples(list, { perPerson: 5, cap: 12, random: seeded(42) })).toEqual(first);
    expect(pickSamples([...list].reverse(), { perPerson: 5, cap: 12, random: seeded(42) })).toEqual(first);
  });

  it("没有候选或 cap 为 0 时一段不抽；不传 random 时用 Math.random", () => {
    expect(pickSamples([], { perPerson: 5, cap: 40 })).toEqual([]);
    expect(pickSamples(cands({ a: 3 }), { perPerson: 5, cap: 0 })).toEqual([]);
    expect(pickSamples(cands({ a: 7, b: 2 }), { perPerson: 5, cap: 40 })).toHaveLength(7);
  });
});

describe.skipIf(!process.env.DATABASE_URL)("按天抽样写库（需要数据库）", async () => {
  const { db, pool, schema } = await import("@/server/db/client");
  const { encrypt } = await import("@/server/core/crypto");
  const { provisionMerchant } = await import("@/server/merchants/provision");

  const MIN = 60_000;
  const now = new Date();
  /** 抽样日：已到期的最早一天 */
  const day = dueDays(now, TZ)[0];
  const dayStart = dayBounds(day, TZ).start.getTime();
  const userIds: string[] = [];
  let merchantId = "";
  let shopId = "";
  const member = { m1: "", m2: "", m3: "" };
  const seg = { m1: [] as string[], m2: [] as string[], off: "", mixed: "", backfilled: "", aiOnly: "", affiliate: "", failedOnly: "" };
  let offMessageId = "";

  type Reply = { role: "agent" | "ai"; by?: string; text?: string; failed?: boolean };
  let slot = 0;
  /** 抽样日里开始并结束的一段：买家先问，replies 依次每隔一分钟回复；返回段 id 与各条回复的消息 id */
  async function makeSegment(replies: Reply[], opts: { buyerKind?: "buyer" | "affiliate"; backfilled?: boolean } = {}) {
    const start = new Date(dayStart + 9 * 60 * MIN + slot++ * 20 * MIN);
    const [conv] = await db()
      .insert(schema.conversation)
      .values({
        merchantId,
        shopId,
        platform: "shopee",
        externalConversationId: `c-${randomUUID()}`,
        buyerExternalId: `b-${randomUUID()}`,
        buyerName: "Buyer",
        buyerKind: opts.buyerKind ?? "buyer",
        handlingState: "closed",
      })
      .returning();
    const [s] = await db()
      .insert(schema.segment)
      .values({
        merchantId,
        conversationId: conv.id,
        stage: "presale",
        startedAt: start,
        firstBuyerAt: start,
        endedAt: new Date(start.getTime() + 10 * MIN),
        endReason: opts.backfilled ? "backfill" : "resolved",
        backfilled: opts.backfilled ?? false,
      })
      .returning();
    const base = { merchantId, conversationId: conv.id, segmentId: s.id, type: "text" as const };
    const replyIds = replies.map(() => randomUUID());
    await db()
      .insert(schema.message)
      .values([
        { ...base, externalMessageId: `m-${randomUUID()}`, direction: "in" as const, senderRole: "buyer" as const, text: "Is this still in stock?", sentAt: start },
        ...replies.map((r, i) => ({
          ...base,
          id: replyIds[i],
          externalMessageId: `m-${randomUUID()}`,
          direction: "out" as const,
          senderRole: r.role,
          sentBy: r.role === "agent" ? r.by : null,
          sendStatus: r.failed ? ("failed" as const) : ("sent" as const),
          text: r.text ?? "Yes, it is in stock and ships tomorrow.",
          sentAt: new Date(start.getTime() + (i + 1) * MIN),
        })),
      ]);
    return { segmentId: s.id, replyIds };
  }

  beforeAll(async () => {
    const ownerId = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id: ownerId, name: "质检抽样测试管理员", email: `${ownerId}@test.invalid` });
    userIds.push(ownerId);
    const { merchant } = await db().transaction((tx) => provisionMerchant(tx, { name: "质检抽样测试商户", timezone: TZ, ownerUserId: ownerId }));
    merchantId = merchant.id;

    const [app] = await db()
      .insert(schema.platformApp)
      .values({ merchantId, platform: "shopee", appKey: `app-${randomUUID()}`, secretEnc: encrypt("secret"), apiHost: "http://platform.test", region: "sg", status: "verified" })
      .returning();
    const caps = { chat: true, orders: true, piiMasked: false, productScope: false, cards: [], coupons: false, endSession: false, maxTextLength: 500 };
    const [shop] = await db()
      .insert(schema.shop)
      .values({ merchantId, platformAppId: app.id, platform: "shopee", externalShopId: `s-${randomUUID()}`, name: "Quality Shopee MY", market: "MY", accessTokenEnc: encrypt("t"), capabilities: caps })
      .returning();
    shopId = shop.id;

    for (const key of ["m1", "m2", "m3"] as const) {
      const userId = `test-${randomUUID()}`;
      await db().insert(schema.user).values({ id: userId, name: `质检抽样客服 ${key}`, email: `${userId}@test.invalid` });
      userIds.push(userId);
      const [m] = await db().insert(schema.membership).values({ merchantId, userId, role: "agent" }).returning();
      member[key] = m.id;
    }
    const { m1, m2, m3 } = member;

    // 可抽：m1 七段、m2 两段加一段站外引导、m1 回一条 m3 回两条的一段（归 m3）
    for (let i = 0; i < 7; i++) seg.m1.push((await makeSegment([{ role: "agent", by: m1 }])).segmentId);
    for (let i = 0; i < 2; i++) seg.m2.push((await makeSegment([{ role: "agent", by: m2 }])).segmentId);
    const off = await makeSegment([{ role: "agent", by: m2, text: "Please add me on WhatsApp +60 12-345 6789, it is faster there." }]);
    seg.off = off.segmentId;
    offMessageId = off.replyIds[0];
    seg.mixed = (await makeSegment([{ role: "agent", by: m1 }, { role: "agent", by: m3 }, { role: "agent", by: m3 }])).segmentId;

    // 不可抽：回补段、只有 AI 回复、达人会话、客服消息全部发送失败
    seg.backfilled = (await makeSegment([{ role: "agent", by: m2 }], { backfilled: true })).segmentId;
    seg.aiOnly = (await makeSegment([{ role: "ai" }])).segmentId;
    seg.affiliate = (await makeSegment([{ role: "agent", by: m2 }], { buyerKind: "affiliate" })).segmentId;
    seg.failedOnly = (await makeSegment([{ role: "agent", by: m3, failed: true }])).segmentId;
  });

  afterAll(async () => {
    if (merchantId) await db().delete(schema.merchant).where(eq(schema.merchant.id, merchantId));
    if (userIds.length) await db().delete(schema.user).where(inArray(schema.user.id, userIds));
    await pool().end();
  });

  const samplesOf = () => db().select().from(schema.qualitySample).where(eq(schema.qualitySample.merchantId, merchantId));
  const daysOf = () => db().select().from(schema.qualityDay).where(eq(schema.qualityDay.merchantId, merchantId));

  it("第一次：抽中 9 段、每人不超过 5，排除不该抽的段，多人回复的段归发得最多的人，站外引导写进规则命中，quality_day 记可抽与抽中数", async () => {
    const due = dueDays(now, TZ);
    expect(await ensureQualityDays({ id: merchantId, timezone: TZ }, now)).toEqual(due);

    const samples = await samplesOf();
    expect(samples).toHaveLength(9);
    for (const s of samples) expect(s).toMatchObject({ day, shopId, factStatus: "pending", factVerdict: null, reviewFact: null, version: 1 });
    expect(samples.every((s) => s.ruleCheckedAt.getTime() === now.getTime())).toBe(true);

    const counts = perMember(samples.map((s) => ({ memberId: s.memberId ?? "" })));
    expect(Object.fromEntries(counts)).toEqual({ [member.m1]: 5, [member.m2]: 3, [member.m3]: 1 });
    for (const n of counts.values()) expect(n).toBeLessThanOrEqual(QUALITY_PER_PERSON);

    const bySegment = new Map(samples.map((s) => [s.segmentId, s]));
    for (const id of [seg.backfilled, seg.aiOnly, seg.affiliate, seg.failedOnly]) expect(bySegment.has(id)).toBe(false);
    for (const id of [...seg.m2, seg.off, seg.mixed]) expect(bySegment.has(id)).toBe(true);
    expect(seg.m1.filter((id) => bySegment.has(id))).toHaveLength(5);
    expect(bySegment.get(seg.mixed)?.memberId).toBe(member.m3);

    expect(bySegment.get(seg.off)?.ruleHits).toContainEqual(expect.objectContaining({ rule: "off_platform", messageId: offMessageId, senderRole: "agent" }));
    expect(samples.filter((s) => s.ruleHits.some((h) => h.rule === "off_platform")).map((s) => s.segmentId)).toEqual([seg.off]);

    const days = await daysOf();
    expect(days.map((d) => d.day).sort()).toEqual(due);
    expect(days.find((d) => d.day === day)).toMatchObject({ eligible: 11, sampled: 9 });
    for (const d of days.filter((x) => x.day !== day)) expect(d).toMatchObject({ eligible: 0, sampled: 0 });
  });

  it("第二次：已抽过的日子不重抽，返回空数组，样本与抽样日都不变", async () => {
    const before = (await samplesOf()).map((s) => s.id).sort();
    expect(await ensureQualityDays({ id: merchantId, timezone: TZ }, now)).toEqual([]);
    expect((await samplesOf()).map((s) => s.id).sort()).toEqual(before);
    expect(await daysOf()).toHaveLength(dueDays(now, TZ).length);
  });
});
