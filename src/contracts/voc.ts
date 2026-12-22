import { z } from "zod";
import { vocInsightPick, type VocInsights } from "./voc-insights";
import { charCount } from "./reception";
import { ISSUE_APPEAL_CODES } from "./issues";
import type { VocBriefFacts, VocBriefText } from "./voc-ai";
import type { VocPageShare } from "./voc-pages";

// 买家之声契约（FLOW-VOC、REQ-OPS-002）：前后端共用。
// 计数单位是会话段：统计范围内开始、AI 已提取问题、买家会话（不含达人、回补段）；纠错标「不是买家的问题」的段剔除。

/** 统计时段可选：最近几个完整自然周（周一开始，按商户时区）；1 周即「最近整周」 */
export const VOC_WEEK_OPTIONS = [1, 4, 8, 12] as const;
/** 没选时间时各页签的默认时段：售后看最近整周，产品、市场看近 4 周对比前 4 周 */
export const VOC_DEFAULT_WEEKS = 4;
export const VOC_TAB_DEFAULT_WEEKS = { product: 4, market: 4, aftersale: 1, topics: 4 } as const;
/** 自选起止日（商户当地日历，含首尾）最长多少天 */
export const VOC_MAX_DAYS = 182;
/** 跟踪专题最多显示的周数（从起始周往后） */
export const VOC_TOPIC_MAX_WEEKS = 26;
/**
 * 突增：最近一周的问题率 ≥ 前 baseline 周均值（已判突增的周不进基线）的 multiple 倍，且去重会话 ≥ minCount 段；连续 confirm 周都算才标「确认」，只有一周标「观察」。
 * 发货量不够算问题率的格子按段数判（basis = count）
 */
export const VOC_SPIKE = { baseline: 4, multiple: 2, minCount: 10, confirm: 2 } as const;
/** 问题率分母：近几周平均每周发货订单（含当周） */
export const VOC_RATE_WINDOW = 4;
/** 问题结构：占比对前 4 周均值变化达到几个百分点标「变了」 */
export const VOC_SHARE_DELTA_PP = 3;
/** 转人工比例比前几周高出几个百分点算「明显升了：AI 答不上来」 */
export const VOC_HANDOFF_UP_PP = 10;
/** 问题率前几位列几项 */
export const VOC_TOP_RATES = 5;
/** 突增详情的趋势图画几周 */
export const VOC_TREND_WEEKS = 8;
/** 跟踪专题「这周比上周」：变化不到这个比例不写 */
export const VOC_MOVE_MIN = 0.15;
/** 突增专题与分享里的买家原话条数 */
export const VOC_REPORT_QUOTES = 3;
export const VOC_SHARE_QUOTES = 2;
/** 汇总分享里「买家想要的」「拿来比的竞品」各列几项 */
export const VOC_SHARE_FACETS = 3;
/** 跟踪专题与月报：功能口碑列几个产品（月报列 monthProducts 个）、每个产品列几个功能；跟踪专题的买家想要的、竞品各列几项 */
export const VOC_REPORT_FACETS = { products: 3, monthProducts: 10, features: 5, items: 5 } as const;
/** 月报列表最多列几个月 */
export const VOC_MONTHLY_LIST = 12;
/** 突增专题建议：最多几条、每条最多几个字 */
export const VOC_ADVICE_MAX = 8;
export const VOC_ADVICE_CHARS = 200;

/** 突增交给哪个团队：按问题类别归属，管理员可改 */
export const VOC_TEAMS = ["product", "market", "ops", "cs"] as const;
export type VocTeam = (typeof VOC_TEAMS)[number];
export const VOC_TEAM_LABEL: Record<VocTeam, string> = { product: "产品", market: "市场", ops: "运营", cs: "客服组长" };
/** 确认的突增交给负责团队后，他们先做什么 */
export const VOC_TEAM_ACTION: Record<VocTeam, string> = {
  product: "交给产品：排查是不是固件、批次或设计的问题",
  market: "交给市场：核对商品页和活动规则",
  ops: "交给运营：核对物流商、仓库或售后流程",
  cs: "交给客服组长：复盘这些会话的处理过程",
};
/** 分享时「发给谁」的选项（只做记录，链接由分享人自己发） */
export const VOC_SHARE_TO = ["product", "market", "ops"] as const;
export type VocShareTo = (typeof VOC_SHARE_TO)[number];
export const VOC_SHARE_TO_LABEL: Record<VocShareTo, string> = { product: "产品团队", market: "市场团队", ops: "运营团队" };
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

