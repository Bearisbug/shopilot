// 提取里新加的几项（二级、诉求、功能、需求、竞品、问答参考、产品档案、纠错示例）、买家之声的这几块统计、一格的二级拆分、跟踪专题与月报、二级纠错、历史重提取。
// 解析与纯计算不需要数据库；其余需要 DATABASE_URL，且 AI_MODE=stub（替身按关键词抽，规则见 client.ts stubIssue）。
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ISSUE_EXTRACT_VERSION, type IssueCategory } from "@/contracts/issues";
import { VOC_NO_PRODUCT } from "@/contracts/voc";
import type { MemberContext } from "@/server/auth/context";
import { can, permissionsFor } from "@/lib/permissions";
import { effectiveLabels, normalizeCorrection } from "@/server/voc/calc";
import { parseExtraction, prompt, type PromptContext } from "./extract";
import { appealRows, competitorRows, featureRows, needRows, subBreakdown, type Catalog, type FacetSeg } from "./facets-calc";

const CATS: IssueCategory[] = [
  { id: "c-tech", name: "产品使用与故障", builtin: false },
  { id: "c-ret", name: "退换货与退款", builtin: false },
  { id: "c-other", name: "其他", builtin: true },
];
const CTX: PromptContext = {
  categories: CATS,
  subcategories: [
    { id: "s-conn", categoryId: "c-tech", name: "连接与识别" },
    { id: "s-img", categoryId: "c-tech", name: "画质与对焦" },
    { id: "s-refund", categoryId: "c-ret", name: "退款进度" },
  ],
  features: [
    { id: "f-track", category: "网络摄像头", name: "自动追踪" },
    { id: "f-img", category: "网络摄像头", name: "画质" },
  ],
  needs: [{ id: "n-1", name: "竖屏直播" }],
  competitors: [{ id: "k-1", name: "Lumio Pro", aliases: [] }],
  examples: [{ summary: "买家问摄像头连不上电脑", from: "其他", to: "产品使用与故障", subcategory: "连接与识别", notBuyer: false, correctedAt: "2026-12-01T00:00:00.000Z" }],
  qa: ["问：支持竖屏吗 答：目前不支持竖屏输出"],
  profiles: ["Tiny 2。参数：防水 不防水。不能说的话：「支持 4K 60 帧」应说「最高 4K 30 帧」"],
};

