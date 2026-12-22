// 买家之声周简报与中文提问的契约（voc2 方案 §9.2）：线 B 写，页面读。
import { z } from "zod";
import { ISSUE_APPEAL_CODES } from "./issues";
import { day, market, productIds, productRef, uuid, VOC_TEAMS, vocMonth, vocQueryBase, type VocTeam, type VocUnmatchedReasons } from "./voc";
import { VOC_SCENE_CODES, type VocSceneCode } from "./voc-insights";
import type { VocItem, VocMeasure, VocMoney, VocQuoteRef, VocReliability } from "./voc-v2";

/** 事实包里可被引用的一条：id 形如 i1（事项）、m3（升降）、e1（新冒出来的）、n2（需求）、f1（功能）、c1（顾虑）、t1（合计）、q5（原话） */
export type VocFactRef = { id: string; kind: "item" | "mover" | "emerging" | "need" | "feature" | "concern" | "total" | "quote"; label: string; href: string };

export type VocMover = { ref: string; key: string; name: string; basis: "rate" | "count"; now: number; base: number; ratio: number | null; count: number };
export type VocBriefFacts = {
  week: { start: string; end: string };
  scopeLabel: string;
  team: VocTeam | null;
  totals: {
    ref: string;
    segments: VocMeasure;
    rate: VocMeasure;
    refundIntent: { count: number; share: number; baseShare: number | null };
    handoff: { now: number; base: number | null };
    /** 到这一周为止的近 8 周，早的在前：首屏四个关键数的迷你线用；问题率算不了的周为 null */
    weekly?: Array<{ start: string; label: string; segments: number; rate: number | null; handoff: number | null }>;
  };
  /** 按 §6.4 排好的前几件，每件带排在这里的理由和提示（同类目没一起升、整列偏高、转人工明显升了） */
  top: Array<{ ref: string; rank: number; item: VocItem; reason: string; hints: string[]; quotes: Array<{ ref: string } & VocQuoteRef> }>;
  movers: { up: VocMover[]; down: VocMover[] };
  emerging: Array<{ ref: string; kind: "sub" | "need" | "cluster"; name: string; count: number; href: string }>;
  /** 以下三项按近 4 周 */
  wants: Array<{ ref: string; needId: string; name: string; now: number; prev: number; cannot: boolean }>;
  complaints: Array<{ ref: string; featureId: string | null; name: string; product: string; now: number; prev: number }>;
  concerns: Array<{ ref: string; code: string; name: string; rate: number; avg: number; lost: { orders: number; amount: VocMoney } | null }>;
  follow: { unclaimed: number; doing: number; awaitingReview: number; recent: Array<{ title: string; text: string; at: string }> };
  quality: { unextracted: number; unmatchedShare: number; unmatchedReasons: VocUnmatchedReasons; otherShare: number; otherBaseShare: number | null; legacy: number; approxShippedShare: number; duplicates: number; corrected: number };
  refs: VocFactRef[];
};
export type VocBriefText = {
  headline: string;
  points: Array<{ text: string; refs: string[] }>;
  actions: Array<{ item: string; text: string }>;
  source: "ai" | "rule";
  model: string | null;
  generatedAt: string;
};
export type VocBrief = {
  week: { start: string; end: string };
  /** 可选的周：最近 26 个完整周里有数据的，新的在前 */
  weeks: string[];
  facts: VocBriefFacts;
  text: VocBriefText;
  /** AI 版还在生成（页面先显示规则版并轮询） */
  generating: boolean;
  regenerateLeft: number;
  canRegenerate: boolean;
};
export const VOC_BRIEF = { regeneratePerWeek: 3, scopesPerWeek: 10, headlineMax: 40, pointMax: 60, pointsMin: 2, pointsMax: 4 } as const;

