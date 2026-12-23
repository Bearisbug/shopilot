// 今日看板与考核目标线契约（DESIGN API-DASH-008、API-DASH-009、PAGE-TODAY、§9.8 ENT-AssessmentTarget）。
// 只看今天与本月，每次请求实时计算；比率沿用看板的 Ratio（样本不足 MIN_SAMPLE 时 rate 为 null，页面显示「数据不足」）。
import { z } from "zod";
import type { Role } from "@/lib/permissions";
import type { Ratio } from "./dashboard";
import type { PlatformKey } from "./shops";
import type { VocItemStatus } from "./voc-v2";

/* ---------- 考核目标线（API-DASH-009） ---------- */

export const ASSESSMENT_PLATFORMS = ["shopee", "tiktok"] as const satisfies readonly PlatformKey[];
export type AssessmentPlatform = (typeof ASSESSMENT_PLATFORMS)[number];

/** first_reply_avg_sec：人工首响平均上限（正整数秒）；replied_12h_rate：12 小时回复率下限（0 到 1） */
export const ASSESSMENT_METRICS = ["first_reply_avg_sec", "replied_12h_rate"] as const;
export type AssessmentMetric = (typeof ASSESSMENT_METRICS)[number];

export const ASSESSMENT_METRIC_LABEL: Record<AssessmentMetric, string> = {
  first_reply_avg_sec: "人工首响上限",
  replied_12h_rate: "12 小时回复率下限",
};

/** 首响上限的取值范围（秒），取值集中定义在这里 */
export const FIRST_REPLY_TARGET_MIN_SEC = 1;
export const FIRST_REPLY_TARGET_MAX_SEC = 86_400;

export type AssessmentTarget = {
  platform: AssessmentPlatform;
  metric: AssessmentMetric;
  /** null = 未设目标 */
  targetValue: number | null;
  /** 还没保存过时的预填建议（Q-TODAY-1：Shopee 12 小时回复率取各店表现目标的最高值，其余为 null）；保存过后为 null */
  suggestedValue: number | null;
  updatedByName: string | null;
  updatedAt: string | null;
};

/** GET 与 PUT 都返回两平台四项，顺序按 ASSESSMENT_PLATFORMS × ASSESSMENT_METRICS */
export type AssessmentTargetsResponse = { targets: AssessmentTarget[] };

const zTargetItem = z
  .object({
    platform: z.enum(ASSESSMENT_PLATFORMS),
    metric: z.enum(ASSESSMENT_METRICS),
    targetValue: z.number().nullable(),
  })
  .superRefine((t, ctx) => {
    if (t.targetValue === null) return;
    if (t.metric === "first_reply_avg_sec" && !(Number.isInteger(t.targetValue) && t.targetValue >= FIRST_REPLY_TARGET_MIN_SEC && t.targetValue <= FIRST_REPLY_TARGET_MAX_SEC))
      ctx.addIssue({ code: "custom", path: ["targetValue"], message: `人工首响上限要填 ${FIRST_REPLY_TARGET_MIN_SEC} 到 ${FIRST_REPLY_TARGET_MAX_SEC} 之间的整数秒。` });
    if (t.metric === "replied_12h_rate" && !(t.targetValue >= 0 && t.targetValue <= 1))
      ctx.addIssue({ code: "custom", path: ["targetValue"], message: "12 小时回复率下限要在 0 到 1 之间。" });
  });

export const assessmentTargetsBody = z.object({ targets: z.array(zTargetItem).min(1).max(ASSESSMENT_PLATFORMS.length * ASSESSMENT_METRICS.length) });
export type AssessmentTargetsBody = z.infer<typeof assessmentTargetsBody>;

/* ---------- 今日看板（API-DASH-008） ---------- */

export type TodayTodoKey =
  // 员工
  | "my_waiting"
  | "my_drafts"
  | "my_tickets"
  // 组长
  | "unclaimed_overdue"
  | "review_backlog"
  | "tickets_due"
  // 管理员
  | "shop_health"
  | "unmapped_products"
  | "knowledge_backlog";

/** 待办三格之一：大数字 + 一句说明 + 点开去哪 */
export type TodayTodo = { key: TodayTodoKey; label: string; count: number; detail: string; href: string };

/** 简报一句：固定句式拼出，parts 依次拼接，strong 的部分加粗、tone=error 的部分标红 */
export type TodayBriefLine = Array<{ text: string; strong?: boolean; tone?: "error" | "warning" }>;

export type TodayShopStatus = "ok" | "expiring" | "error";

export type TodayShop = {
  shopId: string;
  name: string;
  platform: PlatformKey;
  market: string;
  /** 授权快过期（7 天内）或同步失败 */
  status: TodayShopStatus;
  statusDetail: string | null;
  /** 今天（商户时区 0 点到现在）开始的会话段 */
  segments: number;
  /** 现在等待回复的会话 */
  waiting: number;
  aiResolved: number;
  handedOff: number;
  /** 今天的人工首响平均秒数；没有人工首响时为 null */
  firstReplyAvgSec: number | null;
  replied12h: Ratio;
};

