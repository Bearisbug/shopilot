// 质检契约（FLOW-QUALITY、REQ-OPS-001）：抽样口径、平台规则、事实初判与组长复核的取值表，接口返回形状与提交校验。
// 首版用于辅导，不打分、不计入考核；没检查过或没有依据的样本不算合格，也不进正确率。
import { z } from "zod";
import type { PlatformKey } from "./shops";

/* ---------- 抽样与复核口径（12-07 原型推荐值，Vin 回复后只改这里） ---------- */

/** 每周一抽上一周：每名客服、每家店的 AI 各随机抽几段 */
export const QUALITY_PER_PERSON = 5;
export const QUALITY_AI_PER_SHOP = 5;
/** 每位复核人每周最多复核几段；复核人按启用的组长数算，没有组长按管理员数，至少 1 人 */
export const QUALITY_REVIEWER_CAP = 40;
/** 随机抽样之后，复核上限里最多再补几段重点抽查 */
export const QUALITY_FOCUS_PER_WEEK = 10;
/** 买家之声突增加抽：每商户每周最多加几段 */
export const QUALITY_VOC_FOCUS_PER_WEEK = 20;
/** 重点抽查「金额高」：买家在本店 30 天内有一笔订单达到这个金额（按币种）；表里没有的币种不按金额抽 */
export const QUALITY_FOCUS_AMOUNT: Record<string, number> = { MYR: 500, SGD: 150, THB: 4000, PHP: 6000, IDR: 1_500_000, VND: 2_500_000, USD: 100, CNY: 700 };
export const QUALITY_FOCUS_ORDER_DAYS = 30;
/** 一周结束满几小时才抽那一周、才检查平台规则：「12 小时未回复」要等买家最后一句之后 12 小时才判得了 */
export const QUALITY_SETTLE_HOURS = 12;
/** 定时任务补抽最近几周 */
export const QUALITY_LOOKBACK_WEEKS = 2;
/** 平台规则全量检查：每商户每轮最多查几段；第一次从几天前查起 */
export const QUALITY_RULE_SCAN_BATCH = 300;
export const QUALITY_RULE_SCAN_START_DAYS = 14;
/** 概览估工时：复核一段按几分钟算 */
export const QUALITY_REVIEW_MINUTES = 1.5;
/** 「AI 对人工」看近几周 */
export const QUALITY_COMPARE_WEEKS = 4;
/** 复核说明的字数上限 */
export const QUALITY_NOTE_MAX = 500;

/* ---------- 全量 AI 初判（每个结束的会话段判一次，含没被抽中的） ---------- */

/** 判分版本：改了提示词或判法时加一，窗口内旧版本的段会按新版本重判 */
export const QUALITY_JUDGE_VERSION = 1;
/** 每商户每天（商户时区）最多初判几段；超出的顺延到第二天。OBSBOT 日均约 2,000 段，留五成余量 */
export const QUALITY_JUDGE_DAILY_CAP = 3000;
/** 段结束满几分钟才初判（等买家消息的译文写好） */
export const QUALITY_JUDGE_SETTLE_MINUTES = 30;
/** 只判最近几天结束的段，顺延超过这个天数的不再补判；第一次只从开判那天（商户时区 0 点）起判，不回判历史 */
export const QUALITY_JUDGE_WINDOW_DAYS = 14;
/** 每轮定时任务：每商户最多初判几段、全部商户合计最多几段 */
export const QUALITY_JUDGE_BATCH = 40;
export const QUALITY_JUDGE_SWEEP_LIMIT = 200;
/** 初判结论是「拿不准」，或置信度低于这个值，算「AI 初判拿不准」，进重点抽查 */
export const QUALITY_JUDGE_UNSURE_BELOW = 0.6;
/** DeepSeek 单价（元 / 百万 token，闲时）：输入未命中缓存、命中缓存、输出；高峰时段按 QUALITY_JUDGE_PEAK_FACTOR 倍算 */
export const QUALITY_JUDGE_PRICE = { inputMiss: 1, inputHit: 0.02, output: 4 } as const;
export const QUALITY_JUDGE_PEAK_FACTOR = 2;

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
  /** 初判的置信度 0–1；模型没给或还没初判时为 null */
  confidence: number | null;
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

