// 悬浮助手的数据目录（DESIGN §8「悬浮助手」「数据目录」）：read_data 工具能读的每一项，对应一个现有的 GET 接口。
// 执行时在进程内以提问人的身份走这个接口自己的权限、查询参数校验和处理函数（invokeRoute），读到的和他在页面上请求这个接口读到的一样；
// 只登记 GET 接口，没有任何写操作。新增 GET 接口时在这里加一项，或写进 NOT_IN_CATALOG 并说明原因：catalog.test.ts 会对着 src/app/api/v1 逐个核对。
import { ZodError, z } from "zod";
import { GET as afterSale } from "@/app/api/v1/after-sales/[id]/route";
import { GET as assessmentTargets } from "@/app/api/v1/assessment-targets/route";
import { GET as auditLogs } from "@/app/api/v1/audit-logs/route";
import { GET as billingPlans } from "@/app/api/v1/billing/plans/route";
import { GET as billing } from "@/app/api/v1/billing/route";
import { GET as conversationBuyer } from "@/app/api/v1/conversations/[id]/buyer/route";
import { GET as conversationLearning } from "@/app/api/v1/conversations/[id]/learning/route";
import { GET as conversationSearch } from "@/app/api/v1/conversations/[id]/messages/search/route";
import { GET as conversations } from "@/app/api/v1/conversations/route";
import { GET as dashboardDraftReviews } from "@/app/api/v1/dashboard/draft-reviews/route";
import { GET as dashboardIssues } from "@/app/api/v1/dashboard/issues/route";
import { GET as dashboardPeople } from "@/app/api/v1/dashboard/people/route";
import { GET as dashboard } from "@/app/api/v1/dashboard/route";
import { GET as dashboardShops } from "@/app/api/v1/dashboard/shops/route";
import { GET as dataPolicy } from "@/app/api/v1/data-policy/route";
import { GET as dataExports } from "@/app/api/v1/data/exports/route";
import { GET as feishu } from "@/app/api/v1/feishu/route";
import { GET as invoiceProfile } from "@/app/api/v1/invoice-profile/route";
import { GET as invoicePreview } from "@/app/api/v1/invoices/preview/route";
import { GET as invoices } from "@/app/api/v1/invoices/route";
import { GET as issueCategories } from "@/app/api/v1/issue-categories/route";
import { GET as knowledgeAgentStatus } from "@/app/api/v1/knowledge/agent-status/route";
import { GET as knowledgeBench } from "@/app/api/v1/knowledge/bench/route";
import { GET as knowledgeBenchRun } from "@/app/api/v1/knowledge/bench/runs/[id]/route";
import { GET as knowledgeCard } from "@/app/api/v1/knowledge/cards/[id]/route";
import { GET as knowledgeCards } from "@/app/api/v1/knowledge/cards/route";
import { GET as knowledgeCategories } from "@/app/api/v1/knowledge/categories/route";
import { GET as knowledgeCheckCards } from "@/app/api/v1/knowledge/check/cards/route";
import { GET as knowledgeCheckCoverage } from "@/app/api/v1/knowledge/check/coverage/route";
import { GET as knowledgeCheckDuplicates } from "@/app/api/v1/knowledge/check/duplicates/route";
import { GET as knowledgeChunks } from "@/app/api/v1/knowledge/documents/[id]/chunks/route";
import { GET as knowledgeDocument } from "@/app/api/v1/knowledge/documents/[id]/route";
import { GET as knowledgeDocuments } from "@/app/api/v1/knowledge/documents/route";
import { GET as knowledgeLearningItem } from "@/app/api/v1/knowledge/learning/[id]/route";
import { GET as knowledgeLearning } from "@/app/api/v1/knowledge/learning/route";
import { GET as libraryCards } from "@/app/api/v1/knowledge/library/cards/route";
import { GET as libraryQa } from "@/app/api/v1/knowledge/library/qa/route";
import { GET as knowledgePractice } from "@/app/api/v1/knowledge/practice/route";
import { GET as knowledgePracticeItem } from "@/app/api/v1/knowledge/practice/[id]/route";
import { GET as knowledgeQaItem } from "@/app/api/v1/knowledge/qa/[id]/route";
import { GET as knowledgeQa } from "@/app/api/v1/knowledge/qa/route";
import { GET as loginEvents } from "@/app/api/v1/login-events/route";
import { GET as me } from "@/app/api/v1/me/route";
import { GET as meSessions } from "@/app/api/v1/me/sessions/route";
import { GET as memberOptions } from "@/app/api/v1/members/options/route";
import { GET as members } from "@/app/api/v1/members/route";
import { GET as merchant } from "@/app/api/v1/merchant/route";
import { GET as navSummary } from "@/app/api/v1/nav-summary/route";
import { GET as notificationRules } from "@/app/api/v1/notification-rules/route";
import { GET as notifications } from "@/app/api/v1/notifications/route";
import { GET as product } from "@/app/api/v1/products/[id]/route";
import { GET as productBundles } from "@/app/api/v1/products/bundles/route";
import { GET as productLibrary } from "@/app/api/v1/products/library/route";
import { GET as products } from "@/app/api/v1/products/route";
import { GET as skuBindings } from "@/app/api/v1/products/sku-bindings/route";
import { GET as productsUnmapped } from "@/app/api/v1/products/unmapped/route";
import { GET as qualityAiIssues } from "@/app/api/v1/quality/ai-issues/route";
import { GET as qualityHit } from "@/app/api/v1/quality/hits/[id]/route";
import { GET as qualityHits } from "@/app/api/v1/quality/hits/route";
import { GET as qualityJudgements } from "@/app/api/v1/quality/judgements/route";
import { GET as qualityMine } from "@/app/api/v1/quality/mine/route";
import { GET as qualityOverview } from "@/app/api/v1/quality/overview/route";
import { GET as qualitySample } from "@/app/api/v1/quality/samples/[id]/route";
import { GET as qualitySamples } from "@/app/api/v1/quality/samples/route";
import { GET as qualitySummary } from "@/app/api/v1/quality/summary/route";
import { GET as quickReplies } from "@/app/api/v1/quick-replies/route";
import { GET as reception } from "@/app/api/v1/reception/route";
import { GET as ticketTypes } from "@/app/api/v1/reception/ticket-types/route";
import { GET as securityPolicy } from "@/app/api/v1/security-policy/route";
import { GET as shop } from "@/app/api/v1/shops/[id]/route";
import { GET as shops } from "@/app/api/v1/shops/route";
import { GET as ticket } from "@/app/api/v1/tickets/[id]/route";
import { GET as tickets } from "@/app/api/v1/tickets/route";
import { GET as today } from "@/app/api/v1/today/route";
import { GET as vocAnnotations } from "@/app/api/v1/voc/annotations/route";
import { GET as vocAsk } from "@/app/api/v1/voc/ask/[id]/route";
import { GET as vocAskHistory } from "@/app/api/v1/voc/ask/history/route";
import { GET as vocClusters } from "@/app/api/v1/voc/clusters/route";
import { GET as vocFacets } from "@/app/api/v1/voc/facets/route";
import { GET as vocImpact } from "@/app/api/v1/voc/impact/route";
import { GET as vocIssueDetail } from "@/app/api/v1/voc/issues/detail/route";
import { GET as vocIssues } from "@/app/api/v1/voc/issues/route";
import { GET as vocItem } from "@/app/api/v1/voc/items/[id]/route";
import { GET as vocItems } from "@/app/api/v1/voc/items/route";
import { GET as vocMonth } from "@/app/api/v1/voc/monthly/[month]/route";
import { GET as vocMonthly } from "@/app/api/v1/voc/monthly/route";
import { GET as vocDiagnosis } from "@/app/api/v1/voc/pages/diagnosis/route";
import { GET as vocPage } from "@/app/api/v1/voc/pages/[page]/route";
import { GET as vocWeekPages } from "@/app/api/v1/voc/pages/week/route";
import { GET as vocReport } from "@/app/api/v1/voc/reports/[id]/route";
import { GET as vocReports } from "@/app/api/v1/voc/reports/route";
import { GET as voc } from "@/app/api/v1/voc/route";
import { GET as vocSegment } from "@/app/api/v1/voc/segments/[id]/route";
import { GET as vocSegments } from "@/app/api/v1/voc/segments/route";
import { GET as vocShares } from "@/app/api/v1/voc/shares/route";
import { GET as vocSubcategories } from "@/app/api/v1/voc/subcategories/route";
import { GET as vocTeamContacts } from "@/app/api/v1/voc/team-contacts/route";
import { GET as vocTopic } from "@/app/api/v1/voc/topics/[id]/route";
import { GET as vocTopics } from "@/app/api/v1/voc/topics/route";
import { ASSISTANT_LIMIT } from "@/contracts/assistant";
import { MIN_SAMPLE, type DashboardPlatformMetric, type DashboardResponse, type DashboardShops, type Ratio } from "@/contracts/dashboard";
import type { DashboardPeople } from "@/contracts/today";
import { CARD_STATUS_LABEL, LEARNING_STATUS_LABEL } from "@/contracts/cards";
import { QA_STAGE_LABEL, QA_STATUS_LABEL } from "@/contracts/knowledge";
import { STATUS_GROUP_LABEL } from "@/contracts/orders";
import { RECEPTION_MODE_LABEL } from "@/contracts/reception";
import { SHOPEE_KPIS, type AppStatus, type PlatformKpi, type ShopDetail, type ShopMetric, type ShopRow, type ShopsResponse } from "@/contracts/shops";
import { kpiTarget, kpiValue } from "@/lib/format";
import { STATUS_LABEL as TICKET_STATUS_LABEL, TYPE_LABEL as TICKET_TYPE_LABEL, WAITING_LABEL } from "@/contracts/tickets";
import { VOC_TEAM_LABEL } from "@/contracts/voc";
import { VOC_ITEM_STATUS_LABEL } from "@/contracts/voc-v2";
import { replyTime } from "@/app/(app)/dashboard/dashboard-lib";
import { duration, inTz } from "@/lib/format";
import { ROLE_LABEL, rolesWith, type Permission } from "@/lib/permissions";
import type { MemberContext } from "@/server/auth/context";
import { Problem } from "@/server/http/problem";
import { invokeRoute, type RouteHandler } from "@/server/http/route";

