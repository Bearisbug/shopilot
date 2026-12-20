// 质检抽样（FLOW-QUALITY、REQ-OPS-001）。
// 纯函数：到期周按商户时区算（周一当地中午前后上一周是否到期、跨 UTC 日界、lookback 与结算小时数）；某周在商户时区的起止（含夏令时周）；
// 被抽的人取发客服消息最多的成员、并列取 id 小的；抽样每组不超过名额、总数不超过 cap、轮转公平、同一随机序列结果相同且与候选顺序无关；
// 重点抽查先金额高再转人工；金额门槛按币种。
// 数据库：ensureQualityWeeks 每人 5 段、每店 AI 5 段、排除回补段 / 达人会话 / 客服消息全部发送失败的段、多人回复的段归给发得最多的人、
// 站外引导命中写进 ruleHits、按天时期已抽的段不重抽并占名额、剩下的补重点抽查、quality_week 记数；第二次调用返回空数组。
// addFocusSamples 的跳过原因、原因截断与每周 20 段上限。
// 需要数据库的部分在 DATABASE_URL 未设置时跳过（set -a && . ./.env && set +a && pnpm exec vitest run src/server/quality）；造的商户、账号在 afterAll 删除。
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { QUALITY_AI_PER_SHOP, QUALITY_PER_PERSON, QUALITY_REVIEWER_CAP, QUALITY_VOC_FOCUS_PER_WEEK } from "@/contracts/quality";
import { addFocusSamples, dueWeeks, ensureQualityWeeks, localDayOf, localWeekStart, overFocusAmount, pickFocus, pickSamples, primaryMembers, reviewerCap, shiftDay, weekBounds, weekOf } from "./sampling";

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
  Object.entries(spec).flatMap(([group, n]) => Array.from({ length: n }, (_, i) => ({ segmentId: `${group}-s${i}`, group })));

const perGroup = (picked: Array<{ group: string }>) => {
  const m = new Map<string, number>();
  for (const p of picked) m.set(p.group, (m.get(p.group) ?? 0) + 1);
  return m;
};

