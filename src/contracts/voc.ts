import { z } from "zod";
import { vocInsightPick, type VocInsights } from "./voc-insights";
import { charCount } from "./reception";

// 买家之声契约（FLOW-VOC、REQ-OPS-002）：前后端共用。
// 计数单位是会话段：统计范围内开始、AI 已提取问题、买家会话（不含达人、回补段）；纠错标「不是买家的问题」的段剔除。

/** 统计时段可选：最近几个完整自然周（周一开始，按商户时区） */
export const VOC_WEEK_OPTIONS = [4, 8, 12] as const;
export const VOC_DEFAULT_WEEKS = 8;
/** 自选起止日（商户当地日历，含首尾）最长多少天 */
export const VOC_MAX_DAYS = 182;
/** 跟踪专题最多显示的周数（从起始周往后） */
export const VOC_TOPIC_MAX_WEEKS = 26;
/** 突增：最近一周的段数 ≥ minCount 且 ≥ 前 baseline 周平均的 multiple 倍；连续 confirm 周都算才标「确认」，只有一周标「观察」 */
export const VOC_SPIKE = { baseline: 4, multiple: 2, minCount: 10, confirm: 2 } as const;
/** 售中、售后段没有商品卡和订单卡时，取买家在本店段开始前多少天内的最近一单认产品 */
export const VOC_ORDER_LOOKBACK_DAYS = 90;
/** 售前段问完多少天内在本店下单算「下单了」；下单率只算段开始已满这么多天（7 × 24 小时）的售前段 */
export const VOC_PRESALE_ORDER_DAYS = 7;
/** 每千单：时段内含该产品的有效订单不足这么多单时不算 */
export const VOC_MIN_ORDERS = 20;
export const VOC_SEGMENT_PAGE = 30;
/** 原文最多显示的消息条数（取段内最近的） */
export const VOC_MESSAGE_LIMIT = 40;
export const VOC_TITLE_MAX = 40;
/** 「未识别产品」在筛选与纠错里的取值 */
export const VOC_NO_PRODUCT = "none";

const uuid = z.string().regex(/^[0-9a-f-]{36}$/i, "编号格式不对");
const weeks = z.coerce
  .number()
  .int()
  .refine((n) => (VOC_WEEK_OPTIONS as readonly number[]).includes(n), "统计时段只能是 4、8 或 12 周")
  .default(VOC_DEFAULT_WEEKS);
const market = z.string().regex(/^[A-Z]{2}$/, "市场代码不对");

/** from 到 to 共几天（含首尾，纯日历）；任一天不是真实的日期时为 null */
export function vocDays(from: string, to: string): number | null {
  const at = (day: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
    const [y, m, d] = day.split("-").map(Number);
    const t = Date.UTC(y, m - 1, d);
    return new Date(t).toISOString().slice(0, 10) === day ? t : null;
  };
  const a = at(from);
  const b = at(to);
  return a === null || b === null ? null : Math.round((b - a) / 86_400_000) + 1;
}

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式是 YYYY-MM-DD")
  .refine((d) => vocDays(d, d) === 1, "没有这一天");
/** 自选起止日：两端一起给，按商户当地日历含首尾，不超过 VOC_MAX_DAYS 天；「不晚于今天」要按商户时区判断，在服务里查 */
const dates = { from: day.optional(), to: day.optional() };
function checkDates(v: { from?: string; to?: string }, ctx: z.RefinementCtx) {
  if ((v.from === undefined) !== (v.to === undefined)) {
    ctx.addIssue({ code: "custom", path: [v.from === undefined ? "from" : "to"], message: "开始日和结束日要一起选" });
    return;
  }
  if (v.from === undefined || v.to === undefined) return;
  const n = vocDays(v.from, v.to);
  if (n === null) return;
  if (n < 1) ctx.addIssue({ code: "custom", path: ["to"], message: "结束日不能早于开始日" });
  else if (n > VOC_MAX_DAYS) ctx.addIssue({ code: "custom", path: ["to"], message: `自选日期最长 ${VOC_MAX_DAYS} 天` });
}

/** 统计时段：给了起止日按日期，否则按最近 weeks 个完整周 */
const vocQueryBase = z.object({
  weeks,
  ...dates,
  productId: z.union([uuid, z.literal(VOC_NO_PRODUCT)]).optional(),
  market: market.optional(),
});
export const vocQuery = vocQueryBase.extend({ insights: z.literal("1").optional() }).superRefine(checkDates);
export type VocQuery = z.infer<typeof vocQuery>;

