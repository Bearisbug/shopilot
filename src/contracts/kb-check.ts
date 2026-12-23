import { z } from "zod";
import { CONDITION_MODES, zCardConditions, zCardContent, type CardContent, type CardStatus, type ConditionMode } from "./cards";
import { zUuid } from "./common";
import { TRANSLATE_TARGETS } from "./conversations";
import { QA_ANSWER_MAX, qaBody, zMarkets, type KnowledgeMarket, type QaBody, type QaStage, type QaStatus, type QaVariant } from "./knowledge";
import { charCount, type QuickReplyLang } from "./reception";

// 知识库检查页（DESIGN §8.8 API-KB-058 至 API-KB-069，REQ-KB-020 至 REQ-KB-023）：语种覆盖、经验卡使用、重复内容、提交修改、操作记录。

/** 余弦相似度到这个数才算看着像重复 */
export const DUP_MIN: Record<DupKind, number> = { qa: 0.88, card: 0.85 };
/** 写新内容时提示相近内容的下限：比重复松一点，让人看一眼 */
export const SIMILAR_MIN: Record<DupKind, number> = { qa: 0.8, card: 0.78 };
export const SIMILAR_MAX = 3;
/** 每次最多让 AI 补几条外语版 */
export const VARIANT_DRAFT_MAX = 20;
export const KB_NOTE_MAX = 200;
export const KB_APPEND_MAX = 500;
/** 检查页的数看近多少天 */
export const KB_CHECK_DAYS = 30;

export const DUP_KINDS = ["qa", "card"] as const;
export type DupKind = (typeof DUP_KINDS)[number];
export type Side = "a" | "b";

// ── 改动 ──

const zPair = { kind: z.enum(DUP_KINDS), a: zUuid, b: zUuid };
const zSide = z.enum(["a", "b"]);
const zAppend = z
  .string()
  .trim()
  .refine((s) => charCount(s) >= 1, "请写要补的那句话")
  .refine((s) => charCount(s) <= KB_APPEND_MAX, `最多 ${KB_APPEND_MAX} 个字`);

/**
 * 检查页能做的改动，直接改和提交修改共用：merge 合并两条，keep 只留一条、下架另一条，distinct 标「不是重复」，archive 下架，
 * card_edit / qa_edit 整条内容，append 给回复补一句
 */
export const zKbChange = z.discriminatedUnion("t", [
  z.object({ t: z.literal("merge"), ...zPair, keep: zSide }),
  z.object({ t: z.literal("keep"), ...zPair, keep: zSide }),
  z.object({ t: z.literal("distinct"), ...zPair }),
  z.object({ t: z.literal("archive"), kind: z.enum(DUP_KINDS), id: zUuid }),
  z.object({ t: z.literal("card_edit"), id: zUuid, card: zCardContent }),
  z.object({ t: z.literal("qa_edit"), id: zUuid, qa: qaBody }),
  z.object({ t: z.literal("append"), id: zUuid, text: zAppend }),
]);
export type KbChange =
  | { t: "merge"; kind: DupKind; a: string; b: string; keep: Side }
  | { t: "keep"; kind: DupKind; a: string; b: string; keep: Side }
  | { t: "distinct"; kind: DupKind; a: string; b: string }
  | { t: "archive"; kind: DupKind; id: string }
  | { t: "card_edit"; id: string; card: CardContent }
  | { t: "qa_edit"; id: string; qa: QaBody }
  | { t: "append"; id: string; text: string };

/** 看到的版本：内容 ID → 版本号，写之前逐条核对 */
const zVersions = z.record(zUuid, z.number().int().min(1));
export type KbVersions = z.infer<typeof zVersions>;

/** API-KB-062：直接改 */
export const kbActionBody = z.object({ change: zKbChange, versions: zVersions });
/** API-KB-063：另存一份只给本国用 */
export const cardForkBody = z.object({
  version: z.number().int().min(1),
  markets: zMarkets.refine((m) => !m.includes("ALL"), "请选具体的国家"),
  conditions: zCardConditions.optional(),
  conditionMode: z.enum(CONDITION_MODES).optional(),
});
export type CardForkBody = z.infer<typeof cardForkBody>;
/** API-KB-064：提交修改 */
export const kbSubmitBody = z.object({ change: zKbChange, versions: zVersions, note: z.string().trim().max(KB_NOTE_MAX, `最多 ${KB_NOTE_MAX} 个字`).optional() });
export type KbSubmitBody = z.infer<typeof kbSubmitBody>;
/**
 * API-KB-065：处理提交来的修改。pass 带上当时看到的内容版本；内容在提交之后变过时还要 confirmed，
 * return 要写原因；withdraw 只有提交人能用
 */