describe("到期周与某周的起止（商户时区）", () => {
  it("周一当地 12:00 前上一周还没结束满 12 小时，12:00 起到期；只补最近 2 周，旧的在前", () => {
    // 2026-12-21（周一）11:59 吉隆坡时间
    expect(dueWeeks(new Date("2026-12-21T03:59:00Z"), TZ)).toEqual(["2026-12-07"]);
    // 2026-12-21 12:00 吉隆坡时间
    expect(dueWeeks(new Date("2026-12-21T04:00:00Z"), TZ)).toEqual(["2026-12-07", "2026-12-14"]);
    // 周中：上一周与上上周都已到期
    expect(dueWeeks(new Date("2026-12-17T04:00:00Z"), TZ)).toEqual(["2026-11-30", "2026-12-07"]);
  });

  it("按商户时区切周：UTC 还是周日、吉隆坡已是周一凌晨时，以周一为本周", () => {
    // 2026-12-21 01:30 吉隆坡时间 = 2026-12-20 17:30 UTC
    expect(localWeekStart(new Date("2026-12-20T17:30:00Z"), TZ)).toBe("2026-12-21");
    expect(dueWeeks(new Date("2026-12-20T17:30:00Z"), TZ)).toEqual(["2026-12-07"]);
  });

  it("lookback 与结算小时数可改", () => {
    expect(dueWeeks(new Date("2026-12-21T04:00:00Z"), TZ, 1)).toEqual(["2026-12-14"]);
    expect(dueWeeks(new Date("2026-12-20T15:59:59Z"), TZ, 1, 0)).toEqual(["2026-12-07"]);
    expect(dueWeeks(new Date("2026-12-20T16:00:00Z"), TZ, 1, 0)).toEqual(["2026-12-14"]);
  });

  it("某周起止是商户时区周一 0 点到下周一 0 点；跨夏令时那周少一小时；日子所在周与日子加减", () => {
    const b = weekBounds("2026-12-14", TZ);
    expect([b.start.toISOString(), b.end.toISOString()]).toEqual(["2026-12-13T16:00:00.000Z", "2026-12-20T16:00:00.000Z"]);
    const dst = weekBounds("2026-03-02", "America/New_York");
    expect(dst.end.getTime() - dst.start.getTime()).toBe(7 * 24 * 3600_000 - 3600_000);
    expect(weekOf("2026-12-20")).toBe("2026-12-14");
    expect(weekOf("2026-12-14")).toBe("2026-12-14");
    expect(weekOf("2027-01-01")).toBe("2026-12-28");
    expect(shiftDay("2026-12-28", 7)).toBe("2027-01-04");
    expect(localDayOf(new Date("2026-12-20T17:30:00Z"), TZ)).toBe("2026-12-21");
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
    const picked = pickSamples(cands({ m1: 8, m2: 3, m3: 6, m4: 1 }), { quota: 5, cap: 40, random: seeded(1) });
    expect(Object.fromEntries(perGroup(picked))).toEqual({ m1: 5, m2: 3, m3: 5, m4: 1 });
    expect(new Set(picked.map((p) => p.segmentId)).size).toBe(picked.length);
  });

  it("总数不超过 cap；cap 小于人数 × perPerson 时轮转取，每人数目相差不超过 1", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const picked = pickSamples(cands({ a: 6, b: 6, c: 6, d: 6 }), { quota: 5, cap: 10, random: seeded(seed) });
      expect(picked).toHaveLength(10);
      const counts = [...perGroup(picked).values()];
      expect(counts).toHaveLength(4);
      expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    }
    expect(pickSamples(cands({ a: 6, b: 6 }), { quota: 5, cap: 3, random: seeded(3) })).toHaveLength(3);
  });

  it("同一个随机序列结果相同，与候选的传入顺序无关", () => {
    const list = cands({ m1: 8, m2: 3, m3: 6, m4: 1 });
    const first = pickSamples(list, { quota: 5, cap: 12, random: seeded(42) });
    expect(pickSamples(list, { quota: 5, cap: 12, random: seeded(42) })).toEqual(first);
    expect(pickSamples([...list].reverse(), { quota: 5, cap: 12, random: seeded(42) })).toEqual(first);
  });

  it("没有候选或 cap 为 0 时一段不抽；不传 random 时用 Math.random", () => {
    expect(pickSamples([], { quota: 5, cap: 40 })).toEqual([]);
    expect(pickSamples(cands({ a: 3 }), { quota: 5, cap: 0 })).toEqual([]);
    expect(pickSamples(cands({ a: 7, b: 2 }), { quota: 5, cap: 40 })).toHaveLength(7);
  });
});

describe("按组名额、重点抽查与金额门槛", () => {
  it("名额可按组给：客服每人 5 段、AI 每店另给名额，负数按 0", () => {
    const picked = pickSamples(cands({ m1: 8, "ai:s1": 9, m2: 4 }), { quota: (g) => (g.startsWith("ai:") ? 3 : g === "m2" ? -1 : 5), cap: 40, random: seeded(7) });
    expect(Object.fromEntries(perGroup(picked))).toEqual({ m1: 5, "ai:s1": 3 });
  });

  it("重点抽查按金额高、转过人工、AI 初判拿不准轮流取，不超过上限；没有原因的不取", () => {
    const list = [
      { segmentId: "a", focus: "handed_off" as const },
      { segmentId: "b", focus: null },
      { segmentId: "c", focus: "high_amount" as const },
      { segmentId: "d", focus: "handed_off" as const },
      { segmentId: "e", focus: "high_amount" as const },
      { segmentId: "f", focus: "ai_unsure" as const },
    ];
    const picked = pickFocus(list, 4, seeded(1));
    expect(picked.map((p) => p.focus)).toEqual(["high_amount", "handed_off", "ai_unsure", "high_amount"]);
    expect(pickFocus(list, 10, seeded(1)).map((p) => p.segmentId).sort()).toEqual(["a", "c", "d", "e", "f"]);
    expect(pickFocus(list, 0)).toEqual([]);
  });

  it("金额门槛按币种查表，币种大小写不敏感；表外币种不算", () => {
    expect(overFocusAmount("500.00", "MYR")).toBe(true);
    expect(overFocusAmount(499.99, "myr")).toBe(false);
    expect(overFocusAmount(1_500_000, "IDR")).toBe(true);
    expect(overFocusAmount(99999, "EUR")).toBe(false);
  });
});

