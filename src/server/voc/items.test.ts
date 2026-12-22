// 买家之声事项（voc2 §7.5，API-VOC-029–035）：周一任务建事项与去重、观察升确认、状态机全表、组长范围、3 天没认领只提醒一次、
// 解决满 2 周的三种回看结论、处理过后再突增带 previousId、手动加入跟进、备注、团队对接人、标注。
// 需要数据库：DATABASE_URL 未设置时跳过（set -a && . ./.env && set +a && pnpm exec vitest run src/server/voc/items.test.ts）；造的商户、账号在 afterAll 删除。
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { VocItemStatus, VocMeasure } from "@/contracts/voc-v2";
import { can, permissionsFor, type Role } from "@/lib/permissions";
import { localDay } from "./calc";
import { dayIn, plusDays } from "./date-period";

const TZ = "Asia/Kuala_Lumpur";
const DAY = 86_400_000;

describe("机会类与环节类事项的处理前后对比", () => {
  it("段数少两成算有改善，比例升 5 个百分点算有改善；样本不到 10 或缺一边不下结论", async () => {
    const { plainResult } = await import("./items");
    expect(plainResult("count", { value: 10, n: 20 }, { value: 8, n: 16 })).toBe("effective");
    expect(plainResult("count", { value: 10, n: 20 }, { value: 8.5, n: 17 })).toBe("unclear");
    expect(plainResult("count", { value: 4, n: 8 }, { value: 0, n: 0 })).toBe("unclear");
    expect(plainResult("pct", { value: 20, n: 30 }, { value: 25, n: 30 })).toBe("effective");
    expect(plainResult("pct", { value: 20, n: 30 }, { value: 24, n: 30 })).toBe("unclear");
    expect(plainResult("pct", { value: 20, n: 30 }, { value: 60, n: 9 })).toBe("unclear");
    expect(plainResult("pct", { value: null, n: 0 }, { value: 60, n: 90 })).toBe("unclear");
  });
});

