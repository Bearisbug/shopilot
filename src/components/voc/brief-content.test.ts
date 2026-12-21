import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { VocBriefFacts, VocBriefText } from "@/contracts/voc-ai";
import type { VocItem, VocMeasure, VocMoney } from "@/contracts/voc-v2";
import { BriefDocument, BriefText, briefRefOrder, briefSourceText, briefTeamVersion } from "./brief-content";

const cny = (n: number): VocMoney => ({ cny: n, byCurrency: { THB: n * 5 }, unconverted: [] });
const measure = (p: Partial<VocMeasure> = {}): VocMeasure => ({ basis: "rate", value: 3.2, base: 1.1, ratio: 2.9, count: 16, n: 5000, interval: { low: 2, high: 5.1 }, reliability: "ok", note: null, ...p });
const item = (p: Partial<VocItem> = {}): VocItem => ({
  id: "11111111-1111-4111-8111-111111111111",
  key: "c:p",
  kind: "spike",
  title: "Tiny 2 的连接故障",
  categoryId: "c",
  productId: "p",
  team: "product",
  contact: "张工",
  assignee: null,
  status: "new",
  state: "confirm",
  firstWeek: "2026-12-07",
  lastWeek: "2026-12-14",
  hitWeeks: 2,
  found: measure(),
  latest: measure(),
  impact: { orders: 14, amount: cny(12400), afterSales: 5, afterSalesAmount: cny(4100), matchRate: 0.88, reliability: "ok" },
  trend: [],
  quote: null,
  reportId: null,
  relapsed: false,
  previousId: null,
  resolution: null,
  resolvedAt: null,
  review: null,
  dismiss: null,
  createdAt: "2026-12-21T01:00:00.000Z",
  updatedAt: "2026-12-21T01:00:00.000Z",
  can: { claim: true, edit: true },
  href: "/voc?view=follow&item=11111111-1111-4111-8111-111111111111",
  ...p,
});
const facts = (p: Partial<VocBriefFacts> = {}): VocBriefFacts => ({
  week: { start: "2026-12-14", end: "2026-12-20" },
  scopeLabel: "全部店铺",
  team: null,
  totals: {
    ref: "t1",
    segments: measure({ basis: "count", value: 312, base: 264, ratio: 1.18, count: 312, n: null, interval: null }),
    rate: measure({ value: 2.4, base: 2, ratio: 1.2, count: 312 }),
    refundIntent: { count: 41, share: 0.13, baseShare: 0.09 },
    handoff: { now: 0.27, base: 0.19 },
  },
  top: [
    {
      ref: "i1",
      rank: 1,
      item: item(),
      reason: "确认突增里涉及金额最高",
      hints: ["同类目其他型号没有一起升"],
      quotes: [{ ref: "q1", segmentId: "s1", messageId: "m1", text: "ต่อคอมแล้วหลุดบ่อย", translation: "连上电脑几分钟就断", platform: "shopee", market: "TH", shopName: "泰国店", day: "2026-12-18" }],
    },
  ],
  movers: { up: [{ ref: "m1", key: "cell:c:p", name: "Tiny 2 的连接故障", basis: "rate", now: 3.2, base: 1.1, ratio: 2.9, count: 16 }], down: [] },
  emerging: [{ ref: "e1", kind: "sub", name: "充电口松动", count: 7, href: "/voc?ev=1&evsc=x" }],
  wants: [{ ref: "n1", needId: "n", name: "当 Mac 虚拟摄像头用", now: 21, prev: 9, cannot: true }],
  complaints: [],
  concerns: [],
  follow: { unclaimed: 1, doing: 0, awaitingReview: 0, recent: [] },
  quality: { unextracted: 0, unmatchedShare: 0.12, unmatchedReasons: { unlinked: 1, noOrder: 1, insufficient: 1, manual: 0 }, otherShare: 0.08, otherBaseShare: 0.07, legacy: 0, approxShippedShare: 0.03, duplicates: 2, corrected: 1 },
  refs: [
    { id: "t1", kind: "total", label: "这周的合计", href: "/voc?view=explore&lens=issue" },
    { id: "i1", kind: "item", label: "Tiny 2 的连接故障", href: "/voc?view=follow&item=11111111-1111-4111-8111-111111111111" },
    { id: "n1", kind: "need", label: "当 Mac 虚拟摄像头用", href: "/voc?view=explore&lens=feature" },
  ],
  ...p,
});
const text = (p: Partial<VocBriefText> = {}): VocBriefText => ({
  headline: "Tiny 2 的连接故障连续两周翻倍，先交产品排查固件。",
  points: [
    { text: "Tiny 2 的连接故障 3.2‰，是平时的 2.9 倍。", refs: ["i1"] },
    { text: "问题会话 312 段，比平时多 18%，多出来的主要是连接故障。", refs: ["t1", "i1"] },
    { text: "买家问能不能当 Mac 虚拟摄像头，近 4 周 21 段。", refs: ["n1", "x9"] },
  ],
  actions: [],
  source: "rule",
  model: null,
  generatedAt: "2026-12-21T01:02:00.000Z",
  ...p,
});