type Args = Record<string, string>;
type Labels = Record<string, Record<string, string>>;

export type DataItem = {
  /** 模型传的数据项名 */
  key: string;
  /** 页面上的叫法，工具步骤里给人看 */
  title: string;
  /** 一句话：这项能答什么问题 */
  answers: string;
  /** 对应的 GET 接口：权限、查询参数、读到的内容都以它为准 */
  route: RouteHandler;
  /** 接口文件相对 src/app/api/v1 的目录，如 shops/[id]；测试用它核对目录和接口一一对应 */
  api: string;
  /** 路径里的参数（如 id），从 read_data 的 params 里取 */
  path?: string[];
  /** 固定带上的查询参数（如每次最多几条） */
  fixed?: Args;
  /** 参数从哪来、怎么填的补充说明 */
  hint?: string;
  /** 路由没写权限、由服务按角色判断时，给人看的「谁能看」 */
  who?: string;
  /** 这项数据在哪个页面上（路径前缀）；用户在这页时，位置行提示模型可以直接读它 */
  page?: string;
  /** 给模型当出处的站内链接 */
  link?: string | ((a: Args) => string);
  /** 列表里每一行的站内链接（按行的 id） */
  rowLink?: (id: string) => string;
  /** 这一项里值是枚举的字段（字段名 → 值 → 页面上的叫法），在通用的那几个之外 */
  labels?: Labels;
  /** 只取结果的一部分，或换成页面上的叫法；不写时整份结果按通用规则裁剪 */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 各接口的返回类型不同，裁剪函数各自声明
  shape?: (data: any, ctx: MemberContext) => unknown;
};

// ---------- 看板的几块：同一个接口，按块取，免得一次把整页都塞给模型 ----------

const rate = (r: Ratio) => (r.rate === null ? `数据不足（${r.num} / ${r.den}，样本满 ${MIN_SAMPLE} 才计算）` : `${Math.round(r.rate * 1000) / 10}%（${r.num} / ${r.den}）`);
const percent = (v: number | null | undefined) => (typeof v === "number" ? `${v}%` : null);
const METRIC_STATUS: Record<DashboardPlatformMetric["status"], string> = { met: "达标", below: "低于目标", no_target: "平台没给目标", no_data: "平台没有返回回复率", not_returned: "还没取到平台数据" };
const PLATFORM_PERIOD = { "7d": "近 7 天", "30d": "近 30 天", this_month: "本月", last_month: "上月" } as const;
const PLATFORM_NAME: Record<string, string> = { shopee: "Shopee", tiktok: "TikTok Shop" };

const dashRange = (d: DashboardResponse) => ({ 范围: `${d.range.label}（${d.range.from} 至 ${d.range.to}，${d.timezone}）`, 店铺数: d.shopCount });
const dashLink = (a: Args) => `/dashboard?${new URLSearchParams({ tab: "data", ...Object.fromEntries((["range", "from", "to", "shopId"] as const).filter((k) => a[k]).map((k) => [k, a[k]])) })}`;
const DASH_HINT = "range 是预设范围（today 今天、yesterday 昨天、7d、28d、this_week 本周、this_month 本月、last_month 上月、90d），或用 from、to 给起止日（YYYY-MM-DD）；都不给是本月；只看一家店给 shopId（从 dashboard_shops 或 shops 的结果里取）";

const dashOverview = (d: DashboardResponse) => ({
  ...dashRange(d),
  会话段: d.kpis.segments,
  AI独立解决率: rate(d.kpis.aiResolved),
  人工首响平均: d.kpis.firstReplyAvgSec === null ? "没有样本" : `${replyTime(d.kpis.firstReplyAvgSec)}（样本 ${d.kpis.firstReplySamples} 段，按工作时段算）`,
  十二小时回复率: rate(d.kpis.replied12h),
  转人工比例: rate(d.kpis.handoffRate),
  转人工原因: d.handoffReasons.map((r) => `${r.label} ${r.count} 段`),
  辅助草稿: { 生成: d.drafts.generated, 原样发送: d.drafts.sent, 改后发送: d.drafts.editedSent, 忽略: d.drafts.ignored, 过期未处理: d.drafts.expired, 其他: d.drafts.other, 采纳率: rate(d.drafts.adoptionRate), 被改写率: rate(d.drafts.editRate) },
  影子回复: { 生成: d.drafts.shadow, 已对比: d.draftReview.shadow.compared, 与人工回复一致率: rate(d.draftReview.shadow.consistency) },
  工单: {
    未结: d.tickets.open,
    六小时内到期: d.tickets.due6h,
    已超时: d.tickets.overdue,
    范围内解决: d.tickets.resolved,
    按时率: rate(d.tickets.onTimeRate),
    解决用时中位数: d.tickets.resolveMedianSec === null ? null : duration(d.tickets.resolveMedianSec),
    按类型: d.tickets.byType.map((t) => `${t.label}：按时 ${t.onTime}，超商户时限 ${t.lateMerchant}，超平台截止 ${t.latePlatform}，无时限 ${t.noDue}`),
  },
  说明: "这些是 Shopilot 口径（只算经 Shopilot 处理的会话段）；平台后台自己统计的回复率读 dashboard_platform",
});

/** Shopee 店铺表现七项：值、平台目标、是否达标；没有的项不列 */
const shopeeKpis = (kpis: Partial<Record<string, PlatformKpi>> | undefined) => {
  if (!kpis) return null;
  const rows = SHOPEE_KPIS.flatMap(({ key, label }) => {
    const k = kpis[key];
    if (!k) return [];
    return [`${label}：${kpiValue(k)}${kpiTarget(k) ? `（平台目标 ${kpiTarget(k)}，${k.met === null ? "未判定" : k.met ? "达标" : "低于目标"}）` : ""}`];
  });
  return rows.length ? rows : null;
};

