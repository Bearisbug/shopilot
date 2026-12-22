// 买家之声市场、产品、售后三页（PAGE-VOC，API-VOC-040 至 045）：页面上点得开的数和原话列表同一口径、多选产品合并去重、
// 本周三条结论与各页第一条相同、整页分享的内容；说法的起草、改、确认与每天上限。
// 三页在演示数据上跑（pnpm scenario voc-demo，未灌时跳过，只读）；说法用临时商户，跑完删除。
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { vocSegmentQuery, type VocQuery, type VocSegmentQuery } from "@/contracts/voc";
import { VOC_BLOCKS, VOC_PAGES, VOC_SAY_PER_DAY, type VocAfterPage, type VocMarketPage, type VocProductPage } from "@/contracts/voc-pages";
import { can, permissionsFor, type Role } from "@/lib/permissions";
import { checkSay, sayByRule, type SayFacts } from "./says";

async function demoReady(): Promise<boolean> {
  if (!process.env.DATABASE_URL) return false;
  const { db, schema } = await import("@/server/db/client");
  const [m] = await db().select({ id: schema.merchant.id }).from(schema.merchant).where(eq(schema.merchant.name, "Demo Store")).limit(1);
  if (!m) return false;
  const [p] = await db().select({ id: schema.product.id }).from(schema.product).where(and(eq(schema.product.merchantId, m.id), eq(schema.product.name, "Tiny 2"))).limit(1);
  return Boolean(p);
}

