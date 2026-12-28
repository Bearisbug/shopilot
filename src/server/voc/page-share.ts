// 市场、产品、售后整页的分享内容（FLOW-VOC、REQ-OPS-002）：分享那一刻的结论与几张表，只有名称和数字，不带编号、买家、店铺；
// 说法只带市场确认过的；原话按各页挑（市场看售前，产品看产品团队的类别，售后看售后），遮蔽规则同其他分享。
import { VOC_NO_PRODUCT, VOC_SHARE_QUOTES, VOC_SHARE_TO_LABEL, VOC_TEAM_LABEL, productsOf, type VocShareBody, type VocShareView } from "@/contracts/voc";
import { VOC_FEATURE_VERDICT, VOC_PAGE_TITLE, VOC_SCENE_VERDICT, VOC_WORK_LABEL, type VocMarketPage, type VocPageData, type VocPageShare, type VocReleaseEffect, type VocRivalCompare } from "@/contracts/voc-pages";
import type { VocMoney } from "@/contracts/voc-v2";
import { categoriesOf } from "@/server/issues/categories";
import { toShareView } from "./calc";
import { rangeLabel, resolveRange } from "./date-period";
import { pageOf } from "./pages";
import { maskedQuotes } from "./quotes";
import { counted, loadSegments, loadSpan, marketLabel, productRefs, type VocScope } from "./service";
import { categoryTeams, teamOf } from "./teams";

type Section = VocPageShare["sections"][number];
const DASH = "—";
/** 功能口碑带提到最多的前几个 */
const SHARE_FEATURES = 20;
const num = (n: number | null) => (n === null ? DASH : n.toLocaleString("en-US"));
const pct = (x: number | null) => (x === null ? DASH : `${Math.round(x * 100)}%`);
const money = (m: VocMoney | null) => (m && m.cny > 0 ? `约 ¥${Math.round(m.cny).toLocaleString("en-US")}` : DASH);
const section = (title: string, note: string | null, columns: string[], numeric: number[], rows: string[][]): Section[] => (rows.length ? [{ title, note, columns, numeric, rows }] : []);

const rivals = (rows: VocRivalCompare[]) =>
  section("和竞品怎么比", null, ["竞品", "提到", "上一段", "觉得我们好", "觉得对方好", "比得最多的"], [1, 2, 3, 4], rows.map((r) => [r.name, num(r.now), num(r.prev), r.small ? DASH : pct(r.us), r.small ? DASH : pct(r.them), r.aspects.slice(0, 3).map((a) => a.name).join("、") || DASH]));

/** 痛点 × 场景：场景按会话数取前几个，一行一个痛点 */
const SHARE_PAIN_SCENES = 6;
const painSection = (p: VocMarketPage) => {
  const scenes = p.scenes.slice(0, SHARE_PAIN_SCENES);
  return section("买家卡在哪", "一段会话可以提到几件事，各算一次；没说用途的只算进合计", ["痛点", "合计", ...scenes.map((s) => s.name)], [1, ...scenes.map((_, i) => i + 2)], p.pains.rows.map((r) => [r.name, num(r.total), ...scenes.map((s) => num(r.cells.find((c) => c.scene === s.scene)?.count ?? 0))]));
};

export const RELEASE_TEXT: Record<VocReleaseEffect["result"], string> = { better: "有用", same: "没有明显变化", worse: "更多了", wait: "还没满 2 周", small: "样本少" };

