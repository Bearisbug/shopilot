import { z } from "zod";
import { charCount } from "./reception";

// 看板「问题提取」的类别契约：前后端共用。

/** 内置类别，不能改名、删除；删除其他类别时其中会话段归到这里，AI 归不进任何类别时也落在这里 */
export const ISSUE_OTHER = "其他";
/** 开通商户与迁移时建的默认类别（按此顺序显示，「其他」最后） */
export const DEFAULT_ISSUE_CATEGORIES = ["物流查询", "退换货与退款", "产品使用与故障", "商品咨询（库存、规格、价格）", "优惠与活动", "开票", "订单修改与取消", ISSUE_OTHER] as const;
export const ISSUE_CATEGORY_LIMIT = 30;
const ISSUE_CATEGORY_NAME_MAX = 20;
/** 一句话问题总结的长度上限（字） */
export const ISSUE_SUMMARY_MAX = 60;

/** 提取提示词版本：改了提示词或输出字段就加 1；段上记写它的版本，历史重提取按它挑还没用新版提取过的段 */
export const ISSUE_EXTRACT_VERSION = 2;

/** 每个一级类别下最多几个二级 */
export const ISSUE_SUBCATEGORY_LIMIT = 12;

/**
 * 客户诉求：买家想要什么，固定清单，和问题类型分开打标（问题类型是「问的哪类事」）。每段一个，归不进的记 other。
 * 顺序就是售后页显示的顺序
 */
export const ISSUE_APPEALS = [
  { code: "progress", name: "查进度" },
  { code: "howto", name: "指导使用" },
  { code: "refund", name: "退款" },
  { code: "exchange", name: "换货" },
  { code: "repair", name: "维修或保修" },
  { code: "parts", name: "补发配件" },
  { code: "promo", name: "优惠咨询" },
  { code: "other", name: "其他" },
] as const;
export type IssueAppeal = (typeof ISSUE_APPEALS)[number]["code"];
export const ISSUE_APPEAL_CODES = ISSUE_APPEALS.map((a) => a.code) as IssueAppeal[];

/** 一段里提到的功能与买家态度：ask 问有没有、怎么用；praise 夸；complain 抱怨 */
export type FeatureAttitude = "ask" | "praise" | "complain";
/** 买家要的功能产品能不能做到：cannot 有依据说做不到（客服在会话里明确说了，问答库写了不支持，或产品档案写明没有）；unknown 买家只是问有没有，拿不准 */
export type NeedVerdict = "cannot" | "unknown";
/** 买家拿竞品比时倾向谁：us 我们好、them 对方好、none 没结论 */
export type CompetitorLean = "us" | "them" | "none";

/**
 * 段上存的 AI 抽取结果（segment.issue_facets）：功能按清单 id 记，清单外的只有名字；需求、竞品按归并后的条目 id 记。
 * quote 是买家原话（原文语言），quoteZh 是中文翻译，原话本来是中文时为 null
 */
export type IssueFacets = {
  features: Array<{ id: string | null; name: string; attitude: FeatureAttitude }>;
  needs: Array<{ id: string; verdict: NeedVerdict; quote: string | null; quoteZh: string | null }>;
  competitors: Array<{ id: string; aspects: string[]; lean: CompetitorLean; quote: string | null; quoteZh: string | null }>;
};
export const EMPTY_FACETS: IssueFacets = { features: [], needs: [], competitors: [] };

export const issueCategoryBody = z.object({
  name: z
    .string()
    .trim()
    .refine((s) => charCount(s) >= 1, "请填写类别名")
    .refine((s) => charCount(s) <= ISSUE_CATEGORY_NAME_MAX, `类别名最多 ${ISSUE_CATEGORY_NAME_MAX} 个字`),
});

export type IssueCategory = { id: string; name: string; builtin: boolean };
/** 二级问题类别：挂在一个一级类别下，商户自己维护；没设二级的一级在统计里显示「X（未细分）」 */
export type IssueSubcategory = { id: string; categoryId: string; name: string };
/** segmentCount：归在这个类别下的会话段（全部时间）；subcategories 按位置排 */
export type IssueCategoryList = { items: Array<IssueCategory & { segmentCount: number; subcategories: IssueSubcategory[] }> };
export type IssueCategoryDeleteResult = { movedSegments: number };