export const uuid = z.string().regex(/^[0-9a-f-]{36}$/i, "编号格式不对");
const weeks = z.coerce
  .number()
  .int()
  .refine((n) => (VOC_WEEK_OPTIONS as readonly number[]).includes(n), "统计时段只能是 1、4、8 或 12 周")
  .default(VOC_DEFAULT_WEEKS);
export const market = z.string().regex(/^[A-Z]{2}$/, "市场代码不对");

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

export const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式是 YYYY-MM-DD")
  .refine((d) => vocDays(d, d) === 1, "没有这一天");
/** 自选起止日：两端一起给，按商户当地日历含首尾，不超过 VOC_MAX_DAYS 天；「不晚于今天」要按商户时区判断，在服务里查 */
const dates = { from: day.optional(), to: day.optional() };
export function checkDates(v: { from?: string; to?: string }, ctx: z.RefinementCtx) {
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

export const productRef = z.union([uuid, z.literal(VOC_NO_PRODUCT)]);
/** 产品筛选一次最多选几个 */
export const VOC_PRODUCTS_MAX = 100;
/** 产品筛选：查询串里逗号分隔，请求体里也可以给数组；重复的只留一个，空的等于不筛 */
export const productIds = z.preprocess(
  (v) => (typeof v === "string" ? v.split(",") : v),
  z
    .array(z.string().trim())
    .transform((xs) => [...new Set(xs.filter(Boolean))])
    .pipe(z.array(productRef).max(VOC_PRODUCTS_MAX, `产品一次最多选 ${VOC_PRODUCTS_MAX} 个`)),
);
/** 按哪些产品筛：productId 是下钻时限定的那一个（也读旧链接），给了就只看它；否则是页面上选的 productIds；都没有为不筛 */
export const productsOf = (q: { productId?: string; productIds?: string[] }): string[] | undefined => (q.productId ? [q.productId] : q.productIds?.length ? q.productIds : undefined);
/** 这个产品（null 是未识别）在不在所选的产品里；没筛都算在 */
export const inProducts = (ids: string[] | undefined, productId: string | null) => !ids?.length || ids.includes(productId ?? VOC_NO_PRODUCT);

/** 统计时段：给了起止日按日期，否则按最近 weeks 个完整周 */
export const vocQueryBase = z.object({
  weeks,
  ...dates,
  productId: productRef.optional(),
  productIds: productIds.optional(),
  market: market.optional(),
  categoryId: uuid.optional(),
  shopId: uuid.optional(),
  team: z.enum(VOC_TEAMS).optional(),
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
    appeal: z.enum(ISSUE_APPEAL_CODES).optional(),
    subcategoryId: z.union([uuid, z.literal("none")]).optional(),
    needId: uuid.optional(),
    featureId: uuid.optional(),
    attitude: z.enum(["ask", "praise", "complain"]).optional(),
    competitorId: uuid.optional(),
    /** pick 按代表性排，time 按时间；不给时按 pick */
    sort: z.enum(["pick", "time"]).optional(),
    /** 问题表、详情的行键（cat:…、cell:…、mcell:…、shop:… 等）：服务端换成对应筛选，计入的段数就是这一行的段数 */
    key: z.string().max(160).optional(),
  })
  .superRefine(checkDates);
export type VocSegmentQuery = z.infer<typeof vocSegmentQuery>;

/** 一格（产品 × 问题类别）的二级拆分：时段与筛选同概览，productId 是这一格的产品（未识别产品用 VOC_NO_PRODUCT，整列不给）；week 同 vocSegmentQuery */
export const vocSubcategoryQuery = vocQueryBase
  .extend({ categoryId: uuid, week: z.coerce.number().int().min(0).optional() })
  .superRefine(checkDates);
export type VocSubcategoryQuery = z.infer<typeof vocSubcategoryQuery>;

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

/** 月报的月份：YYYY-MM */
export const vocMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "月份格式是 YYYY-MM");

/** 发给谁：只做记录，不发消息；突增专题默认是负责团队 */
const recipients = z
  .array(z.enum(VOC_SHARE_TO))
  .max(VOC_SHARE_TO.length)
  .refine((a) => new Set(a).size === a.length, "发给谁不能重复")
  .default([]);

