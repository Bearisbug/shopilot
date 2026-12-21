// 买家之声中文提问（voc2 §7.4、API-VOC-038/039），连库、AI_MODE=stub：
// 6 个固定问题的回答与数；回答的数和统计页同一格相等；允许的组合都能算；越权店铺、名称表外的编号被丢掉；限额；改标签重算不调模型；同事打开按自己的范围重算。
// DATABASE_URL 未设置时跳过（set -a && . ./.env && set +a && pnpm exec vitest run src/server/voc/ask.test.ts）；造的商户、账号在 afterAll 删除。
import { randomUUID } from "node:crypto";
import { and, eq, gte, inArray, sum } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { vocQuery } from "@/contracts/voc";
import { VOC_ASK_LIMIT, VOC_ASK_SHAPES, type VocAskIntent, type VocAskMetric } from "@/contracts/voc-ai";

describe.skipIf(!process.env.DATABASE_URL)("买家之声中文提问（需要数据库）", async () => {
  const { db, pool, schema } = await import("@/server/db/client");
  const { Problem } = await import("@/server/http/problem");
  const { seedVocAi, LAST, BEFORE } = await import("./ai-test-seed");
  const { askVoc, getAsk, rerunAsk, askFeedback, askHistory } = await import("./ask");
  const { runAsk } = await import("./ask-run");
  const { sentenceOf } = await import("./ask-say");
  const { askCatalog } = await import("./ask-catalog");
  const { vocOverview, vocScope, currentSpikes } = await import("./service");
  const { plusDays } = await import("./date-period");
  type Seed = Awaited<ReturnType<typeof seedVocAi>>;
  let s: Seed;
  const ctx4 = { weeks: 4 };

  async function problemOf(p: Promise<unknown>): Promise<InstanceType<typeof Problem>> {
    try {
      await p;
    } catch (e) {
      if (e instanceof Problem) return e;
      throw e;
    }
    throw new Error("没有抛出 Problem");
  }
  const askCalls = async () => {
    const [r] = await db()
      .select({ n: sum(schema.vocAiUsage.calls) })
      .from(schema.vocAiUsage)
      .where(and(eq(schema.vocAiUsage.merchantId, s.merchant.id), eq(schema.vocAiUsage.kind, "ask")));
    return Number(r.n ?? 0);
  };
  const intentOf = (x: Partial<VocAskIntent> & { metric: VocAskMetric }): VocAskIntent => ({
    supported: true,
    reason: null,
    group: null,
    period: { weeks: 4 },
    filters: { productIds: [], categoryIds: [], subcategoryIds: [], markets: [], shopIds: [], appeal: null, attitude: null, stage: null },
    sort: null,
    limit: null,
    wantQuotes: false,
    ambiguous: [],
    suggestions: [],
    ...x,
  });

  beforeAll(async () => {
    s = await seedVocAi("提问测试商户");
  });
  afterAll(async () => {
    await s?.cleanup();
    await pool().end();
  });

  it("员工不能提问", async () => {
    expect(await problemOf(askVoc(s.agent, { question: "近 4 周的问题率", context: {} }))).toMatchObject({ status: 403 });
  });

  it("6 个固定问题：意图、状态、回答里的数", async () => {
    const before = await askCalls();
    const refund = await askVoc(s.admin, { question: "上周泰国退款最多的是哪个产品", context: ctx4 });
    expect(refund).toMatchObject({ status: "ok", intent: { metric: "intent", group: "product", period: { weeks: 1 }, filters: { markets: ["TH"], appeal: "refund" } } });
    expect(refund.table?.rows[0]).toMatchObject({ name: "Tiny 2", value: `${LAST.refundB} 段` });
    expect(refund.sentence).toBe(`${s.week.slice(5)} 那周（泰国）想退款的会话最多的产品是 Tiny 2：${LAST.refundB} 段。`);
    expect(refund.view?.type).toBe("stat");

    const rate = await askVoc(s.admin, { question: "Tiny 2 近 8 周的问题率", context: ctx4 });
    expect(rate).toMatchObject({ status: "ok", intent: { metric: "rate", group: "week", period: { weeks: 8 }, filters: { productIds: [s.P1] } } });
    expect(rate.view?.type).toBe("line");
    expect(rate.view?.series?.[0].points).toHaveLength(8);
    expect(rate.sentence).toMatch(/^近 8 周（Tiny 2）每周问题率：从 \d\d-\d\d 那周的 [\d.]+‰ 到最近一周的 [\d.]+‰，最近一周最高。$/);

    const feature = await askVoc(s.admin, { question: "近 4 周买家抱怨最多的功能", context: {} });
    expect(feature).toMatchObject({ status: "ok", intent: { metric: "feature", group: "feature", period: { weeks: 4 }, filters: { attitude: "complain" } } });
    // 最后一周 5 段，前 3 周各 1 段
    expect(feature.table?.rows[0]).toMatchObject({ name: "自动对焦", value: `${LAST.complain + 3} 次` });
    expect(feature.sentence).toBe(`近 4 周被抱怨最多的功能是 自动对焦：${LAST.complain + 3} 次。`);

    const amount = await askVoc(s.admin, { question: `${s.catA.name}涉及多少订单和金额`, context: ctx4 });
    expect(amount).toMatchObject({ status: "ok", intent: { metric: "amount", group: "none", period: { weeks: 4 }, filters: { categoryIds: [s.catA.id] } } });
    // 同一单问了两次只算一单；金额按参考汇率折人民币（MYR 1,000、售后 MYR 200）
    expect(amount.table?.rows[0]).toMatchObject({ orders: `${LAST.orders} 单`, amount: "约 ¥1,603", afterSales: expect.stringMatching(new RegExp(`^${LAST.afterSales} 单`)) });
    expect(amount.sentence).toBe(`近 4 周（${s.catA.name}）涉及 ${LAST.orders} 单，金额约 ¥1,603（估算）；售后单 ${LAST.afterSales} 单，约 ¥321。`);

    const rival = await askVoc(s.admin, { question: "买家都拿我们和谁比", context: ctx4 });
    expect(rival).toMatchObject({ status: "ok", intent: { metric: "rival", group: "rival" } });
    expect(rival.table?.rows[0]).toMatchObject({ name: "Insta360", value: `${LAST.rival} 段` });
    expect(rival.sentence).toBe(`近 4 周买家最常拿来比的竞品是 Insta360：${LAST.rival} 段。`);

    const future = await askVoc(s.admin, { question: "下个月销量会涨吗", context: ctx4 });
    expect(future).toMatchObject({ status: "unsupported", sentence: "这个问题查不了：这里只有已发生的会话和订单，做不了预测。可以这样问：" });
    expect(future.suggestions).toHaveLength(3);
    // 每问调一次模型（替身也记次数）
    expect((await askCalls()) - before).toBe(6);
  });

  it("回答的数和统计页同一格相等：按类别、按市场、按产品的会话数（去重口径相同）", async () => {
    const scope = vocScope(s.admin);
    const o = await vocOverview(s.admin, vocQuery.parse({ weeks: 4 }));
    const by = async (group: "category" | "market" | "product") => new Map((await runAsk(scope, intentOf({ metric: "segments", group }))).rows.map((r) => [r.key, r.count]));
    const cat = await by("category");
    for (const c of o.categories) if (c.total) expect(cat.get(c.categoryId), c.categoryId).toBe(c.total);
    expect(cat.get(s.catA.id)).toBe(LAST.aDeduped + 3 * BEFORE.aShopA);
    const market = await by("market");
    for (const m of o.markets) if (m.total) expect(market.get(m.market), m.market).toBe(m.total);
    const product = await by("product");
    for (const p of o.products) if (p.total && p.productId) expect(product.get(p.productId), p.productId).toBe(p.total);
  });

  it("突增：和当前突增一致", async () => {
    const scope = vocScope(s.admin);
    const r = await runAsk(scope, intentOf({ metric: "spike", group: "none", period: { weeks: 1 } }));
    const cur = await currentSpikes(scope);
    expect(r.rows.map((x) => x.key).sort()).toEqual(cur.spikes.map((x) => x.key).sort());
    expect(r.rows.length).toBeGreaterThan(0);
  });

  it("两段对比：和前一周比，回答写两段的数和变化，图是两段对比", async () => {
    const prevWeek = plusDays(s.week, -7);
    const a = await askVoc(s.admin, { question: `${s.catA.name}的会话比上周多了还是少了`, context: ctx4 });
    expect(a).toMatchObject({ status: "ok", intent: { metric: "segments", group: "none", period: { weeks: 1 }, compare: "prev", filters: { categoryIds: [s.catA.id] } } });
    // 最后一周去重后 17 段，前一周店铺甲 2 段
    expect(a.sentence).toBe(`${s.week.slice(5)} 那周（${s.catA.name}）问题会话 ${LAST.aDeduped} 段，${prevWeek.slice(5)} 那周 ${BEFORE.aShopA} 段：多了 750%。`);
    expect(a.view).toMatchObject({ type: "compare", unit: "段" });
    expect(a.view?.series?.map((x) => x.points[0].y)).toEqual([LAST.aDeduped, BEFORE.aShopA]);
    expect(a.table?.rows[0]).toMatchObject({ value: `${LAST.aDeduped} 段`, other: `${BEFORE.aShopA} 段`, change: "多了 750%" });
    expect(a.chips.find((c) => c.field === "other")?.label).toBe(`和 ${prevWeek.slice(5)} 那周 比`);
  });

  it("两段天数不同：数量折成每周平均再比；按类别对比每行都有两段的数", async () => {
    const scope = vocScope(s.admin);
    const r = await runAsk(scope, intentOf({ metric: "segments", group: "none", period: { weeks: 1 }, compare: { weeks: 2 }, filters: { ...intentOf({ metric: "segments" }).filters, categoryIds: [s.catA.id] } }));
    // 近 2 周 = 17 + 2 = 19 段，每周 9.5
    expect(r.compare?.perWeek).toBe(true);
    expect(r.rows[0]).toMatchObject({ value: LAST.aDeduped, other: 9.5, extra: { change: "多了 79%" } });
    const g = await runAsk(scope, intentOf({ metric: "segments", group: "category", period: { weeks: 1 }, compare: "prev" }));
    expect(sentenceOf(intentOf({ metric: "segments", group: "category", period: { weeks: 1 }, compare: "prev" }), g, await askCatalog(scope))).toMatch(
      new RegExp(`，问题会话合计 ${BEFORE.aShopA + BEFORE.bShopB} 段 → ${LAST.aDeduped + LAST.bShopB} 段，多了 533%；其中问题会话最多的问题类别是 ${s.catA.name}`),
    );
    expect(g.rows.map((x) => [x.key, x.value, x.other])).toEqual([
      [s.catA.id, LAST.aDeduped, BEFORE.aShopA],
      [s.catB.id, LAST.bShopB, BEFORE.bShopB],
    ]);
  });

  it("分组后只剩范围里那一个：照不分组的句式说", async () => {
    const a = await askVoc(s.admin, { question: "上周泰国退款最多的是哪个产品", context: ctx4 });
    const th = await rerunAsk(s.admin, a.id, { intent: { ...a.intent!, group: "market" } });
    expect(th.sentence).toBe(`${s.week.slice(5)} 那周（泰国）想退款的会话：${LAST.refundB} 段。`);
    const cat = await rerunAsk(s.admin, a.id, { intent: { ...a.intent!, metric: "segments", group: "category", filters: { ...a.intent!.filters, markets: [], appeal: null, categoryIds: [s.catA.id] }, compare: "prev" } });
    expect(cat.sentence).toBe(`${s.week.slice(5)} 那周（${s.catA.name}）问题会话 ${LAST.aDeduped} 段，${plusDays(s.week, -7).slice(5)} 那周 ${BEFORE.aShopA} 段：多了 750%。`);
  });

  it("按倍数排：上周哪类问题涨得最快，和前一周比", async () => {
    const a = await askVoc(s.admin, { question: "上周哪类问题涨得最快", context: ctx4 });
    expect(a).toMatchObject({ status: "ok", intent: { metric: "segments", group: "category", sort: "ratio" } });
    expect(a.table?.rows.map((x) => x.name)).toEqual([s.catA.name, s.catB.name]);
    expect(a.table?.rows[0]).toMatchObject({ prev: `${BEFORE.aShopA} 段`, change: "×8.5" });
    expect(a.sentence).toBe(`${s.week.slice(5)} 那周比前一段涨得最快的问题类别是 ${s.catA.name}（${BEFORE.aShopA} 段 → ${LAST.aDeduped} 段，×8.5）；其次是 ${s.catB.name}（${BEFORE.bShopB} 段 → ${LAST.bShopB} 段，×2）。`);
  });

  it("场景筛选与按顾虑排：买家说到开会、问兼容的售前会话", async () => {
    // 最后一周店铺乙的 2 段售前会话改成说开会、问兼容
    const pre = await db()
      .select({ id: schema.segment.id })
      .from(schema.segment)
      .where(and(eq(schema.segment.merchantId, s.merchant.id), eq(schema.segment.stage, "presale"), gte(schema.segment.startedAt, new Date(`${s.week}T00:00:00Z`))));
    expect(pre).toHaveLength(LAST.bShopB);
    await db()
      .update(schema.message)
      .set({ text: "我要用来开会，支持 mac 吗" })
      .where(and(inArray(schema.message.segmentId, pre.map((x) => x.id)), eq(schema.message.type, "text")));
    const scene = await askVoc(s.admin, { question: "视频会议场景下用户用哪个产品最多", context: ctx4 });
    expect(scene).toMatchObject({ status: "ok", intent: { metric: "scene", group: "product", filters: { scenes: ["meeting"] } } });
    expect(scene.table?.rows).toHaveLength(1);
    expect(scene.table?.rows[0]).toMatchObject({ name: "Tiny 2 Pro", value: `${LAST.bShopB} 段` });
    expect(scene.chips.find((c) => c.field === "other")?.label).toBe("视频会议场景");
    // 场景也能当别的指标的筛选
    const segs = await runAsk(vocScope(s.admin), intentOf({ metric: "segments", group: "none", filters: { ...intentOf({ metric: "segments" }).filters, scenes: ["meeting"] } }));
    expect(segs.rows[0].value).toBe(LAST.bShopB);
    const concern = await askVoc(s.admin, { question: "买家买之前最担心什么", context: ctx4 });
    expect(concern).toMatchObject({ status: "ok", intent: { metric: "concern", group: "concern" } });
    expect(concern.table?.rows[0]).toMatchObject({ name: "兼容性（系统、软件、手机）", value: `${LAST.bShopB} 段` });
    // 近 4 周售前 5 段（前 3 周各 1 段、最后一周 2 段），问兼容的 2 段
    expect(concern.sentence).toBe("近 4 周买家买之前最担心的是 兼容性（系统、软件、手机）：2 段，占售前会话 40%。");
  });

  it("允许的组合表里每个「指标 × 分组」都能算，结果带单位与口径", async () => {
    const scope = vocScope(s.admin);
    for (const [metric, groups] of Object.entries(VOC_ASK_SHAPES) as Array<[VocAskMetric, readonly string[]]>) {
      for (const group of groups) {
        const r = await runAsk(scope, intentOf({ metric, group: group as VocAskIntent["group"], wantQuotes: metric === "quotes" }));
        expect(r.metrics.length, `${metric} × ${group}`).toBeGreaterThan(0);
        if (metric === "quotes") expect(r.quotes.length).toBeGreaterThan(0);
      }
    }
  });

  it("名称表外的编号、越权店铺被丢掉并记进 dropped；改标签重算不调模型、不扣次数", async () => {
    const a = await askVoc(s.lead, { question: "近 4 周的问题率", context: {} });
    const before = await askCalls();
    const intent = { ...a.intent!, filters: { ...a.intent!.filters, shopIds: [s.shopB], productIds: [randomUUID()] } };
    const r = await rerunAsk(s.lead, a.id, { intent });
    expect(r.intent?.filters.shopIds).toEqual([]);
    expect(r.intent?.filters.productIds).toEqual([]);
    expect(r.dropped).toHaveLength(2);
    expect(await askCalls()).toBe(before);
  });

  it("同事打开同一个问题：按自己的店铺范围重算，问题原文照常；反馈只记提问人自己的", async () => {
    const a = await askVoc(s.admin, { question: "近 4 周 Tiny 2 的会话", context: {} });
    expect(a).toMatchObject({ status: "ok", intent: { metric: "segments", group: "none" } });
    expect(a.table?.rows[0].value).toBe(`${LAST.aDeduped + 3 * BEFORE.aShopA} 段`);
    const l = await getAsk(s.lead, a.id);
    expect(l.question).toBe("近 4 周 Tiny 2 的会话");
    expect(l.table?.rows[0].value).toBe(`${LAST.aDeduped - LAST.aShopB + 3 * BEFORE.aShopA} 段`);
    await askFeedback(s.admin, a.id, "up");
    expect(await problemOf(askFeedback(s.lead, a.id, "down"))).toMatchObject({ status: 404 });
    const [row] = await db().select().from(schema.vocQuestion).where(eq(schema.vocQuestion.id, a.id));
    expect(row.feedback).toBe("up");
    expect(JSON.stringify(row.answer)).not.toContain("The camera");
  });

  it("限额：每人每天 50 次，没查出来的不算；超出 429", async () => {
    const h0 = await askHistory(s.lead);
    const used = VOC_ASK_LIMIT.perMemberDay - h0.left.member;
    const fill = (n: number, status: "ok" | "failed") => Array.from({ length: n }, () => ({ merchantId: s.merchant.id, membershipId: s.lead.membership.id, question: "填充", status }));
    await db().insert(schema.vocQuestion).values([...fill(VOC_ASK_LIMIT.perMemberDay - used - 1, "ok"), ...fill(3, "failed")]);
    expect((await askHistory(s.lead)).left.member).toBe(1);
    await askVoc(s.lead, { question: "近 4 周的问题率", context: {} });
    expect(await problemOf(askVoc(s.lead, { question: "近 4 周的问题率", context: {} }))).toMatchObject({ status: 429, code: "voc_ask_limit" });
    const h = await askHistory(s.lead);
    expect(h.left.member).toBe(0);
    expect(h.items).toHaveLength(5);
    expect(h.suggested.length).toBeGreaterThan(0);
  });
});
