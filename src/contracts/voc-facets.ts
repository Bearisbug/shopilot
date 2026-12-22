import { z } from "zod";
import { charCount } from "./reception";
import type { IssueAppeal, IssueSubcategory, NeedVerdict } from "./issues";

// 买家之声里靠 AI 抽取的几块（FLOW-VOC、REQ-OPS-002）：二级类别拆分、客户诉求、功能口碑、买家要的功能、竞品。前后端共用。
// 计数单位同 contracts/voc.ts：会话段，按查看人的店铺范围，已合并纠错、剔除「不是买家的问题」。

/** 一行（功能、需求）本期少于这么多段标「样本少」：功能口碑按问 + 夸 + 抱怨合计，需求按段数 */
export const VOC_FEATURE_SMALL = 15;
export const VOC_NEED_SMALL = 5;
/** 二级拆分、客户诉求和前几周平均比 */
export const VOC_FACET_BASELINE_WEEKS = 4;
/** 一段里最多记几个功能、需求、竞品 */
export const VOC_FACET_LIMITS = { features: 6, needs: 3, competitors: 3, pains: 3, words: 3, conditions: 4 } as const;
const NAME_MAX = 20;

/** 抱怨「在涨」：比前一段涨一半以上，且至少 max(3, 1.5 × 周数) 次 */
export const complainRising = (now: number, prev: number, weeks: number) => now >= Math.max(3, Math.round(1.5 * weeks)) && now >= prev * 1.5;
/** 需求「在涨」：比前一段涨 40% 以上，且至少 max(3, 2 × 周数) 段 */
export const needRising = (now: number, prev: number, weeks: number) => now >= Math.max(3, 2 * weeks) && now >= prev * 1.4;

/**
 * 按产品类目预置的功能清单：某个类目（产品清单里填的 category）还没有功能时，类目名命中 match 就放进这组。
 * 清单由商户增删改名；某类目的功能全删光后，下次提取或打开页面时会按预置重新放回
 */
export const VOC_FEATURE_PRESETS: ReadonlyArray<{ match: RegExp; features: readonly string[] }> = [
  { match: /摄像头|webcam|网络相机/i, features: ["自动追踪", "画质", "自动对焦", "低光表现", "手势控制", "广角与变焦", "麦克风收音", "虚拟背景与美颜", "兼容系统与软件", "安装与支架"] },
  { match: /云台|gimbal|稳定器|ptz/i, features: ["跟拍", "防抖", "续航", "竖拍", "折叠便携", "补光灯", "遥控", "App 连接"] },
  { match: /麦克风|音频|mic|audio/i, features: ["降噪", "传输距离", "续航", "手机直连", "多人收音", "监听", "录音"] },
  { match: /相机|camera|运动/i, features: ["画质", "防抖", "续航", "防水", "直播推流", "App 连接", "存储"] },
];

const name = z
  .string()
  .trim()
  .refine((s) => charCount(s) >= 1, "请填写名称")
  .refine((s) => charCount(s) <= NAME_MAX, `名称最多 ${NAME_MAX} 个字`);

/** 二级类别、功能改名用 */
export const vocNameBody = z.object({ name });
/** 新增功能：挂在哪个产品类目下 */
export const vocFeatureBody = z.object({ category: z.string().trim().min(1, "请选类目").max(60), name });

/** 买家原话：text 原文，zh 中文翻译（原文本来是中文时为 null）；platform、market、day 是那一段的平台、市场与开始日期（商户时区） */
export type VocFacetQuote = { text: string; zh: string | null; platform: "shopee" | "tiktok"; market: string; day: string };

/** 一个功能在一个产品上：问、夸、抱怨的段数；listed = false 表示清单外（AI 认出的名字不在清单里） */
export type VocFeatureRow = {
  featureId: string | null;
  name: string;
  listed: boolean;
  ask: number;
  praise: number;
  complain: number;
  complainPrev: number;
  total: number;
  small: boolean;
  complainRising: boolean;
};
export type VocProductFeatures = { productId: string; category: string | null; rows: VocFeatureRow[] };

/** 买家要的功能：verdict 本期只要有一段有依据说做不到就是 cannot，否则是 unknown（买家问有没有） */
export type VocNeedRow = { needId: string; name: string; verdict: NeedVerdict; productIds: string[]; now: number; prev: number; rising: boolean; small: boolean; quote: VocFacetQuote | null };

/** 竞品：us、them、none 是本期提到它的段里买家倾向的占比（合计 1）；category 取提到它的段最多的产品类目 */
export type VocCompetitorRow = { competitorId: string; name: string; category: string | null; now: number; prev: number; aspects: string[]; us: number; them: number; none: number; quote: VocFacetQuote | null };

/** 客户诉求、二级拆分：now 本期段数，avg 本期平均每周，base 前 VOC_FACET_BASELINE_WEEKS 周平均每周 */
export type VocAppealRow = { code: IssueAppeal; name: string; now: number; avg: number; base: number };
export type VocSubRow = { subcategoryId: string | null; name: string; now: number; avg: number; base: number };
/** 一个一级类别的二级拆分；subcategoryId 为空的一行是「未细分」（没设二级，或 AI 归不进任何二级） */
export type VocSubBreakdown = { categoryId: string; now: number; rows: VocSubRow[] };

export type VocFacets = {
  generatedAt: string;
  /** 本期折合几周（天数 ÷ 7），算「平均每周」用 */
  weeks: number;
  /** 本期计入统计、但还是旧版提取（没有二级、诉求、功能、需求、竞品）的段 */
  legacy: number;
  /** 本期计入统计的段 */
  segments: number;
  features: VocProductFeatures[];
  /** 本期全部产品提到功能的次数（问、夸、抱怨都算，一段几个功能各记一次） */
  featureMentions: number;
  needs: VocNeedRow[];
  /** 本期提到至少一个买家要的功能的段（一段提几个只算一次） */
  needSegments: number;
  competitors: VocCompetitorRow[];
  /** 本期提到至少一个竞品的段 */
  competitorSegments: number;
  appeals: VocAppealRow[];
  subcategories: VocSubBreakdown[];
  catalog: { productCategories: string[]; features: Array<{ id: string; category: string; name: string }>; subcategories: IssueSubcategory[] };
  /** 当前成员能维护二级类别与功能清单（管理员） */
  canManage: boolean;
};

/** 月报里依赖 AI 抽取的部分：上个自然月对比再上个月；只有名称与数字，不带原话 */
export type VocMonthlyFacets = {
  month: string;
  prevMonth: string;
  features: Array<{ product: string; rows: Array<Pick<VocFeatureRow, "name" | "ask" | "praise" | "complain" | "complainPrev" | "complainRising">> }>;
  needs: Array<Pick<VocNeedRow, "name" | "verdict" | "now" | "prev" | "rising"> & { products: string[] }>;
  competitors: Array<Pick<VocCompetitorRow, "name" | "now" | "prev" | "aspects" | "us" | "them" | "none">>;
};
