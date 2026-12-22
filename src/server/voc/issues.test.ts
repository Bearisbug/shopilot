// 买家之声问题表与下钻对账（voc2 §7.1、§7.3，API-VOC-026–028，INV-VOC-DRILL）：在演示数据上跑。
// 六种拆法都出行；类别拆法各行段数之和等于全部；每一行用它的键去查原话列表，「计入」的段数等于行上的段数；重复问、已改走标签的段带 flag；
// 演示数据的确认突增、持续偏高、整列偏高与事项对得上；组长传范围外的店 422。
// 需要数据库且已灌演示数据（pnpm scenario voc-demo，见 scripts/voc-demo.ts），否则跳过；只读，不改数据。
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { vocSegmentQuery } from "@/contracts/voc";
import { VOC_ISSUE_DIMS, type VocIssueRow } from "@/contracts/voc-v2";
import { can, permissionsFor, type Role } from "@/lib/permissions";

async function demoReady(): Promise<boolean> {
  if (!process.env.DATABASE_URL) return false;
  const { db, schema } = await import("@/server/db/client");
  const [m] = await db().select({ id: schema.merchant.id }).from(schema.merchant).where(eq(schema.merchant.name, "Demo Store")).limit(1);
  if (!m) return false;
  const [p] = await db().select({ id: schema.product.id }).from(schema.product).where(and(eq(schema.product.merchantId, m.id), eq(schema.product.name, "Tiny 2"))).limit(1);
  return Boolean(p);
}