const dashPlatform = (d: DashboardResponse, ctx: MemberContext) => ({
  店铺数: d.shopCount,
  平台指标窗口: PLATFORM_PERIOD[d.platformPeriod],
  说明: "平台口径：平台后台自己统计的数，每小时从平台取一次。Shopee 的回复率是账户健康当期值，不随窗口变；TikTok 的按窗口算",
  店铺: d.platformMetrics.map((m) => ({
    店铺: m.shopName,
    平台: PLATFORM_NAME[m.platform] ?? m.platform,
    站点: m.market,
    指标: m.label,
    回复率: percent(m.value) ?? "平台没给",
    目标: typeof m.target === "number" ? `≥ ${m.target}%` : null,
    状态: METRIC_STATUS[m.status],
    平均回复时长: typeof m.responseTimeMins === "number" ? `${m.responseTimeMins} 分钟` : typeof m.responseTimeHours === "number" ? `${m.responseTimeHours} 小时` : null,
    满意度: percent(m.satisfaction),
    会话数: m.sessions ?? null,
    未回复聊天数: m.nonResponded ?? null,
    账户健康总评: m.rating ?? null,
    店铺表现: shopeeKpis(m.kpis),
    转化率: percent(m.conversionRate),
    客服带来的成交额: typeof m.csGuidedGmv === "number" ? `${m.csGuidedGmv} ${m.currency ?? ""}`.trim() : null,
    口径: m.basis,
    更新于: m.metricsAt ? inTz(m.metricsAt, ctx.merchant.timezone, "yyyy-MM-dd HH:mm") : null,
  })),
});

const dashTrend = (d: DashboardResponse) => ({
  ...dashRange(d),
  说明: "每天开始的会话段按去向分：AI 独立解决、转人工、Shopilot 成员回复、只有平台后台回复、未回复或进行中",
  每日: d.trend.some((t) => t.segments > 0) ? d.trend.filter((t) => t.segments > 0).map((t) => `${t.date}：共 ${t.segments} 段，AI 独立解决 ${t.aiResolved}，转人工 ${t.handedOff}，Shopilot 回复 ${t.shopilot}，平台后台回复 ${t.platform}，未回复或进行中 ${t.pending}`) : "这段时间没有会话段",
});

const dashShops = (d: DashboardShops) => ({
  按店铺: d.shops.map((x) => ({
    店铺: x.name,
    shopId: x.shopId,
    平台: PLATFORM_NAME[x.platform] ?? x.platform,
    会话段: x.segments,
    人工首响平均: x.firstReplyAvgSec === null ? null : replyTime(x.firstReplyAvgSec),
    十二小时回复率: rate(x.replied12h),
    AI独立解决率: rate(x.aiResolved),
    转人工比例: rate(x.handoffRate),
    工单按时率: rate(x.ticketsOnTimeRate),
  })),
});

const dashPeople = (d: DashboardPeople) => ({
  说明: "转化率 = 本人人工回复过的买家里，回复后 7 天内下单付款的占比，一单只算下单前最后回复的人；未结工单是现在的数，不随所选时间变",
  按人: d.people.length ? d.people.map((p) => ({
    姓名: p.name,
    角色: ROLE_LABEL[p.role],
    首个认领的会话段: p.segments,
    首响平均: p.firstReplyAvgSec === null ? null : replyTime(p.firstReplyAvgSec),
    十二小时回复率: rate(p.replied12h),
    转化率: rate(p.conversion),
    未结工单: p.openTickets,
    其中逾期: p.overdueTickets,
    转出比例: rate(p.transferRate),
    工单按时率: rate(p.ticketsOnTimeRate),
  })) : "这段时间没有成员接过会话，手上也没有未结工单，没有按人的数据",
});

const dashIssues = (d: DashboardResponse) => {
  const name = new Map(d.issues.categories.map((c) => [c.id, c.name]));
  const view = (v: DashboardResponse["issues"]["views"]["all"]) => ({ 会话段: v.segments, 还没提取: v.pending, 按类别: v.byCategory.map((c) => ({ 类别: name.get(c.categoryId) ?? "其他", 段数: c.count, categoryId: c.categoryId })) });
  return { ...dashRange(d), 全部有买家发言的会话段: view(d.issues.views.all), 转人工的AI接待段: view(d.issues.views.handoff), 说明: "要看某个类别下具体是哪些会话，用 dashboard_issue_segments 带上 categoryId" };
};

// ---------- 店铺与连接：字段换成页面上的叫法，平台指标写明口径 ----------

const SHOP_STATUS = { connected: "已连接", auth_expired: "授权过期", disconnected: "已断开" };
const APP_STATUS: Record<AppStatus, string> = { unverified: "未校验", verified: "已校验", invalid: "凭证失效" };
const HEALTH_RATING: Record<number, string> = { 1: "差", 2: "待改进", 3: "良好", 4: "优秀" };

const shopMetric = (m: ShopMetric | null) =>
  m && {
    指标: m.platformLabel,
    回复率: percent(m.responseRate) ?? "平台没给",
    目标: typeof m.target === "number" ? `≥ ${m.target}%` : null,
    平均回复时长: typeof m.responseTimeMins === "number" ? `${m.responseTimeMins} 分钟` : typeof m.responseTimeHours === "number" ? `${m.responseTimeHours} 小时` : null,
    未回复的聊天: m.nonResponded ?? null,
    账户健康评级: typeof m.rating === "number" ? `${HEALTH_RATING[m.rating] ?? m.rating}（${m.rating} / 4，平台对卖家账户的总评，不是买家给店铺打的评分）` : null,
    满意度: percent(m.satisfaction),
    会话数: m.sessions ?? null,
    口径: m.basis,
  };

const shopRow = (s: ShopRow) => ({
  id: s.id,
  店铺: s.name,
  平台: PLATFORM_NAME[s.platform] ?? s.platform,
  站点: s.market,
  连接: SHOP_STATUS[s.status],
  只读接入: s.readOnly ? "是：消息靠拉取进来，不能从 Shopilot 发送" : null,
  授权到期: s.authExpiresAt ?? "没有记录",
  接待模式: `工作时间内 ${RECEPTION_MODE_LABEL[s.modes.inHours as keyof typeof RECEPTION_MODE_LABEL] ?? s.modes.inHours}，工作时间外 ${RECEPTION_MODE_LABEL[s.modes.offHours as keyof typeof RECEPTION_MODE_LABEL] ?? s.modes.offHours}`,
  最近收到买家消息: s.lastInboundAt,
  平台指标: shopMetric(s.metrics),
  平台指标更新于: s.metricsAt,
  需要处理: s.issues.map((i) => i.text),
  历史回补: s.backfill.state === "failed" ? `失败：${s.backfill.error ?? "平台接口出错"}` : s.backfill.state === "done" ? null : "进行中",
  收发聊天: s.caps.chat ? null : "不可用",
});

const shopsShape = (d: ShopsResponse) => ({
  店铺数: d.summary.total,
  需要处理的店: d.summary.attention,
  店铺: d.items.map(shopRow),
  平台应用: d.apps.map((a) => ({ 平台: PLATFORM_NAME[a.platform] ?? a.platform, 状态: APP_STATUS[a.status], 授权到期: a.authExpiresAt, 店数: a.shopCount, 平台推送: a.pushSubscribed ? "已订阅" : "没订阅到 Shopilot" })),
  近七天连接事件: d.events.map((e) => ({ 时间: e.createdAt, 店铺: e.shopName, 事件: e.text })),
  说明: "授权在 7 天内到期的店会列进「需要处理」",
});

const shopShape = (d: ShopDetail) => ({ ...shopRow(d), 接入时间: d.connectedAt, 断开时间: d.disconnectedAt, 能力: d.capabilities, 最近事件: d.events.map((e) => ({ 时间: e.createdAt, 事件: e.text })) });

// ---------- 目录 ----------

/** 去掉只给页面筛选器、编辑界面用的大块字段 */
const omit =
  (...keys: string[]) =>
  (d: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(d).filter(([k]) => !keys.includes(k)));

const item = (i: DataItem) => i;
const LIST = { limit: "10" };
const MEMBER_STATUS = { active: "已启用", invited: "待接受", disabled: "已停用" };
const TICKET_LABELS: Labels = { status: TICKET_STATUS_LABEL, type: TICKET_TYPE_LABEL, waitingOn: WAITING_LABEL, origin: { platform: "平台事件自动建", manual: "手动建", rule: "规则自动建" } };