export const vocSegmentQuery = vocQueryBase
  .extend({
    ...vocInsightPick.shape,
    categoryId: uuid.optional(),
    /** 只看统计时段里的第几组（0 起）：完整周模式是第几周，自选日期是按周一切开后的第几组 */
    week: z.coerce.number().int().min(0).optional(),
    cursor: z.coerce.number().int().min(0).optional(),
  })
  .superRefine(checkDates);
export type VocSegmentQuery = z.infer<typeof vocSegmentQuery>;

/** 跟踪专题报告的日期筛选：只看与跟踪期重叠的日子，不给时按原来的逐周跟踪 */
export const vocTopicReportQuery = z.object(dates).superRefine(checkDates);
export type VocTopicReportQuery = z.infer<typeof vocTopicReportQuery>;

/** 纠错：给出改成的类别、二级、产品（null = 未识别产品）、是否不是买家的问题；和 AI 原标签相同的项不记，全部相同等于撤销 */
export const vocCorrectionBody = z.object({
  categoryId: uuid.optional(),
  /** 二级：必须是改后一级下的；不给时二级沿用 AI 的（改了一级则为未细分） */
  subcategoryId: uuid.optional(),
  productId: uuid.nullable().optional(),
  notBuyer: z.boolean().default(false),
});
export type VocCorrectionBody = z.infer<typeof vocCorrectionBody>;

const title = z
  .string()
  .trim()
  .refine((s) => charCount(s) >= 1, "请填写标题")
  .refine((s) => charCount(s) <= VOC_TITLE_MAX, `标题最多 ${VOC_TITLE_MAX} 个字`);

/** 跟踪专题：产品、问题类别、市场三选一；起始周是那周周一 */
export const vocTopicBody = z
  .object({
    title,
    target: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("product"), productId: uuid }),
      z.object({ kind: z.literal("category"), categoryId: uuid }),
      z.object({ kind: z.literal("market"), market }),
    ]),
    fromWeek: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "起始周格式是 YYYY-MM-DD"),
  })
  .strict();
export type VocTopicBody = z.infer<typeof vocTopicBody>;

/** 分享：summary 是当前筛选下的汇总（分享时定格），topic 是跟踪专题（每周随数据更新）；title 只在本商户的分享列表里显示，不出现在分享网页上 */
export const vocShareBody = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("summary"), title, weeks, ...dates, productId: z.union([uuid, z.literal(VOC_NO_PRODUCT)]).optional(), market: market.optional() }),
    z.object({ kind: z.literal("topic"), title, topicId: uuid }),
  ])
  .superRefine((v, ctx) => {
    if (v.kind === "summary") checkDates(v, ctx);
  });
export type VocShareBody = z.infer<typeof vocShareBody>;

/** 一组：start 是第一天；自选日期时 end 是这组最后一天（首尾两组可以不满一周），完整周不带 end */
export type VocWeek = { start: string; label: string; end?: string };
export type VocCategoryRef = { id: string; name: string; builtin: boolean };
/** category、series：产品清单里填的类目和系列，没填为 null */
export type VocProductRef = { id: string; name: string; code: string; category?: string | null; series?: string | null };
export type VocMarketRef = { code: string; label: string };
export type VocStage = "presale" | "insale" | "aftersale" | "unknown";

/** weekly 与 weeks 一一对应；prevTotal 是紧挨着的前一个同长时段，数据不够时为 null */
export type VocCategoryRow = { categoryId: string; weekly: number[]; total: number; prevTotal: number | null };
/** productId 为空是没认出产品的段；perThousand = 段数 ÷ 时段内含该产品的有效订单 × 1000，订单不足 VOC_MIN_ORDERS 单时为空 */
export type VocProductRow = { productId: string | null; weekly: number[]; total: number; prevTotal: number | null; orders: number; perThousand: number | null; byCategory: Record<string, number> };
/**
 * presale：售前段；presaleOrdered：其中问完 7 天内在本店下了单的（含还没满 7 天的段，只为兼容保留）。
 * eligible：售前段里开始已满 168 小时的；converted：其中同店同一买家在这 168 小时内下了单的。显示下单率一律用 converted ÷ eligible
 */
export type VocMarketRow = {
  market: string;
  label: string;
  weekly: number[];
  total: number;
  prevTotal: number | null;
  presale: number;
  presaleOrdered: number;
  eligible?: number;
  converted?: number;
  byCategory: Record<string, number>;
};
/** productId 为空表示这个问题类别整体（全部产品） */
export type VocSpike = { categoryId: string; productId: string | null; count: number; base: number; state: "observe" | "confirm" };

