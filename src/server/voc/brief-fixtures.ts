// 周简报单元测试用的事实包：0 件、1 件、3 件事项，可带团队；数字固定，规则版快照和校验测试共用
import type { VocTeam } from "@/contracts/voc";
import type { VocBriefFacts } from "@/contracts/voc-ai";
import type { VocItem, VocMeasure } from "@/contracts/voc-v2";

const measure = (m: Partial<VocMeasure>): VocMeasure => ({ basis: "rate", value: null, base: null, ratio: null, count: 0, n: null, interval: null, reliability: "ok", note: null, ...m });
const money = (cny: number) => ({ cny, byCurrency: { MYR: Math.round(cny / 1.6) }, unconverted: [] });

const ITEMS: Array<{ title: string; team: VocTeam; latest: VocMeasure; orders: number; amount: number; afterSales: number; state: VocItem["state"] }> = [
  { title: "降噪耳机 X2 的连接故障", team: "product", latest: measure({ value: 3.2, base: 1.1, ratio: 2.9, count: 16, n: 5000 }), orders: 14, amount: 12400, afterSales: 5, state: "confirm" },
  { title: "物流延误", team: "ops", latest: measure({ basis: "count", value: 22, base: 9, ratio: 2.4, count: 22 }), orders: 20, amount: 8300, afterSales: 2, state: "confirm" },
  { title: "降噪耳机 X1 的退款咨询", team: "cs", latest: measure({ value: 1.8, base: 0.9, ratio: 2, count: 11, n: 6100 }), orders: 9, amount: 4100, afterSales: 3, state: "observe" },
];

function item(i: number, week: string): VocItem {
  const x = ITEMS[i];
  return {
    id: `item-${i}`,
    key: `key-${i}`,
    kind: "spike",
    title: x.title,
    categoryId: `cat-${i}`,
    productId: null,
    team: x.team,
    contact: i === 0 ? "王工" : null,
    assignee: null,
    status: "new",
    state: x.state,
    firstWeek: week,
    lastWeek: week,
    hitWeeks: 1,
    found: x.latest,
    latest: x.latest,
    impact: { orders: x.orders, amount: money(x.amount), afterSales: x.afterSales, afterSalesAmount: money(x.amount / 4), matchRate: 0.8, reliability: "ok" },
    trend: [],
    quote: null,
    reportId: null,
    relapsed: false,
    previousId: null,
    resolution: null,
    resolvedAt: null,
    review: null,
    dismiss: null,
    createdAt: "2026-12-14T00:00:00.000Z",
    updatedAt: "2026-12-14T00:00:00.000Z",
    can: { claim: false, edit: false },
    href: `/voc?view=explore&d=cat:cat-${i}`,
  };
}

/** n 件事项的事实包；empty 时整周没有已提取的会话 */
export function factsOf(n: 0 | 1 | 3, o: { team?: VocTeam; empty?: boolean } = {}): VocBriefFacts {
  const week = { start: "2026-12-07", end: "2026-12-13" };
  const count = o.empty ? 0 : 120;
  return {
    week,
    scopeLabel: "全部店铺",
    team: o.team ?? null,
    totals: {
      ref: "t1",
      segments: measure({ basis: "count", value: count, base: o.empty ? null : 100, ratio: o.empty ? null : 1.2, count }),
      rate: measure({ value: o.empty ? null : 2.4, base: o.empty ? null : 2, ratio: o.empty ? null : 1.2, count, n: 50000 }),
      refundIntent: { count: o.empty ? 0 : 30, share: o.empty ? 0 : 0.25, baseShare: o.empty ? null : 0.2 },
      handoff: { now: o.empty ? 0 : 0.35, base: o.empty ? null : 0.22 },
    },
    top: Array.from({ length: n }, (_, i) => ({
      ref: `i${i + 1}`,
      rank: i + 1,
      item: item(i, week.start),
      reason: i === 0 ? "确认突增，涉及金额最多" : "确认突增",
      hints: i === 0 ? ["同类目其他型号没有一起升"] : [],
      quotes: i === 0 ? [{ ref: "q1", segmentId: "seg-1", messageId: "msg-1", text: "Bluetooth keeps disconnecting after the update", translation: "更新后蓝牙一直断开", platform: "shopee", market: "MY", shopName: "店铺甲", day: "2026-12-09" }] : [],
    })),
    movers: o.empty ? { up: [], down: [] } : { up: [{ ref: "m1", key: "cat:cat-9", name: "充电问题", basis: "count", now: 18, base: 10, ratio: 1.8, count: 18 }], down: [] },
    emerging: o.empty ? [] : [{ ref: "e1", kind: "sub", name: "左耳无声", count: 6, href: "/voc" }],
    wants: o.team === "product" ? [{ ref: "n1", needId: "need-1", name: "降噪可调节", now: 9, prev: 4, cannot: false }] : [],
    complaints: o.team === "product" ? [{ ref: "f1", featureId: "feat-1", name: "降噪", product: "降噪耳机 X2", now: 7, prev: 3 }] : [],
    concerns: [],
    follow: { unclaimed: 0, doing: 0, awaitingReview: 0, recent: [] },
    quality: { unextracted: 0, unmatchedShare: 0.1, unmatchedReasons: { unlinked: 0, noOrder: 0, insufficient: 0, manual: 0 }, otherShare: 0.05, otherBaseShare: null, legacy: 0, approxShippedShare: 0, duplicates: 0, corrected: 0 },
    refs: [],
  };
}

/** 商户的全部产品名与问题类别名：校验「事实包外的名称」用 */
export const NAMES = ["降噪耳机 X1", "降噪耳机 X2", "降噪耳机 X3", "连接故障", "物流延误", "退款咨询", "充电问题"];