/**
 * 分享：summary 是当前筛选下的汇总（分享时定格），topic 是跟踪专题（每周随数据更新），spike 是突增专题（生成时已定稿），
 * monthly 是一个月的月报（分享时按分享人的范围定格），page 是市场、产品、售后的整页（当前筛选，分享时定格）；
 * title 只在本商户的分享列表里显示，不出现在分享网页上
 */
export const vocShareBody = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("summary"), title, recipients, weeks, ...dates, productId: productRef.optional(), productIds: productIds.optional(), market: market.optional() }),
    z.object({ kind: z.literal("topic"), title, recipients, topicId: uuid }),
    z.object({ kind: z.literal("spike"), title, recipients, reportId: uuid }),
    z.object({ kind: z.literal("monthly"), title, recipients, month: vocMonth }),
    z.object({ kind: z.literal("brief"), title, recipients, week: day, team: z.enum(VOC_TEAMS).optional() }),
    z.object({ kind: z.literal("page"), title, recipients, page: z.enum(["market", "product", "after"]), weeks, ...dates, productIds: productIds.optional(), market: market.optional(), shopId: uuid.optional(), categoryId: uuid.optional() }),
  ])
  .superRefine((v, ctx) => {
    if (v.kind === "summary" || v.kind === "page") checkDates(v, ctx);
  });
export type VocShareBody = z.infer<typeof vocShareBody>;

/** 一组：start 是第一天；自选日期时 end 是这组最后一天（首尾两组可以不满一周），完整周不带 end */
export type VocWeek = { start: string; label: string; end?: string };
/** team：突增交给哪个团队（管理员没改过时按类别名给默认值） */
export type VocCategoryRef = { id: string; name: string; builtin: boolean; team: VocTeam };
/** category、series：产品清单里填的类目和系列，没填为 null */
export type VocProductRef = { id: string; name: string; code: string; category?: string | null; series?: string | null; kind?: "main" | "accessory" };
export type VocMarketRef = { code: string; label: string };
/** 查看人范围内的店铺：范围筛选「先市场后店铺」用 */
export type VocShopRef = { id: string; name: string; market: string; platform: "shopee" | "tiktok" };
export type VocStage = "presale" | "insale" | "aftersale" | "unknown";

/** weekly 与 weeks 一一对应；prevTotal 是紧挨着的前一个同长时段，数据不够时为 null */
export type VocCategoryRow = { categoryId: string; weekly: number[]; total: number; prevTotal: number | null };
/**
 * productId 为空是没认出产品的段；perThousand = 段数 ÷ 时段内含该产品的有效订单 × 1000，订单不足 VOC_MIN_ORDERS 单时为空。
 * shippedAvg：本期（往前多算 3 周）平均每周发货订单，发货不足 VOC_MIN_ORDERS 单为空；rates：各类问题率（‰，每周平均），算不了的类别为 null
 */
export type VocProductRow = {
  productId: string | null;
  weekly: number[];
  total: number;
  prevTotal: number | null;
  orders: number;
  perThousand: number | null;
  byCategory: Record<string, number>;
  shippedAvg?: number | null;
  rates?: Record<string, number | null>;
};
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
/** 突增趋势图的一周：count 段数，rate 本品问题率（‰）、peers 同类目其他型号平均（‰），line 突增线（基线 × 倍数，basis = rate 时是 ‰，count 时是段数）；算不了为 null */
export type VocTrendPoint = { start: string; label: string; count: number; rate: number | null; peers: number | null; line: number | null };

/**
 * 突增（判定那周 = 最后一个完整周）。productId 为空表示这个问题类别整体（全部产品）。
 * count 去重会话段数，base 前 4 周平均段数（已剔除判过突增的周）；basis = rate 时按问题率判，rate、baseRate 是 ‰；发货量不够时 basis = count，按段数判，rate、baseRate 为 null。
 * ratio：倍数（rate ÷ baseRate 或 count ÷ base；基线为 0 时为 null）。
 * spread：全部产品那条才有：of 个有数据的产品里 up 个这周自己也升了；column = 一半以上一起升（整列偏高），此时这一类不再逐个产品列出。
 * peers：同类目（产品清单里的类目）其他型号同周问题率与基线；没有可比型号为 null。
 * handoff：这一格的转人工比例，判定那周对前 4 周；该周没有段为 null
 */