describe.skipIf(!process.env.DATABASE_URL)("买家之声事项（需要数据库）", async () => {
  const { db, pool, schema } = await import("@/server/db/client");
  const { encrypt } = await import("@/server/core/crypto");
  const { provisionMerchant } = await import("@/server/merchants/provision");
  const { categoriesOf } = await import("@/server/issues/categories");
  const { Problem } = await import("@/server/http/problem");
  const items = await import("./items");
  const { createVocAnnotation, deleteVocAnnotation, listVocAnnotations } = await import("./annotations");
  type MemberContext = import("@/server/auth/context").MemberContext;
  type Merchant = typeof schema.merchant.$inferSelect;
  type Candidate = import("./items").Candidate;
  const I = schema.vocItem;
  const E = schema.vocItemEvent;

  const userIds: string[] = [];
  let merchant: Merchant;
  let admin: MemberContext;
  let leadA: MemberContext;
  let agent: MemberContext;
  let shopA = "";
  let shopB = "";
  let catA = "";
  let catB = "";
  let catC = "";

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
  async function newUser(name: string) {
    const id = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id, name, email: `${id}@test.invalid` });
    userIds.push(id);
    return id;
  }
  async function addMember(role: Role, name: string, shopIds: string[]) {
    const userId = await newUser(name);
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
  /** 一个会话一段，已提取问题；at 是段开始时刻 */
  async function addSegment(shopId: string, categoryId: string, at: Date, buyer = `b-${randomUUID()}`) {
    const [conv] = await db()
      .insert(schema.conversation)
      .values({ merchantId: merchant.id, shopId, platform: "shopee", externalConversationId: `c-${randomUUID()}`, buyerExternalId: buyer, buyerName: "买家", handlingState: "closed", lastBuyerAt: at, lastMessageAt: at })
      .returning();
    await db().insert(schema.segment).values({ merchantId: merchant.id, conversationId: conv.id, stage: "aftersale", startedAt: at, firstBuyerAt: at, endedAt: new Date(at.getTime() + 30 * 60_000), endReason: "resolved", issueSummary: "测试", issueCategoryId: categoryId, issueExtractedAt: at });
  }
  const measure = (o: Partial<VocMeasure> = {}): VocMeasure => ({ basis: "count", value: 16, base: 5, ratio: 3.2, count: 16, n: null, interval: null, reliability: "ok", note: null, ...o });
  const cand = (key: string, o: Partial<Candidate> = {}): Candidate => ({
    key,
    kind: "spike",
    state: "confirm",
    title: `测试事项 ${key}`,
    team: "product",
    categoryId: null,
    productId: null,
    measure: measure(),
    snapshot: { impact: null, trend: [], quote: null },
    shopIds: [shopA],
    amount: null,
    segments: [],
    hints: [],
    ...o,
  });
  const rowOf = async (key: string) => (await db().select().from(I).where(and(eq(I.merchantId, merchant.id), eq(I.key, key))).orderBy(I.createdAt)).at(-1)!;
  const eventsOf = async (id: string) => (await db().select().from(E).where(eq(E.itemId, id)).orderBy(E.createdAt, E.id)).map((e) => e.type);
  const setStatus = (id: string, status: VocItemStatus) => db().update(I).set({ status, assigneeId: admin.membership.id }).where(eq(I.id, id));

  beforeAll(async () => {
    const ownerId = await newUser("事项测试管理员");
    const p = await db().transaction((tx) => provisionMerchant(tx, { name: "买家之声事项测试商户", timezone: TZ, ownerUserId: ownerId }));
    merchant = p.merchant;
    admin = ctxFor(merchant, p.membership.id, ownerId, "admin", null, "事项测试管理员");
    const caps = { chat: true, orders: true, piiMasked: false, productScope: false, cards: [], coupons: false, endSession: false, maxTextLength: 500 };
    const [app] = await db()
      .insert(schema.platformApp)
      .values({ merchantId: merchant.id, platform: "shopee", appKey: `app-${randomUUID()}`, secretEnc: encrypt("secret"), apiHost: "http://platform.test", region: "sg", status: "verified" })
      .returning();
    const addShop = async (name: string, market: string) => {
      const [shop] = await db()
        .insert(schema.shop)
        .values({ merchantId: merchant.id, platformAppId: app.id, platform: "shopee", externalShopId: `s-${randomUUID()}`, name, market, accessTokenEnc: encrypt("t"), capabilities: caps })
        .returning();
      return shop.id;
    };
    shopA = await addShop("事项测试店 MY", "MY");
    shopB = await addShop("事项测试店 TH", "TH");
    leadA = await addMember("lead", "事项测试组长", [shopA]);
    agent = await addMember("agent", "事项测试员工", [shopA]);
    [catA, catB, catC] = (await categoriesOf(merchant.id)).map((c) => c.id);
  });

  afterAll(async () => {
    if (merchant) await db().delete(schema.merchant).where(eq(schema.merchant.id, merchant.id));
    if (userIds.length) await db().delete(schema.user).where(inArray(schema.user.id, userIds));
    await pool().end();
  });

  it("周一任务：确认突增新建并要通知；同一周重跑不追加；下一周再达到追加「又达到了」；观察升确认改标签、记 upgraded 并要通知", async () => {
    const W1 = "2026-11-02";
    const W2 = "2026-11-09";
    const first = await items.syncItems(merchant.id, W1, [cand("cat:sync-c"), cand("cat:sync-o", { state: "observe" })]);
    expect(first.map((r) => r.key)).toEqual(["cat:sync-c"]);
    expect(await items.syncItems(merchant.id, W1, [cand("cat:sync-c"), cand("cat:sync-o", { state: "observe" })])).toEqual([]);
    const c = await rowOf("cat:sync-c");
    expect(c).toMatchObject({ status: "new", state: "confirm", hitWeeks: 1, firstWeek: W1, lastWeek: W1 });
    expect(await eventsOf(c.id)).toEqual(["detected"]);

    const second = await items.syncItems(merchant.id, W2, [cand("cat:sync-c", { measure: measure({ count: 20 }) }), cand("cat:sync-o")]);
    expect(second.map((r) => r.key)).toEqual(["cat:sync-o"]);
    expect(await rowOf("cat:sync-c")).toMatchObject({ hitWeeks: 2, lastWeek: W2, firstWeek: W1, latest: expect.objectContaining({ count: 20 }) });
    expect(await eventsOf(c.id)).toEqual(["detected", "hit"]);
    const o = await rowOf("cat:sync-o");
    expect(o.state).toBe("confirm");
    expect(await eventsOf(o.id)).toEqual(["detected", "hit", "upgraded"]);
    // 同一个键只有一件未关闭
    expect((await db().select().from(I).where(and(eq(I.merchantId, merchant.id), eq(I.key, "cat:sync-c")))).length).toBe(1);
  });

  it("状态机全表：每个动作在每个状态下允许或 409 voc_item_state；允许的动作落到预期状态", async () => {
    await items.syncItems(merchant.id, "2026-11-16", [cand("cat:fsm")]);
    const r = await rowOf("cat:fsm");
    const bodies = {
      claim: { action: "claim" },
      assign: { action: "assign", assigneeId: "" },
      resolve: { action: "resolve", resolution: "推了固件 1.2.4" },
      dismiss: { action: "dismiss", reason: "normal" },
      reopen: { action: "reopen" },
      edit: { action: "edit", team: "ops" },
    } as const;
    const expected: Record<keyof typeof bodies, Partial<Record<VocItemStatus, VocItemStatus>>> = {
      claim: { new: "doing" },
      assign: { new: "doing", doing: "doing" },
      resolve: { new: "resolved", doing: "resolved" },
      dismiss: { new: "dismissed", doing: "dismissed" },
      reopen: { resolved: "doing", reviewed: "doing", dismissed: "doing" },
      edit: { new: "new", doing: "doing", resolved: "resolved", reviewed: "reviewed", dismissed: "dismissed" },
    };
    for (const action of Object.keys(bodies) as Array<keyof typeof bodies>) {
      for (const from of ["new", "doing", "resolved", "reviewed", "dismissed"] as VocItemStatus[]) {
        await setStatus(r.id, from);
        const body = action === "assign" ? { ...bodies.assign, assigneeId: admin.membership.id } : bodies[action];
        const to = expected[action][from];
        if (to) expect((await items.patchVocItem(admin, r.id, body as never)).status, `${action} @ ${from}`).toBe(to);
        else expect(await problemOf(items.patchVocItem(admin, r.id, body as never)), `${action} @ ${from}`).toMatchObject({ status: 409, code: "voc_item_state" });
      }
    }
  });

  it("权限：组长能认领、能写备注，认领后自己能解决；不是负责人的组长改不了（403）；员工没有买家之声；必填项缺了 422", async () => {
    await items.syncItems(merchant.id, "2026-11-16", [cand("cat:perm")]);
    const r = await rowOf("cat:perm");
    expect(await problemOf(items.patchVocItem(leadA, r.id, { action: "dismiss", reason: "normal" }))).toMatchObject({ status: 403, code: "voc_item_forbidden" });
    expect(await problemOf(items.patchVocItem(admin, r.id, { action: "resolve" }))).toMatchObject({ status: 422 });
    expect(await problemOf(items.patchVocItem(admin, r.id, { action: "dismiss", reason: "other" }))).toMatchObject({ status: 422 });
    expect(await problemOf(items.patchVocItem(admin, r.id, { action: "assign", assigneeId: agent.membership.id }))).toMatchObject({ status: 422 });
    expect(await problemOf(items.listVocItems(agent, {}))).toMatchObject({ status: 403 });
    const note = await items.addVocItemNote(leadA, r.id, { text: "已找产品确认批次" });
    expect(note).toMatchObject({ type: "note", by: "事项测试组长", text: "已找产品确认批次" });
    const claimed = await items.patchVocItem(leadA, r.id, { action: "claim" });
    expect(claimed).toMatchObject({ status: "doing", assignee: { name: "事项测试组长" }, can: { edit: true } });
    const done = await items.patchVocItem(leadA, r.id, { action: "resolve", resolution: "换了一批线材", annotate: { day: "2026-11-20", label: "换线材" } });
    expect(done.status).toBe("resolved");
    expect(done.events.map((e) => e.type)).toEqual(["detected", "note", "claimed", "resolved"]);
    expect((await listVocAnnotations(admin, { from: "2026-11-20", to: "2026-11-20" })).items.map((a) => a.label)).toEqual(["换线材"]);
  });

  it("组长范围：只看 shop_ids 与负责店铺有交集的事项；范围外的列表里没有，详情、改动、备注都是 404", async () => {
    await items.syncItems(merchant.id, "2026-11-16", [cand("cat:only-b", { shopIds: [shopB] }), cand("cat:both", { shopIds: [shopA, shopB] })]);
    const onlyB = await rowOf("cat:only-b");
    const keys = (await items.listVocItems(leadA, {})).items.map((x) => x.key);
    expect(keys).toContain("cat:both");
    expect(keys).not.toContain("cat:only-b");
    expect((await items.listVocItems(admin, {})).items.map((x) => x.key)).toContain("cat:only-b");
    for (const call of [() => items.getVocItem(leadA, onlyB.id), () => items.patchVocItem(leadA, onlyB.id, { action: "claim" }), () => items.addVocItemNote(leadA, onlyB.id, { text: "x" })]) expect(await problemOf(call())).toMatchObject({ status: 404 });
    expect(await items.unclaimedConfirmed({ merchantId: merchant.id, tz: TZ, shopIds: [shopA] })).toBeLessThan(await items.unclaimedConfirmed({ merchantId: merchant.id, tz: TZ, shopIds: null }));
  });

  it("3 天没人认领的确认突增只提醒一次；观察中的不提醒", async () => {
    await items.syncItems(merchant.id, "2026-11-23", [cand("cat:stale"), cand("cat:stale-o", { state: "observe" })]);
    const r = await rowOf("cat:stale");
    const o = await rowOf("cat:stale-o");
    await db().update(I).set({ createdAt: new Date(Date.now() - 4 * DAY) }).where(inArray(I.id, [r.id, o.id]));
    // 别的测试建的确认突增也可能到期；只看这两件
    await items.remindStale(merchant.id);
    await items.remindStale(merchant.id);
    expect((await eventsOf(r.id)).filter((t) => t === "stale")).toHaveLength(1);
    expect(await eventsOf(o.id)).not.toContain("stale");
    expect((await rowOf("cat:stale")).staleNotifiedAt).not.toBeNull();
  });

  it("解决满 2 个整周回看：回到平时 → 已复盘 effective；按段数判的前后口径对不上 → 已复盘 unclear；解决后仍达到突增线 → 处理中、标又升了", async () => {
    const now = new Date();
    const resolvedAt = new Date(now.getTime() - 35 * DAY);
    const resolvedDay = dayIn(TZ, resolvedAt);
    const wd = new Date(`${resolvedDay}T00:00:00Z`).getUTCDay();
    const start = plusDays(resolvedDay, (8 - wd) % 7 || 7);
    const wed = (monday: string, i: number) => new Date(localDay(plusDays(monday, 2), TZ).getTime() + (10 + i) * 3_600_000);
    // catC：前 4 周每周 2 段，解决后两周每周 12 段
    for (let w = -4; w < 2; w++) for (let i = 0; i < (w < 0 ? 2 : 12); i++) await addSegment(shopA, catC, wed(plusDays(start, 7 * w), i % 10));
    await items.syncItems(merchant.id, "2026-10-05", [
      cand(`cat:${catA}`, { measure: measure({ basis: "count", value: 16, base: 5 }) }),
      cand(`cat:${catB}`, { measure: measure({ basis: "rate", value: 30, base: 10 }) }),
      cand(`cat:${catC}`, { measure: measure({ basis: "count", value: 12, base: 2 }) }),
    ]);
    const ids = await Promise.all([catA, catB, catC].map(async (c) => (await rowOf(`cat:${c}`)).id));
    await db().update(I).set({ status: "resolved", resolvedAt, assigneeId: admin.membership.id }).where(inArray(I.id, ids));
    expect(await items.reviewDue({ id: merchant.id, timezone: TZ }, now)).toBe(3);
    const [a, b, c] = await Promise.all([catA, catB, catC].map((k) => rowOf(`cat:${k}`)));
    expect(a).toMatchObject({ status: "reviewed", review: expect.objectContaining({ result: "effective", before: 16, after: 0, base: 5 }) });
    expect(b).toMatchObject({ status: "reviewed", review: expect.objectContaining({ result: "unclear", after: null }) });
    expect(c).toMatchObject({ status: "doing", relapsed: true, review: expect.objectContaining({ result: "relapsed" }) });
    // 只回看一次
    expect(await items.reviewDue({ id: merchant.id, timezone: TZ }, now)).toBe(0);
  });

  it("一次解决的回看拿处理前后各 2 周的比例比：要再等 7 天才算，升够 5 个百分点是有改善", async () => {
    const now = new Date();
    const resolvedAt = new Date(now.getTime() - 35 * DAY);
    const day = dayIn(TZ, resolvedAt);
    const start = plusDays(day, (8 - new Date(`${day}T00:00:00Z`).getUTCDay()) % 7 || 7);
    const at = (d: string, i: number) => new Date(localDay(d, TZ).getTime() + (9 + i) * 3_600_000);
    // 处理前 12 段：6 个买家各隔一天又来一次（一次解决 6/12）；处理后 12 段各是一个买家
    for (let i = 0; i < 6; i++) for (const d of [1, 2]) await addSegment(shopA, catB, at(plusDays(start, -21 + d), i), `again-${i}`);
    for (let i = 0; i < 12; i++) await addSegment(shopA, catB, at(plusDays(start, 1), i % 10));
    const key = `once:${catB}`;
    await items.syncItems(merchant.id, "2026-10-05", [cand(key, { kind: "solve", measure: measure({ basis: "pct", value: 50, base: null }) })]);
    const row = await rowOf(key);
    await db().update(I).set({ status: "resolved", resolvedAt, assigneeId: admin.membership.id }).where(eq(I.id, row.id));
    // 处理后 2 周刚过完、又来问的 7 天还没过完：先不看
    expect(await items.reviewDue({ id: merchant.id, timezone: TZ }, localDay(plusDays(start, 16), TZ))).toBe(0);
    expect(await items.reviewDue({ id: merchant.id, timezone: TZ }, now)).toBe(1);
    expect(await rowOf(key)).toMatchObject({ status: "reviewed", review: expect.objectContaining({ result: "effective", before: 50, after: 100 }) });
  });

  it("已解决后同一个键再突增：新建一件，previousId 指向旧的；旧的不动", async () => {
    await items.syncItems(merchant.id, "2026-11-30", [cand("cat:again")]);
    const old = await rowOf("cat:again");
    await items.patchVocItem(admin, old.id, { action: "resolve", resolution: "修好了" });
    const fresh = await items.syncItems(merchant.id, "2026-12-07", [cand("cat:again")]);
    expect(fresh).toHaveLength(1);
    expect(fresh[0]).toMatchObject({ previousId: old.id, status: "new" });
    expect((await db().select().from(I).where(eq(I.id, old.id)))[0].status).toBe("resolved");
    // 旧的那件重新打开要先处理新的这件
    expect(await problemOf(items.patchVocItem(admin, old.id, { action: "reopen" }))).toMatchObject({ status: 409, code: "voc_item_state" });
  });

  it("手动加入跟进：键要存在（404）；同键已有未关闭的返回那一件、created = false；新建的带团队对接人", async () => {
    expect(await problemOf(items.saveTeamContacts(leadA, { items: [{ team: "ops", name: "阿明", note: null }] }))).toMatchObject({ status: 403 });
    const contacts = await items.saveTeamContacts(admin, { items: [{ team: "ops", name: "运营阿明", note: "飞书 @阿明" }] });
    expect(contacts.items.find((x) => x.team === "ops")).toEqual({ team: "ops", name: "运营阿明", note: "飞书 @阿明" });
    expect(await problemOf(items.createVocItem(admin, { key: `cat:${randomUUID()}` }))).toMatchObject({ status: 404 });
    const sub = `sub:${catA}:none`;
    const first = await items.createVocItem(admin, { key: sub, note: "先盯着" });
    expect(first.created).toBe(true);
    expect(first.item).toMatchObject({ key: sub, kind: "manual", status: "new" });
    expect(first.item.events.map((e) => e.type)).toEqual(["detected", "note"]);
    const again = await items.createVocItem(admin, { key: sub });
    expect(again).toMatchObject({ created: false, item: { id: first.item.id } });
    expect((await items.createVocItem(admin, { key: "pain:dark" })).item).toMatchObject({ kind: "pain", team: "market", title: "买家的麻烦「光线暗，画面糊」" });
    expect(await problemOf(items.createVocItem(admin, { key: "pain:nope" }))).toMatchObject({ status: 404 });
    const ops = (await items.listVocItems(admin, { team: "ops" })).items;
    expect(ops.every((x) => x.team === "ops")).toBe(true);
  });

  it("标注：组长加的管理员能删；组长删不了别人加的（403）；不存在的 404", async () => {
    const mine = await createVocAnnotation(admin, { day: "2026-12-01", label: "大促", market: "MY" });
    const leads = await createVocAnnotation(leadA, { day: "2026-12-02", label: "固件 1.2.3" });
    expect(await problemOf(deleteVocAnnotation(leadA, mine.id))).toMatchObject({ status: 403 });
    await deleteVocAnnotation(admin, leads.id);
    expect(await problemOf(deleteVocAnnotation(admin, leads.id))).toMatchObject({ status: 404 });
    expect((await listVocAnnotations(leadA, { from: "2026-12-01", to: "2026-12-02" })).items.map((a) => [a.label, a.market])).toEqual([["大促", "MY"]]);
  });
});
