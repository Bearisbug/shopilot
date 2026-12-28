// 今日看板与考核目标线契约（DESIGN API-DASH-008、API-DASH-009、PAGE-TODAY、§9.8 ENT-AssessmentTarget）。
// 只看今天与本月，每次请求实时计算；比率沿用看板的 Ratio（样本不足 MIN_SAMPLE 时 rate 为 null，页面显示「数据不足」）。
import { z } from "zod";
import type { Role } from "@/lib/permissions";
import type { DashboardPlatformMetric, Ratio } from "./dashboard";
import type { QualityAttribution } from "./quality";
import type { PlatformKey } from "./shops";
import type { VocItemStatus, VocMoney } from "./voc-v2";

/* ---------- 考核目标线（API-DASH-009） ---------- */

export const ASSESSMENT_PLATFORMS = ["shopee", "tiktok"] as const satisfies readonly PlatformKey[];
export type AssessmentPlatform = (typeof ASSESSMENT_PLATFORMS)[number];

/** first_reply_avg_sec：人工首响平均上限（正整数秒）；replied_12h_rate：12 小时回复率下限（0 到 1），这两项考核员工；ai_resolution_rate：AI 独立解决率下限（0 到 1），考核组长 */
export const ASSESSMENT_METRICS = ["first_reply_avg_sec", "replied_12h_rate", "ai_resolution_rate"] as const;
export type AssessmentMetric = (typeof ASSESSMENT_METRICS)[number];
export const AGENT_ASSESSMENT_METRICS = ["first_reply_avg_sec", "replied_12h_rate"] as const satisfies readonly AssessmentMetric[];
/** 有 assessment.manage 的人里，管理员全部能改，其他人只能改 12 小时回复率 */
export const canEditTarget = (role: Role, metric: AssessmentMetric) => role === "admin" || metric === "replied_12h_rate";

export const ASSESSMENT_METRIC_LABEL: Record<AssessmentMetric, string> = {
  first_reply_avg_sec: "人工首响上限",
  replied_12h_rate: "12 小时回复率下限",
  ai_resolution_rate: "AI 独立解决率下限",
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

/** GET 与 PUT 都返回两平台六项，顺序按 ASSESSMENT_PLATFORMS × ASSESSMENT_METRICS */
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
    if (t.metric !== "first_reply_avg_sec" && !(t.targetValue >= 0 && t.targetValue <= 1))
      ctx.addIssue({ code: "custom", path: ["targetValue"], message: `${ASSESSMENT_METRIC_LABEL[t.metric]}要在 0 到 1 之间。` });
  });

export const assessmentTargetsBody = z.object({ targets: z.array(zTargetItem).min(1).max(ASSESSMENT_PLATFORMS.length * ASSESSMENT_METRICS.length) });
export type AssessmentTargetsBody = z.infer<typeof assessmentTargetsBody>;

/* ---------- 今日看板（API-DASH-008） ---------- */

export type TodayTodoKey =
  // 员工
  | "my_waiting"
  | "my_drafts"
  | "my_tickets"
  | "my_confirm"
  // 组长
  | "unclaimed_overdue"
  | "review_backlog"
  | "tickets_due"
  | "quality_review"
  | "voc_unclaimed"
  // 管理员
  | "shop_health"
  | "platform_below"
  | "unmapped_products"
  | "knowledge_backlog";

/** 待办一格（员工、管理员四格，组长五格）：大数字 + 一句说明 + 点开去哪 */
export type TodayTodo = { key: TodayTodoKey; label: string; count: number; detail: string; href: string };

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
  /** 平台算的回复率（百分数）与目标：Shopee 当期值、TikTok 近 7 天；还没取到时为 null。TikTok 没有目标 */
  platformRate: { value: number; target: number | null; below: boolean } | null;
  /** 低于平台目标的店铺表现项名（只有 Shopee） */
  kpisBelow: string[];
};