export type VocSpike = {
  key: string;
  categoryId: string;
  productId: string | null;
  count: number;
  base: number;
  state: "observe" | "confirm";
  basis: "rate" | "count";
  rate: number | null;
  baseRate: number | null;
  ratio: number | null;
  team: VocTeam;
  spread?: { up: number; of: number; column: boolean };
  peers: { rate: number; base: number; up: boolean } | null;
  handoff: { now: number; base: number | null } | null;
  trend: VocTrendPoint[];
  /** 这条突增这一周已生成的突增专题 */
  reportId?: string | null;
  /** 判定过程：基线用到的各周（excluded = 那周已判突增、不进平时）、连续达到几周 */
  why?: { baseWeeks: Array<{ start: string; value: number | null; excluded: boolean }>; run: number };
};
/** 「网络摄像头 C2 的使用与技术支持」：前半段以字母数字结尾时，「的」前留一个空格 */
export const ofName = (a: string, b: string) => `${a}${/[A-Za-z0-9]$/.test(a) ? " " : ""}的${b}`;
/** 突增的键：类别:产品（全部产品写 *） */
export const vocSpikeKey = (categoryId: string, productId: string | null) => `${categoryId}:${productId ?? "*"}`;

/** 问题率前几位一行：rate 本期 ‰（每周平均），base 本期开始前 4 周 ‰，count 去重会话 */
export type VocTopRate = { productId: string; categoryId: string; rate: number; base: number | null; ratio: number | null; count: number };

/**
 * 问题结构一行：share 本期占比（0–1），baseShare 本期开始前 4 周各周占比的均值；deltaPp 变化的百分点；changed = |deltaPp| ≥ VOC_SHARE_DELTA_PP。
 * 前 4 周没有数据时 baseShare、deltaPp 为 null
 */
export type VocStructureRow = { categoryId: string; count: number; share: number; baseShare: number | null; deltaPp: number | null; changed: boolean };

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
  /** 同一买家同一订单同一类问题在同一周里反复问、去重时少算的段 */
  duplicates?: number;
};

/** 问题率的分母说明：近 4 周发货订单、其中对得上产品清单的 */
/** 近 4 周发货订单数、其中对得上产品清单的、其中缺发货时间按下单日计的 */
export type VocCoverage = { shipped: number; mapped: number; approx: number };

export type VocOverview = {
  /** 只在市场页按需统计，避免其他页签读取消息正文 */
  insights?: VocInsights;
  /** 突增判断实际采用的最后一个完整周在 weeks 里的下标，没有则为 -1 */
  spikeWeekIndex?: number;
  generatedAt: string;
  scopeLabel: string;
  weeks: VocWeek[];
  filters: { products: VocProductRef[]; markets: VocMarketRef[]; categories: VocCategoryRef[]; shops?: VocShopRef[] };
  totals: VocTotals;
  categories: VocCategoryRow[];
  products: VocProductRow[];
  markets: VocMarketRow[];
  spikes: VocSpike[];
  /** 判突增的那周（最后一个完整周）的周一；没有完整周为 null */
  spikeWeek?: string | null;
  topRates?: VocTopRate[];
  structure?: VocStructureRow[];
  coverage?: VocCoverage;
};

