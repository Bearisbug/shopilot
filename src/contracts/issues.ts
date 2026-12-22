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
export const ISSUE_EXTRACT_VERSION = 4;
/** 从哪一版起段上有功能、需求、竞品；更早的段没有这些 */
export const ISSUE_FACETS_SINCE = 2;
/** 从哪一版起段上有痛点、买家原词、出现条件、退换原因 */
export const ISSUE_DETAILS_SINCE = 3;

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

/** 买家说的麻烦，固定清单；一段可以有几个 */
export const ISSUE_PAINS = [
  { code: "compat", name: "电脑或软件认不到" },
  { code: "setup", name: "不会装、不会设" },
  { code: "lag", name: "画面卡住、有延迟" },
  { code: "dead", name: "黑屏、开不了机" },
  { code: "dark", name: "光线暗，画面糊" },
  { code: "lost", name: "跟丢人、跟错人" },
  { code: "sound", name: "有杂音，听不清" },
  { code: "battery", name: "电量撑不住" },
  { code: "frame", name: "横竖、角度不合适" },
] as const;
export type IssuePain = (typeof ISSUE_PAINS)[number]["code"];

/** 买家自己说的退换原因，固定清单 */
export const ISSUE_RETURN_REASONS = [
  { code: "broken", name: "连不上、用不了" },
  { code: "damaged", name: "到货就坏或少件" },
  { code: "mismatch", name: "和商品页说的不一样" },
  { code: "late", name: "太久没到" },
  { code: "wrong", name: "买错型号" },
  { code: "regret", name: "不想要了" },
] as const;
export type IssueReturnReason = (typeof ISSUE_RETURN_REASONS)[number]["code"];

/** 出问题时的条件：系统、固件、连接方式；name 是程序从原话里认出的写法（Mac、固件 2.2.0、扩展坞） */
export const ISSUE_CONDITION_KINDS = ["system", "firmware", "connection"] as const;
export type IssueCondition = { kind: (typeof ISSUE_CONDITION_KINDS)[number]; name: string; quote: string };

/**
 * 段上存的 AI 抽取结果（segment.issue_facets）：功能按清单 id 记，清单外的只有名字；需求、竞品按归并后的条目 id 记。
 * quote 是买家原话（原文语言），quoteZh 是中文翻译，原话本来是中文时为 null。
 * pains、words、conditions、returnReason 从 ISSUE_DETAILS_SINCE 起才有，更早的段没有这几项；
 * 其中的 quote、text 都在买家消息里逐字找得到，找不到的不存
 */
export type IssueFacets = {
  features: Array<{ id: string | null; name: string; attitude: FeatureAttitude }>;
  needs: Array<{ id: string; verdict: NeedVerdict; quote: string | null; quoteZh: string | null }>;
  competitors: Array<{ id: string; aspects: string[]; lean: CompetitorLean; quote: string | null; quoteZh: string | null }>;
  pains?: Array<{ code: IssuePain; quote: string }>;
  words?: Array<{ text: string; zh: string | null }>;
  conditions?: IssueCondition[];
  returnReason?: { code: IssueReturnReason; quote: string } | null;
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
