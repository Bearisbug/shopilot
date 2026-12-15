// 质检契约（FLOW-QUALITY、REQ-OPS-001）：抽样口径、平台规则、事实初判与组长复核的取值表，接口返回形状与提交校验。
// 首版用于辅导，不打分、不计入考核；没检查过或没有依据的样本不算合格，也不进正确率。
import { z } from "zod";
import type { PlatformKey } from "./shops";

/** 每人每天最多抽几段、全队（当前商户）每天最多抽几段 */
export const QUALITY_PER_PERSON = 5;
export const QUALITY_TEAM_CAP = 40;
/** 打开质检页时补抽最近几天；某天结束满几小时才抽（给「12 小时未回复」留足时间） */
export const QUALITY_LOOKBACK_DAYS = 7;
export const QUALITY_SETTLE_HOURS = 12;
/** 复核说明的字数上限 */
export const QUALITY_NOTE_MAX = 500;

export const QUALITY_RULES = ["off_platform", "review_incentive", "abusive", "no_reply_12h"] as const;
export type QualityRuleId = (typeof QUALITY_RULES)[number];

export const QUALITY_RULE_INFO: Record<QualityRuleId, { name: string; what: string; how: string }> = {
  off_platform: {
    name: "站外引导",
    what: "让买家加 WhatsApp、Telegram、微信等，留电话号码或邮箱，发站外链接",
    how: "按应用名、电话号码、邮箱和链接格式识别；Shopee、TikTok 自己的链接不算",
  },
  review_incentive: {
    name: "索要好评",
    what: "用返现、优惠券、赠品换好评，或要求买家改差评、删差评",
    how: "同一句里同时出现好评类词和优惠类词，或出现改差评、删差评",
  },
  abusive: {
    name: "辱骂与不当用语",
    what: "辱骂、歧视、威胁买家",
    how: "按中文、英文、马来语禁词表匹配",
  },
  no_reply_12h: {
    name: "12 小时未回复",
    what: "买家发消息后 12 小时内没有任何回复，AI 回复也算回复",
    how: "按消息时间算；客服点了结束的会话段，最后一条回复之后买家说的话不算",
  },
};

export const FACT_STATUSES = ["pending", "checked", "no_basis", "failed"] as const;
export type QualityFactStatus = (typeof FACT_STATUSES)[number];
export const FACT_VERDICTS = ["pass", "fail", "unsure"] as const;
export type QualityFactVerdict = (typeof FACT_VERDICTS)[number];

export const REVIEW_RULE_RESULTS = ["confirmed", "dismissed"] as const;
export type QualityReviewRule = (typeof REVIEW_RULE_RESULTS)[number];
export const REVIEW_FACT_RESULTS = ["correct", "incorrect", "no_basis"] as const;
export type QualityReviewFact = (typeof REVIEW_FACT_RESULTS)[number];
export const ATTRIBUTIONS = ["person", "team", "knowledge", "ai"] as const;
export type QualityAttribution = (typeof ATTRIBUTIONS)[number];

export const REVIEW_RULE_LABEL: Record<QualityReviewRule, string> = { confirmed: "确认违规", dismissed: "规则误判" };
export const REVIEW_FACT_LABEL: Record<QualityReviewFact, string> = { correct: "答对了", incorrect: "答错了", no_basis: "没有依据，判不了" };
export const ATTRIBUTION_LABEL: Record<QualityAttribution, string> = {
  person: "这位客服答错了",
  team: "多名客服犯同样的错",
  knowledge: "知识错了或缺了",
  ai: "AI 没按知识回答",
};
export const FACT_VERDICT_LABEL: Record<QualityFactVerdict, string> = { pass: "合格", fail: "不合格", unsure: "拿不准" };

/** 本方消息的来源：AI 草稿原样发出、改后发出由草稿记录判断 */
export type QualityReplySource = "human" | "ai_draft_as_is" | "ai_draft_edited" | "ai_auto" | "platform_human";
export const REPLY_SOURCE_LABEL: Record<QualityReplySource, string> = {
  human: "人工撰写",
  ai_draft_as_is: "AI 草稿原样发出",
  ai_draft_edited: "AI 草稿改后发出",
  ai_auto: "AI 自动发送",
  platform_human: "平台后台发出",
};

export type QualityRuleHit = {
  rule: QualityRuleId;
  messageId: string;
  senderRole: "buyer" | "agent" | "ai" | "platform_human";
  excerpt: string;
  at: string;
};

export type QualityEvidence = { n: number; qaId: string; question: string; answer: string };

export type QualityFact = {
  status: QualityFactStatus;
  /** 只有 status = checked 时有值 */
  verdict: QualityFactVerdict | null;
  reason: string | null;
  evidence: QualityEvidence[];
  messageId: string | null;
  checkedAt: string | null;
  error: string | null;
};