export const kbReviewBody = z
  .object({
    action: z.enum(["pass", "return", "withdraw"]),
    version: z.number().int().min(1),
    versions: zVersions.optional(),
    confirmed: z.boolean().optional(),
    reason: z.string().trim().max(KB_NOTE_MAX, `原因最多 ${KB_NOTE_MAX} 个字`).optional(),
  })
  .refine((b) => b.action !== "return" || !!b.reason, { message: "请写退回的原因", path: ["reason"] })
  .refine((b) => b.action !== "pass" || !!b.versions, { message: "缺少内容版本", path: ["versions"] });
export type KbReviewBody = z.infer<typeof kbReviewBody>;
export const kbChangesQuery = z.object({ box: z.enum(["review", "mine"]).default("review") });

/** 提交时那条内容的样子：判断之后有没有变过，逐项合并时当基准 */
export type KbChangeBase = { kind: DupKind; id: string; version: number; status: string; name: string; qa?: QaBody; card?: CardContent };

/** 撤销一条内容要还原什么：版本与状态都和改完时一样才还原 */
/** ref：只是跟着改了关联的问答，撤销时不按适用国家判权限 */
export type KbUndoItem = { kind: DupKind; id: string; version: number; status: string; ref?: true; before: { status: string; qa?: QaSnapshot; card?: CardContent } };
export type QaSnapshot = { questions: string[]; answer: string; answerVariants: QaVariant[]; productIds: string[]; stage: QaStage; markets: KnowledgeMarket[]; tags: string[] };
export type KbUndo = {
  items?: KbUndoItem[];
  /** 合并问答时从下架那条改挂到保留那条的快捷回复 */
  quick?: { from: string; to: string; ids: string[] };
  distinct?: { pairId: string };
  /** AI 补外语版：撤掉还没处理的 */
  drafts?: { lang: string; qaIds: string[] };
  /** 退回提交来的修改：撤销后回到等审 */
  returned?: boolean;
};
export type KbOp = { id: string; title: string; memberName: string | null; mine: boolean; at: string; undoneAt: string | null };
/** API-KB-067：操作记录，近 30 天，最多 100 条 */
export type KbOpList = { items: KbOp[] };
export type KbOpResult = { op: KbOp };

// ── 语种覆盖（API-KB-059、API-KB-060） ──

export const kbCoverageQuery = z.object({
  lang: z.enum(TRANSLATE_TARGETS).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(20),
  /** 直达某条：保证它在返回里 */
  item: zUuid.optional(),
});
export type KbCoverageQuery = z.infer<typeof kbCoverageQuery>;
export const kbDraftBody = z.object({
  lang: z.enum(TRANSLATE_TARGETS),
  ids: z.array(zUuid).min(1, "请先勾选").max(VARIANT_DRAFT_MAX, `每次最多 ${VARIANT_DRAFT_MAX} 条`).refine((a) => new Set(a).size === a.length, "不能重复"),
});
export type KbDraftBody = z.infer<typeof kbDraftBody>;
export type KbDraftResult = { op: KbOp | null; queued: number; skipped: number };
export type KbLangRow = { lang: QuickReplyLang; live: number; review: number; missing: number; total: number; pct: number };
export type KbGap = {
  id: string;
  version: number;
  question: string;
  answer: string;
  stage: QaStage;
  products: string[];
  langs: QuickReplyLang[];
  /** 近 30 天被带进 AI 出稿的次数 */
  hits: number;
  job: { status: "queued" | "running" | "failed"; error: string | null } | null;
};
export type KbWaiting = {
  id: string;
  version: number;
  lang: QuickReplyLang;
  question: string;
  answer: string;
  text: string;
  back: string | null;
  diffs: string[];
  from: "ai" | "merge" | "member";
  byName: string | null;
  note: string | null;
  /** 主回复在这一版写好之后又改过 */
  outdated: boolean;
  hits: number;
};
export type KbCoverage = {
  lang: QuickReplyLang | null;
  langs: KbLangRow[];
  /** 这种语言缺的，次数多的在前 */
  items: KbGap[];
  missing: number;
  missingHits: number;
  /** 任何外语版都没有的 */
  bare: { count: number; hits: number };
  totalHits: number;
  waiting: KbWaiting[];
};

// ── 经验卡使用（API-KB-061） ──