export const CATALOG: Array<{ group: string; items: DataItem[] }> = [
  {
    group: "数据看板",
    items: [
      item({ key: "dashboard", title: "数据 · 总览", answers: "一段时间内的会话段数、AI 独立解决率、人工首响、12 小时回复率、转人工比例与原因、草稿采纳率与改写率、工单按时率", route: dashboard, api: "dashboard", hint: DASH_HINT, page: "/dashboard", link: dashLink, shape: dashOverview }),
      item({ key: "dashboard_platform", title: "数据 · 平台口径", answers: "每家店在平台后台的指标：Shopee 聊天回复率与目标、未回复聊天数、账户健康总评，以及店铺表现（店铺评分、迟发率、取消率、退货退款率、未履约率、买家满意度、严重违规商品，各带平台目标与是否达标）；TikTok 客服回复率、响应时长、满意度、会话数、转化率、客服带来的成交额（问「平台口径」「回复率」「店铺评分」「迟发率」「哪家店不达标」用它）", route: dashboard, api: "dashboard", page: "/dashboard", link: "/dashboard", shape: dashPlatform }),
      item({ key: "dashboard_trend", title: "数据 · 每日会话段去向", answers: "每天的会话段数和去向（趋势图的数据）", route: dashboard, api: "dashboard", page: "/dashboard", link: dashLink, shape: dashTrend }),
      item({ key: "dashboard_shops", title: "数据 · 按店铺对比", answers: "每家店的会话段数、首响、12 小时回复率、AI 独立解决率、转人工比例、工单按时率（比哪家店好、哪家店差用它）", route: dashboardShops, api: "dashboard/shops", hint: "range、from、to 同 dashboard", page: "/dashboard", link: dashLink, shape: dashShops }),
      item({ key: "dashboard_people", title: "数据 · 按人统计", answers: "每位成员的会话段数、首响、12 小时回复率、转化率、未结工单数、转出比例、工单按时率", route: dashboardPeople, api: "dashboard/people", hint: "range、from、to、shopId 同 dashboard", page: "/dashboard", link: dashLink, shape: dashPeople }),
      item({ key: "dashboard_issues", title: "数据 · 问题类别", answers: "买家问题按类别的段数（全部会话段、转人工的会话段两种口径）", route: dashboard, api: "dashboard", page: "/dashboard", link: dashLink, shape: dashIssues }),
      item({ key: "dashboard_issue_segments", title: "数据 · 某类问题下的会话", answers: "某个问题类别下具体是哪些会话段", route: dashboardIssues, api: "dashboard/issues", hint: "range、from、to 同 dashboard；categoryId 从 dashboard_issues 的结果里取；view 是 all（全部）或 handoff（转人工的）", link: dashLink }),
      item({ key: "dashboard_draft_reviews", title: "数据 · AI 草稿与人工回复对比", answers: "AI 草稿和客服实际回复差在哪的样例（影子回复或辅助草稿，按修改分类）", route: dashboardDraftReviews, api: "dashboard/draft-reviews", hint: "range、from、to 同 dashboard；kind 是 shadow（影子回复）或 assist（辅助草稿）", link: dashLink }),
      item({ key: "issue_categories", title: "问题类别", answers: "商户定义了哪些问题类别", route: issueCategories, api: "issue-categories", link: "/dashboard?tab=data" }),
      item({ key: "today", title: "看板", answers: "今天的待办、各店情况、本人或团队的指标（含引导 GMV）、考核进度、知识贡献、买家之声本周变化", route: today, api: "today", page: "/dashboard", link: "/dashboard" }),
      item({ key: "assessment_targets", title: "考核目标线", answers: "各项考核指标的目标线是多少", route: assessmentTargets, api: "assessment-targets", link: "/dashboard" }),
      item({ key: "nav_summary", title: "各模块待办数", answers: "待认领与我的会话数、快到期的工单数、质检待办数、知识库待办数、要处理的店铺数、未读通知数", route: navSummary, api: "nav-summary" }),
    ],
  },
  {
    group: "工作台与会话",
    items: [
      item({ key: "conversations", title: "会话列表", answers: "某个视图下有哪些会话（各视图的会话数用 nav_summary）", route: conversations, api: "conversations", hint: "view：queue 待认领、ai AI 接待中、mine 我的、team 团队处理中、done 已结束", page: "/wb", link: "/wb", rowLink: (id) => `/wb/${id}` }),
      item({ key: "conversation_buyer", title: "会话的买家信息", answers: "这位买家的资料、历史订单与以前的会话", route: conversationBuyer, api: "conversations/[id]/buyer", path: ["id"], hint: "id 是会话编号", link: (a) => `/wb/${a.id}` }),
      item({ key: "conversation_search", title: "会话内搜消息", answers: "在一段会话里按关键词找消息", route: conversationSearch, api: "conversations/[id]/messages/search", path: ["id"], hint: "id 是会话编号，q 是关键词", link: (a) => `/wb/${a.id}` }),
      item({ key: "conversation_learning", title: "会话的学习记录", answers: "这段会话提交过哪些学习、结果怎样", route: conversationLearning, api: "conversations/[id]/learning", path: ["id"], hint: "id 是会话编号", link: (a) => `/wb/${a.id}` }),
      item({ key: "quick_replies", title: "快捷回复", answers: "有哪些快捷回复", route: quickReplies, api: "quick-replies", hint: "usable=1 只列提问人能用的" }),
      item({ key: "library_qa", title: "客服可查的问答", answers: "客服在工作台能查到的已发布问答和各语言版本", route: libraryQa, api: "knowledge/library/qa", fixed: LIST, link: "/knowledge" }),
      item({ key: "library_cards", title: "客服可查的经验卡", answers: "客服在工作台能查到的经验卡", route: libraryCards, api: "knowledge/library/cards", fixed: LIST, link: "/knowledge" }),
    ],
  },
  {
    group: "工单、订单与开票",
    items: [
      item({ key: "tickets", title: "工单列表", answers: "有哪些工单、各状态和类型的数量、哪些快到期或已超时", route: tickets, api: "tickets", fixed: LIST, hint: "scope：mine 指派给我的、all 能看到的全部", page: "/tickets", link: "/tickets", rowLink: (id) => `/tickets/${id}`, labels: TICKET_LABELS }),
      item({ key: "ticket", title: "工单详情", answers: "一张工单的内容、时限、处理记录", route: ticket, api: "tickets/[id]", path: ["id"], link: (a) => `/tickets/${a.id}`, labels: TICKET_LABELS }),
      item({ key: "after_sale", title: "售后单详情", answers: "一张退货退款或取消申请的状态、金额、证据、截止时间", route: afterSale, api: "after-sales/[id]", path: ["id"], hint: "id 是售后单编号，从订单详情里取" }),
      item({ key: "invoices", title: "发票记录", answers: "开过哪些发票或收据", route: invoices, api: "invoices", fixed: LIST, page: "/orders/invoices", link: "/orders/invoices" }),
      item({ key: "invoice_preview", title: "开票预览", answers: "给某张订单开票会用什么抬头、税率，还缺哪些开票资料", route: invoicePreview, api: "invoices/preview", hint: "orderId 是订单编号" }),
      item({ key: "invoice_profile", title: "开票资料", answers: "商户和各店铺的开票主体、税号、税率设置", route: invoiceProfile, api: "invoice-profile", link: "/settings" }),
    ],
  },
  {
    group: "质检",
    items: [
      item({ key: "quality_summary", title: "质检 · 待办数", answers: "质检还有多少待复核、待确认", route: qualitySummary, api: "quality/summary", page: "/quality", link: "/quality" }),
      item({ key: "quality_overview", title: "质检 · 周总览", answers: "某一周的抽检数、通过率、各人和各问题的分布", route: qualityOverview, api: "quality/overview", who: "管理员、组长", hint: "week 是那一周周一的日期（YYYY-MM-DD），不给是最近一周", page: "/quality", link: "/quality" }),
      item({ key: "quality_samples", title: "质检 · 抽检列表", answers: "待复核或已复核的抽检会话", route: qualitySamples, api: "quality/samples", who: "管理员、组长；员工只看自己被抽到的", hint: "view：todo 待复核、done 已复核", page: "/quality", link: "/quality", rowLink: (id) => `/quality?sample=${id}` }),
      item({ key: "quality_sample", title: "质检 · 一条抽检", answers: "一条抽检的会话、AI 初判结论与理由、复核结果", route: qualitySample, api: "quality/samples/[id]", path: ["id"], hint: "id 是抽检编号（地址里的 sample=…）", link: (a) => `/quality?sample=${a.id}` }),
      item({ key: "quality_mine", title: "质检 · 我的结果", answers: "提问人自己被抽检的结果和问题", route: qualityMine, api: "quality/mine", page: "/quality", link: "/quality" }),
      item({ key: "quality_hits", title: "质检 · 规则命中", answers: "哪些会话命中了质检规则（超时未回、敏感词等）", route: qualityHits, api: "quality/hits", who: "管理员、组长；员工只看自己的", hint: "status：open 未处理、all 全部", link: "/quality" }),
      item({ key: "quality_hit", title: "质检 · 一条规则命中", answers: "一条规则命中的会话与依据", route: qualityHit, api: "quality/hits/[id]", path: ["id"], link: "/quality" }),
      item({ key: "quality_ai_issues", title: "质检 · AI 回复的问题", answers: "AI 回复被判出的问题清单", route: qualityAiIssues, api: "quality/ai-issues", who: "管理员、组长", hint: "status：open 未解决、resolved 已解决", link: "/quality" }),
      item({ key: "quality_judgements", title: "质检 · 未抽中的不通过", answers: "某一周 AI 初判不通过但没被抽中的会话段", route: qualityJudgements, api: "quality/judgements", who: "管理员、组长", hint: "week 必填，是那一周周一的日期（YYYY-MM-DD）", link: "/quality" }),
    ],
  },
  {
    group: "知识库与产品",
    items: [
      item({ key: "knowledge_documents", title: "知识库 · 资料", answers: "上传了哪些资料、状态、是否给 AI 用", route: knowledgeDocuments, api: "knowledge/documents", fixed: LIST, page: "/knowledge", link: "/knowledge" }),
      item({ key: "knowledge_document", title: "知识库 · 一份资料", answers: "一份资料的详情与处理状态", route: knowledgeDocument, api: "knowledge/documents/[id]", path: ["id"], link: "/knowledge" }),
      item({ key: "knowledge_document_chunks", title: "知识库 · 资料的内容", answers: "一份资料切出来的文字内容", route: knowledgeChunks, api: "knowledge/documents/[id]/chunks", path: ["id"], link: "/knowledge" }),
      item({ key: "knowledge_qa", title: "知识库 · 问答", answers: "问答列表，含草稿、待审核、已发布（只找已发布的标准回复用 search_knowledge）", route: knowledgeQa, api: "knowledge/qa", fixed: LIST, page: "/knowledge", link: "/knowledge?tab=qa", rowLink: (id) => `/knowledge?tab=qa&qa=${id}`, labels: { status: QA_STATUS_LABEL } }),
      item({ key: "knowledge_qa_item", title: "知识库 · 一条问答", answers: "一条问答的问法、回复、各语言版本、状态", route: knowledgeQaItem, api: "knowledge/qa/[id]", path: ["id"], link: (a) => `/knowledge?tab=qa&qa=${a.id}`, labels: { status: QA_STATUS_LABEL } }),
      item({ key: "knowledge_cards", title: "知识库 · 经验卡", answers: "经验卡列表与状态", route: knowledgeCards, api: "knowledge/cards", fixed: LIST, page: "/knowledge", link: "/knowledge?tab=cards", labels: { status: CARD_STATUS_LABEL } }),
      item({ key: "knowledge_card", title: "知识库 · 一张经验卡", answers: "一张经验卡的适用情形、处理步骤、体检结果", route: knowledgeCard, api: "knowledge/cards/[id]", path: ["id"], link: "/knowledge?tab=cards", labels: { status: CARD_STATUS_LABEL } }),
      item({ key: "knowledge_check_coverage", title: "知识库检查 · 语种覆盖", answers: "每种语言有多少条问答写好了外语版、缺多少条、缺的里哪些近 30 天被 AI 用得最多、哪些外语版写好了还没人看", route: knowledgeCheckCoverage, api: "knowledge/check/coverage", fixed: LIST, who: "有「管本国内容」以上知识库权限的人", hint: "lang 不给时看第一种语言；langs 是每种语言的总数，items 是这种语言缺的问答（hits 是近 30 天被带进 AI 出稿的次数），waiting 是写好了等人看的", page: "/knowledge", link: (a) => `/knowledge?tab=check&block=lang${a.lang ? `&lang=${a.lang}` : ""}`, rowLink: (id) => `/knowledge?tab=check&block=lang&item=${id}` }),
      item({ key: "knowledge_check_cards", title: "知识库检查 · 经验卡使用", answers: "每张已发布的经验卡近 30 天用了几次、成功率多少、哪些一次都没用过", route: knowledgeCheckCards, api: "knowledge/check/cards", who: "有「管本国内容」以上知识库权限的人", hint: "calls 近 30 天调用次数；successRate 有结果的调用满 30 次才有；zero 一次没用过的张数，其中 zeroFresh 张发布还不到 30 天", page: "/knowledge", link: "/knowledge?tab=check&block=cards", rowLink: (id) => `/knowledge?tab=check&block=cards&item=${id}` }),
      item({ key: "knowledge_check_duplicates", title: "知识库检查 · 重复内容", answers: "哪些问答、哪些经验卡看着像重复，AI 建议合并、先核对还是不是重复，上次什么时候比对的", route: knowledgeCheckDuplicates, api: "knowledge/check/duplicates", who: "有「管本国内容」以上知识库权限的人", hint: "kind：qa 问答、card 经验卡，不给是两类都看；advice.do：merge 合并、check 先核对、distinct 不是重复；advice.keep 是建议留 a 还是 b", page: "/knowledge", link: (a) => `/knowledge?tab=check&block=dup${a.kind ? `&kind=${a.kind}` : ""}`, rowLink: (id) => `/knowledge?tab=check&block=dup&item=${id}` }),
      item({ key: "knowledge_bench", title: "知识库测试台 · 测 AI", answers: "最近几次批量测试 AI 答对多少、错在哪类，今天还能测几次", route: knowledgeBench, api: "knowledge/bench", hint: "runs 从新到旧；live 是线上版提示词的结果，trial 是试用版；rate 是答对的百分比，判不了和 AI 出错的不计入", link: "/knowledge?tab=test", rowLink: (id) => `/knowledge?tab=test&run=${id}` }),
      item({ key: "knowledge_bench_run", title: "知识库测试台 · 一次测试", answers: "一次批量测试的逐题结果：买家问题、AI 回答、标准答案、判断理由", route: knowledgeBenchRun, api: "knowledge/bench/runs/[id]", path: ["id"], link: (a) => `/knowledge?tab=test&run=${a.id}` }),
      item({ key: "knowledge_practice", title: "知识库测试台 · 练客服", answers: "提问人练过哪些模拟买家场景、得几分；组长和管理员还能看组员练习情况", route: knowledgePractice, api: "knowledge/practice", hint: "mine 是提问人自己的；team 是组员的，ready 是可以上岗（必练场景全部练过、平均 80 分以上），weak 是最常见的问题", link: "/knowledge?tab=practice", rowLink: (id) => `/knowledge?tab=practice&practice=${id}` }),
      item({ key: "knowledge_practice_item", title: "知识库测试台 · 一次练习", answers: "一次模拟接待的对话和逐句点评", route: knowledgePracticeItem, api: "knowledge/practice/[id]", path: ["id"], link: (a) => `/knowledge?tab=practice&practice=${a.id}` }),
      item({ key: "knowledge_categories", title: "知识库 · 资料分类", answers: "资料有哪些分类", route: knowledgeCategories, api: "knowledge/categories", link: "/knowledge" }),
      item({ key: "knowledge_learning", title: "知识库 · 学习任务", answers: "从会话里学到的待确认内容和处理结果", route: knowledgeLearning, api: "knowledge/learning", fixed: LIST, hint: "mine=1 只看提问人自己提交的", link: "/knowledge", labels: { status: LEARNING_STATUS_LABEL } }),
      item({ key: "knowledge_learning_item", title: "知识库 · 一条学习任务", answers: "一条学习任务的来源会话、提议的改动、结果", route: knowledgeLearningItem, api: "knowledge/learning/[id]", path: ["id"], link: "/knowledge", labels: { status: LEARNING_STATUS_LABEL } }),
      item({ key: "knowledge_agent_status", title: "知识库 · AI 自动维护状态", answers: "AI 自动改知识库有没有被暂停、今天改了几处、近几周的采纳率与一致率", route: knowledgeAgentStatus, api: "knowledge/agent-status", link: "/knowledge" }),
      item({ key: "products", title: "产品清单", answers: "产品清单里有哪些产品（物料编码、官方名称）", route: products, api: "products", hint: "q 是产品名或编码", link: "/knowledge" }),
      item({ key: "product", title: "一个产品", answers: "一个产品的详情和绑定的平台商品", route: product, api: "products/[id]", path: ["id"], link: "/knowledge" }),
      item({ key: "product_library", title: "产品库", answers: "各产品有哪些规格和编码、各平台几个商品链接、近 90 天多少单", route: productLibrary, api: "products/library", hint: "kind：main 主产品、accessory 配件；q 是系列、产品名、规格或编码", link: "/knowledge?tab=products" }),
      item({ key: "product_bundles", title: "套装", answers: "哪些卖家 SKU 是套装、里面有什么、哪些还要确认", route: productBundles, api: "products/bundles", hint: "filter：todo 要处理的、all 全部；q 是卖家 SKU、套装名或产品名", link: "/knowledge?tab=products&ptab=bundles" }),
      item({ key: "sku_bindings", title: "平台商品与产品的对应", answers: "哪些平台商品还没对应到产品清单", route: skuBindings, api: "products/sku-bindings", fixed: LIST, hint: "state：unmapped 没对应的、mapped 已对应的、all 全部", link: "/knowledge" }),
      item({ key: "products_unmapped", title: "没对应到产品的平台商品", answers: "会话里出现过、还没对应到产品清单的平台商品", route: productsUnmapped, api: "products/unmapped", link: "/knowledge" }),
    ],
  },
  {
    group: "接待设置、店铺、团队、套餐",
    items: [
      item({ key: "reception", title: "接待设置", answers: "每家店工作时间内外的接待模式、工作时间、提示词", route: reception, api: "reception", page: "/reception", link: "/reception" }),
      item({ key: "ticket_types", title: "工单类型与时限", answers: "各类工单的处理时限设置", route: ticketTypes, api: "reception/ticket-types", link: "/reception" }),
      item({ key: "shops", title: "店铺与连接", answers: "接了哪些店铺、连接与授权状态、最近进线时间、平台指标（含 Shopee 账户健康评级）、哪些店需要处理", route: shops, api: "shops", hint: "status：attention 只看需要处理的；period 是平台指标窗口", page: "/shops", link: "/shops", shape: shopsShape }),
      item({ key: "shop", title: "一家店铺", answers: "一家店的授权到期时间、能力、最近事件、平台指标", route: shop, api: "shops/[id]", path: ["id"], hint: "id 从 shops 的结果里取", link: "/shops", shape: shopShape }),
      item({ key: "members", title: "团队成员", answers: "有哪些成员、角色、负责的店铺、状态、近期处理量", route: members, api: "members", page: "/team", link: "/team", labels: { status: MEMBER_STATUS } }),
      item({ key: "member_options", title: "可指派的成员", answers: "某家店（或全部）可以转交、指派的成员名单", route: memberOptions, api: "members/options" }),
      item({ key: "login_events", title: "登录记录", answers: "成员最近的登录成功与失败记录", route: loginEvents, api: "login-events", link: "/team" }),
      item({ key: "billing", title: "用量与套餐", answers: "当前套餐、本期已用与剩余的出稿次数、按天和按店铺的用量、账单", route: billing, api: "billing", page: "/billing", link: "/billing" }),
      item({ key: "billing_plans", title: "可选套餐", answers: "有哪些套餐和价格", route: billingPlans, api: "billing/plans", link: "/billing" }),
    ],
  },
  {
    group: "商户设置、通知与账号",
    items: [
      item({ key: "merchant", title: "商户资料", answers: "商户名称、时区、语言等资料", route: merchant, api: "merchant", page: "/settings", link: "/settings" }),
      item({ key: "notification_rules", title: "通知规则", answers: "哪些事件会发通知、发给谁", route: notificationRules, api: "notification-rules", link: "/settings" }),
      item({ key: "security_policy", title: "安全设置", answers: "两步验证要求、IP 限制、会话时长等安全策略", route: securityPolicy, api: "security-policy", link: "/settings" }),
      item({ key: "data_policy", title: "数据设置", answers: "数据保留时长等数据策略", route: dataPolicy, api: "data-policy", link: "/settings" }),
      item({ key: "data_exports", title: "数据导出记录", answers: "申请过哪些数据导出、状态", route: dataExports, api: "data/exports", link: "/settings" }),
      item({ key: "audit_logs", title: "审计日志", answers: "谁在什么时候改了什么", route: auditLogs, api: "audit-logs", fixed: { limit: "20" }, hint: "range：7d、30d、90d；module 是模块", link: "/settings" }),
      item({ key: "feishu", title: "飞书通知", answers: "飞书有没有接上、哪些通知开着", route: feishu, api: "feishu", link: "/settings" }),
      item({ key: "notifications", title: "我的通知", answers: "提问人收到的通知和未读数", route: notifications, api: "notifications" }),
      item({ key: "me", title: "我的账号", answers: "提问人自己的角色、权限、负责的店铺、所在商户", route: me, api: "me", link: "/account", labels: { status: { ...MEMBER_STATUS, ...SHOP_STATUS } } }),
      item({ key: "me_sessions", title: "我的登录设备", answers: "提问人的账号在哪些设备上登录着", route: meSessions, api: "me/sessions", link: "/account" }),
    ],
  },
  {
    group: "买家之声（要一句话问统计用 ask_voc；下面是页面上各块的原始数据）",
    items: [
      item({ key: "voc", title: "买家之声 · 总览", answers: "问题率、各类问题的段数与变化、突增", route: voc, api: "voc", hint: "weeks 是看最近几周", page: "/voc", link: "/voc", shape: omit("insights") }),
      item({ key: "voc_page", title: "买家之声 · 市场、产品、售后页", answers: "使用场景、售前顾虑、各国差别、竞品；先改哪几件、功能口碑；买家在哪一步来问、哪些可以不用来问、一次解决、退换", route: vocPage, api: "voc/pages/[page]", path: ["page"], hint: "page 写 market、product 或 after", link: "/voc" }),
      item({ key: "voc_diagnosis", title: "买家之声 · 问题是怎么来的", answers: "一个问题多在发货后第几天出现、哪一批货特别多", route: vocDiagnosis, api: "voc/pages/diagnosis", hint: "key 从 voc_page（product）的 work 里取", link: "/voc" }),
      item({ key: "voc_week_pages", title: "买家之声 · 本周三条结论", answers: "这周市场、产品、售后各自最要紧的一条", route: vocWeekPages, api: "voc/pages/week", link: "/voc" }),
      item({ key: "voc_issues", title: "买家之声 · 问题列表", answers: "按产品与问题聚合的问题清单、段数、是否突增", route: vocIssues, api: "voc/issues", link: "/voc" }),
      item({ key: "voc_issue_detail", title: "买家之声 · 一个问题", answers: "一个问题的趋势、原话、涉及的店铺和产品", route: vocIssueDetail, api: "voc/issues/detail", hint: "参数从 voc_issues 的结果里取", link: "/voc" }),
      item({ key: "voc_impact", title: "买家之声 · 问题的影响", answers: "一个问题带来的退款意图、转人工等影响", route: vocImpact, api: "voc/impact", hint: "参数同 voc_issue_detail", link: "/voc" }),
      item({ key: "voc_items", title: "买家之声 · 事项", answers: "跟进中的事项、负责团队、状态", route: vocItems, api: "voc/items", link: "/voc", labels: { status: VOC_ITEM_STATUS_LABEL } }),
      item({ key: "voc_item", title: "买家之声 · 一个事项", answers: "一个事项的详情与进展", route: vocItem, api: "voc/items/[id]", path: ["id"], link: "/voc", labels: { status: VOC_ITEM_STATUS_LABEL } }),
      item({ key: "voc_segments", title: "买家之声 · 会话段", answers: "某个筛选下具体是哪些会话段和原话", route: vocSegments, api: "voc/segments", link: "/voc" }),
      item({ key: "voc_segment", title: "买家之声 · 一个会话段", answers: "一个会话段的原话与抽取结果", route: vocSegment, api: "voc/segments/[id]", path: ["id"], link: "/voc" }),
      item({ key: "voc_facets", title: "买家之声 · 维度分布", answers: "按产品、站点、类别等维度的分布", route: vocFacets, api: "voc/facets", link: "/voc", shape: omit("catalog", "canManage") }),
      item({ key: "voc_subcategories", title: "买家之声 · 细分问题", answers: "某个产品某类问题下的细分问题", route: vocSubcategories, api: "voc/subcategories", link: "/voc" }),
      item({ key: "voc_clusters", title: "买家之声 · 未归类的聚类", answers: "「其他」里聚出来的新问题", route: vocClusters, api: "voc/clusters", link: "/voc" }),
      item({ key: "voc_topics", title: "买家之声 · 跟踪专题", answers: "有哪些跟踪专题", route: vocTopics, api: "voc/topics", link: "/voc" }),
      item({ key: "voc_topic", title: "买家之声 · 一个专题", answers: "一个跟踪专题的趋势与原话", route: vocTopic, api: "voc/topics/[id]", path: ["id"], link: "/voc" }),
      item({ key: "voc_reports", title: "买家之声 · 突增报告", answers: "出过哪些突增报告", route: vocReports, api: "voc/reports", link: "/voc" }),
      item({ key: "voc_report", title: "买家之声 · 一份突增报告", answers: "一份突增报告的内容", route: vocReport, api: "voc/reports/[id]", path: ["id"], link: "/voc" }),
      item({ key: "voc_monthly", title: "买家之声 · 月报列表", answers: "有哪些月份的月报", route: vocMonthly, api: "voc/monthly", link: "/voc" }),
      item({ key: "voc_month", title: "买家之声 · 一份月报", answers: "某个月的月报内容", route: vocMonth, api: "voc/monthly/[month]", path: ["month"], hint: "month 写成 YYYY-MM", link: "/voc" }),
      item({ key: "voc_annotations", title: "买家之声 · 标注", answers: "趋势图上的标注（发版、活动等）", route: vocAnnotations, api: "voc/annotations", link: "/voc" }),
      item({ key: "voc_shares", title: "买家之声 · 分享链接", answers: "分享出去了哪些页面", route: vocShares, api: "voc/shares", link: "/voc" }),
      item({ key: "voc_team_contacts", title: "买家之声 · 团队联系人", answers: "各负责团队的联系人", route: vocTeamContacts, api: "voc/team-contacts", link: "/voc" }),
      item({ key: "voc_ask_history", title: "买家之声 · 提问记录", answers: "以前在买家之声问过什么", route: vocAskHistory, api: "voc/ask/history", link: "/voc" }),
      item({ key: "voc_ask", title: "买家之声 · 一次提问的结果", answers: "以前一次提问的结果", route: vocAsk, api: "voc/ask/[id]", path: ["id"], link: "/voc" }),
    ],
  },
];