export function pageSections(p: VocPageData, productName: (id: string) => string): Section[] {
  if (p.page === "market")
    return [
      ...section("哪些场景值得推", "占比是占说出用途的会话；问完下单只算问完满 7 天的售前会话", ["场景", "会话", "上一段", "占比", "问完下单", "建议"], [1, 2, 3, 4], p.scenes.map((s) => [s.name, num(s.count), num(s.prev), pct(s.share), s.verdict === "small" ? DASH : pct(s.rate), VOC_SCENE_VERDICT[s.verdict]])),
      ...painSection(p),
      ...section("为什么问完没买", null, ["买家在意什么", "会话", "问完下单", "可以怎么做"], [1, 2], p.concerns.map((c) => [c.name, num(c.count), pct(c.rate), c.action])),
      ...section("各国有什么不同", null, ["市场", "会话", "上一段", "问完下单", "先做什么"], [1, 2, 3], p.markets.map((m) => [m.name, num(m.count), num(m.prev), pct(m.rate), m.advice])),
      ...rivals(p.rivals),
    ];
  if (p.page === "product")
    return [
      ...section("先改哪几件", "说清楚、新功能的金额是问了没买的估算成交额；要修的是售后金额", ["事情", "类型", "产品", "会话", "上一段", "金额"], [3, 4, 5], p.work.map((w) => [w.name, w.small ? `${VOC_WORK_LABEL[w.type]}（样本少）` : VOC_WORK_LABEL[w.type], w.productIds.map(productName).join("、") || "没认出产品", num(w.count), num(w.prev), money(w.amount)])),
      ...section("每个功能口碑怎样", "按提到的次数", ["功能", "产品", "来问", "夸", "抱怨", "判断"], [2, 3, 4], p.features.slice(0, SHARE_FEATURES).map((f) => [f.name, f.productName, num(f.ask), num(f.praise), num(f.complain), VOC_FEATURE_VERDICT[f.verdict]])),
      ...rivals(p.rivals),
      ...section("上次改的有没有用", null, ["改了什么", "产品", "日期", "改之前", "改之后", "结果"], [3, 4], p.releases.map((r) => [r.label, r.productName, r.day, r.before === null ? DASH : `${r.before}${r.basis === "rate" ? "‰" : " 段/周"}`, r.after === null ? DASH : `${r.after}${r.basis === "rate" ? "‰" : " 段/周"}`, RELEASE_TEXT[r.result]])),
    ];
  return [
    ...section("买家在哪一步来问", "平时是前 4 周折算成同样长的时段", ["哪一步", "会话", "平时", "问得最多的"], [1, 2], p.stages.map((s) => [s.name, num(s.count), num(s.usual), s.top.map((t) => `${t.name}（${t.count}）`).join("、") || DASH])),
    ...section("哪些可以不用来问", "同一买家 7 天内又来问同一类事", ["问题", "又来问的", "这类共有", "怎么少来", "谁来做"], [1, 2], p.avoid.map((a) => [a.name, num(a.repeat), num(a.total), a.act, VOC_TEAM_LABEL[a.team]])),
    ...section("解决得怎么样", `${p.solve.from} 至 ${p.solve.to} 的会话；一次解决是 7 天内没再来问同一类事`, ["问题", "会话", "AI 自己解决", "转人工", "一次解决", "平时"], [1, 2, 3, 4, 5], p.solve.rows.map((r) => [r.name, num(r.n), pct(r.ai), pct(r.handoff), r.small ? "样本少" : pct(r.once), pct(r.onceBase)])),
    ...section("为什么要退换", `${num(p.returns.total)} 段来谈退款或换货的里，${num(p.returns.reasons.known)} 段说了原因`, ["买家说的原因", "会话", "占比", "平时", "对得上订单", "没走售后", "先怎么做"], [1, 2, 3, 4, 5], p.returns.reasons.rows.map((r) => [r.name, num(r.count), pct(r.share), pct(r.usual), num(r.matched), num(r.kept), r.act])),
    ...section("退换怎么留住", "没走售后是到分享时还没有售后单的", ["原因", "要退款", "要换货", "对得上订单", "没走售后", "先怎么做"], [1, 2, 3, 4], p.returns.rows.map((r) => [r.name, num(r.refund), num(r.exchange), num(r.matched), num(r.kept), r.act])),
  ];
}

export async function pageShareView(scope: VocScope, q: Extract<VocShareBody, { kind: "page" }>, now = new Date()): Promise<VocShareView> {
  const range = resolveRange(scope.tz, q, now);
  const picked = productsOf(q);
  const f = { market: q.market, productIds: picked, categoryId: q.categoryId };
  const [p, { segs }, products, categories, teams] = await Promise.all([pageOf(scope, q.page, range, f, now), loadSegments(scope, loadSpan(range, scope.tz), undefined, now), productRefs(scope.merchantId), categoriesOf(scope.merchantId), categoryTeams(scope.merchantId)]);
  const nameOf = new Map(products.map((x) => [x.id, x.name]));
  const productName = (id: string) => (id === VOC_NO_PRODUCT ? "未识别产品" : (nameOf.get(id) ?? "已删除的产品"));
  const team = teamOf(categories, teams);
  const mine = segs.filter((s) => counted(s, f) && s.day >= range.from && s.day <= range.to && (!q.categoryId || s.categoryId === q.categoryId) && (q.page === "market" ? s.stage === "presale" : q.page === "product" ? team(s.categoryId) === "product" : s.stage === "aftersale"));
  const filters = [
    picked && `产品：${picked.map(productName).join("、")}`,
    q.market && `市场：${marketLabel(q.market)}`,
    q.categoryId && `问题：${categories.find((c) => c.id === q.categoryId)?.name ?? "已删除的类别"}`,
    q.shopId && "只看一家店铺",
  ].filter(Boolean);
  const page: VocPageShare = {
    page: q.page,
    findings: p.findings.map(({ tag, tone, title, proof, act }) => ({ tag, tone, title, proof, act })),
    sections: pageSections(p, productName),
    says: p.page === "market" ? p.scenes.flatMap((s) => (s.say?.confirmed ? [{ scene: s.name, title: s.say.title, image: s.say.image, video: s.say.video, avoid: s.say.avoid }] : [])) : [],
    quotes: await maskedQuotes(scope, mine, VOC_SHARE_QUOTES),
  };
  const view = toShareView({
    kind: "page",
    periodLabel: rangeLabel(range),
    filterLabel: filters.length ? filters.join("，") : null,
    generatedAt: now,
    weeks: [],
    total: p.segments,
    prevTotal: null,
    categories: [],
    products: [],
    markets: [],
    categoryNames: {},
    productNames: {},
    page,
    to: q.recipients.map((x) => VOC_SHARE_TO_LABEL[x]),
  });
  return { ...view, title: `买家之声 · ${VOC_PAGE_TITLE[q.page]}` };
}