describe.skipIf(!(await demoReady()))("买家之声问题表与下钻对账（演示数据）", async () => {
  const { db, pool, schema } = await import("@/server/db/client");
  const { vocIssues, vocIssueDetail, vocImpact } = await import("./issues");
  const { keyFilters, vocOverview, vocSegments } = await import("./service");
  const { impactLiteByKey } = await import("./impact");
  const { vocQuery } = await import("@/contracts/voc");
  const { completeWeeks } = await import("./calc");
  const { weekRange } = await import("./issues");
  const { Problem } = await import("@/server/http/problem");
  type MemberContext = import("@/server/auth/context").MemberContext;
  type Merchant = typeof schema.merchant.$inferSelect;

  let admin: MemberContext;
  let lead: MemberContext;
  let sgShop = "";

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

  async function problemOf(p: Promise<unknown>) {
    try {
      await p;
    } catch (e) {
      if (e instanceof Problem) return e;
      throw e;
    }
    throw new Error("没有抛出 Problem");
  }
  const flatten = (rows: VocIssueRow[]): VocIssueRow[] => rows.flatMap((r) => [r, ...(r.children ?? [])]);

  beforeAll(async () => {
    const [m] = await db().select().from(schema.merchant).where(eq(schema.merchant.name, "Demo Store")).limit(1);
    admin = await ctxOf(m, "owner@demo.test");
    lead = await ctxOf(m, "voc-lead@demo.test");
    const [sg] = await db().select({ id: schema.shop.id }).from(schema.shop).where(and(eq(schema.shop.merchantId, m.id), eq(schema.shop.market, "SG"))).limit(1);
    sgShop = sg.id;
  });
  afterAll(async () => {
    await pool().end();
  });

  it("六种拆法各出一组行；类别拆法各行段数之和等于全部", async () => {
    for (const dim of VOC_ISSUE_DIMS) {
      const r = await vocIssues(admin, { weeks: 4, dim });
      expect(r.rows.length, dim).toBeGreaterThan(0);
      expect(r.dim).toBe(dim);
    }
    const cat = await vocIssues(admin, { weeks: 4, dim: "category" });
    expect(cat.rows.reduce((s, x) => s + x.measure.count, 0)).toBe(cat.totals.segments.count);
  });

  it("对账（INV-VOC-DRILL）：每一行用它的键（?key=）查原话列表，计入的段数 = 行上的段数；列表 = 计入 + 重复问 + 改走的", async () => {
    let duplicates = 0;
    let moved = 0;
    for (const weeks of [1, 4]) {
      for (const dim of VOC_ISSUE_DIMS) {
        const r = await vocIssues(admin, { weeks, dim });
        for (const row of flatten(r.rows)) {
          const list = await vocSegments(admin, vocSegmentQuery.parse({ weeks, key: row.key }));
          expect(list.counted, `${weeks} 周 ${row.key} ${row.name}`).toBe(row.measure.count);
          expect(list.total).toBe(list.counted! + list.duplicates! + list.moved!);
          duplicates += list.duplicates!;
          moved += list.moved!;
          for (const it of list.items.slice(list.counted)) expect(it.flag).toBeDefined();
          for (const it of list.items.slice(0, list.counted)) expect(it.flag).toBeUndefined();
        }
      }
    }
    // 演示数据有 6 组同一订单重复问、4 条纠错
    expect(duplicates).toBeGreaterThan(0);
    expect(moved).toBeGreaterThan(0);
  }, 120_000);

  it("演示数据：Tiny 2 的连接故障确认突增约 3.5 倍、16 段、涉及 14 单 5 单售后、有待认领事项；Meet SE 的画质持续偏高；优惠与活动整列偏高", async () => {
    const cells = await vocIssues(admin, { weeks: 1, dim: "cell" });
    const tiny = cells.rows.find((x) => x.name === "Tiny 2 的连接故障")!;
    expect(tiny).toMatchObject({ state: "confirm", measure: { count: 16, reliability: "ok" }, impact: { orders: 14, afterSales: 5 } });
    expect(tiny.measure.ratio).toBeGreaterThanOrEqual(2);
    expect(cells.rows.find((x) => x.name === "Meet SE 的画质问题")?.state).toBe("high");
    const cats = await vocIssues(admin, { weeks: 1, dim: "category" });
    expect(cats.rows.find((x) => x.name === "优惠与活动")).toMatchObject({ state: "confirm", spread: { column: true } });
    // 连接故障整类没判突增，类别行带出下面在突增的 Tiny 2 那一格；物流查询带出泰国站那一格（观察中）
    const conn = cats.rows.find((x) => x.name === "连接故障")!;
    expect(conn.state).toBeNull();
    expect(conn.inner).toEqual([{ key: tiny.key, name: "Tiny 2 的连接故障", state: "confirm" }]);
    expect(cats.rows.find((x) => x.name === "物流查询")?.inner).toEqual([expect.objectContaining({ name: "泰国站的物流查询", state: "observe" })]);
    // 开票只在新加坡、马来西亚店：组长（只负责泰国两家店）看不到这一行的突增，也看不到这件事项
    expect(cats.rows.find((x) => x.name === "开票")).toMatchObject({ state: "confirm", item: { status: "new" } });
    const leadCats = await vocIssues(lead, { weeks: 1, dim: "category" });
    expect(leadCats.rows.find((x) => x.name === "开票")?.state ?? null).toBeNull();
    const detail = await vocIssueDetail(admin, { weeks: 1, key: tiny.key });
    expect(detail.row.key).toBe(tiny.key);
    expect(detail.quotes.length).toBeGreaterThan(0);
    expect(detail.peers?.up).toBe(false);
    const impact = await vocImpact(admin, { weeks: 1, key: tiny.key });
    expect(impact).toMatchObject({ segments: 16, withOrder: 14, orders: 14, afterSales: 5 });
    expect(impact.amount.cny).toBeGreaterThan(0);
    // 卡片、表格上的「比平时多几单」和详情的影响明细同一个数
    expect(tiny.impact?.excessAfterSales).toBe(impact.excess?.afterSales);
    expect(impact.excess?.afterSales).toBeGreaterThan(0);
    if (tiny.item) expect(tiny.item.status).not.toBe("dismissed");
  });

  it("概览也认店铺、类别、团队筛选：各自只算那一部分；周简报用的 impactLiteByKey 和问题表同一行的影响相同", async () => {
    const all = await vocOverview(admin, vocQuery.parse({ weeks: 4 }));
    const shop = await vocOverview(admin, vocQuery.parse({ weeks: 4, shopId: sgShop }));
    const product = await vocOverview(admin, vocQuery.parse({ weeks: 4, team: "product" }));
    const firstCat = all.categories[0];
    const oneCat = await vocOverview(admin, vocQuery.parse({ weeks: 4, categoryId: firstCat.categoryId }));
    for (const part of [shop, product, oneCat]) expect(part.totals.segments).toBeLessThan(all.totals.segments);
    expect(oneCat.totals.segments).toBe(firstCat.total);
    expect(product.categories.every((c) => c.total === 0 || all.filters.categories.find((x) => x.id === c.categoryId)?.team === "product")).toBe(true);

    const m = admin.merchant;
    const monday = completeWeeks(m.timezone, 1)[0].start;
    const rows = (await vocIssues(admin, { weeks: 1, dim: "cell" })).rows.slice(0, 3);
    const byKey = await impactLiteByKey({ merchantId: m.id, tz: m.timezone, shopIds: null }, weekRange(m.timezone, monday), [...rows.map((r) => r.key), "cat:missing"]);
    for (const r of rows) expect(byKey.get(r.key)).toEqual(r.impact);
    expect(byKey.get("cat:missing")).toBeNull();
  });

  it("组长只算负责的两家店；传范围外的店铺 422；不存在的键 404", async () => {
    const all = await vocIssues(admin, { weeks: 4, dim: "shop" });
    const mine = await vocIssues(lead, { weeks: 4, dim: "shop" });
    expect(mine.rows.length).toBe(2);
    expect(mine.totals.segments.count).toBeLessThan(all.totals.segments.count);
    expect(await problemOf(vocIssues(lead, { weeks: 4, shopId: sgShop }))).toMatchObject({ status: 422 });
    expect(await problemOf(vocSegments(lead, vocSegmentQuery.parse({ shopId: sgShop })))).toMatchObject({ status: 422 });
    expect(await problemOf(vocIssueDetail(admin, { weeks: 4, key: "cat:00000000-0000-0000-0000-000000000000" }))).toMatchObject({ status: 404 });
    // 行键查原话：组长用范围外店铺的行键同样 422；格式不对的键 422
    expect(await problemOf(vocSegments(lead, vocSegmentQuery.parse({ key: `shop:${sgShop}` })))).toMatchObject({ status: 422 });
    expect(await problemOf(vocSegments(admin, vocSegmentQuery.parse({ key: "cat:x" })))).toMatchObject({ status: 422 });
  });

  it("行键换成原话列表的筛选：每种键各一例，格式不对为 null", () => {
    const u = "11111111-1111-4111-8111-111111111111";
    const v = "22222222-2222-4222-8222-222222222222";
    expect(keyFilters(`cat:${u}`)).toEqual({ categoryId: u });
    expect(keyFilters(`sub:${u}`)).toEqual({ subcategoryId: u });
    expect(keyFilters(`sub:${u}:none`)).toEqual({ categoryId: u, subcategoryId: "none" });
    expect(keyFilters(`cell:${u}:none`)).toEqual({ categoryId: u, productId: "none" });
    expect(keyFilters(`mcell:${u}:TH`)).toEqual({ categoryId: u, market: "TH" });
    expect(keyFilters(`product:${v}`)).toEqual({ productId: v });
    expect(keyFilters("appeal:refund")).toEqual({ appeal: "refund" });
    expect(keyFilters(`shop:${v}`)).toEqual({ shopId: v });
    expect(keyFilters(`feature:${u}:${v}`)).toEqual({ featureId: u, productId: v });
    expect(keyFilters("concern:compat")).toEqual({ concern: "compat" });
    for (const bad of ["cat:x", `cell:${u}`, "appeal:zzz", "market:th", `cat:${u}:${v}`, "concern:nope", "scene:nope", "all"]) expect(keyFilters(bad), bad).toBeNull();
  });
});