describe.skipIf(!(await demoReady()))("三页的数字（演示数据）", async () => {
  const { db, schema } = await import("@/server/db/client");
  const { vocPage, vocDiagnosis, vocWeekPages } = await import("./pages");
  const { vocSegments, scopeFor } = await import("./service");
  const { pageShareView } = await import("./page-share");
  type MemberContext = import("@/server/auth/context").MemberContext;
  type Merchant = typeof schema.merchant.$inferSelect;
  let admin: MemberContext;
  let lead: MemberContext;
  let products: Array<{ id: string; name: string }> = [];
  const q: VocQuery = { weeks: 4 };

  async function ctxOf(m: Merchant, email: string): Promise<MemberContext> {
    const [r] = await db()
      .select({ membershipId: schema.membership.id, role: schema.membership.role, userId: schema.user.id, name: schema.user.name })
      .from(schema.membership)
      .innerJoin(schema.user, eq(schema.user.id, schema.membership.userId))
      .where(and(eq(schema.membership.merchantId, m.id), eq(schema.user.email, email)))
      .limit(1);
    const role = r.role as Role;
    const shopIds = role === "admin" ? null : (await db().select({ id: schema.membershipShop.shopId }).from(schema.membershipShop).where(eq(schema.membershipShop.membershipId, r.membershipId))).map((x) => x.id);
    const isOwner = role === "admin" && m.ownerUserId === r.userId;
    return {
      requestId: "req_test",
      ip: "127.0.0.1",
      userAgent: null,
      user: { id: r.userId, name: r.name, email, twoFactorEnabled: false },
      session: { id: "s", createdAt: new Date() },
      merchant: m,
      membership: { id: r.membershipId, role, status: "active" },
      isOwner,
      shopIds,
      twoFactorRequired: false,
      actor: { kind: "member", merchantId: m.id, membershipId: r.membershipId, userId: r.userId, name: r.name, requestId: "req_test" },
      can: (p) => can(role, isOwner, p),
      permissions: permissionsFor(role, isOwner),
    };
  }

  /** 原话列表里计入的段数：去掉重复问、已改走标签的 */
  async function listed(ctx: MemberContext, f: Partial<VocSegmentQuery>) {
    let cursor: number | string | null = null;
    let raw = 0;
    let counted = 0;
    do {
      const r = await vocSegments(ctx, vocSegmentQuery.parse({ ...q, ...f, ...(cursor ? { cursor } : {}) }));
      raw = r.total;
      counted += r.items.filter((i) => !i.flag).length;
      cursor = r.nextCursor;
    } while (cursor);
    return { raw, counted };
  }

  beforeAll(async () => {
    const [m] = await db().select().from(schema.merchant).where(eq(schema.merchant.name, "Demo Store")).limit(1);
    admin = await ctxOf(m, "owner@demo.test");
    lead = await ctxOf(m, "voc-lead@demo.test");
    products = await db().select({ id: schema.product.id, name: schema.product.name }).from(schema.product).where(eq(schema.product.merchantId, m.id));
  });

  it("三页都有内容；结论最多三条，依据都指向本页的块；组长只算负责的店铺", async () => {
    for (const page of VOC_PAGES) {
      const all = await vocPage(admin, page, q);
      const mine = await vocPage(lead, page, q);
      expect(all.segments, page).toBeGreaterThan(0);
      expect(mine.segments, page).toBeLessThan(all.segments);
      expect(all.findings.length, page).toBeLessThanOrEqual(3);
      for (const f of all.findings) {
        expect(VOC_BLOCKS[page] as readonly string[], f.id).toContain(f.to);
        expect(`${f.title}${f.proof}${f.act}`, f.id).not.toMatch(/undefined|NaN|null|Infinity/);
      }
    }
    await expect(vocPage(admin, "nope", q)).rejects.toMatchObject({ status: 404 });
  });

  it("场景、购买环节、又来问的段数和点开的原话列表对得上", async () => {
    const market = (await vocPage(admin, "market", q)) as VocMarketPage;
    const after = (await vocPage(admin, "after", q)) as VocAfterPage;
    for (const s of market.scenes.filter((x) => x.count)) expect((await listed(admin, { key: `scene:${s.scene}` })).raw, s.name).toBe(s.count);
    for (const s of after.stages) expect((await listed(admin, { key: `stage:${s.stage}` })).counted, s.name).toBe(s.count);
    expect(after.stages.reduce((n, s) => n + s.count, after.unknownStage)).toBe(after.segments);
    for (const r of after.avoid.slice(0, 3)) expect((await listed(admin, { key: `repeat:${r.categoryId}` })).raw, r.name).toBe(r.repeat);
    for (const r of after.solve.rows) expect(r.once, r.name).toBeLessThanOrEqual(1);
  });

  it("痛点、退换原因的段数和点开的原话列表对得上，每段给的是对应的那句", async () => {
    const market = (await vocPage(admin, "market", q)) as VocMarketPage;
    expect(market.pains.rows.length).toBeGreaterThan(1);
    expect(market.pains.covered).toBeLessThanOrEqual(market.pains.total);
    for (const r of market.pains.rows) {
      expect((await listed(admin, { key: `pain:${r.code}` })).raw, r.name).toBe(r.total);
      expect(r.cells.reduce((n, c) => n + c.count, r.other), r.name).toBe(r.total);
      for (const c of r.cells) expect((await listed(admin, { key: `pain:${r.code}`, scene: c.scene })).raw, `${r.name} ${c.scene}`).toBe(c.count);
    }
    // 结论里点名的场景自己要够 15 段
    const said = market.findings.find((f) => f.id === "pain")?.proof ?? "";
    for (const c of market.scenes.filter((x) => x.verdict === "small")) expect(said).not.toContain(c.name);
    const dark = await vocSegments(admin, vocSegmentQuery.parse({ ...q, key: "pain:dark" }));
    for (const s of dark.items) expect(s.buyerQuote?.text).toMatch(/暗|dark|gelap|มืด/);
    const { reasons, total } = ((await vocPage(admin, "after", q)) as VocAfterPage).returns;
    expect(reasons.known).toBeGreaterThan(0);
    expect(reasons.known).toBeLessThanOrEqual(total);
    expect(reasons.rows.reduce((n, r) => n + r.count, 0)).toBe(reasons.known);
    for (const r of reasons.rows) expect((await listed(admin, { key: `reason:${r.code}` })).counted, r.name).toBe(r.count);
    for (const key of ["pain:nope", "reason:nope"]) await expect(vocSegments(admin, vocSegmentQuery.parse({ ...q, key }))).rejects.toMatchObject({ status: 422 });
  });

  it("多选产品：只算所选产品，段数不超过两个产品各自相加；旧的单个参数和只选一个结果相同", async () => {
    const [a, b] = ["Tiny 2", "Meet 2"].map((n) => products.find((p) => p.name === n)!.id);
    const [one, old, other, both] = (await Promise.all([{ productIds: [a] }, { productId: a }, { productIds: [b] }, { productIds: [a, b] }].map((f) => vocPage(admin, "product", { ...q, ...f })))) as VocProductPage[];
    expect(old.segments).toBe(one.segments);
    expect(both.segments).toBeGreaterThan(Math.max(one.segments, other.segments));
    expect(both.segments).toBeLessThanOrEqual(one.segments + other.segments);
    expect(new Set(both.features.map((f) => f.productId))).toEqual(new Set([a, b].filter((id) => both.features.some((f) => f.productId === id))));
  });

  it("问题是怎么来的：每天的段数加起来等于对得上发货时间的，批次的问题率按那周发货单数算", async () => {
    const p = (await vocPage(admin, "product", q)) as VocProductPage;
    const fix = p.work.find((w) => w.type === "fix")!;
    const d = await vocDiagnosis(admin, { ...q, key: fix.key });
    expect(d.days.reduce((n, x) => n + x.now, 0)).toBe(d.known);
    expect(d.known).toBeLessThanOrEqual(d.count);
    expect(d.conditions.known).toBeLessThanOrEqual(d.conditions.detailed);
    expect(d.conditions.detailed).toBeLessThanOrEqual(d.count);
    for (const c of d.conditions.rows) expect(c.share, c.name).toBeCloseTo(c.now / d.conditions.known);
    for (const c of d.cohorts) if (c.rate !== null) expect(c.rate).toBeCloseTo((c.count / c.shipped) * 1000, 0);
  });

  it("本周页的三张卡就是三页各自的第一条结论", async () => {
    const w = await vocWeekPages(admin, {});
    expect(w.cards.map((c) => c.page)).toEqual([...VOC_PAGES]);
    for (const c of w.cards) {
      const p = await vocPage(admin, c.page, { weeks: 4, from: c.from, to: c.to });
      expect(c.finding, c.page).toEqual(p.findings[0] ?? null);
    }
  });

  it("整页分享：结论和表与页面相同，说法只带确认过的，不带任何编号", async () => {
    for (const page of VOC_PAGES) {
      const view = await pageShareView(scopeFor(lead, undefined), { kind: "page", title: "整页", recipients: ["product"], page, weeks: 4 });
      expect(view.page!.findings.map((f) => f.title)).toEqual((await vocPage(lead, page, q)).findings.map((f) => f.title));
      expect(view.page!.sections.length, page).toBeGreaterThan(0);
      for (const s of view.page!.sections) for (const r of s.rows) expect(r.length, s.title).toBe(s.columns.length);
      expect(JSON.stringify(view), page).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/);
    }
  });
});