describe.skipIf(!process.env.DATABASE_URL)("按周抽样与买家之声加抽写库（需要数据库）", async () => {
  const { db, pool, schema } = await import("@/server/db/client");
  const { encrypt } = await import("@/server/core/crypto");
  const { provisionMerchant } = await import("@/server/merchants/provision");

  const MIN = 60_000;
  const now = new Date();
  /** 抽样周：已到期的最近一周 */
  const week = dueWeeks(now, TZ).at(-1)!;
  const weekStart = weekBounds(week, TZ).start.getTime();
  const userIds: string[] = [];
  let merchantId = "";
  let shopId = "";
  const member = { m1: "", m2: "", m3: "" };
  const seg = {
    m1: [] as string[],
    m2: [] as string[],
    ai: [] as string[],
    off: "",
    mixed: "",
    rich: "",
    old: "",
    backfilled: "",
    affiliate: "",
    failedOnly: "",
    fresh: [] as string[],
  };
  let offMessageId = "";

  type Reply = { role: "agent" | "ai"; by?: string; text?: string; failed?: boolean };
  let slot = 0;
  /** 一段会话：买家先问，replies 依次每隔一分钟回复；默认开始在抽样周的周二，at 可指定开始时间 */
  async function makeSegment(replies: Reply[], opts: { buyerKind?: "buyer" | "affiliate"; backfilled?: boolean; handedOff?: boolean; at?: Date } = {}) {
    const start = opts.at ?? new Date(weekStart + 24 * 60 * MIN + 9 * 60 * MIN + slot++ * 10 * MIN);
    const buyer = `b-${randomUUID()}`;
    const [conv] = await db()
      .insert(schema.conversation)
      .values({ merchantId, shopId, platform: "shopee", externalConversationId: `c-${randomUUID()}`, buyerExternalId: buyer, buyerName: "Buyer", buyerKind: opts.buyerKind ?? "buyer", handlingState: "closed" })
      .returning();
    const [s] = await db()
      .insert(schema.segment)
      .values({
        merchantId,
        conversationId: conv.id,
        stage: "presale",
        startedAt: start,
        firstBuyerAt: start,
        endedAt: new Date(start.getTime() + 8 * MIN),
        endReason: opts.backfilled ? "backfill" : "resolved",
        backfilled: opts.backfilled ?? false,
        handedOff: opts.handedOff ?? false,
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
    return { segmentId: s.id, replyIds, buyer, start };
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

    // 可抽：m1 七段（都转过人工）、m2 两段加一段站外引导（其中一段按天抽样时期已抽过）、m1 回一条 m3 回两条的一段（归 m3）、
    // AI 自动回复七段（其中一段的买家有一笔 MYR 800 的订单）
    for (let i = 0; i < 7; i++) seg.m1.push((await makeSegment([{ role: "agent", by: m1 }], { handedOff: true })).segmentId);
    for (let i = 0; i < 2; i++) seg.m2.push((await makeSegment([{ role: "agent", by: m2 }])).segmentId);
    const off = await makeSegment([{ role: "agent", by: m2, text: "Please add me on WhatsApp +60 12-345 6789, it is faster there." }]);
    seg.off = off.segmentId;
    offMessageId = off.replyIds[0];
    seg.mixed = (await makeSegment([{ role: "agent", by: m1 }, { role: "agent", by: m3 }, { role: "agent", by: m3 }])).segmentId;
    for (let i = 0; i < 6; i++) seg.ai.push((await makeSegment([{ role: "ai" }])).segmentId);
    const rich = await makeSegment([{ role: "ai" }]);
    seg.rich = rich.segmentId;
    seg.ai.push(rich.segmentId);
    await db()
      .insert(schema.order)
      .values({ merchantId, shopId, platform: "shopee", externalOrderId: `o-${randomUUID()}`, buyerExternalId: rich.buyer, platformStatus: "COMPLETED", statusGroup: "completed", totalAmount: "800.00", currency: "MYR", platformCreatedAt: new Date(rich.start.getTime() - 3 * 24 * 60 * MIN) });

    // 不可抽：回补段、达人会话、客服消息全部发送失败
    seg.backfilled = (await makeSegment([{ role: "agent", by: m2 }], { backfilled: true })).segmentId;
    seg.affiliate = (await makeSegment([{ role: "agent", by: m2 }], { buyerKind: "affiliate" })).segmentId;
    seg.failedOnly = (await makeSegment([{ role: "agent", by: m3, failed: true }])).segmentId;

    // 按天抽样时期已抽到的一段（m2 的第一段）
    seg.old = seg.m2[0];
    await db().insert(schema.qualitySample).values({ merchantId, shopId, conversationId: await convOf(seg.old), segmentId: seg.old, memberId: m2, day: week, segmentEndedAt: new Date(weekStart + 2 * 24 * 60 * MIN), ruleHits: [], ruleCheckedAt: now, factStatus: "pending" });

    // 买家之声加抽用：本周刚结束的 21 段，m1 回复
    for (let i = 0; i < 21; i++) seg.fresh.push((await makeSegment([{ role: "agent", by: m1 }], { at: new Date(now.getTime() - 30 * MIN) })).segmentId);
  });

  async function convOf(segmentId: string) {
    const [r] = await db().select({ c: schema.segment.conversationId }).from(schema.segment).where(eq(schema.segment.id, segmentId));
    return r.c;
  }

  afterAll(async () => {
    if (merchantId) await db().delete(schema.merchant).where(eq(schema.merchant.id, merchantId));
    if (userIds.length) await db().delete(schema.user).where(inArray(schema.user.id, userIds));
    await pool().end();
  });

  const samplesOf = () => db().select().from(schema.qualitySample).where(eq(schema.qualitySample.merchantId, merchantId));
  const weeksOf = () => db().select().from(schema.qualityWeek).where(eq(schema.qualityWeek.merchantId, merchantId));

  it("复核上限：40 × 启用的组长数，没有组长时按管理员", async () => {
    expect(await reviewerCap(merchantId)).toBe(QUALITY_REVIEWER_CAP);
  });

  it("第一次：每人 5 段、每店 AI 5 段随机抽，已抽过的段不重抽且占名额，剩下的金额高、转过人工的补成重点抽查，quality_week 记数", async () => {
    const due = dueWeeks(now, TZ);
    expect(await ensureQualityWeeks({ id: merchantId, timezone: TZ }, now, seeded(5))).toEqual(due);

    const samples = (await samplesOf()).filter((s) => s.segmentId !== seg.old);
    const random = samples.filter((s) => s.source === "random");
    const focus = samples.filter((s) => s.source === "focus");
    for (const s of samples) expect(s).toMatchObject({ shopId, factStatus: "pending", reviewFact: null, version: 1 });

    const counts = perGroup(random.map((s) => ({ group: s.memberId ?? `ai:${s.shopId}` })));
    // m2 三段里一段已在按天时期抽过：本周只补两段
    expect(Object.fromEntries(counts)).toEqual({ [member.m1]: QUALITY_PER_PERSON, [member.m2]: 2, [member.m3]: 1, [`ai:${shopId}`]: QUALITY_AI_PER_SHOP });
    for (const s of random.filter((x) => x.memberId === null)) expect(s.subject).toBe("ai");

    const bySegment = new Map(samples.map((s) => [s.segmentId, s]));
    for (const id of [seg.backfilled, seg.affiliate, seg.failedOnly]) expect(bySegment.has(id)).toBe(false);
    expect(bySegment.get(seg.mixed)?.memberId).toBe(member.m3);
    expect(bySegment.get(seg.off)?.ruleHits).toContainEqual(expect.objectContaining({ rule: "off_platform", messageId: offMessageId, senderRole: "agent" }));

    // 没被随机抽到的：m1 的两段都转过人工，补成 handed_off；AI 那段金额高的没被随机抽到时补成 high_amount，其余 AI 段不补
    const rest = [...seg.m1, ...seg.ai].filter((id) => !random.some((s) => s.segmentId === id));
    const expected = rest.filter((id) => seg.m1.includes(id) || id === seg.rich).sort();
    expect(focus.map((s) => s.segmentId).sort()).toEqual(expected);
    for (const s of focus) {
      if (s.segmentId === seg.rich) expect(s).toMatchObject({ focusReason: "high_amount", focusDetail: "订单金额 MYR 800.00", subject: "ai" });
      else expect(s).toMatchObject({ focusReason: "handed_off", focusDetail: null, subject: "member" });
    }

    const weeks = await weeksOf();
    expect(weeks.map((w) => w.weekStart).sort()).toEqual(due);
    expect(weeks.find((w) => w.weekStart === week)).toMatchObject({ eligible: 18, randomSampled: random.length, focusSampled: focus.length, cap: QUALITY_REVIEWER_CAP });
  });

  it("第二次：已抽过的周不重抽，返回空数组，样本与 quality_week 不变", async () => {
    const before = (await samplesOf()).map((s) => s.id).sort();
    expect(await ensureQualityWeeks({ id: merchantId, timezone: TZ }, now)).toEqual([]);
    expect((await samplesOf()).map((s) => s.id).sort()).toEqual(before);
    expect(await weeksOf()).toHaveLength(dueWeeks(now, TZ).length);
  });

  it("买家之声加抽：可抽的加成重点抽查，找不到、不可抽、已抽过的跳过并给原因，原因截到 100 字", async () => {
    const reason = "尺码问题突增".repeat(30);
    const r = await addFocusSamples(merchantId, [seg.fresh[0], seg.fresh[1], seg.fresh[0], seg.old, seg.backfilled, randomUUID(), "bad-id"], reason);
    expect(r.added.sort()).toEqual([seg.fresh[0], seg.fresh[1]].sort());
    expect(Object.fromEntries(r.skipped.map((x) => [x.segmentId === seg.old ? "old" : x.segmentId === seg.backfilled ? "backfilled" : x.segmentId === "bad-id" ? "bad" : "missing", x.reason]))).toEqual({
      old: "already_sampled",
      backfilled: "not_eligible",
      bad: "not_found",
      missing: "not_found",
    });
    const added = (await samplesOf()).filter((s) => r.added.includes(s.segmentId));
    for (const s of added) expect(s).toMatchObject({ source: "focus", focusReason: "voc_spike", memberId: member.m1, subject: "member", factStatus: "pending" });
    expect([...added[0].focusDetail!]).toHaveLength(100);
  });

  it("买家之声加抽：每商户每周最多 20 段，超出的跳过为 over_limit", async () => {
    const r = await addFocusSamples(merchantId, seg.fresh.slice(2), "物流投诉突增");
    expect(r.added).toHaveLength(QUALITY_VOC_FOCUS_PER_WEEK - 2);
    expect(r.skipped).toEqual([{ segmentId: seg.fresh[20], reason: "over_limit" }]);
  });
});