/** 组长「团队」一行：现在（手上等回复的会话与今天的接待）和本月；没有负载的成员也列出 */
/** 一个人在一段时间里的数：看板「团队 › 本月」与数据页「按人统计」共用 */
export type PersonFigures = {
  segments: number;
  firstReplyAvgSec: number | null;
  replied12h: Ratio;
  transferRate: Ratio;
  ticketsOnTimeRate: Ratio;
  /** 这段时间随机抽样里复核过、有依据能判的段；不计入考核 */
  quality: TodayRate;
  sales: TodaySales;
  knowledge: TodayKnowledgeCredit;
  /** 对照考核目标线，只列本人负责店铺所在的平台；组长看的人里，别的组长为 null */
  assessment: AssessmentProgress[] | null;
};

export type TodayPerson = {
  membershipId: string;
  name: string;
  role: Role;
  waiting: number;
  /** waiting 里已超过 12 小时回复时限的、30 分钟内会超过的 */
  late: number;
  soon: number;
  segments: number;
  firstReplyAvgSec: number | null;
  replied12h: Ratio;
  month: PersonFigures;
};

/** 数据页「按人统计」一行（API-DASH-011） */
export type DashboardPeopleRow = PersonFigures & {
  membershipId: string;
  name: string;
  role: Role;
  /** 这段时间本人人工回复过的买家里，回复后 7 天内下单付款的人数；归因同引导 GMV */
  conversion: Ratio;
  /** 现在指派给本人、没解决的工单，与所选时间无关 */
  openTickets: number;
  overdueTickets: number;
};
export type DashboardPeople = { people: DashboardPeopleRow[] };

/** 客服引导的销售额：买家下单前 7 天内最后一位人工回复他的成员算这一单；不计入考核 */
export type TodaySales = { orders: number; gmv: VocMoney; net: VocMoney };

/** 有效贡献的标准：一条知识本月被 AI 用过至少这么多次，且原样发出的占比不低于这个数 */
export const KNOWLEDGE_VALID_MIN_USES = 3;
export const KNOWLEDGE_VALID_MIN_RATE = 0.8;

export type TodayKnowledgeCreditRow = {
  /** 本月提交、审核（含确认）的条数 */
  submitted: number;
  reviewed: number;
  /** 名下已发布过的条数（写的、提交的、审核过的），不限哪个月 */
  owned: number;
  /** 名下的知识本月被 AI 用在发出去的回复里的次数 */
  used: number;
  /** 用到名下知识的回复里原样发出、复核也没判错的占比 */
  asIs: Ratio;
  /** 名下达到有效贡献标准的条数 */
  valid: number;
};
/** 知识贡献：问答与经验卡各一行；不计入考核 */
export type TodayKnowledgeCredit = { qa: TodayKnowledgeCreditRow; card: TodayKnowledgeCreditRow };

/** 组长「知识库」：已发布的是全商户共用的；待审核与缺口只算负责店铺 */
export type TodayKnowledge = {
  qaPublished: number;
  cardsPublished: number;
  /** 近 7 天新发布的问答与经验卡 */
  added: number;
  pending: number;
  /** 近 7 天 AI 因为没把握转人工的会话段，按买家问题归类，最多 5 类；categoryId 为空的是还没归类的 */
  gaps: { segments: number; items: Array<{ key: string; label: string; count: number }> };
};

type TodayRate = { pass: number; total: number };
/** 质检：员工看本人近几周的结果；组长与管理员看最近抽样的那一周，合格率取近 4 周随机抽样 */
export type TodayQuality =
  | { kind: "mine"; weeks: number; sampled: number; reviewed: number; correct: number; incorrect: number; ruleHits: number; unread: number }
  | {
      kind: "team";
      week: { start: string; end: string };
      sampled: number;
      reviewed: number;
      ruleHitsAgent: number;
      ruleHitsAi: number;
      weeks: number;
      ai: TodayRate;
      human: TodayRate;
      /** 这一周确认答错的该谁改，只列有数的，从多到少 */
      attribution: Array<{ key: QualityAttribution; label: string; count: number }>;
    };

export type TodayMetricKey =
  | "gmv"
  | "net_gmv"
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

export type TodayMetricUnit = "count" | "seconds" | "ratio" | "money";