export type VocCorrectionView = { categoryId: string | null; subcategoryId?: string | null; productSet: boolean; productId: string | null; notBuyer: boolean; by: string | null; at: string };
export type VocSegmentItem = {
  /** 仅在按场景或顾虑查看原文时展示与筛选直接对应的买家消息 */
  buyerQuote?: { text: string; translation: string | null; messageId?: string | null };
  /** duplicate：同一订单重复的段，不计数；moved：纠错后移出了当前筛选 */
  flag?: "duplicate" | "moved";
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
export type VocSegmentList = {
  items: VocSegmentItem[];
  nextCursor: number | null;
  total: number;
  /** 计入统计的段、同订单重复不计的段、纠错后移出的段 */
  counted?: number;
  duplicates?: number;
  moved?: number;
};
export type VocMessage = {
  id: string;
  role: "buyer" | "agent" | "ai" | "platform_human";
  type: string;
  text: string | null;
  translation: string | null;
  at: string;
  /** 是代表句（列表里引用的那条） */
  quoted?: boolean;
};
export type VocSegmentDetail = VocSegmentItem & { messages: VocMessage[] };

export type VocTopicTarget = { kind: "product"; productId: string; label: string } | { kind: "category"; categoryId: string; label: string } | { kind: "market"; market: string; label: string };
/** canStop：当前成员能结束跟踪（管理员或建专题的人，且还没结束） */
export type VocTopic = { id: string; title: string; target: VocTopicTarget; fromWeek: string; createdBy: string | null; createdAt: string; stoppedAt: string | null; canStop: boolean };
export type VocTopicList = { items: VocTopic[] };
/**
 * 跟踪专题报告。rates：产品专题才有，每类问题逐周问题率（‰，算不了为 null），states 是那周这一格判的突增；
 * moves：最后一周比前一周变化达到 VOC_MOVE_MIN 的几类（产品专题比问题率，其余比段数）；
 * scenes、concerns：跟踪期内买家说出的使用场景、售前顾虑前几项；quotes：遮蔽后的买家原话
 */
export type VocTopicReport = {
  topic: VocTopic;
  weeks: VocWeek[];
  weekly: number[];
  total: number;
  categories: VocCategoryRow[];
  products: VocProductRow[];
  markets: VocMarketRow[];
  categoryNames: Record<string, string>;
  productNames: Record<string, string>;
  rates?: Array<{ categoryId: string; weekly: Array<number | null>; states: Array<"observe" | "confirm" | null> }>;
  moves?: VocMove[];
  scenes?: Array<{ name: string; count: number; share: number }>;
  concerns?: Array<{ name: string; count: number; rate: number | null }>;
  features?: VocFeatureGroup[];
  wants?: VocWant[];
  rivals?: VocRival[];
  quotes?: VocQuote[];
};
/** 功能口碑：一个产品前几个功能的问、夸、抱怨段数；月报另带抱怨的上月段数与是否在涨 */
export type VocFeatureGroup = { product: string; rows: Array<{ name: string; ask: number; praise: number; complain: number; complainPrev?: number; rising?: boolean }> };
/** 买家想要的：段数，cannot = 客服、问答库或产品档案明说做不到；prev 是上期段数，跟踪专题按整个跟踪期合计、不带 */
export type VocWant = { name: string; now: number; prev?: number; cannot: boolean };
/** 拿来比的竞品：段数、比的方面；prev 同 VocWant */
export type VocRival = { name: string; now: number; prev?: number; aspects: string[] };
/** 这周比上周：unit = rate 时 now、prev 是 ‰，count 时是段数 */
export type VocMove = { categoryId: string; name: string; now: number; prev: number; change: number; unit: "rate" | "count" };

/** 发到店外的一句买家原话：姓名、订单号、电话、邮箱、地址已遮掉，不带会话链接 */
export type VocQuote = { text: string; translation: string | null; platform: "shopee" | "tiktok"; market: string; date: string };

/** 突增专题的内容，生成时按当时的数字定稿，之后参数、纠错变了也不改 */
export type VocReportSnapshot = {
  spike: VocSpike;
  /** 判定那周 */
  week: VocWeek;
  categoryName: string;
  productName: string | null;
  /** 整列偏高：每个产品那周的问题率与基线（‰），up = 自己也到了倍数 */
  products?: Array<{ name: string; rate: number | null; base: number | null; up: boolean }>;
  /** 集中在哪：问题二级前几项（有二级时才有） */
  concentration?: Array<{ name: string; count: number; usual: number | null }>;
  quotes: VocQuote[];
};
/** 突增专题：draft 时组长可以改建议，final 后只读；canEdit 当前成员能改（管理员或生成的人，且还没定稿） */
export type VocSpikeReport = {
  id: string;
  key: string;
  week: string;
  categoryId: string | null;
  productId: string | null;
  title: string;
  team: VocTeam;
  status: "draft" | "final";
  advice: string[];
  snapshot: VocReportSnapshot;
  createdBy: string | null;
  createdAt: string;
  finalizedAt: string | null;
  canEdit: boolean;
};
export type VocSpikeReportList = { items: Array<Omit<VocSpikeReport, "snapshot" | "advice"> & { ratio: number | null; count: number; state: "observe" | "confirm" }> };

/** 从确认的突增生成突增专题：key 是判定那周（最后一个完整周）的一条确认突增 */
export const vocReportBody = z.object({ key: z.string().regex(/^[0-9a-f-]{36}:([0-9a-f-]{36}|\*)$/i, "突增编号不对") }).strict();
export type VocReportBody = z.infer<typeof vocReportBody>;
/** 改建议、定稿：final = true 定稿，之后不能再改 */
export const vocReportPatch = z
  .object({
    advice: z
      .array(
        z
          .string()
          .trim()
          .refine((x) => charCount(x) >= 1, "建议不能是空的")
          .refine((x) => charCount(x) <= VOC_ADVICE_CHARS, `每条建议最多 ${VOC_ADVICE_CHARS} 个字`),
      )
      .max(VOC_ADVICE_MAX, `建议最多 ${VOC_ADVICE_MAX} 条`)
      .optional(),
    final: z.literal(true).optional(),
  })
  .strict();
export type VocReportPatch = z.infer<typeof vocReportPatch>;

/** 管理员改问题类别交给哪个团队 */
export const vocTeamBody = z.object({ categoryId: uuid, team: z.enum(VOC_TEAMS) }).strict();
export type VocTeamBody = z.infer<typeof vocTeamBody>;

/**
 * 「其他」的聚类建议：按「其他」里会话段的 AI 问题总结分组，每组给一个建议名、段数、几条总结样例；
 * 管理员确认后新建成问题类别（之后的提取才会用上）
 */
export type VocClusterSuggestion = { name: string; count: number; samples: string[]; segmentIds: string[] };
export type VocClusterList = { otherCount: number; items: VocClusterSuggestion[] };

/**
 * 分享网页上看得到的全部内容：数字与类别、产品、市场名，加上遮蔽后的买家原话；不含买家、店铺、订单号、会话链接；title 按类型固定生成，不用用户填的标题。
 * spikes、topRates、quotes 是改版后的汇总才有；topic 的 rates、moves、scenes、concerns、features、wants、rivals 每次打开重算；report 是突增专题的定稿内容；
 * monthly 带场景、售前顾虑、功能口碑、买家想要的与竞品，对上个月
 */
export type VocShareView = {
  title: string;
  kind: VocShareKind;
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
  spikes?: Array<{ name: string; state: "observe" | "confirm"; team: string; rate: number | null; baseRate: number | null; count: number; base: number }>;
  topRates?: Array<{ name: string; rate: number; count: number }>;
  quotes?: VocQuote[];
  rates?: Array<{ name: string; weekly: Array<number | null>; states: Array<"observe" | "confirm" | null> }>;
  moves?: Array<{ name: string; now: number; prev: number; change: number; unit: "rate" | "count" }>;
  scenes?: Array<{ name: string; count: number; share: number }>;
  concerns?: Array<{ name: string; count: number; rate: number | null }>;
  /** 功能口碑：跟踪专题与月报才有 */
  features?: VocFeatureGroup[];
  /** 买家想要的（买家要、产品没有的功能）：本期与上期段数 */
  wants?: VocWant[];
  /** 拿来比的竞品：本期与上期段数、比的方面 */
  rivals?: VocRival[];
  report?: { snapshot: VocReportSnapshot; advice: string[]; team: string; finalizedAt: string | null };
  /** 发给谁（分享人记下的） */
  to?: string[];
  /** 市场、产品、售后的整页（kind = page） */
  page?: VocPageShare;
  /** 周简报（kind = brief） */
  brief?: { facts: VocBriefFacts; text: VocBriefText; team: string | null };
};
export type VocShareKind = "summary" | "topic" | "spike" | "monthly" | "brief" | "page";
export type VocShare = {
  id: string;
  kind: VocShareKind;
  title: string;
  topicId: string | null;
  reportId?: string | null;
  /** 月报的月份（YYYY-MM） */
  month?: string | null;
  /** 发给谁（分享人记下的） */
  recipients?: VocShareTo[];
  url: string;
  createdBy: string | null;
  createdAt: string;
  revokedAt: string | null;
  views: number;
  lastViewedAt: string | null;
};
export type VocShareList = { items: VocShare[] };
/** 已出的月报：每月 1 日出上个月的，新的在前 */
export type VocMonthlyList = { items: Array<{ month: string; createdAt: string }> };