/**
 * 没进目录的 GET 接口和原因。除了这里列的，src/app/api/v1 下每个 GET 接口都要在 CATALOG 里有一项。
 */
export const NOT_IN_CATALOG: Record<string, string> = {
  "search": "有专门的 search 工具",
  "orders": "有专门的 find_orders 工具",
  "orders/[id]": "有专门的 find_orders 工具",
  "conversations/[id]": "有专门的 read_conversation 工具",
  "assistant/chats": "助手自己的对话历史",
  "assistant/chats/[id]": "助手自己的对话历史",
  "assistant/attachments/[id]": "助手自己的附件，返回文件",
  "files/[id]": "返回文件",
  "invoices/[id]/pdf": "返回 PDF 文件",
  "conversations/[id]/messages/[messageId]/media": "返回图片或视频",
  "conversations/[id]/products": "要给平台商品编号，实时向平台取商品卡",
  "shops/[id]/products": "实时向平台取商品",
  "shops/[id]/coupons": "实时向平台取优惠券",
  "after-sales/[id]/reject-reasons": "实时向平台取拒绝原因",
  "connect/[platform]/probe": "实时向平台校验凭证",
  "connect/drafts/[platform]": "接入向导里还没提交的应用凭证草稿",
  "feishu/chats": "实时向飞书取群列表",
  "tickets/[id]/feishu": "转发工单时才用的飞书目标列表",
  "knowledge/check/scope": "界面用来决定给「直接改」还是「提交修改」，不是业务数据",
  "knowledge/check/changes": "等审的修改带整条内容，在待审核页看；条数在待办里",
  "knowledge/check/ops": "检查页的撤销清单，操作记录用 audit_logs 查",
  "voc/brief": "读的时候会生成本周简报的记录",
  "me/guide": "新手指南的界面进度，不是业务数据",
  "invitations/by-token/[token]": "没登录也能看的邀请预览",
  "oauth/[platform]/callback": "平台授权回调，不是数据接口",
};