describe("提取输出解析", () => {
  it("二级只认所选一级下的；诉求不在清单里记 other", () => {
    const a = parseExtraction(JSON.stringify({ summary: "连不上", category: "产品使用与故障", subcategory: "连接与识别", appeal: "howto" }), CTX);
    expect(a).toMatchObject({ categoryId: "c-tech", subcategoryId: "s-conn", appeal: "howto" });
    const b = parseExtraction(JSON.stringify({ summary: "x", category: "产品使用与故障", subcategory: "退款进度", appeal: "要发票" }), CTX);
    expect(b).toMatchObject({ subcategoryId: null, appeal: "other", features: [], needs: [], competitors: [] });
  });
  it("功能按清单认（忽略大小写、空白），认不出记清单外，同一功能只记一次", () => {
    const r = parseExtraction(
      JSON.stringify({
        summary: "x",
        category: "其他",
        features: [{ name: "自动 追踪", attitude: "praise" }, { name: "自动追踪", attitude: "complain" }, { name: "续航", attitude: "bogus" }, { name: "" }],
      }),
      CTX,
    );
    expect(r.features).toEqual([
      { id: "f-track", name: "自动追踪", attitude: "praise" },
      { id: null, name: "续航", attitude: "ask" },
    ]);
  });
  it("需求没有依据时不算做不到；各项超过上限截掉", () => {
    const r = parseExtraction(
      JSON.stringify({
        summary: "x",
        category: "其他",
        needs: [
          { name: "竖屏直播", verdict: "cannot", basis: "none", quote: "Can it do vertical?", quote_zh: "能竖屏吗？" },
          { name: "防水", verdict: "cannot", basis: "agent" },
          { name: "Linux", verdict: "unknown" },
          { name: "一拖三", verdict: "cannot", basis: "qa" },
        ],
        competitors: [{ name: "Lumio Pro", aspects: ["画质", "价格", "兼容 Mac", "续航"], lean: "them" }],
      }),
      CTX,
    );
    expect(r.needs.map((n) => [n.name, n.verdict])).toEqual([
      ["竖屏直播", "unknown"],
      ["防水", "cannot"],
      ["Linux", "unknown"],
    ]);
    expect(r.needs[0]).toMatchObject({ quote: "Can it do vertical?", quoteZh: "能竖屏吗？" });
    expect(r.competitors[0]).toMatchObject({ name: "Lumio Pro", aspects: ["画质", "价格", "兼容 Mac"], lean: "them" });
  });
  it("产品档案写明做不到时可标做不到，basis 不认识时按没有依据", () => {
    const r = parseExtraction(
      JSON.stringify({
        summary: "x",
        category: "其他",
        needs: [
          { name: "4K 60 帧", verdict: "cannot", basis: "profile" },
          { name: "防水", verdict: "cannot", basis: "guess" },
        ],
      }),
      CTX,
    );
    expect(r.needs.map((n) => [n.name, n.verdict])).toEqual([
      ["4K 60 帧", "cannot"],
      ["防水", "unknown"],
    ]);
  });
  it("提示词带上产品档案，并写明档案没写到的不算做不到", () => {
    const p = prompt(CTX);
    expect(p).toContain("产品档案：\n1. Tiny 2。参数：防水 不防水。不能说的话：「支持 4K 60 帧」应说「最高 4K 30 帧」");
    expect(p).toContain("basis 填 profile");
    expect(p).toContain("档案里没写到的不算做不到");
    expect(prompt({ ...CTX, qa: [], profiles: [] })).not.toContain("产品档案：");
  });
  it("提示词带上二级、功能清单、已有需求与竞品、问答参考和人工纠错示例", () => {
    const p = prompt(CTX);
    expect(p).toContain("二级：产品使用与故障：连接与识别、画质与对焦");
    expect(p).toContain("功能清单：网络摄像头：自动追踪、画质");
    expect(p).toContain("已有需求：竖屏直播");
    expect(p).toContain("已有竞品：Lumio Pro");
    expect(p).toContain("1. 问：支持竖屏吗 答：目前不支持竖屏输出");
    expect(p).toContain("「买家问摄像头连不上电脑」：AI 归了「其他」，应归「产品使用与故障 / 连接与识别」");
  });
});

describe("二级纠错的标签合并", () => {
  const auto = { categoryId: "c-tech", productId: null, subcategoryId: "s-conn" };
  it("只改二级记二级；改回原样等于撤销", () => {
    expect(normalizeCorrection(auto, { categoryId: "c-tech", subcategoryId: "s-img", notBuyer: false })).toMatchObject({ categoryId: null, subcategoryId: "s-img" });
    expect(normalizeCorrection(auto, { categoryId: "c-tech", subcategoryId: "s-conn", notBuyer: false })).toBeNull();
  });
  it("改了一级没选二级时算未细分，不沿用原一级下的二级", () => {
    expect(effectiveLabels(auto, { categoryId: "c-ret", productSet: false, productId: null, notBuyer: false })).toMatchObject({ categoryId: "c-ret", subcategoryId: null });
    expect(effectiveLabels(auto, null)).toMatchObject({ subcategoryId: "s-conn" });
    expect(effectiveLabels(auto, { categoryId: null, subcategoryId: "s-img", productSet: false, productId: null, notBuyer: false })).toMatchObject({ subcategoryId: "s-img" });
  });
});

