// 影响估算（voc2 §7.2）：限定产品只算对得上的商品行、多币种折算与未知币种单列、售后单按订单去重、超出平时、对上率与样本少、少成交的三个不估条件。纯计算，不连库。
import { describe, expect, it } from "vitest";
import { VOC_SCENE_MIN } from "@/contracts/voc-insights";
import type { OrderItem } from "@/server/db/schema";
import { toCny } from "@/lib/fx-reference";
import { impactLiteOf, impactOf, lostOf, type AfterSaleFact, type ImpactData, type OrderFact } from "./impact";

const idx = { ofSku: (sku: string) => ({ "SKU-T2": ["pTiny"], "SKU-M2": ["pMeet"] })[sku], byListing: new Map<string, string>() };
const line = (sellerSku: string, qty: number, unitPrice: string): OrderItem => ({ name: sellerSku, sellerSku, qty, unitPrice });
const order = (currency: string, total: number, items: OrderItem[]): OrderFact => ({ shopId: "s1", currency, total, items });

function data(orders: Record<string, OrderFact>, afterSales: Record<string, AfterSaleFact[]> = {}): ImpactData {
  return { orders: new Map(Object.entries(orders)), afterSales: new Map(Object.entries(afterSales)), idx };
}
const segs = (...keys: Array<string | null>) => keys.map((orderKey) => ({ orderKey }));
const OPTS = { from: "2026-12-14", to: "2026-12-20", today: "2027-01-10", baseWeeks: 4 };

describe("参考汇率", () => {
  it("折成人民币四舍五入到元；表里没有的币种不折、单列；原值保留两位小数", () => {
    expect(toCny({ SGD: 100, MYR: 100.006, XYZ: 50 })).toEqual({ cny: 675, byCurrency: { SGD: 100, MYR: 100.01, XYZ: 50 }, unconverted: ["XYZ"] });
    expect(toCny({})).toEqual({ cny: 0, byCurrency: {}, unconverted: [] });
  });
});