export const DATA_ITEMS = new Map(CATALOG.flatMap((g) => g.items).map((i) => [i.key, i]));

// ---------- 谁能看、参数说明 ----------

const permsOf = (i: DataItem): Permission[] => {
  const p = i.route.spec.perm;
  return p === undefined ? [] : Array.isArray(p) ? p : [p];
};

/** 提问人过不过得了这项接口写明的权限（服务里按角色、按店铺再判的那部分，执行时照常生效） */
export const canRead = (ctx: MemberContext, i: DataItem) => permsOf(i).every((p) => ctx.can(p));

/** 组长只看得到负责店铺的那几项 */
const SHOP_SCOPED = new Set<Permission>(["wb.team", "tickets.manage", "dashboard.view", "today.view"]);

/** 给人看的「谁能看」：按接口写明的权限推出默认能看的角色 */
export function whoCanRead(i: DataItem): string {
  if (i.who) return i.who;
  const perms = permsOf(i);
  if (!perms.length) return "全部成员";
  const roles = (["admin", "lead", "agent"] as const).filter((r) => perms.every((p) => rolesWith(p).includes(r)));
  const scoped = perms.some((p) => SHOP_SCOPED.has(p));
  return roles.map((r) => (r === "lead" && scoped ? "组长（限负责店铺）" : ROLE_LABEL[r])).join("、");
}