describe("周简报正文", () => {
  it("引用编号按在要点里第一次出现的顺序编，重复引用不占新号", () => {
    expect(briefRefOrder(text())).toEqual(["i1", "t1", "n1", "x9"]);
  });

  it("站内：编号是可点的按钮，名字写清指向什么", () => {
    const html = renderToStaticMarkup(createElement(BriefText, { text: text(), refs: facts().refs, onRef: () => {} }));
    expect(html.match(/<button/g)).toHaveLength(4);
    expect(html).toContain('aria-label="依据 1：Tiny 2 的连接故障"');
    expect(html).toContain('aria-label="依据 2：这周的合计"');
    expect(html).toContain('aria-label="依据 3：当 Mac 虚拟摄像头用"');
    // 事实包里查不到的引用不出编号
    expect(html).not.toContain("依据 4");
    expect(html).toContain("按规则生成");
  });

  it("分享网页：编号是纯文字，下面列出各编号指什么", () => {
    const html = renderToStaticMarkup(createElement(BriefText, { text: text({ source: "ai" }), refs: facts().refs }));
    expect(html).not.toContain("<button");
    expect(html).toContain("[1]");
    expect(html).toContain("[2] 这周的合计");
    expect(html).toContain("AI 根据下面的数字写成，数字以表为准");
  });

  it("脚注按成文来源写", () => {
    expect(briefSourceText("ai")).toBe("AI 根据下面的数字写成，数字以表为准");
    expect(briefSourceText("rule")).toBe("按规则生成");
  });

  it("站内给了生成时刻：脚注说明之后新增的会话不算在内；分享网页不给就不写", () => {
    const html = renderToStaticMarkup(createElement(BriefText, { text: text(), refs: facts().refs, onRef: () => {}, asOf: "12-15 09:00" }));
    expect(html).toContain("按规则生成；生成于 12-15 09:00，之后新增的会话不算在内");
    expect(renderToStaticMarkup(createElement(BriefText, { text: text(), refs: facts().refs }))).not.toContain("生成于");
  });

  it("分享版整份不带站内链接和按钮", () => {
    const html = renderToStaticMarkup(createElement(BriefDocument, { facts: facts(), text: text(), team: null }));
    expect(html).not.toContain("<a");
    expect(html).not.toContain("href");
    expect(html).not.toContain("/voc");
    expect(html).not.toContain("<button");
    expect(html).toContain("Tiny 2 的连接故障连续两周翻倍");
    expect(html).toContain("最该处理的 1 件事");
    expect(html).toContain("交给 产品（张工）");
    expect(html).toContain("待认领");
    expect(html).toContain("3.2‰");
    expect(html).toContain("涉及 14 单 约 ¥12,400");
    expect(html).toContain("连上电脑几分钟就断");
    expect(html).toContain("充电口松动");
    expect(html).toContain("做不到");
  });

  it("团队版写明只列这个团队的事项；没有事项时写空状态", () => {
    expect(briefTeamVersion("product")).toBe("产品团队版");
    const html = renderToStaticMarkup(createElement(BriefDocument, { facts: facts({ team: "market", top: [] }), text: text(), team: "market" }));
    expect(html).toContain("市场团队版：只列交给这个团队的事项");
    expect(html).toContain("上周没有需要处理的突增，也没有持续偏高的问题。");
  });

  it("问题率算不了、金额对不上订单时不写数", () => {
    const top = facts().top[0];
    const html = renderToStaticMarkup(createElement(BriefDocument, { facts: facts({ top: [{ ...top, item: item({ latest: measure({ basis: "count", value: 16, base: 6, ratio: 2.7, n: null, interval: null, note: "发货不够" }), impact: null }) }] }), text: text(), team: null }));
    expect(html).toContain("16 段");
    expect(html).toContain("发货不够，按段数");
    expect(html).toContain("没对上订单");
  });
});