describe("impactLiteOf / impactOf", () => {
  const d = data(
    {
      "s1:A": order("SGD", 300, [line("SKU-T2", 1, "200.00"), line("SKU-M2", 1, "100.00")]),
      "s1:B": order("THB", 5000, [line("SKU-T2", 2, "2500.00")]),
      "s1:C": order("MYR", 80, [line("SKU-M2", 1, "80.00")]),
      "s1:D": order("ABC", 10, [line("SKU-T2", 1, "10.00")]),
    },
    {
      // 一单两条售后记录只算一单；金额取售后单自己的
      "s1:A": [
        { kind: "return", amount: 200, currency: "SGD" },
        { kind: "cancel", amount: null, currency: null },
      ],
      // 售后单没金额时按这单算进这一组的金额
      "s1:B": [{ kind: "cancel", amount: null, currency: null }],
    },
  );

  it("不限产品时整单金额；限定产品时只算对得上的商品行 数量 × 单价", () => {
    const all = impactLiteOf(segs("s1:A", "s1:B", "s1:C"), d);
    expect(all.amount.byCurrency).toEqual({ SGD: 300, THB: 5000, MYR: 80 });
    const tiny = impactLiteOf(segs("s1:A", "s1:B", "s1:C"), d, "pTiny");
    expect(tiny.orders).toBe(3);
    expect(tiny.amount.byCurrency).toEqual({ SGD: 200, THB: 5000 });
  });

  it("多币种折人民币，未知币种进 unconverted、不折进 cny", () => {
    const r = impactLiteOf(segs("s1:A", "s1:D"), d);
    expect(r.amount.unconverted).toEqual(["ABC"]);
    expect(r.amount.cny).toBe(toCny({ SGD: 300 }).cny);
  });

  it("售后单按订单去重：A 两条记录算 1 单，B 1 单；金额 A 取售后单的 200 新元，B 没金额按这单的 5,000 泰铢", () => {
    const r = impactLiteOf(segs("s1:A", "s1:B", "s1:A"), d);
    expect(r.orders).toBe(2);
    expect(r.afterSales).toBe(2);
    expect(r.afterSalesAmount.byCurrency).toEqual({ SGD: 200, THB: 5000 });
  });

  it("对上订单不足 60% 或涉及订单不足 5 单标 low；没有段为 none", () => {
    const many: Record<string, OrderFact> = {};
    for (let i = 0; i < 6; i++) many[`s1:O${i}`] = order("SGD", 10, [line("SKU-T2", 1, "10.00")]);
    const d6 = data(many);
    const six = Object.keys(many);
    expect(impactLiteOf(segs(...six), d6)).toMatchObject({ matchRate: 1, reliability: "ok" });
    // 6 段对上 6 单 + 5 段没订单：对上率 6/11 < 0.6
    expect(impactLiteOf(segs(...six, null, null, null, null, null), d6).reliability).toBe("low");
    expect(impactLiteOf(segs(...six.slice(0, 4)), d6).reliability).toBe("low");
    expect(impactLiteOf([], d6)).toMatchObject({ orders: 0, matchRate: 0, reliability: "none" });
  });

  it("超出平时：本期每周售后单减平时每周；少于平时记 0；没有可比的 4 周为 null", () => {
    const now = segs("s1:A", "s1:B");
    // 平时 4 周里 1 单有售后：每周 0.25 单 → 本期多出 1.75 ≈ 2 单
    expect(impactOf(now, segs("s1:A", "s1:C"), d, OPTS)).toMatchObject({ baseAfterSalesPerWeek: 0.3, excess: { afterSales: 2 } });
    // 本期没有售后单，平时有：记 0
    expect(impactOf(segs("s1:C"), segs("s1:A", "s1:B"), d, OPTS).excess).toEqual({ afterSales: 0, amount: { cny: 0, byCurrency: {}, unconverted: [] } });
    expect(impactOf(now, null, d, OPTS)).toMatchObject({ baseAfterSalesPerWeek: null, excess: null });
  });

  it("明细：退货、取消分别计单数，诉求是退款或换货的段计 refundIntent；SKU 按涉及订单数排；本期结束不足 14 天标 maturing", () => {
    const r = impactOf([{ orderKey: "s1:A", appeal: "refund" }, { orderKey: "s1:B", appeal: "exchange" }, { orderKey: "s1:C", appeal: "progress" }], null, d, { ...OPTS, today: "2026-12-25" });
    expect(r).toMatchObject({ segments: 3, withOrder: 3, returns: 1, cancels: 2, refundIntent: 2, maturing: true });
    expect(r.skus.map((s) => [s.sellerSku, s.orders, s.afterSales])).toEqual([
      ["SKU-T2", 2, 2],
      ["SKU-M2", 2, 1],
    ]);
    expect(impactOf(segs("s1:A"), null, d, OPTS).maturing).toBe(false);
  });
});

describe("lostOf（少成交估算）", () => {
  it("三个不估条件：没标下单少、满 7 天的段不到 VOC_SCENE_MIN（15）段、算不出平均或本项下单率；其余按 段数 ×（平均 − 本项）× 平均每单成交额", () => {
    expect(lostOf({ eligible: 40, rate: 0.18, low: false }, 0.31, 500)).toBeNull();
    expect(lostOf({ eligible: VOC_SCENE_MIN - 1, rate: 0.18, low: true }, 0.31, 500)).toBeNull();
    expect(lostOf({ eligible: 40, rate: null, low: true }, 0.31, 500)).toBeNull();
    expect(lostOf({ eligible: 40, rate: 0.18, low: true }, null, 500)).toBeNull();
    expect(lostOf({ eligible: 40, rate: 0.18, low: true }, 0.31, 500)).toEqual({ orders: 5, amount: { cny: 2500, byCurrency: { CNY: 2500 }, unconverted: [] } });
  });
});