const HIDDEN_PARAMS = new Set(["format", "cursor", "offset"]);

/** 接口查询参数的写法，直接从接口自己的 zod 结构读出来，接口改了这里跟着变 */
function queryDoc(i: DataItem): string[] {
  const q = i.route.spec.query;
  if (!q) return [];
  const js = z.toJSONSchema(q, { io: "input", unrepresentable: "any" }) as { properties?: Record<string, { enum?: unknown[]; anyOf?: Array<{ enum?: unknown[] }> }>; required?: string[] };
  return Object.entries(js.properties ?? {})
    .filter(([k]) => !HIDDEN_PARAMS.has(k) && !(i.fixed && k in i.fixed))
    .map(([k, v]) => {
      // 补充说明里已经讲了这个参数怎么填的，不再重复列取值
      const values = i.hint?.includes(k) ? [] : (v.enum ?? v.anyOf?.flatMap((x) => x.enum ?? []) ?? []);
      const req = js.required?.includes(k) ? "，必填" : "";
      return values.length && values.length <= 10 ? `${k}（${values.join("|")}${req}）` : `${k}${req ? "（必填）" : ""}`;
    });
}

/** 和前面某一项走同一个接口的（看板的几块）：参数只在第一项写一遍 */
const firstOfRoute = (i: DataItem) => [...DATA_ITEMS.values()].find((x) => x.route === i.route)!;

const itemLine = (i: DataItem) => {
  const first = firstOfRoute(i);
  if (first !== i) return `- ${i.key}：${i.title}。${i.answers}。参数同 ${first.key}`;
  const params = [...(i.path ?? []).map((p) => `${p}（必填）`), ...queryDoc(i)];
  return `- ${i.key}：${i.title}。${i.answers}${params.length ? `。参数：${params.join("、")}` : ""}${i.hint ? `。${i.hint}` : ""}`;
};