const facts: SayFacts = { scene: "直播", asks: ["能不能接手机直播"], concerns: ["兼容"], products: [{ name: "Tiny 2", params: ["分辨率：4K 30fps"] }], avoid: ["全网最低"] };

describe("说法的起草校验", () => {
  it("写了资料里没有的数字、不能说的话、超长或缺一段都不通过；按规则起草的一份能通过", () => {
    const good = { title: "直播用 Tiny 2，4K 画质", image: "桌面直播画面", video: "从开箱拍到开播" };
    expect(checkSay(good, facts).ok).toBe(true);
    expect(checkSay({ ...good, title: "直播 8K 画质" }, facts)).toMatchObject({ ok: false, errors: ["数字「8」不在给的资料里"] });
    expect(checkSay({ ...good, image: "全网最低价" }, facts).ok).toBe(false);
    expect(checkSay({ ...good, video: "" }, facts).ok).toBe(false);
    expect(checkSay({ ...good, title: "长".repeat(61) }, facts).ok).toBe(false);
    expect(checkSay(sayByRule(facts), facts).ok).toBe(true);
    expect(checkSay(sayByRule({ scene: "直播", asks: [], concerns: [], products: [], avoid: [] }), facts).ok).toBe(true);
  });
});

describe.skipIf(!process.env.DATABASE_URL)("场景说法的起草、改、确认（需要数据库）", async () => {
  const { db, pool, schema } = await import("@/server/db/client");
  const { seedVocAi } = await import("./ai-test-seed");
  const { confirmSay, draftSay, editSay } = await import("./says");
  let s: Awaited<ReturnType<typeof seedVocAi>>;
  beforeAll(async () => {
    s = await seedVocAi("说法测试商户");
  });
  afterAll(async () => {
    await s?.cleanup();
    await pool().end();
  });

  it("起草后没确认；确认记下谁和时间；改过、重新起草都要重新确认；确认的不是最新一版 409", async () => {
    await expect(confirmSay(s.admin, "live", new Date().toISOString())).rejects.toMatchObject({ status: 404 });
    const draft = await draftSay(s.admin, "live");
    expect(draft).toMatchObject({ confirmed: null });
    const ok = await confirmSay(s.admin, "live", draft.updatedAt);
    expect(ok.confirmed?.by).toBe("说法测试商户");
    const edited = await editSay(s.admin, "live", { title: "改过的标题", image: "图", video: "视频" });
    expect(edited).toMatchObject({ title: "改过的标题", source: "edited", confirmed: null });
    await expect(confirmSay(s.admin, "live", draft.updatedAt)).rejects.toMatchObject({ status: 409 });
    await confirmSay(s.admin, "live", edited.updatedAt);
    expect((await draftSay(s.admin, "live")).confirmed).toBeNull();
  });

  it("每天起草 VOC_SAY_PER_DAY 次后 429，自己写不受限", async () => {
    const U = schema.vocAiUsage;
    await db().update(U).set({ calls: VOC_SAY_PER_DAY }).where(and(eq(U.merchantId, s.admin.merchant.id), eq(U.kind, "say")));
    await expect(draftSay(s.admin, "meeting")).rejects.toMatchObject({ status: 429 });
    // 只剩一次时两个人同时点：一个起草成功，一个 429，总数停在上限
    await db().update(U).set({ calls: VOC_SAY_PER_DAY - 1 }).where(and(eq(U.merchantId, s.admin.merchant.id), eq(U.kind, "say")));
    const both = await Promise.allSettled([draftSay(s.admin, "meeting"), draftSay(s.admin, "class")]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const [used] = await db().select().from(U).where(and(eq(U.merchantId, s.admin.merchant.id), eq(U.kind, "say")));
    expect(used.calls).toBe(VOC_SAY_PER_DAY);
    expect((await editSay(s.admin, "meeting", { title: "会议", image: "图", video: "视频" })).source).toBe("edited");
  });
});