export type TodayMetricKey =
  | "segments"
  | "first_reply_avg_sec"
  | "replied_12h_rate"
  | "transfer_rate"
  | "tickets_resolved"
  | "tickets_on_time_rate"
  | "drafts_sent"
  | "drafts_edited_sent"
  | "ai_resolution_rate"
  | "ai_share"
  | "handoff_rate";

export type TodayMetricUnit = "count" | "seconds" | "ratio";

/** 「我的指标」一项：员工按本月对上月，组长与管理员按今天；sample 是比率的分母 */
export type TodayMetric = {
  key: TodayMetricKey;
  label: string;
  unit: TodayMetricUnit;
  /** 比率样本不足时为 null（页面显示「数据不足」） */
  value: number | null;
  sample: number | null;
  /** 对照期的值（员工为上月，组长与管理员为昨天）；没有可比数据时为 null */
  previous: number | null;
  /** 首次打开（本地没有选择时）是否显示 */
  defaultVisible: boolean;
};

/** 员工待处理队列一行：截止 = 最早未回买家消息 + 12 小时 */
export type TodayQueueItem = {
  conversationId: string;
  buyerName: string;
  shopName: string;
  platform: PlatformKey;
  oldestUnrepliedAt: string;
  deadlineAt: string;
  /** 截止前剩余秒数，已超时为负 */
  remainingSec: number;
  hasDraft: boolean;
  href: string;
};

export type AssessmentProgressStatus = "met" | "missed" | "no_target" | "insufficient";

/** 员工「我的考核进度」：本月本人在该平台的实际值对照目标线 */
export type AssessmentProgress = {
  platform: AssessmentPlatform;
  metric: AssessmentMetric;
  target: number | null;
  actual: number | null;
  sample: number;
  status: AssessmentProgressStatus;
};

export type TodayAiAction = {
  at: string;
  /** sent = AI 直接发出回复；handoff = 转人工；draft = 生成辅助草稿；ticket = AI 建工单；agent = Agent 任务完成 */
  kind: "sent" | "handoff" | "draft" | "ticket" | "agent";
  label: string;
  shopName: string | null;
  href: string | null;
};

export type TodayAiSummary = {
  /** 今天 AI 接待的会话段 / 今天全部会话段（员工只算本人认领段，AI 接待段为 0） */
  aiShare: Ratio;
  aiResolved: number;
  handedOff: number;
  /** 转人工原因前三（组长、管理员） */
  handoffTop: Array<{ reason: string; label: string; count: number }>;
  /** 今天 Agent 跑完的任务数（组长、管理员） */
  agentRuns: number;
  /** AI 帮我：本月本人原样发送与改后发送的草稿数（员工） */
  draftsSent: number;
  draftsEditedSent: number;
  /** 最近 20 条 AI 动作（组长、管理员；员工为空数组） */
  recent: TodayAiAction[];
  /** 本月价值摘要（只给管理员）：节省人工时长 = AI 独立解决段 × 4 分钟 */
  monthValue: { aiSegments: number; aiShare: Ratio; aiResolved: number; savedMinutes: number } | null;
};

export const TODAY_RECENT_AI_LIMIT = 20;
export const SAVED_MINUTES_PER_SEGMENT = 4;

export type TodayResponse = {
  role: Role;
  generatedAt: string;
  timezone: string;
  /** 商户时区的今天，yyyy-MM-dd */
  date: string;
  /** 例：「全部 8 家店」「负责 3 家店」 */
  scopeLabel: string;
  shopCount: number;
  todos: TodayTodo[];
  briefing: TodayBriefLine[];
  shops: TodayShop[];
  metrics: TodayMetric[];
  aiSummary: TodayAiSummary;
  /** 只给员工 */
  pendingQueue: TodayQueueItem[] | null;
  assessmentProgress: AssessmentProgress[] | null;
  /** 考核目标线，看整体数据的人对照用；只有管理员能改 */
  assessmentTargets: AssessmentTarget[] | null;
  /** 买家之声这周的变化（只给能看买家之声的人；没算出来时为 null，页面不显示这一块） */
  voc?: TodayVoc | null;
};

/**
 * 今日看板的买家之声（周期复盘「VOC 变化」与日报突增行）：week 是判定的那周（最后一个完整周）。
 * judgedToday：今天是判定日（那周之后的周一），日报只在这天出突增行，只列确认的。
 * spikes 含确认与观察；href 直达买家之声负责那一页并选中这条突增。structure 是占比变化最大的两类（变了的才列）；other 是「其他」占比
 */
export type TodayVoc = {
  week: { start: string; end: string };
  judgedToday: boolean;
  spikes: Array<{ key: string; name: string; team: string; state: "observe" | "confirm"; rate: number | null; baseRate: number | null; ratio: number | null; count: number; base: number; href: string }>;
  structure: Array<{ name: string; from: number; to: number }>;
  other: { share: number; baseShare: number | null } | null;
  href: string;
  /** 买家之声事项：未关闭的与其中待认领的 */
  items?: { open: number; unclaimed: number };
  /** 最该处理的几件事项 */
  top?: Array<{ title: string; team: string; status: VocItemStatus; href: string }>;
};

/** 「我的指标」显示项存浏览器本地的键（按角色分开） */
export const todayMetricsStorageKey = (role: Role) => `shopilot.today.metrics.${role}`;