/** 抽样来源：只有随机抽样进合格率与「AI 对人工」；重点抽查只用来找问题 */
export const SAMPLE_SOURCES = ["random", "focus"] as const;
export type QualitySampleSource = (typeof SAMPLE_SOURCES)[number];
export const FOCUS_REASONS = ["high_amount", "handed_off", "ai_unsure", "voc_spike"] as const;
export type QualityFocusReason = (typeof FOCUS_REASONS)[number];
export const FOCUS_REASON_LABEL: Record<QualityFocusReason, string> = { high_amount: "订单金额高", handed_off: "转过人工", ai_unsure: "AI 初判拿不准", voc_spike: "买家之声突增" };
/** 被抽对象：段内回复最多的成员，或这家店的 AI（段内没有成员回复、只有 AI 自动回复） */
export type QualitySubject = "member" | "ai";

export type QualitySampleItem = {
  id: string;
  day: string;
  shop: QualityShopRef;
  buyerName: string;
  subject: QualitySubject;
  memberId: string | null;
  memberName: string | null;
  source: QualitySampleSource;
  focusReason: QualityFocusReason | null;
  /** 重点抽查的补充说明（如买家之声的突增描述、订单金额） */
  focusDetail: string | null;
  segmentEndedAt: string;
  ruleHits: number;
  fact: { status: QualityFactStatus; verdict: QualityFactVerdict | null; confidence: number | null };
  review: QualityReview | null;
};