describe("这几块的计数", () => {
  const cat: Catalog = {
    features: [{ id: "f-track", category: "网络摄像头", name: "自动追踪（新名）" }],
    subcategories: [
      { id: "s-conn", categoryId: "c-tech", name: "连接与识别" },
      { id: "s-img", categoryId: "c-tech", name: "画质与对焦" },
    ],
    needs: new Map([["n-1", "竖屏直播"]]),
    competitors: new Map([["k-1", "Lumio Pro"]]),
    productCategory: new Map([["p1", "网络摄像头"]]),
  };
  const seg = (o: Partial<FacetSeg>): FacetSeg => ({ id: randomUUID(), day: "2026-12-10", productId: "p1", categoryId: "c-tech", subcategoryId: null, platform: "shopee", market: "MY", appeal: null, facets: { features: [], needs: [], competitors: [] }, ...o });
  const feat = (attitude: "ask" | "praise" | "complain", id: string | null = "f-track", name = "自动追踪") => seg({ facets: { features: [{ id, name, attitude }], needs: [], competitors: [] } });

  it("功能口碑：按清单 id 显示新名字，抱怨对前一段涨一半以上且够数标在涨，清单外按名字合并，没认出产品的段不算", () => {
    const cur = [feat("complain"), feat("complain"), feat("complain"), feat("praise"), feat("ask", null, "续航"), seg({ productId: null, facets: { features: [{ id: "f-track", name: "x", attitude: "ask" }], needs: [], competitors: [] } })];
    const prev = [feat("complain")];
    const r = featureRows(cur, prev, cat, 1);
    expect(r.mentions).toBe(5);
    expect(r.products[0].rows[0]).toMatchObject({ name: "自动追踪（新名）", listed: true, complain: 3, praise: 1, complainPrev: 1, complainRising: true, small: true });
    expect(r.products[0].rows[1]).toMatchObject({ featureId: null, name: "续航", listed: false, ask: 1 });
  });
  it("需求：本期有一段有依据说做不到就标做不到；原话取最近一段；涨 40% 以上且够数标在涨", () => {
    const need = (verdict: "cannot" | "unknown", day: string, quote: string | null) => seg({ day, facets: { features: [], needs: [{ id: "n-1", verdict, quote, quoteZh: null }], competitors: [] } });
    const rows = needRows([need("unknown", "2026-12-08", "a"), need("cannot", "2026-12-09", null), need("unknown", "2026-12-10", "c")], [need("unknown", "2026-12-01", "z")], cat, 1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: "竖屏直播", verdict: "cannot", now: 3, prev: 1, rising: true, small: true, productIds: ["p1"] });
    expect(rows[0].quote).toMatchObject({ text: "c", day: "2026-12-10" });
  });
  it("竞品：倾向按本期段数算占比，比的方面按次数取前 3，类目取提到它的段最多的产品类目", () => {
    const k = (lean: "us" | "them" | "none", aspects: string[]) => seg({ facets: { features: [], needs: [], competitors: [{ id: "k-1", aspects, lean, quote: null, quoteZh: null }] } });
    const rows = competitorRows([k("us", ["画质"]), k("them", ["价格", "画质"]), k("none", ["价格"]), k("us", ["画质", "续航"])], [k("us", [])], cat);
    expect(rows[0]).toMatchObject({ name: "Lumio Pro", category: "网络摄像头", now: 4, prev: 1, us: 0.5, them: 0.25, none: 0.25, aspects: ["画质", "价格", "续航"] });
  });
  it("诉求与二级：本期平均每周对前 4 周平均每周，设了的二级逐项列，归不进的合成未细分", () => {
    const cur = [seg({ appeal: "refund" }), seg({ appeal: "refund" }), seg({ appeal: "howto", subcategoryId: "s-conn" }), seg({ subcategoryId: "s-conn" })];
    const base = [seg({ appeal: "refund", subcategoryId: "s-img" }), seg({ appeal: "progress", subcategoryId: "gone" })];
    expect(appealRows(cur, base, 2, 4).find((a) => a.code === "refund")).toMatchObject({ now: 2, avg: 1, base: 0.25 });
    const b = subBreakdown("c-tech", cur, base, cat.subcategories, 2, 4);
    expect(b.now).toBe(4);
    expect(b.rows.map((r) => [r.name, r.now, r.base])).toEqual([
      ["连接与识别", 2, 0],
      ["画质与对焦", 0, 0.25],
      ["未细分", 2, 0.25],
    ]);
  });

  it("突增专题「集中在哪」：只列设了的二级里本周有段的前 3 个，对前几周平均每周；都没归进二级时不写", async () => {
    const { concentrationOf } = await import("@/server/voc/reports");
    const cur = [seg({ subcategoryId: "s-conn" }), seg({ subcategoryId: "s-conn" }), seg({ subcategoryId: "s-img" }), seg({})];
    const base = [seg({ subcategoryId: "s-conn" }), seg({ subcategoryId: "s-conn" }), seg({ subcategoryId: "s-img" }), seg({ subcategoryId: "s-img" })];
    expect(concentrationOf("c-tech", cur, base, 4, cat.subcategories)).toEqual([
      { name: "连接与识别", count: 2, usual: 0.5 },
      { name: "画质与对焦", count: 1, usual: 0.5 },
    ]);
    expect(concentrationOf("c-tech", [seg({}), seg({ subcategoryId: "gone" })], base, 4, cat.subcategories)).toBeUndefined();
    expect(concentrationOf("c-tech", cur, [], 0, cat.subcategories)?.[0]).toEqual({ name: "连接与识别", count: 2, usual: null });
  });
});