export const VOC_ASK_METRICS = ["segments", "rate", "share", "handoff", "intent", "appeal", "amount", "afterSales", "feature", "need", "rival", "presaleRate", "scene", "spike", "quotes", "concern"] as const;
export const VOC_ASK_GROUPS = ["none", "week", "category", "subcategory", "product", "sku", "market", "shop", "appeal", "feature", "need", "rival", "concern", "scene", "productCategory"] as const;
export const VOC_ASK_LIMIT = { chars: 200, perMemberDay: 50, perMerchantDay: 300 } as const;

/** 提问的时段：最近几个完整周、起止日或一个自然月 */
export const vocAskPeriod = z.union([z.object({ weeks: z.number().int().min(1).max(26) }), z.object({ from: day, to: day }), z.object({ month: vocMonth })]);
export const vocAskScene = z.enum(VOC_SCENE_CODES as [VocSceneCode, ...VocSceneCode[]]);

/** 模型的输出：只有查询意图 */
export const vocAskIntent = z.object({
  supported: z.boolean(),
  /** supported = false 时的一句理由 */
  reason: z.string().max(80).nullable(),
  metric: z.enum(VOC_ASK_METRICS).nullable(),
  group: z.enum(VOC_ASK_GROUPS).nullable(),
  period: vocAskPeriod.nullable(),
  /** 和哪段时间比：另一个时段，或 "prev"（紧挨着本期、天数相同的前一段）；不比为 null 或不给 */
  compare: z.union([z.literal("prev"), vocAskPeriod]).nullable().optional(),
  filters: z.object({
    productIds: z.array(uuid).max(5), categoryIds: z.array(uuid).max(5), subcategoryIds: z.array(uuid).max(5),
    markets: z.array(market).max(8), shopIds: z.array(uuid).max(10),
    appeal: z.enum(ISSUE_APPEAL_CODES).nullable(), attitude: z.enum(["ask", "praise", "complain"]).nullable(),
    stage: z.enum(["presale", "insale", "aftersale"]).nullable(),
    /** 只算买家说到这些使用场景的会话 */
    scenes: z.array(vocAskScene).max(3).optional(),
  }),
  /** ratio：按比前一段（紧挨着、天数相同）的倍数排 */
  sort: z.enum(["value", "ratio", "time"]).nullable(),
  limit: z.number().int().min(1).max(20).nullable(),
  wantQuotes: z.boolean(),
  /** 拿不准指的是哪个：让用户选 */
  ambiguous: z.array(z.object({ text: z.string(), options: z.array(z.object({ id: z.string(), name: z.string() })).max(5) })).max(2),
  suggestions: z.array(z.string().max(40)).max(3),
});
export type VocAskIntent = z.infer<typeof vocAskIntent>;

export const vocAskBody = z.object({ question: z.string().trim().min(2).max(VOC_ASK_LIMIT.chars), context: vocQueryBase.partial() }).strict();
/** 改了「我是这样理解的」标签后重算：不调模型 */
export const vocAskRerun = z.object({ intent: vocAskIntent }).strict();

export type VocAskAnswer = {
  id: string;
  question: string;
  status: "ok" | "unsupported" | "empty" | "failed";
  /** 回答的那句话（程序按句式拼）；unsupported、failed 时是说明 */
  sentence: string;
  intent: VocAskIntent | null;
  /** 「我是这样理解的」：可改的标签 */
  chips: Array<{ field: "period" | "scope" | "product" | "category" | "metric" | "group" | "other"; label: string; value: string }>;
  /** 校验时丢掉的、名称表里查不到的东西 */
  dropped: string[];
  /** compare：两段时间对比，series 依次是本期和对比的那段，点按名称一一对应 */
  view: { type: "stat" | "bar" | "line" | "table" | "compare"; unit: string; series?: Array<{ name: string; points: Array<{ x: string; y: number | null }> }> } | null;
  table: { columns: Array<{ key: string; label: string; unit: string | null; metric: string | null; numeric: boolean }>; rows: Array<Record<string, string | number | null> & { href?: string }> } | null;
  quotes: VocQuoteRef[];
  /** 样本与可靠程度 */
  sample: { segments: number; reliability: VocReliability; note: string | null };
  metrics: string[];
  links: { explore: string | null; evidence: string | null };
  suggestions: string[];
  createdAt: string;
};
export type VocAskHistory = { items: Array<{ id: string; question: string; status: VocAskAnswer["status"]; createdAt: string }>; suggested: string[]; left: { member: number; merchant: number } };