export type QualityReview = {
  rule: QualityReviewRule | null;
  fact: QualityReviewFact;
  attribution: QualityAttribution | null;
  note: string | null;
  reviewerName: string;
  reviewedAt: string;
};

export type QualityShopRef = { id: string; name: string; platform: PlatformKey; market: string };

export type QualitySampleItem = {
  id: string;
  day: string;
  shop: QualityShopRef;
  buyerName: string;
  memberId: string | null;
  memberName: string | null;
  segmentEndedAt: string;
  ruleHits: number;
  fact: { status: QualityFactStatus; verdict: QualityFactVerdict | null };
  review: QualityReview | null;
};

export type QualitySampleList = {
  days: number;
  view: "todo" | "done";
  items: QualitySampleItem[];
  counts: { todo: number; done: number };
};

export type QualityMessage = {
  id: string;
  from: "buyer" | "agent" | "ai" | "platform_human" | "platform_bot" | "system";
  senderName: string | null;
  type: string;
  text: string | null;
  translation: string | null;
  at: string;
  /** 本方消息的来源；买家与系统消息为 null */
  source: QualityReplySource | null;
};

export type QualitySampleDetail = QualitySampleItem & {
  conversationId: string;
  segmentStartedAt: string;
  segmentEndReason: string | null;
  transcript: QualityMessage[];
  /** 会话段消息超过上限时只给前面这些 */
  transcriptTruncated: boolean;
  rules: QualityRuleHit[];
  factDetail: QualityFact;
  /** 这段能选哪些归属：没有 AI 发出或 AI 草稿的段不能选「AI」 */
  attributions: QualityAttribution[];
  /** 初判指出的回复按它的来源建议归属：AI 发出或 AI 草稿原样发出的归 AI，其余归本人 */
  suggestedAttribution: QualityAttribution;
  version: number;
  canReview: boolean;
  /** 不能复核的原因（自己被抽的样本、员工身份） */
  cannotReviewReason: string | null;
};

export type QualityMemberRow = {
  memberId: string;
  name: string;
  sampled: number;
  reviewed: number;
  correct: number;
  incorrect: number;
  noBasis: number;
  ruleConfirmed: number;
};

export type QualityOverview = {
  days: number;
  from: string;
  to: string;
  scopeLabel: string;
  totals: {
    sampled: number;
    reviewed: number;
    pending: number;
    correct: number;
    incorrect: number;
    noBasis: number;
    ruleHitSamples: number;
    ruleConfirmed: number;
    ruleDismissed: number;
    /** 待复核里 AI 初判不合格的、还没初判或初判失败的 */
    pendingAiFail: number;
    pendingUnchecked: number;
  };
  /** 答对 /（答对 + 答错）；没有复核过有依据的样本时为 null，不显示成 100% */
  correctRate: number | null;
  members: QualityMemberRow[];
  daily: Array<{ day: string; sampled: number; reviewed: number }>;
  sampling: { perPerson: number; teamCap: number; settleHours: number };
};

export type QualityMineItem = {
  id: string;
  day: string;
  shop: QualityShopRef;
  buyerName: string;
  segmentEndedAt: string;
  review: QualityReview;
  rules: QualityRuleHit[];
  evidence: QualityEvidence[];
  /** 平台规则确认违规，或事实答错且归到本人 */
  needsAttention: boolean;
};

export type QualityMine = {
  days: number;
  totals: { reviewed: number; correct: number; incorrect: number; noBasis: number; ruleConfirmed: number; needsAttention: number };
  correctRate: number | null;
  items: QualityMineItem[];
};

const zDays = z.enum(["7", "30"]).default("7").transform(Number);

export const qualityListQuery = z.object({ view: z.enum(["todo", "done"]).default("todo"), days: zDays });
export type QualityListQuery = z.infer<typeof qualityListQuery>;

export const qualityOverviewQuery = z.object({ days: zDays });

export const qualityReviewBody = z
  .object({
    version: z.number().int().positive(),
    rule: z.enum(REVIEW_RULE_RESULTS).nullable(),
    fact: z.enum(REVIEW_FACT_RESULTS),
    attribution: z.enum(ATTRIBUTIONS).nullable(),
    note: z.string().trim().max(QUALITY_NOTE_MAX, `说明最多 ${QUALITY_NOTE_MAX} 个字。`),
  })
  .superRefine((b, ctx) => {
    if (b.fact === "incorrect" && !b.attribution) ctx.addIssue({ code: "custom", path: ["attribution"], message: "答错了要选这个错该谁来改。" });
    if (b.fact !== "incorrect" && b.attribution) ctx.addIssue({ code: "custom", path: ["attribution"], message: "只有答错了才选归属。" });
    if ((b.fact === "incorrect" || b.rule === "confirmed") && b.note.length < 2) ctx.addIssue({ code: "custom", path: ["note"], message: "答错或确认违规时写一句说明，客服会看到。" });
  });
export type QualityReviewBody = z.infer<typeof qualityReviewBody>;
