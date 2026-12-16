import { z } from "zod";
import { charCount } from "./reception";

// 买家之声契约（FLOW-VOC、REQ-OPS-002）：前后端共用。
// 计数单位是会话段：统计范围内开始、AI 已提取问题、买家会话（不含达人、回补段）；纠错标「不是买家的问题」的段剔除。

/** 统计时段可选：最近几个完整自然周（周一开始，按商户时区） */
export const VOC_WEEK_OPTIONS = [4, 8, 12] as const;
export const VOC_DEFAULT_WEEKS = 8;
/** 跟踪专题最多显示的周数（从起始周往后） */
export const VOC_TOPIC_MAX_WEEKS = 26;
/** 突增：最近一周的段数 ≥ minCount 且 ≥ 前 baseline 周平均的 multiple 倍；连续 confirm 周都算才标「确认」，只有一周标「观察」 */
export const VOC_SPIKE = { baseline: 4, multiple: 2, minCount: 10, confirm: 2 } as const;
/** 售中、售后段没有商品卡和订单卡时，取买家在本店段开始前多少天内的最近一单认产品 */
export const VOC_ORDER_LOOKBACK_DAYS = 90;
/** 售前段问完多少天内在本店下单算「下单了」 */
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

export const vocQuery = z.object({
  weeks,
  productId: z.union([uuid, z.literal(VOC_NO_PRODUCT)]).optional(),
  market: market.optional(),
});
export type VocQuery = z.infer<typeof vocQuery>;

export const vocSegmentQuery = vocQuery.extend({
  categoryId: uuid.optional(),
  /** 只看统计时段里的第几周（0 起） */
  week: z.coerce.number().int().min(0).optional(),
  cursor: z.coerce.number().int().min(0).optional(),
});
export type VocSegmentQuery = z.infer<typeof vocSegmentQuery>;

/** 纠错：给出改成的类别、产品（null = 未识别产品）、是否不是买家的问题；和 AI 原标签相同的项不记，全部相同等于撤销 */
export const vocCorrectionBody = z.object({
  categoryId: uuid.optional(),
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
export const vocShareBody = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("summary"), title, weeks, productId: z.union([uuid, z.literal(VOC_NO_PRODUCT)]).optional(), market: market.optional() }),
  z.object({ kind: z.literal("topic"), title, topicId: uuid }),
]);
export type VocShareBody = z.infer<typeof vocShareBody>;

export type VocWeek = { start: string; label: string };
export type VocCategoryRef = { id: string; name: string; builtin: boolean };
export type VocProductRef = { id: string; name: string; code: string };
export type VocMarketRef = { code: string; label: string };
export type VocStage = "presale" | "insale" | "aftersale" | "unknown";

/** weekly 与 weeks 一一对应；prevTotal 是紧挨着的前一个同长时段，数据不够时为 null */
export type VocCategoryRow = { categoryId: string; weekly: number[]; total: number; prevTotal: number | null };
/** productId 为空是没认出产品的段；perThousand = 段数 ÷ 时段内含该产品的有效订单 × 1000，订单不足 VOC_MIN_ORDERS 单时为空 */
export type VocProductRow = { productId: string | null; weekly: number[]; total: number; prevTotal: number | null; orders: number; perThousand: number | null; byCategory: Record<string, number> };
/** presale：售前段；presaleOrdered：其中问完 7 天内在本店下了单的 */
export type VocMarketRow = { market: string; label: string; weekly: number[]; total: number; prevTotal: number | null; presale: number; presaleOrdered: number; byCategory: Record<string, number> };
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

export type VocCorrectionView = { categoryId: string | null; productSet: boolean; productId: string | null; notBuyer: boolean; by: string | null; at: string };
export type VocSegmentItem = {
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
  productId: string | null;
  /** AI 与自动认产品给的原标签 */
  auto: { categoryId: string; productId: string | null };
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
  markets: Array<{ label: string; total: number; presale: number; presaleOrdered: number }>;
};
export type VocShare = { id: string; kind: "summary" | "topic"; title: string; topicId: string | null; url: string; createdBy: string | null; createdAt: string; revokedAt: string | null; views: number; lastViewedAt: string | null };
export type VocShareList = { items: VocShare[] };