export type QualitySampleList = {
  weeks: number;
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

/** 复核选了归属后自动执行的改进动作，按最近一次复核的归属记 */
export type QualityFollowUp = {
  attribution: QualityAttribution;
  /** 归到知识：生成的学习任务；生成失败时写原因 */
  learningTaskId: string | null;
  learningError: string | null;
  /** 归到 AI：记进 AI 问题清单的那一条 */
  aiIssueId: string | null;
  /** 通知过被抽的客服（归到本人；或原样发出的 AI 草稿答错，只给提示） */
  notifiedMember: boolean;
  at: string;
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
  /** 初判指出的那条回复的来源；还没初判或没指出时为 null */
  replySource: QualityReplySource | null;
  /** 这段能选哪些归属：被抽对象是 AI 时只能归知识或 AI；没有 AI 发出或 AI 草稿的段不能选「AI」 */
  attributions: QualityAttribution[];
  /** 初判指出的回复按它的来源建议归属：AI 发出或 AI 草稿原样发出的归 AI，其余归本人 */
  suggestedAttribution: QualityAttribution;
  followUp: QualityFollowUp | null;
  version: number;
  canReview: boolean;
  /** 不能复核的原因（自己被抽的样本、员工身份） */
  cannotReviewReason: string | null;
};

/* ---------- 平台规则命中（全量检查，命中即生效） ---------- */

export const HIT_STATUSES = ["open", "coached", "dismissed"] as const;
export type QualityHitStatus = (typeof HIT_STATUSES)[number];
export const HIT_STATUS_LABEL: Record<QualityHitStatus, string> = { open: "未关闭", coached: "已辅导，已关闭", dismissed: "规则误判" };
/** 命中算谁的：客服发出、AI 发出；「12 小时未回复」按这段由谁接待算，没人回复记 none */
export type QualityHitSide = "agent" | "ai" | "none";

export type QualityHitItem = {
  id: string;
  rule: QualityRuleId;
  shop: QualityShopRef;
  buyerName: string;
  side: QualityHitSide;
  memberId: string | null;
  memberName: string | null;
  excerpt: string;
  at: string;
  messageId: string;
  segmentEndedAt: string;
  status: QualityHitStatus;
  closedByName: string | null;
  closedAt: string | null;
  disputedAt: string | null;
  /** 当前成员能不能标辅导、报误判（组长与管理员、不是自己的命中、未关闭） */
  canCoach: boolean;
  canReport: boolean;
};

export type QualityHitList = { weeks: number; status: "open" | "all"; items: QualityHitItem[]; counts: { open: number; total: number } };
export type QualityHitDetail = { hit: QualityHitItem; transcript: QualityMessage[]; transcriptTruncated: boolean };

/* ---------- AI 问题清单 ---------- */

export type QualityAiIssue = {
  id: string;
  sampleId: string;
  shop: QualityShopRef;
  buyerName: string;
  question: string | null;
  reply: string | null;
  replySource: QualityReplySource | null;
  note: string | null;
  status: "open" | "resolved";
  createdByName: string;
  createdAt: string;
  resolvedByName: string | null;
  resolvedAt: string | null;
};
export type QualityAiIssueList = { status: "open" | "resolved"; items: QualityAiIssue[]; counts: { open: number; resolved: number } };

/* ---------- 概览 ---------- */

export type QualityMemberRow = {
  memberId: string;
  name: string;
  sampled: number;
  reviewed: number;
  correct: number;
  incorrect: number;
  noBasis: number;
  ruleHits: number;
};

/** 合格率与 95% Wilson 区间；total = 0 时 rate 为 null、区间是 [0, 1] */
export type QualityRateBand = { pass: number; total: number; rate: number | null; low: number; high: number };

export type QualityOverview = {
  /** 概览看的这一周（周一）与可选的其他周（新的在前） */
  week: string;
  weekEnd: string;
  weeksAvailable: string[];
  scopeLabel: string;
  totals: {
    sampled: number;
    reviewed: number;
    pending: number;
    pendingRandom: number;
    pendingFocus: number;
    correct: number;
    incorrect: number;
    noBasis: number;
    ruleHits: number;
    ruleHitsAgent: number;
    ruleHitsAi: number;
    ruleHitsNone: number;
    ruleHitsOpen: number;
  };
  /** 随机抽样里答对 /（答对 + 答错）；没有时为 null，不显示成 100% */
  correctRate: number | null;
  progress: { sampled: number; reviewed: number; cap: number; minutes: number };
  attribution: Record<QualityAttribution, number>;
  /** 近 4 周随机抽样：AI（自动发送、原样发出的草稿）对人工（人工撰写）；改后发出的不进对比 */
  aiVsHuman: { weeks: number; ai: QualityRateBand; human: QualityRateBand; overlap: boolean };
  members: QualityMemberRow[];
  weekly: Array<{ week: string; ruleHits: number; correct: number; judged: number; unsampledFails: number }>;
  aiIssuesOpen: number;
  /** 这一周结束、没被抽中、AI 初判不合格的段数（只统计趋势，不通知人、不进合格率） */
  unsampledFails: number;
  sampling: { perPerson: number; aiPerShop: number; reviewerCap: number; settleHours: number };
};

/* ---------- 我的质检 ---------- */

export type QualityMineItem = {
  id: string;
  day: string;
  shop: QualityShopRef;
  buyerName: string;
  source: QualitySampleSource;
  segmentEndedAt: string;
  review: QualityReview;
  rules: QualityRuleHit[];
  evidence: QualityEvidence[];
  factReason: string | null;
  replySource: QualityReplySource | null;
  /** 平台规则确认违规，或事实答错且归到本人 */
  needsAttention: boolean;
  readAt: string | null;
};

export type QualityMine = {
  weeks: number;
  totals: { sampled: number; reviewed: number; correct: number; incorrect: number; noBasis: number; ruleHits: number; needsAttention: number; unread: number };
  /** 随机抽样里答对 /（答对 + 答错） */
  correctRate: number | null;
  items: QualityMineItem[];
  hits: QualityHitItem[];
};

export type QualitySummary = { todo: number; openHits: number };

/* ---------- 全量初判：没抽到的不合格初判与本月用量 ---------- */

export type QualityJudgementItem = {
  segmentId: string;
  conversationId: string;
  shop: QualityShopRef;
  buyerName: string;
  subject: QualitySubject;
  memberName: string | null;
  confidence: number | null;
  reason: string | null;
  /** 初判指出的那条本方回复的文字（截 200 字） */
  reply: string | null;
  segmentEndedAt: string;
};

/** 本月（商户时区）的初判用量：调了几次模型、token 数，按闲时与高峰单价估的费用（元） */
export type QualityJudgeUsage = {
  month: string;
  judged: number;
  modelCalls: number;
  inputTokens: number;
  cacheHitTokens: number;
  outputTokens: number;
  costIdle: number;
  costPeak: number;
  today: number;
  dailyCap: number;
};

export type QualityJudgementList = { week: string; weekEnd: string; total: number; items: QualityJudgementItem[]; usage: QualityJudgeUsage };

const zWeeks = z.enum(["1", "4"]).default("1").transform(Number);

export const qualityListQuery = z.object({ view: z.enum(["todo", "done"]).default("todo"), weeks: zWeeks });
export type QualityListQuery = z.infer<typeof qualityListQuery>;

export const qualityOverviewQuery = z.object({ week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "周写成 yyyy-MM-dd").optional() });

export const qualityHitsQuery = z.object({ status: z.enum(["open", "all"]).default("open"), weeks: zWeeks });
export type QualityHitsQuery = z.infer<typeof qualityHitsQuery>;

export const qualityJudgementsQuery = z.object({ week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "周写成 yyyy-MM-dd") });

export const qualityAiIssuesQuery = z.object({ status: z.enum(["open", "resolved"]).default("open") });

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
