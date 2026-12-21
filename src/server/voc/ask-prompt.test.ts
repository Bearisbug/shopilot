// 买家之声中文提问的意图（voc2 §7.4、§9.4 线 B）：替身认得的 6 个固定问题、模型输出的严格校验、编号换回与丢弃、允许的组合。
import { describe, expect, it } from "vitest";
import { vocAskIntent, type VocAskIntent } from "@/contracts/voc-ai";
import type { AskCatalog } from "./ask-catalog";
import { askMessages, askModelIntent, resolveIntent, shapeProblem, stubAskIntent } from "./ask-prompt";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CAT: AskCatalog = {
  products: [
    { code: "p1", id: id(1), name: "Tiny 2", category: "网络摄像头" },
    { code: "p2", id: id(2), name: "Tiny 2 Pro", category: "网络摄像头" },
  ],
  categories: [
    { code: "c1", id: id(11), name: "连接故障" },
    { code: "c2", id: id(12), name: "物流" },
  ],
  subcategories: [{ code: "s1", id: id(21), name: "蓝牙断连", categoryId: id(11) }],
  markets: [
    { code: "TH", name: "泰国" },
    { code: "MY", name: "马来西亚" },
  ],
  shops: [{ code: "h1", id: id(31), name: "店铺甲", market: "MY" }],
  features: [{ code: "f1", id: id(41), name: "自动对焦", category: "网络摄像头" }],
  needs: [],
  competitors: [{ code: "r1", id: id(51), name: "Insta360" }],
};
const stub = (question: string) => {
  const [, user] = askMessages(CAT, { today: "2026-12-21", tz: "Asia/Kuala_Lumpur", context: {}, question });
  return askModelIntent.parse(stubAskIntent(user.content as string));
};
const ask = (question: string) => resolveIntent(stub(question), CAT);

describe("替身认得的 6 个固定问题", () => {
  it("上周泰国退款最多的是哪个产品", () => {
    const { intent, unsupported } = ask("上周泰国退款最多的是哪个产品");
    expect(unsupported).toBeNull();
    expect(intent).toMatchObject({ metric: "intent", group: "product", period: { weeks: 1 }, filters: { markets: ["TH"], appeal: "refund" } });
  });
  it("Tiny 2 近 8 周的问题率：长名字先认，Tiny 2 Pro 不会被认成 Tiny 2", () => {
    expect(ask("Tiny 2 近 8 周的问题率").intent).toMatchObject({ metric: "rate", group: "week", period: { weeks: 8 }, filters: { productIds: [id(1)] } });
    expect(ask("Tiny 2 Pro 近 8 周的问题率").intent.filters.productIds).toEqual([id(2)]);
  });
  it("近 4 周买家抱怨最多的功能", () => {
    expect(ask("近 4 周买家抱怨最多的功能").intent).toMatchObject({ metric: "feature", group: "feature", period: { weeks: 4 }, filters: { attitude: "complain" } });
  });
  it("连接故障涉及多少订单和金额：不分组，时段为空（沿用页面）", () => {
    expect(ask("连接故障涉及多少订单和金额").intent).toMatchObject({ metric: "amount", group: "none", period: null, filters: { categoryIds: [id(11)] } });
  });
  it("买家都拿我们和谁比", () => {
    expect(ask("买家都拿我们和谁比").intent).toMatchObject({ metric: "rival", group: "rival" });
  });
  it("下个月销量会涨吗：查不了，给理由和 3 个改写", () => {
    const r = ask("下个月销量会涨吗");
    expect(r.intent.supported).toBe(false);
    expect(r.unsupported).toBe("这里只有已发生的会话和订单，做不了预测");
    expect(r.intent.suggestions).toHaveLength(3);
  });
});

describe("模型输出的校验", () => {
  const base = stub("近 4 周的问题率");
  it("多给字段、给错枚举、编号太长：整条拒绝", () => {
    expect(askModelIntent.safeParse({ ...base, sql: "select 1" }).success).toBe(false);
    expect(askModelIntent.safeParse({ ...base, metric: "profit" }).success).toBe(false);
    expect(askModelIntent.safeParse({ ...base, filters: { ...base.filters, extra: 1 } }).success).toBe(false);
    expect(askModelIntent.safeParse({ ...base, filters: { ...base.filters, products: ["x".repeat(13)] } }).success).toBe(false);
    expect(askModelIntent.safeParse(base).success).toBe(true);
  });
  it("名称表里没有的编号、范围外的市场丢掉并记进 dropped；换回的是真实编号", () => {
    const r = resolveIntent({ ...base, filters: { ...base.filters, products: ["p1", "p9"], markets: ["TH", "VN"], shops: ["h7"] } }, CAT);
    expect(r.intent.filters.productIds).toEqual([id(1)]);
    expect(r.intent.filters.markets).toEqual(["TH"]);
    expect(r.intent.filters.shopIds).toEqual([]);
    expect(r.dropped).toHaveLength(3);
    expect(vocAskIntent.safeParse(r.intent).success).toBe(true);
  });
});

