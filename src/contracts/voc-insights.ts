import { z } from "zod";
import { PRODUCT_CATEGORY_MAX } from "./products";
import { charCount } from "./reception";
import type { VocMoney } from "./voc-v2";

// 买家之声「市场」页签的场景与售前顾虑（FLOW-VOC、REQ-OPS-002、API-VOC-001）：前后端共用。
// 场景只认买家自己说出的用途；售前顾虑按买家问的事拆开。只读计算，不调模型，不回写历史。

/** 单个场景本期不足这么多段标「样本少」；上一期同类目不足这么多段不比较涨跌 */
export const VOC_SCENE_MIN = 15;
/** 本期占比比上期高这么多个百分点才标「涨得快」 */
export const VOC_SCENE_RISE_PP = 4;
/** 售前顾虑的下单比例比售前平均低这么多个百分点标「下单少」 */
export const VOC_CONCERN_LOW_PP = 10;
/** 使用场景：固定一套代码，两期才能比；名称只在这里定 */
export const VOC_SCENES = {
  meeting: "视频会议",
  live: "直播带货",
  game: "游戏直播",
  stream: "其他直播",
  class: "网课与教学",
  care: "家里看护",
  short: "短视频创作",
  vlog: "户外与 Vlog",
  family: "家庭记录",
  sport: "运动拍摄",
  podcast: "播客与录音",
} as const;
export type VocSceneCode = keyof typeof VOC_SCENES;
export const VOC_SCENE_CODES = Object.keys(VOC_SCENES) as VocSceneCode[];

/** 售前顾虑：名称与下单少时商品页可以补什么 */
export const VOC_CONCERNS = {
  compat: { name: "兼容性（系统、软件、手机）", action: "商品页补一张兼容清单：支持的系统、软件和手机型号，是否要驱动或转接头。" },
  spec: { name: "参数规格", action: "商品页首屏写清买家常问的参数，如分辨率、尺寸、重量和续航。" },
  compare: { name: "和别的型号、别家比", action: "商品页加一张和同价位型号的对比表，写清差别和适合谁。" },
  fit: { name: "适不适合我的用法", action: "商品页按使用场景写清适合与不适合的情况，配实拍示例。" },
  price: { name: "价格与优惠", action: "核对活动规则和优惠券说明是否写清楚，价格变动提前在商品页标出。" },
  stock: { name: "库存与发货", action: "商品页写清现货、预售和各市场的发货时效。" },
  warranty: { name: "保修与退换", action: "商品页写清保修期限、范围和退换流程。" },
  authentic: { name: "是否正品", action: "商品页放上官方授权与正品保障说明。" },
} as const;
export type VocConcernCode = keyof typeof VOC_CONCERNS;
export const VOC_CONCERN_CODES = Object.keys(VOC_CONCERNS) as VocConcernCode[];

/**
 * 原文列表按场景、产品类目、售前顾虑再限定（API-VOC-001 原文查询的附加参数，并进原有查询对象用）。
 * productCategory 是产品清单里的类目名；空字符串表示「已识别产品但没填类目」。未识别产品不用这个参数，改用 productId = "none"
 */
export const vocInsightPick = z.object({
  scene: z.enum(VOC_SCENE_CODES as [VocSceneCode, ...VocSceneCode[]]).optional(),
  productCategory: z.string().trim().refine((v) => charCount(v) <= PRODUCT_CATEGORY_MAX, "类目名过长").optional(),
  concern: z.enum(VOC_CONCERN_CODES as [VocConcernCode, ...VocConcernCode[]]).optional(),
});
export type VocInsightPick = z.infer<typeof vocInsightPick>;

/** 打开原文抽屉时附带的限定，和 vocInsightPick 同义 */
export type VocInsightEvidence = { scene?: string; productCategory?: string; concern?: string };

/**
 * 买家在某个场景里想解决的问题（需求摘要）：prevCount 上一期同一摘要的段数（上一期没有数据为 null）；rising = 比上一期多 40% 以上且本期不少于 3 段；
 * productIds 涉及哪些产品（认出产品的段）；quote 一句买家原话与译文
 */
export type VocNeed = {
  summary: string;
  count: number;
  prevCount?: number | null;
  rising?: boolean;
  productIds?: string[];
  quote?: { text: string; translation: string | null; date: string } | null;
};

export type VocSceneRow = {
  scene: VocSceneCode;
  count: number;
  /** 上一期这个类目里提到这个场景的段；上一期没有数据为 null */
  prevCount: number | null;
  /** 占本类目本期提到场景的段；本期这个类目没有提到场景的段时为 null（不画成 0%） */
  share: number | null;
  /** 上一期占比；上一期这个类目没有提到场景的段时为 null */
  prevShare: number | null;
  /** 本期不足 VOC_SCENE_MIN 段 */
  small: boolean;
  rising: boolean;
  /** 本类目、场景里最常见的需求摘要，去掉首尾标点与大小写差异后相同才合并 */
  needs: VocNeed[];
};

/**
 * 一个产品类目的场景分布。kind：category 产品清单里的类目；uncategorized 认出了产品但产品没填类目；unmatched 没认出产品。
 * 后两组只列出，不判涨得快（产品对应变化会改变它们的构成）。
 * prevState：none 上一期没有可比的段（或没有上一期数据）；small 上一期不足 VOC_SCENE_MIN 段；ok 可比
 */
export type VocSceneGroup = {
  kind: "category" | "uncategorized" | "unmatched";
  /** 类目名；uncategorized 为 ""，unmatched 为 null */
  category: string | null;
  total: number;
  prevTotal: number | null;
  prevState: "none" | "small" | "ok";
  rows: VocSceneRow[];
};

export type VocConcernRow = {
  concern: VocConcernCode;
  /** 本期说出这个顾虑的售前段（含还在观察的） */
  count: number;
  /** 占本期售前段 */
  share: number;
  eligible: number;
  converted: number;
  /** converted ÷ eligible；eligible 为 0 时为 null */
  rate: number | null;
  prevEligible: number | null;
  prevRate: number | null;
  /** 可观察样本够 VOC_SCENE_MIN 且比售前平均低 VOC_CONCERN_LOW_PP 个百分点 */
  low: boolean;
  /** 说了这个顾虑却没下单的估算：少下的单数与金额；算不了为 null */
  lost?: { orders: number; amount: VocMoney } | null;
};

export type VocInsights = {
  totals: {
    /** 本期计入统计的段（场景占比的分母说明用） */
    segments: number;
    /** 本期买家明确说出用途的段 */
    sceneSegments: number;
    prevSceneSegments: number | null;
    /** 本期售前段（含还在观察的），和市场行 presale 合计相同 */
    presale: number;
    eligible: number;
    converted: number;
    /** 还没满观察期的售前段 = presale − eligible */
    observing: number;
    prevEligible: number | null;
    prevConverted: number | null;
    /** 标涨得快的类目 × 场景数 */
    risingScenes: number;
  };
  groups: VocSceneGroup[];
  concerns: {
    rows: VocConcernRow[];
    /** 没说出可归类顾虑的售前段 */
    unclassified: number;
    /** 全部售前段的平均下单比例（只算可观察的）；没有可观察段为 null */
    avg: number | null;
    prevAvg: number | null;
  };
};
