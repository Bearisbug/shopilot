// 买家之声周简报与中文提问的契约（voc2 方案 §9.2）：线 B 写，页面读。
import { z } from "zod";
import { ISSUE_APPEAL_CODES } from "./issues";
import { day, market, uuid, vocMonth, vocQueryBase, type VocTeam, type VocUnmatchedReasons } from "./voc";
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

export const VOC_ASK_METRICS = ["segments", "rate", "share", "handoff", "intent", "appeal", "amount", "afterSales", "feature", "need", "rival", "presaleRate", "scene", "spike", "quotes"] as const;
export const VOC_ASK_GROUPS = ["none", "week", "category", "subcategory", "product", "sku", "market", "shop", "appeal", "feature", "need", "rival", "concern", "scene", "productCategory"] as const;
export const VOC_ASK_LIMIT = { chars: 200, perMemberDay: 50, perMerchantDay: 300 } as const;

/** 模型的输出：只有查询意图 */
export const vocAskIntent = z.object({
  supported: z.boolean(),
  /** supported = false 时的一句理由 */
  reason: z.string().max(80).nullable(),
  metric: z.enum(VOC_ASK_METRICS).nullable(),
  group: z.enum(VOC_ASK_GROUPS).nullable(),
  period: z.union([z.object({ weeks: z.number().int().min(1).max(26) }), z.object({ from: day, to: day }), z.object({ month: vocMonth })]).nullable(),
  filters: z.object({
    productIds: z.array(uuid).max(5), categoryIds: z.array(uuid).max(5), subcategoryIds: z.array(uuid).max(5),
    markets: z.array(market).max(8), shopIds: z.array(uuid).max(10),
    appeal: z.enum(ISSUE_APPEAL_CODES).nullable(), attitude: z.enum(["ask", "praise", "complain"]).nullable(),
    stage: z.enum(["presale", "insale", "aftersale"]).nullable(),
  }),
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
  view: { type: "stat" | "bar" | "line" | "table"; unit: string; series?: Array<{ name: string; points: Array<{ x: string; y: number | null }> }> } | null;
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