describe.skipIf(!process.env.DATABASE_URL)("提取写库、统计接口、二级纠错、历史重提取", async () => {
  const { db, pool, schema } = await import("@/server/db/client");
  const { encrypt } = await import("@/server/core/crypto");
  const { provisionMerchant } = await import("@/server/merchants/provision");
  const { buildExtraction, extractIssue } = await import("./extract");
  const { createSubcategory, deleteSubcategory, featuresOf } = await import("./catalog");
  const { vocCellSubcategories, vocFacets, vocMonthlyFacets, vocShareFacets, vocTopicFacets } = await import("./facets");
  const { listVocMonthly, monthlyMerchant, monthlyView, vocMonthlyReport } = await import("@/server/voc/monthly");
  const { createVocShare, publicVocShare } = await import("@/server/voc/shares");
  const { createReextractRun, reextractBatch, resumeReextractRun, stopReextractRun, countPending } = await import("./reextract");
  const { loadSegments, saveVocCorrection, vocSegment } = await import("@/server/voc/service");
  const { listIssueCategories } = await import("./categories");
  const { dayIn, daySpan, plusDays, resolveRange } = await import("@/server/voc/date-period");

  const userId = `test-${randomUUID()}`;
  let merchantId = "";
  let ctx: MemberContext;
  const seg: Record<string, string> = {};
  const now = new Date();
  const ago = (h: number) => new Date(now.getTime() - h * 3_600_000);
  let refundSub = "";
  let productId = "";

  beforeAll(async () => {
    await db().insert(schema.user).values({ id: userId, name: "抽取", email: `${userId}@test.invalid` });
    const { merchant, membership } = await db().transaction((tx) => provisionMerchant(tx, { name: "Facets", timezone: "Asia/Kuala_Lumpur", ownerUserId: userId }));
    merchantId = merchant.id;
    ctx = {
      requestId: "req_test",
      ip: "127.0.0.1",
      userAgent: null,
      user: { id: userId, name: "抽取", email: `${userId}@test.invalid`, twoFactorEnabled: false },
      session: { id: "s", createdAt: new Date() },
      merchant,
      membership: { id: membership.id, role: "admin", status: "active" },
      isOwner: true,
      shopIds: null,
      twoFactorRequired: false,
      actor: { kind: "member", merchantId, membershipId: membership.id, userId, name: "抽取", requestId: "req_test" },
      can: (p) => can("admin", true, p),
      permissions: permissionsFor("admin", true),
    };
    const [app] = await db()
      .insert(schema.platformApp)
      .values({ merchantId, platform: "shopee", appKey: `app-${randomUUID()}`, secretEnc: encrypt("secret"), apiHost: "http://shopee.test", region: "sg", status: "verified" })
      .returning();
    const [shop] = await db()
      .insert(schema.shop)
      .values({ merchantId, platformAppId: app.id, platform: "shopee", externalShopId: "9301", name: "Facet Shop", market: "MY", capabilities: { chat: true, orders: true, piiMasked: false, productScope: true, cards: [], coupons: false, endSession: false, maxTextLength: 500 } })
      .returning();
    const [product] = await db().insert(schema.product).values({ merchantId, code: "CAM-1", name: "网络摄像头 C2", category: "网络摄像头" }).returning();
    productId = product.id;
    await db().insert(schema.productListing).values({ merchantId, shopId: shop.id, externalProductId: "L-C2", sku: "CAM-1", productId });
    const retId = (await listIssueCategories(ctx)).items.find((c) => c.name === "退换货与退款")!.id;
    refundSub = (await createSubcategory(ctx, retId, "退款")).id;
    await db()
      .insert(schema.knowledgeQa)
      .values({ merchantId, questions: ["支持竖屏直播吗"], answer: "目前不支持竖屏直播输出", stage: "any", status: "published", source: "manual" });

    type Spec = { key: string; hours: number; buyer: string[]; agent?: string };
    const specs: Spec[] = [
      { key: "praise", hours: 30, buyer: ["这个自动追踪很好用", "能不能竖屏直播？"], agent: "目前不支持竖屏" },
      { key: "ask", hours: 28, buyer: ["能不能竖屏直播？"] },
      { key: "rival", hours: 26, buyer: ["你们的画质比 Lumio Pro 好吗"] },
      { key: "rival2", hours: 24, buyer: ["Is the price cheaper than LUMIO PRO?"] },
      { key: "refund", hours: 22, buyer: ["我要退款"] },
    ];
    for (const s of specs) {
      const start = ago(s.hours);
      const [conv] = await db()
        .insert(schema.conversation)
        .values({ merchantId, shopId: shop.id, platform: "shopee", externalConversationId: `c-${randomUUID()}`, buyerExternalId: `b-${s.key}`, buyerName: `buyer.${s.key}`, buyerKind: "buyer", handlingState: "human" })
        .returning();
      const [row] = await db().insert(schema.segment).values({ merchantId, conversationId: conv.id, stage: "presale", startedAt: start, firstBuyerAt: start }).returning();
      seg[s.key] = row.id;
      const base = { merchantId, conversationId: conv.id, segmentId: row.id };
      await db()
        .insert(schema.message)
        .values([
          { ...base, externalMessageId: `m-${randomUUID()}`, direction: "in" as const, senderRole: "buyer" as const, type: "product_card" as const, text: null, payload: { productId: "L-C2" }, sentAt: start },
          ...s.buyer.map((text, i) => ({ ...base, externalMessageId: `m-${randomUUID()}`, direction: "in" as const, senderRole: "buyer" as const, type: "text" as const, text, sentAt: new Date(start.getTime() + (i + 1) * 60_000) })),
          ...(s.agent ? [{ ...base, externalMessageId: `m-${randomUUID()}`, direction: "out" as const, senderRole: "agent" as const, type: "text" as const, text: s.agent, sentAt: new Date(start.getTime() + 600_000) }] : []),
        ]);
    }
  });

  afterAll(async () => {
    if (merchantId) await db().delete(schema.merchant).where(inArray(schema.merchant.id, [merchantId]));
    await db().delete(schema.user).where(inArray(schema.user.id, [userId]));
    await pool().end();
  });

  const segRow = async (key: string) => (await db().select().from(schema.segment).where(eq(schema.segment.id, seg[key])))[0];

  it("功能清单按产品类目放进预置；提示词带上和买家原话相关的问答", async () => {
    const features = await featuresOf(merchantId);
    expect(features.filter((f) => f.category === "网络摄像头").map((f) => f.name)).toContain("自动追踪");
    const b = await buildExtraction(seg.praise);
    expect(b.kind).toBe("ok");
    if (b.kind === "ok") {
      expect(b.ctx.qa[0]).toContain("目前不支持竖屏直播输出");
      expect(b.ctx.profiles).toEqual([]);
    }
  });

  it("买家在问的产品填了档案时，提示词带上它的参数与不能说的话", async () => {
    await db()
      .update(schema.product)
      .set({ params: [{ k: "竖屏", v: "不支持" }], dontSay: [{ bad: "能竖屏直播", fix: "目前只支持横屏" }] })
      .where(eq(schema.product.id, productId));
    const b = await buildExtraction(seg.ask);
    expect(b.kind === "ok" && b.ctx.profiles).toEqual(["网络摄像头 C2。参数：竖屏 不支持。不能说的话：「能竖屏直播」应说「目前只支持横屏」"]);
    if (b.kind === "ok") expect(b.messages[0].content).toContain("产品档案：\n1. 网络摄像头 C2");
    await db().update(schema.product).set({ params: [], dontSay: [] }).where(eq(schema.product.id, productId));
  });

  it("一次提取写二级、诉求、功能、需求与竞品；同义需求、竞品的不同写法归到同一条", async () => {
    for (const k of Object.keys(seg)) expect(await extractIssue(seg[k], now)).toBe("done");
    const praise = await segRow("praise");
    expect(praise.issueExtractVersion).toBe(ISSUE_EXTRACT_VERSION);
    expect(praise.issueFacets!.features).toMatchObject([{ name: "自动追踪", attitude: "praise" }]);
    expect(praise.issueFacets!.needs).toMatchObject([{ verdict: "cannot" }]);
    const ask = await segRow("ask");
    expect(ask.issueFacets!.needs[0]).toMatchObject({ id: praise.issueFacets!.needs[0].id, verdict: "unknown" });
    const [r1, r2] = await Promise.all([segRow("rival"), segRow("rival2")]);
    expect(r2.issueFacets!.competitors[0].id).toBe(r1.issueFacets!.competitors[0].id);
    expect(r2.issueFacets!.competitors[0]).toMatchObject({ aspects: ["价格"], quoteZh: "[译文] Is the price cheaper than LUMIO PRO?" });
    const [k] = await db().select().from(schema.vocCompetitor).where(eq(schema.vocCompetitor.id, r1.issueFacets!.competitors[0].id));
    expect(k).toMatchObject({ name: "Lumio Pro", aliases: ["LUMIO PRO"] });
    const refund = await segRow("refund");
    expect(refund).toMatchObject({ issueSubcategoryId: refundSub, issueAppeal: "refund" });
  });

  it("统计接口：功能口碑、需求、竞品、诉求、二级拆分", async () => {
    const today = dayIn("Asia/Kuala_Lumpur", now);
    const f = await vocFacets(ctx, { weeks: 4, from: plusDays(today, -6), to: today });
    expect(f).toMatchObject({ segments: 5, legacy: 0, canManage: true, featureMentions: 2, needSegments: 2, competitorSegments: 2 });
    expect(f.features[0]).toMatchObject({ productId, category: "网络摄像头" });
    expect(f.needs).toHaveLength(1);
    expect(f.needs[0]).toMatchObject({ verdict: "cannot", now: 2, productIds: [productId] });
    expect(f.competitors[0]).toMatchObject({ name: "Lumio Pro", now: 2 });
    expect(f.appeals.find((a) => a.code === "refund")?.now).toBe(1);
    const ret = f.subcategories.find((b) => b.rows.some((r) => r.subcategoryId === refundSub));
    expect(ret?.rows[0]).toMatchObject({ name: "退款", now: 1 });
    const m = await vocMonthlyFacets({ merchantId, tz: "Asia/Kuala_Lumpur", shopIds: null }, today.slice(0, 7));
    expect(m.needs[0]).toMatchObject({ verdict: "cannot", products: ["网络摄像头 C2"] });
  });

  it("一格的二级拆分：按产品与类别取，未识别产品那一格没有段；组号超出时 422", async () => {
    const today = dayIn("Asia/Kuala_Lumpur", now);
    const retId = (await listIssueCategories(ctx)).items.find((c) => c.name === "退换货与退款")!.id;
    const q = { weeks: 4, from: plusDays(today, -6), to: today, categoryId: retId };
    const b = await vocCellSubcategories(ctx, { ...q, productId });
    expect(b).toMatchObject({ categoryId: retId, now: 1 });
    expect(b.rows[0]).toMatchObject({ subcategoryId: refundSub, name: "退款", now: 1, base: 0 });
    expect(await vocCellSubcategories(ctx, { ...q, productId: VOC_NO_PRODUCT })).toMatchObject({ now: 0, rows: [] });
    await expect(vocCellSubcategories(ctx, { ...q, week: 9 })).rejects.toMatchObject({ type: "validation" });
  });

  it("跟踪专题：跟踪期合计的功能口碑、买家想要的与竞品，不带上期", async () => {
    const today = dayIn("Asia/Kuala_Lumpur", now);
    const scope = { merchantId, tz: "Asia/Kuala_Lumpur", shopIds: null };
    const span = { from: plusDays(today, -6), to: today };
    const { segs } = await loadSegments(scope, daySpan(span.from, span.to, scope.tz));
    const t = await vocTopicFacets(scope, span, { productIds: [productId] }, segs);
    expect(t.features).toEqual([{ product: "网络摄像头 C2", rows: expect.arrayContaining([{ name: "自动追踪", ask: 0, praise: 1, complain: 0 }]) }]);
    expect(t.wants).toEqual([{ name: expect.any(String), now: 2, cannot: true }]);
    expect(t.rivals).toEqual([{ name: "Lumio Pro", now: 2, aspects: expect.arrayContaining(["价格"]) }]);
    expect(await vocTopicFacets(scope, span, { productIds: [VOC_NO_PRODUCT] }, segs)).toEqual({ features: [], wants: [], rivals: [] });
  });

  it("月报：每月 1 日出上个月的，只出、只通知一次；内容带场景、功能口碑、买家想要的与竞品，可分享", async () => {
    const scope = { merchantId, tz: "Asia/Kuala_Lumpur", shopIds: null };
    const month = dayIn(scope.tz, now).slice(0, 7);
    const [y, m] = month.split("-").map(Number);
    const nextMonth = new Date(Date.UTC(y, m, 1, 3));
    const v = await monthlyView(scope, month, nextMonth);
    expect(v).toMatchObject({ kind: "monthly", title: "买家之声月报", total: 5 });
    expect(v.features?.[0]).toMatchObject({ product: "网络摄像头 C2", rows: expect.arrayContaining([expect.objectContaining({ name: "自动追踪", praise: 1, complainPrev: 0, rising: false })]) });
    expect(v.wants).toEqual([{ name: expect.any(String), now: 2, prev: 0, cannot: true }]);
    expect(v.rivals?.[0]).toMatchObject({ name: "Lumio Pro", now: 2, prev: 0 });
    expect(v).toHaveProperty("scenes");
    expect(v).toHaveProperty("concerns");
    expect(v.spikes).toBeUndefined();

    // 出上个月的：只出一次，通知管理员
    await expect(vocMonthlyReport(ctx, month)).rejects.toMatchObject({ type: "not-found" });
    const made = await monthlyMerchant({ id: merchantId, timezone: scope.tz }, nextMonth);
    expect(made).toMatchObject({ month, notified: 1 });
    expect(await monthlyMerchant({ id: merchantId, timezone: scope.tz }, nextMonth)).toBeNull();
    const notes = await db().select().from(schema.notification).where(and(eq(schema.notification.merchantId, merchantId), eq(schema.notification.event, "voc_monthly")));
    expect(notes).toMatchObject([{ type: "voc", link: `/voc?tab=topics&month=${month}` }]);
    expect((await listVocMonthly(ctx)).items.map((x) => x.month)).toEqual([month]);

    // 分享：没出的月份 404；出了的定格成快照，公开页按月报显示
    const last = (await monthlyMerchant({ id: merchantId, timezone: scope.tz }, now))!.month;
    await expect(createVocShare(ctx, { kind: "monthly", title: "x", recipients: [], month: "2020-01" })).rejects.toMatchObject({ type: "not-found" });
    const share = await createVocShare(ctx, { kind: "monthly", title: "上月月报", recipients: ["product", "market"], month: last });
    expect(share).toMatchObject({ kind: "monthly", month: last });
    const opened = await publicVocShare(share.url.split("/").pop()!);
    expect(opened.state === "ok" && opened.view).toMatchObject({ kind: "monthly", title: "买家之声月报", to: ["产品团队", "市场团队"] });
  });

  it("汇总分享里的买家想要的与竞品：按本期段数取前几个，带上期段数，只有名称与数字", async () => {
    const today = dayIn("Asia/Kuala_Lumpur", now);
    const range = resolveRange("Asia/Kuala_Lumpur", { weeks: 4, from: plusDays(today, -6), to: today }, now);
    const scope = { merchantId, tz: "Asia/Kuala_Lumpur", shopIds: null };
    const { segs } = await loadSegments(scope, daySpan(range.prev.from, range.to, scope.tz));
    const s = await vocShareFacets(scope, range, {}, 3, segs);
    expect(s.wants).toEqual([{ name: expect.any(String), now: 2, prev: 0, cannot: true }]);
    expect(s.rivals).toEqual([{ name: "Lumio Pro", now: 2, prev: 0, aspects: expect.arrayContaining(["价格"]) }]);
    expect((await vocShareFacets(scope, range, {}, 0, segs)).wants).toEqual([]);
  });

  it("纠错能改二级；二级必须在改后的一级下；改的二级进之后提取的示例", async () => {
    const tech = (await listIssueCategories(ctx)).items.find((c) => c.name === "产品使用与故障")!.id;
    const conn = await createSubcategory(ctx, tech, "连接与识别");
    await expect(saveVocCorrection(ctx, seg.refund, { categoryId: tech, subcategoryId: refundSub, notBuyer: false })).rejects.toMatchObject({ type: "validation" });
    const item = await saveVocCorrection(ctx, seg.refund, { categoryId: tech, subcategoryId: conn.id, notBuyer: false });
    expect(item).toMatchObject({ categoryId: tech, subcategoryId: conn.id, auto: { subcategoryId: refundSub } });
    expect((await vocSegment(ctx, seg.refund)).correction).toMatchObject({ subcategoryId: conn.id });
    const b = await buildExtraction(seg.ask);
    if (b.kind === "ok") expect(b.messages[0].content).toContain("应归「产品使用与故障 / 连接与识别」");
    // 删除二级：纠错里改成它的置空，段上 AI 给的二级置空
    await deleteSubcategory(ctx, refundSub);
    expect((await segRow("refund")).issueSubcategoryId).toBeNull();
  });

  it("历史重提取：只挑旧版提取的段，停了不跑，接着跑做完，再跑不重复", async () => {
    await db().update(schema.segment).set({ issueExtractVersion: null }).where(inArray(schema.segment.id, [seg.ask, seg.rival]));
    const range = { from: ago(48), to: now };
    const run = await createReextractRun({ merchantId, ...range, queue: false });
    expect(await countPending(run)).toBe(2);
    await stopReextractRun(run.id);
    const calls: string[] = [];
    const fake = async (id: string) => {
      calls.push(id);
      await db().update(schema.segment).set({ issueExtractVersion: ISSUE_EXTRACT_VERSION }).where(eq(schema.segment.id, id));
      return "done" as const;
    };
    expect(await reextractBatch(run.id, { perSecond: 1000, extract: fake })).toBe("stopped");
    expect(calls).toHaveLength(0);
    await resumeReextractRun(run.id, { queue: false });
    expect(await reextractBatch(run.id, { perSecond: 1000, extract: fake })).toBe("done");
    expect(calls.sort()).toEqual([seg.ask, seg.rival].sort());
    const [after] = await db().select().from(schema.issueReextractRun).where(eq(schema.issueReextractRun.id, run.id));
    expect(after).toMatchObject({ status: "done", done: 2, failed: 0 });
    const again = await createReextractRun({ merchantId, ...range, queue: false });
    expect(await reextractBatch(again.id, { perSecond: 1000, extract: fake })).toBe("done");
    expect(calls).toHaveLength(2);
  });
});