/** GET /voc/brief：week 是那周周一，缺省最近一个完整周；带了 market、shopId、productIds、categoryId 任一筛选时只给规则版，不存、不生成 AI 版 */
export const vocBriefQuery = z.object({
  week: day.optional(),
  team: z.enum(VOC_TEAMS).optional(),
  market: market.optional(),
  shopId: uuid.optional(),
  productId: productRef.optional(),
  productIds: productIds.optional(),
  categoryId: uuid.optional(),
});
export type VocBriefQuery = z.infer<typeof vocBriefQuery>;
/** 管理员重新生成某一周（可选某个团队版）的周简报 */
export const vocBriefRegenerate = z.object({ week: day, team: z.enum(VOC_TEAMS).optional() }).strict();

/** 指标能按什么分组（§7.4 允许的组合）；不在表里的组合一律回答「查不了」 */
export const VOC_ASK_SHAPES: Record<(typeof VOC_ASK_METRICS)[number], ReadonlyArray<(typeof VOC_ASK_GROUPS)[number]>> = {
  segments: ["none", "week", "category", "subcategory", "product", "market", "shop"],
  rate: ["none", "week", "category", "subcategory", "product", "market", "shop"],
  handoff: ["none", "week", "category", "subcategory", "product", "market", "shop"],
  share: ["category", "subcategory", "appeal"],
  intent: ["none", "week", "product", "market", "category"],
  appeal: ["none", "week", "product", "market", "category"],
  amount: ["none", "category", "product", "sku", "market"],
  afterSales: ["none", "category", "product", "sku", "market"],
  feature: ["feature", "product"],
  need: ["need", "product"],
  rival: ["rival", "product"],
  presaleRate: ["concern", "market"],
  scene: ["scene", "productCategory", "product"],
  spike: ["none"],
  quotes: ["none"],
  concern: ["concern", "product", "market"],
};
export type VocAskMetric = (typeof VOC_ASK_METRICS)[number];
export type VocAskGroup = (typeof VOC_ASK_GROUPS)[number];
export const VOC_ASK_METRIC_LABEL: Record<VocAskMetric, string> = {
  segments: "问题会话",
  rate: "问题率",
  share: "占比",
  handoff: "转人工比例",
  intent: "想退款或换货",
  appeal: "诉求",
  amount: "涉及金额",
  afterSales: "售后单",
  feature: "功能口碑",
  need: "买家想要的",
  rival: "竞品",
  presaleRate: "满 7 天下单率",
  scene: "使用场景",
  spike: "突增",
  quotes: "买家原话",
  concern: "售前顾虑",
};
export const VOC_ASK_GROUP_LABEL: Record<VocAskGroup, string> = {
  none: "不分组",
  week: "按周",
  category: "按问题类别",
  subcategory: "按二级",
  product: "按产品",
  sku: "按 SKU",
  market: "按市场",
  shop: "按店铺",
  appeal: "按诉求",
  feature: "按功能",
  need: "按需求",
  rival: "按竞品",
  concern: "按售前顾虑",
  scene: "按场景",
  productCategory: "按类目",
};
/** 页面的固定例子（也是替身认得的问题） */
export const VOC_ASK_EXAMPLES = ["上周泰国退款最多的是哪个产品", "近 4 周买家抱怨最多的功能", "买家都拿我们和谁比"] as const;
export const vocAskFeedback = z.object({ feedback: z.enum(["up", "down"]) }).strict();