/**
 * 没认出产品的段按原因分开数，一段只算一个原因，按下面的先后取第一个符合的：
 * manual 纠错时选了「未识别产品」；unlinked 段里有商品卡或订单商品，但没关联到产品，或对上不止一个产品；
 * noOrder 该查订单却没查到（订单卡指的订单不在本店，或售中、售后段的买家 90 天内在本店没有订单）；insufficient 其余，线索不足
 */
export type VocUnmatchedReasons = { unlinked: number; noOrder: number; insufficient: number; manual: number };

export type VocTotals = {
  segments: number;
  prevSegments: number | null;
  /** 时段内开始、还没提取问题的段（不在统计里） */
  unextracted: number;
  /** 改过标签的段（含剔除的） */
  corrected: number;
  /** 标「不是买家的问题」剔除的段 */
  excluded: number;
  /** 没认出产品的段 */
  unmatchedProduct: number;
  /** unmatchedProduct 按原因分开，四项合计等于它；接口每次都返回 */
  unmatchedReasons?: VocUnmatchedReasons;
};

export type VocOverview = {
  /** 只在市场页按需统计，避免其他页签读取消息正文 */
  insights?: VocInsights;
  /** 突增判断实际采用的最后一个完整周在 weeks 里的下标，没有则为 -1 */
  spikeWeekIndex?: number;
  generatedAt: string;
  scopeLabel: string;
  weeks: VocWeek[];
  filters: { products: VocProductRef[]; markets: VocMarketRef[]; categories: VocCategoryRef[] };
  totals: VocTotals;
  categories: VocCategoryRow[];
  products: VocProductRow[];
  markets: VocMarketRow[];
  spikes: VocSpike[];
};

export type VocCorrectionView = { categoryId: string | null; subcategoryId?: string | null; productSet: boolean; productId: string | null; notBuyer: boolean; by: string | null; at: string };
export type VocSegmentItem = {
  /** 仅在按场景或顾虑查看原文时展示与筛选直接对应的买家消息 */
  buyerQuote?: { text: string; translation: string | null };
  segmentId: string;
  conversationId: string;
  startedAt: string;
  shopName: string;
  market: string;
  platform: "shopee" | "tiktok";
  buyerName: string;
  stage: VocStage;
  summary: string | null;
  /** 现在算在哪：纠错后的标签；notBuyer 的段不在统计里 */
  categoryId: string;
  /** 纠错后的二级；为空是未细分 */
  subcategoryId?: string | null;
  productId: string | null;
  /** AI 与自动认产品给的原标签 */
  auto: { categoryId: string; productId: string | null; subcategoryId?: string | null };
  correction: VocCorrectionView | null;
};
export type VocSegmentList = { items: VocSegmentItem[]; nextCursor: number | null; total: number };
export type VocMessage = { id: string; role: "buyer" | "agent" | "ai" | "platform_human"; type: string; text: string | null; translation: string | null; at: string };
export type VocSegmentDetail = VocSegmentItem & { messages: VocMessage[] };

export type VocTopicTarget = { kind: "product"; productId: string; label: string } | { kind: "category"; categoryId: string; label: string } | { kind: "market"; market: string; label: string };
/** canStop：当前成员能结束跟踪（管理员或建专题的人，且还没结束） */
export type VocTopic = { id: string; title: string; target: VocTopicTarget; fromWeek: string; createdBy: string | null; createdAt: string; stoppedAt: string | null; canStop: boolean };
export type VocTopicList = { items: VocTopic[] };
export type VocTopicReport = { topic: VocTopic; weeks: VocWeek[]; weekly: number[]; total: number; categories: VocCategoryRow[]; products: VocProductRow[]; markets: VocMarketRow[]; categoryNames: Record<string, string>; productNames: Record<string, string> };

/** 分享网页上看得到的全部内容：只有数字与类别、产品、市场名；不含会话文字、买家、店铺、订单号、链接；title 按类型固定生成，不用用户填的标题 */
export type VocShareView = {
  title: string;
  kind: "summary" | "topic";
  periodLabel: string;
  filterLabel: string | null;
  generatedAt: string;
  weeks: VocWeek[];
  total: number;
  prevTotal: number | null;
  categories: Array<{ name: string; weekly: number[]; total: number }>;
  products: Array<{ name: string; total: number; perThousand: number | null }>;
  /** eligible、converted 含义同 VocMarketRow；改版前定格的汇总分享没有这两项，专题分享每次打开重算，会带上 */
  markets: Array<{ label: string; total: number; presale: number; presaleOrdered: number; eligible?: number; converted?: number }>;
};
export type VocShare = { id: string; kind: "summary" | "topic"; title: string; topicId: string | null; url: string; createdBy: string | null; createdAt: string; revokedAt: string | null; views: number; lastViewedAt: string | null };
export type VocShareList = { items: VocShare[] };