/** 「我的指标」「团队指标」一项：员工按本月对上月，组长与管理员按近 7 天对再前 7 天；sample 是比率的分母、销售额的订单数 */
export type TodayMetric = {
  key: TodayMetricKey;
  label: string;
  unit: TodayMetricUnit;
  /** 比率样本不足时为 null（页面显示「数据不足」） */
  value: number | null;
  sample: number | null;
  /** 只有销售额有：各币种原值；value 是折成人民币的估算 */
  money?: VocMoney;
  /** 对照期的值（员工为上月，组长与管理员为再前 7 天）；没有可比数据时为 null */
  previous: number | null;
  /** 首次打开（本地没有选择时）是否显示 */
  defaultVisible: boolean;
};

export type AssessmentProgressStatus = "met" | "missed" | "no_target" | "insufficient";

/** 考核进度：员工是本月本人在该平台的实际值，组长是本月负责店铺在该平台的 AI 独立解决率，对照目标线 */
export type AssessmentProgress = {
  platform: AssessmentPlatform;
  metric: AssessmentMetric;
  target: number | null;
  actual: number | null;
  sample: number;
  status: AssessmentProgressStatus;
};

export type TodayLead = { membershipId: string; name: string; shopCount: number; assessment: AssessmentProgress[] };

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
  /** 最近 20 条 AI 动作（组长、管理员；员工为空数组） */
  recent: TodayAiAction[];
  /** 本月价值摘要（只给管理员）：节省人工时长 = AI 独立解决段 × 4 分钟 */
  monthValue: { aiSegments: number; aiShare: Ratio; aiResolved: number; savedMinutes: number; handoffTop: Array<{ reason: string; label: string; count: number }> } | null;
};

/** 管理员「AI 用量」：本期 AI 出稿次数（自动、辅助、影子都算）对套餐额度与加购 */
export type TodayUsage = {
  used: number;
  total: number;
  remaining: number;
  /** 近 7 天平均每天用多少次 */
  perDay: number;
  periodEnd: string;
};

/** 员工「AI 帮我」：都是本月本人的 */
export type TodayAiHelp = {
  draftsSent: number;
  draftsEditedSent: number;
  /** 本人认领、AI 已经先回复过的会话段 */
  aiFirst: number;
  /** 向悬浮助手提问的次数 */
  asked: number;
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
  shops: TodayShop[];
  metrics: TodayMetric[];
  aiSummary: TodayAiSummary;
  /** 只给员工 */
  aiHelp: TodayAiHelp | null;
  /** 只给员工：本月本人的知识贡献 */
  knowledgeCredit: TodayKnowledgeCredit | null;
  /** 只给管理员 */
  usage: TodayUsage | null;
  /** 算不出来时为 null，页面不显示这一块 */
  quality: TodayQuality | null;
  /** 只给组长 */
  people: TodayPerson[] | null;
  /** 只给组长；算不出来时为 null，页面不显示这一块 */
  knowledge: TodayKnowledge | null;
  /** 只给组长与管理员：各店平台给的指标，用来画「店铺表现」 */
  platformMetrics: DashboardPlatformMetric[];
  /** 员工与组长本人的考核进度；管理员为 null */
  assessmentProgress: AssessmentProgress[] | null;
  /** 只给管理员：每位组长的考核进度 */
  leads: TodayLead[] | null;
  /** 只给组长与管理员（页面上打开考核目标线设置） */
  assessmentTargets: AssessmentTarget[] | null;
  /** 买家之声这周的变化（只给能看买家之声的人；没算出来时为 null，页面不显示这一块） */
  voc?: TodayVoc | null;
};

/**
 * 今日看板的买家之声：week 是判定的那周（最后一个完整周）。
 * spikes 含确认与观察；href 直达买家之声负责那一页并选中这条突增。structure 是占比变化最大的两类（变了的才列）；other 是「其他」占比
 */
export type TodayVoc = {
  week: { start: string; end: string };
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

/** 数据页「按人统计」显示哪些列，存浏览器本地的键 */
export const dashboardPeopleStorageKey = "shopilot.dashboard.people";
/** 组长「团队」显示项存浏览器本地的键：现在、本月各存一份 */
export const todayTeamStorageKey = (view: "now" | "month") => `shopilot.today.team.${view}`;