/** 写进 read_data 工具说明的目录：提问人能读的项逐条列出，读不了的只列名字（问到时照实说看不到） */
export function catalogText(ctx: MemberContext): string {
  const lines: string[] = [];
  const hidden: string[] = [];
  for (const g of CATALOG) {
    const mine = g.items.filter((i) => canRead(ctx, i));
    hidden.push(...g.items.filter((i) => !canRead(ctx, i)).map((i) => i.title));
    if (mine.length) lines.push(`【${g.group}】`, ...mine.map(itemLine));
  }
  if (hidden.length) lines.push(`提问人的角色读不了这些（问到时说他的账号看不到，可以找管理员或组长）：${[...new Set(hidden.map((t) => t.split(" · ")[0]))].join("、")}`);
  return lines.join("\n");
}

/** 用户所在页面对应的数据项（位置行里提示模型：页面文字不够时直接读这些） */
export function itemsForPage(ctx: MemberContext, pathname: string): DataItem[] {
  return [...DATA_ITEMS.values()].filter((i) => i.page && (pathname === i.page || pathname.startsWith(`${i.page}/`)) && canRead(ctx, i));
}

// ---------- 裁剪 ----------

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 不交给模型的字段：密钥与凭证、支付方式、各种地址（图片、文件、免登录的分享链接）、翻页游标，和只给界面用的字段 */
const DROP_KEY = /secret|token|password|credential|signature|api_?key|app_?key|webhook|paymentMethod|avatar|url$|cursor|^(raw|version|defaultVisible|generatedAt|remainingSec|userId)$/i;
/** 值是枚举的字段换成页面上的叫法（各项通用的） */
const VALUE_LABEL: Labels = {
  platform: PLATFORM_NAME,
  role: ROLE_LABEL,
  statusGroup: STATUS_GROUP_LABEL,
  handlingState: { bot: "AI 接待", awaiting_human: "待认领", human: "人工处理中", closed: "已结束" },
  stage: QA_STAGE_LABEL,
  team: VOC_TEAM_LABEL,
  dueSource: { merchant: "商户时限", platform: "平台截止" },
  ...Object.fromEntries(["inHours", "offHours", "modeInHours", "modeOffHours"].map((k) => [k, RECEPTION_MODE_LABEL])),
};

const clipText = (s: string, n: number) => {
  const chars = [...s];
  return chars.length > n ? `${chars.slice(0, n).join("")}…` : s;
};

type CompactOptions = { tz: string; rows: number; chars: number; labels: Labels; rowLink?: (id: string) => string };

/**
 * 通用裁剪：去掉空值、密钥类字段和各种地址；时间换成商户时区；枚举值换成页面上的叫法；长文字截短；列表只留前几条并写明还有多少。
 * 列表里带会话、工单、订单编号的行补上站内链接，回答里可以直接当出处。
 */
function compact(value: unknown, o: CompactOptions, depth = 0, row = false): unknown {
  if (value === null || value === undefined || value === "") return undefined;
  if (typeof value === "string") return ISO_TIME.test(value) ? inTz(value, o.tz, "yyyy-MM-dd HH:mm") : clipText(value, o.chars);
  if (typeof value !== "object") return value;
  if (depth > 6) return undefined;
  if (Array.isArray(value)) {
    // 一串数（各周、各天的值）整串留着，截掉了就读不出趋势
    const keep = value.every((v) => typeof v === "number") ? Math.max(o.rows, 31) : o.rows;
    const rows = value.slice(0, keep).map((v) => compact(v, o, depth + 1, depth <= 2)).filter((v) => v !== undefined);
    if (value.length > keep) rows.push(`还有 ${value.length - keep} 条没列出`);
    return rows.length ? rows : undefined;
  }
  const src = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) {
    if (DROP_KEY.test(k)) continue;
    // 行里嵌着的对象（店铺、处理人）只留名字这类给人看的，不留它自己的编号
    if (!row && depth > 1 && k === "id") continue;
    const label = typeof v === "string" ? (o.labels[k]?.[v] ?? VALUE_LABEL[k]?.[v]) : undefined;
    const c = label ?? compact(v, o, depth + 1);
    if (c !== undefined) out[k] = c;
  }
  if (row && out.link === undefined) {
    const id = (k: string) => (typeof src[k] === "string" && UUID.test(src[k] as string) ? (src[k] as string) : null);
    const link = o.rowLink && id("id") ? o.rowLink(id("id")!) : id("conversationId") ? `/wb/${id("conversationId")}` : id("ticketId") ? `/tickets/${id("ticketId")}` : id("orderId") ? `/orders?order=${id("orderId")}` : null;
    if (link) out.link = link;
  }
  return Object.keys(out).length ? out : undefined;
}

/** 由宽到紧试几档（每个列表几条、每段文字几个字），取第一档放得进上限的；最紧一档还放不下时由调用方截断 */
const FIT_LEVELS = [
  { rows: ASSISTANT_LIMIT.dataRows, chars: ASSISTANT_LIMIT.dataTextChars },
  { rows: 6, chars: 100 },
  { rows: 3, chars: 60 },
];

export function fitData(value: unknown, o: Omit<CompactOptions, "rows" | "chars">): { data: unknown; tight: boolean } {
  let data: unknown;
  for (const [n, level] of FIT_LEVELS.entries()) {
    data = compact(value, { ...o, ...level });
    if (JSON.stringify(data ?? "").length <= ASSISTANT_LIMIT.dataResultChars - 300) return { data, tight: n > 0 };
  }
  return { data, tight: true };
}

// ---------- 执行 ----------

export type ReadOutcome = { ok: true; result: unknown; note: string } | { ok: false; text: string; note: string };

/** 读一项数据：以提问人的身份走接口自己的权限与参数校验；被拒绝、参数不对、没找到都回一句给模型的说明，不抛错 */
export async function readData(ctx: MemberContext, key: string, args: Args): Promise<ReadOutcome> {
  const i = DATA_ITEMS.get(key);
  if (!i) return { ok: false, text: `没有「${key}」这项数据，数据项只能从目录里选。`, note: "没有这项数据" };
  const missing = (i.path ?? []).filter((p) => !args[p]);
  if (missing.length) return { ok: false, text: `读「${i.title}」要给 ${missing.join("、")}：从位置行、页面的「地址里的参数」或上一步的结果里取，取不到就先读列表。`, note: "缺参数" };
  const params = Object.fromEntries((i.path ?? []).map((p) => [p, args[p]]));
  const query = { ...Object.fromEntries(Object.entries(args).filter(([k]) => !(i.path ?? []).includes(k) && !HIDDEN_PARAMS.has(k))), ...i.fixed };
  try {
    const data = await invokeRoute(i.route, ctx, { query, params });
    if (data instanceof Response) return { ok: false, text: `「${i.title}」这次返回的是文件，读不了。`, note: "读不了" };
    const link = typeof i.link === "function" ? i.link(args) : i.link;
    const { data: body, tight } = fitData(i.shape ? i.shape(data, ctx) : data, { tz: ctx.merchant.timezone, labels: i.labels ?? {}, rowLink: i.rowLink });
    const more = tight ? { 提示: "内容多，每个列表只留了前几条、长文字截短了；要看更细的，加筛选参数再读一次，或读单条详情" } : {};
    return { ok: true, result: { 数据项: i.title, ...(link ? { link } : {}), ...more, 数据: body ?? "没有数据" }, note: i.title };
  } catch (e) {
    if (e instanceof ZodError) return { ok: false, text: `参数不对：${e.issues.map((x) => `${x.path.join(".")} ${x.message}`).join("；")}`, note: "参数不对" };
    if (e instanceof Problem) {
      if (e.status === 403) return { ok: false, text: `提问人看不到「${i.title}」（默认${whoCanRead(i)}能看，管理员可以在团队与权限里单独调整）。照实告诉他这项他的账号看不到，不要猜里面的数。`, note: "没有权限" };
      if (e.status === 404) return { ok: false, text: "没找到，或者提问人看不到这条。", note: "没找到" };
      return { ok: false, text: `读不了：${e.detail ?? e.title}`, note: "读不了" };
    }
    throw e;
  }
}