describe("允许的组合（VOC_ASK_SHAPES）", () => {
  const i = (x: Partial<VocAskIntent>): VocAskIntent => ({ ...ask("近 4 周的问题率").intent, ...x });
  it("不在表里的组合、时段超过 182 天、模型说查不了：回答查不了", () => {
    expect(shapeProblem(i({ metric: "rate", group: "week" }))).toBeNull();
    expect(shapeProblem(i({ metric: "share", group: "week" }))).toMatch(/不能按周看/);
    expect(shapeProblem(i({ metric: "spike", group: "product" }))).not.toBeNull();
    expect(shapeProblem(i({ period: { from: "2026-01-01", to: "2026-12-01" } }))).toMatch(/182/);
    expect(shapeProblem(i({ supported: false, reason: "问的是库存" }))).toBe("问的是库存");
    expect(shapeProblem(i({ metric: null }))).not.toBeNull();
  });
});

describe("两段对比、按倍数排、场景、顾虑", () => {
  it("Tiny 2 的连接故障比上个月多了还是少了：本期是本月 1 日到今天，和上个月比", () => {
    expect(ask("Tiny 2 的连接故障比上个月多了还是少了").intent).toMatchObject({
      metric: "segments",
      period: { from: "2026-12-01", to: "2026-12-21" },
      compare: { month: "2026-11" },
      filters: { productIds: [id(1)], categoryIds: [id(11)] },
    });
  });
  it("这周的会话比上周：和紧挨着的前一段比", () => {
    expect(ask("连接故障的会话比上周多了还是少了").intent).toMatchObject({ metric: "segments", period: { weeks: 1 }, compare: "prev" });
  });
  it("上周哪类问题涨得最快：按类别、按倍数排", () => {
    expect(ask("上周哪类问题涨得最快").intent).toMatchObject({ metric: "segments", group: "category", period: { weeks: 1 }, sort: "ratio", compare: null });
  });
  it("视频会议场景下用户用哪个产品最多：场景 × 产品，限定场景", () => {
    expect(ask("视频会议场景下用户用哪个产品最多").intent).toMatchObject({ metric: "scene", group: "product", filters: { scenes: ["meeting"] } });
  });
  it("买家买之前最担心什么：按提到的顾虑排，不是下单率", () => {
    expect(ask("买家买之前最担心什么").intent).toMatchObject({ metric: "concern", group: "concern" });
    expect(ask("哪个顾虑的下单率最低").intent).toMatchObject({ metric: "presaleRate", group: "concern" });
  });
  it("模型给的 compare、scenes 照样校验：场景代码不认得整条拒绝", () => {
    const base = stub("近 4 周的问题率");
    expect(askModelIntent.safeParse({ ...base, compare: "prev", filters: { ...base.filters, scenes: ["meeting"] } }).success).toBe(true);
    expect(askModelIntent.safeParse({ ...base, compare: { month: "2026-11" } }).success).toBe(true);
    expect(askModelIntent.safeParse({ ...base, compare: "last" }).success).toBe(false);
    expect(askModelIntent.safeParse({ ...base, filters: { ...base.filters, scenes: ["office"] } }).success).toBe(false);
    // 不给这两个字段也行（旧模型输出、存下的旧意图）
    const noCompare: Partial<typeof base> = { ...base };
    delete noCompare.compare;
    expect(askModelIntent.safeParse(noCompare).success).toBe(true);
    expect(resolveIntent(askModelIntent.parse(noCompare), CAT).intent).toMatchObject({ compare: null, filters: { scenes: [] } });
  });
  it("存下的旧意图没有 compare、scenes 也能读", () => {
    const old: Partial<VocAskIntent> = { ...ask("近 4 周的问题率").intent };
    delete old.compare;
    const filters: Partial<VocAskIntent["filters"]> = { ...old.filters! };
    delete filters.scenes;
    expect(vocAskIntent.safeParse({ ...old, filters }).success).toBe(true);
  });
  it("对比不能和按周、突增、原话一起用；对比的那段也查天数", () => {
    const i = (x: Partial<VocAskIntent>): VocAskIntent => ({ ...ask("近 4 周的问题率").intent, ...x });
    expect(shapeProblem(i({ metric: "segments", group: "none", compare: "prev" }))).toBeNull();
    expect(shapeProblem(i({ metric: "rate", group: "week", compare: "prev" }))).toMatch(/不能再和另一段时间对比/);
    expect(shapeProblem(i({ metric: "spike", group: "none", compare: "prev" }))).toMatch(/不能再和另一段时间对比/);
    expect(shapeProblem(i({ metric: "segments", group: "none", compare: { from: "2026-01-01", to: "2026-12-01" } }))).toMatch(/182/);
  });
});