export type KbCardUse = {
  id: string;
  version: number;
  title: string;
  stage: QaStage;
  markets: KnowledgeMarket[];
  conditions: string[];
  conditionMode: ConditionMode;
  steps: number;
  products: string[];
  publishedAt: string | null;
  calls: number;
  /** 有结果的调用满 30 次才有 */
  successRate: number | null;
  /** 发布不足 30 天 */
  fresh: boolean;
  /** 另存出来的那几份各给哪些国家用；原卡在这些国家不再使用 */
  forks: Array<{ id: string; markets: KnowledgeMarket[] }>;
  forkedFrom: string | null;
  /** 本人能直接改 */
  direct: boolean;
};
export type KbCardUsage = { items: KbCardUse[]; zero: number; zeroFresh: number; calls: number };

// ── 重复内容（API-KB-066） ──

export type DupAdvice = { do: "merge" | "check" | "distinct"; keep: Side | null; why: string };
export type DupScanStats = { candidates: number; advised: number; reused: number; failed: number; unembedded: number; truncated: number };
export type DupItem = {
  id: string;
  version: number;
  /** 问答的第一个问法，或卡的标题 */
  name: string;
  questions: string[];
  answer: string;
  conditions: string[];
  conditionMode: ConditionMode;
  steps: number;
  stage: QaStage;
  markets: KnowledgeMarket[];
  products: string[];
  langs: QuickReplyLang[];
  /** 近 30 天带进出稿（问答）或调用（卡）的次数 */
  hits: number;
  publishedAt: string | null;
  /** 挂着这条问答的经验卡张数 */
  usedByCards: number;
};
export type DupPair = { id: string; kind: DupKind; similarity: number; a: DupItem; b: DupItem; advice: DupAdvice | null; adviceState: "ready" | "pending" | "failed" | "changed"; direct: boolean };
export type DupScan = { status: "running" | "done" | "failed"; trigger: "weekly" | "manual"; at: string; finishedAt: string | null; error: string | null; stats: DupScanStats | null };
export type DupList = { items: DupPair[]; counts: Record<DupKind, number>; scan: DupScan | null };
export const kbDupQuery = z.object({ kind: z.enum(DUP_KINDS).optional() });

// ── 我的范围（API-KB-058） ──

export type KbScope = {
  level: "suggest" | "local" | "shared";
  /** 负责店铺的国家；null = 不限（管理员） */
  markets: KnowledgeMarket[] | null;
  langs: QuickReplyLang[];
  /** 商户没断开的店铺按国家数 */
  shops: Array<{ market: string; count: number }>;
  hasShops: boolean;
  /** 等我审的提交 */
  waiting: number;
};

// ── 提交来的修改 ──

/** 逐项列出改了什么；changed = 提交之后这一项被别人改过，通过会用提交的内容盖掉 */
export type KbChangeLine = { label: string; before: string | null; after: string; changed: boolean };
export type KbChangeView = {
  id: string;
  title: string;
  note: string | null;
  byName: string | null;
  mine: boolean;
  at: string;
  status: "open" | "passed" | "returned" | "withdrawn";
  reason: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  version: number;
  t: KbChange["t"];
  /** 涉及的内容现在的版本，通过时原样带回来 */
  versions: KbVersions;
  /** 提交之后原内容变过 */
  stale: boolean;
  /** 原内容已下架或删除，不能再通过；写原因 */
  gone: string | null;
  lines: KbChangeLine[];
  /** 影响哪些国家；null = 全部站点共用 */
  markets: KnowledgeMarket[] | null;
  link: string | null;
  /** 本人能审 */
  canReview: boolean;
};
export type KbChangeList = { items: KbChangeView[] };

// ── 保存前查重（API-KB-068） ──

export const kbSimilarBody = z
  .object({
    kind: z.enum(DUP_KINDS),
    questions: z.array(z.string().trim().max(200)).max(20).optional(),
    title: z.string().trim().max(100).optional(),
    conditions: z.array(z.string().trim().max(200)).max(20).optional(),
  })
  .refine((b) => (b.kind === "qa" ? b.questions?.some(Boolean) : !!b.title), "没有可比对的内容");
export type KbSimilarBody = z.infer<typeof kbSimilarBody>;
export type KbSimilarItem = { kind: DupKind; id: string; name: string; detail: string; similarity: number; status: QaStatus | CardStatus | "learning" };
/** checked = false：向量服务没响应，这次没查成 */
export type KbSimilar = { items: KbSimilarItem[]; checked: boolean };

/** 回复上限：补一句后也不能超 */
export const appendAnswer = (answer: string, text: string) => `${answer}\n${text}`;
export const answerFits = (s: string) => charCount(s) <= QA_ANSWER_MAX;
