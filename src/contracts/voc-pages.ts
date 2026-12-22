// 买家之声的市场、产品、售后三页与本周页的三条结论（PAGE-VOC、FLOW-VOC、REQ-OPS-002）：页面、分享网页共用。
import { z } from "zod";
import type { IssueCondition, IssuePain, IssueReturnReason } from "./issues";
import { charCount } from "./reception";
import { checkDates, vocQueryBase, type VocQuote, type VocTeam } from "./voc";
import { VOC_SCENE_CODES, type VocConcernRow, type VocNeed, type VocSceneCode } from "./voc-insights";
import type { VocItemStatus, VocMeasure, VocMoney } from "./voc-v2";

export const VOC_PAGES = ["market", "product", "after"] as const;
export type VocPage = (typeof VOC_PAGES)[number];
export const VOC_PAGE_LABEL: Record<VocPage, string> = { market: "市场", product: "产品", after: "售后" };
export const VOC_PAGE_TITLE: Record<VocPage, string> = { market: "市场洞察", product: "产品改进", after: "售后效率" };

/** 各页从上到下的块：地址参数 at 用这些编号滚到对应的块 */
export const VOC_BLOCKS = {
  market: ["m-scene", "m-profile", "m-pain", "m-presale", "m-market", "m-rival"],
  product: ["p-work", "p-diag", "p-feature", "p-need", "p-rival", "p-release", "p-spike", "p-list"],
  after: ["a-stage", "a-avoid", "a-solve", "a-return", "a-change"],
} as const satisfies Record<VocPage, readonly string[]>;
export type VocBlock = (typeof VOC_BLOCKS)[VocPage][number];
/** 原「分析」五种看法现在在哪一页的哪一块；服务端拼链接、旧地址换新地址共用 */
export const VOC_LENS_PAGE: Record<string, { view: VocPage; at: VocBlock }> = {
  issue: { view: "after", at: "a-change" },
  product: { view: "product", at: "p-list" },
  feature: { view: "product", at: "p-feature" },
  presale: { view: "market", at: "m-presale" },
  rival: { view: "market", at: "m-rival" },
};
/** 链接里的页与块：view=market&at=m-rival */
export const lensQs = (lens: string): string => {
  const p = VOC_LENS_PAGE[lens] ?? VOC_LENS_PAGE.issue;
  return `view=${p.view}&at=${p.at}`;
};

export const vocPageQuery = vocQueryBase.superRefine(checkDates);
export const vocDiagnosisQuery = vocQueryBase.extend({ key: z.string().regex(/^(cat|sub|cell|mcell|product):[0-9a-z:_-]{1,120}$/i) }).superRefine(checkDates);
export const vocWeekPageQuery = vocQueryBase.pick({ productId: true, productIds: true, market: true, shopId: true, categoryId: true }).extend({ week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/** 未关闭的跟进事项 */
export type VocItemRef = { id: string; status: VocItemStatus };
export type VocTone = "good" | "warn" | "bad";
/** 页面最上面的一条结论：数字由程序算；to 是依据所在的块，pick 是跳过去时要选中的那一项；key 是「转成跟进」用的事项键 */
export type VocFinding = { id: string; tag: string; tone: VocTone; title: string; proof: string; act: string; to: string; pick: string | null; key: string; item: VocItemRef | null };

export type VocPagePeriod = { from: string; to: string; prevFrom: string; prevTo: string; /** 上一段的数据全不全：不全时不比 */ comparable: boolean };
type PageBase = { generatedAt: string; scopeLabel: string; period: VocPagePeriod; segments: number; findings: VocFinding[] };

// ---------- 市场 ----------

/** push 加推；content 先补内容；avoid 先不推；hold 照常；small 样本少 */
export type VocSceneVerdict = "push" | "content" | "avoid" | "hold" | "small";
export const VOC_SCENE_VERDICT: Record<VocSceneVerdict, string> = { push: "加推", content: "先补内容", avoid: "先不推", hold: "照常", small: "样本少" };

export const VOC_SAY_MAX = { title: 60, image: 200, video: 200 } as const;
const line = (max: number, what: string) =>
  z
    .string()
    .trim()
    .refine((s) => charCount(s) >= 1, `请填写${what}`)
    .refine((s) => charCount(s) <= max, `${what}最多 ${max} 个字`);
export const vocSayBody = z.object({ title: line(VOC_SAY_MAX.title, "标题"), image: line(VOC_SAY_MAX.image, "首图拍什么"), video: line(VOC_SAY_MAX.video, "短视频拍什么") }).strict();
export type VocSayText = z.infer<typeof vocSayBody>;
/** 确认的是哪一版：updatedAt 对不上说明内容刚被别人改过 */
export const vocSayConfirm = z.object({ updatedAt: z.iso.datetime() }).strict();
export const vocSayScene = z.enum(VOC_SCENE_CODES as [VocSceneCode, ...VocSceneCode[]]);
/** 让 AI 起草说法的开关：会调用付费模型；关着时只能自己写 */
export const VOC_SAY_AI: boolean = true;
/** 起草说法每个商户每天最多调几次模型，不合格重写的那次也算 */
export const VOC_SAY_PER_DAY = 20;
/** 一个场景可以直接用的说法：AI 起草（模型不可用时按规则起草），市场确认后才能复制；改过要重新确认。avoid 是产品档案里登记的不能说的话 */
export type VocSceneSay = VocSayText & { source: "ai" | "rule" | "edited"; avoid: string[]; updatedAt: string; confirmed: { by: string; at: string } | null };

export type VocSceneRowV5 = {
  scene: VocSceneCode;
  name: string;
  count: number;
  prev: number | null;
  /** 占说出用途的会话 */
  share: number;
  /** 占比比上一段多几个百分点；上一段不够比时为 null */
  deltaPp: number | null;
  eligible: number;
  converted: number;
  rate: number | null;
  verdict: VocSceneVerdict;
  reason: string;
  markets: Array<{ code: string; name: string; count: number }>;
  products: Array<{ id: string; name: string; count: number }>;
  asks: VocNeed[];
  concerns: Array<{ code: string; name: string; count: number }>;
  /** 卡在哪：提到得最多的几个痛点 */
  pains: Array<{ code: IssuePain; name: string; count: number }>;
  words: VocBuyerWord[];
  say: VocSceneSay | null;
  item: VocItemRef | null;
};
/** 买家自己的说法：买家消息里的原词，zh 是中文意思（原词是中文时为 null），market 是说得最多的市场 */
export type VocBuyerWord = { text: string; zh: string | null; market: string; count: number };
/** 痛点分布的一行：total 是提到它的全部会话，cells 按场景数，没说用途的在 other；一段可以提几个痛点 */
export type VocPainRow = { code: IssuePain; name: string; total: number; cells: Array<{ scene: VocSceneCode; count: number }>; other: number; item: VocItemRef | null };
export type VocMarketConcern = VocConcernRow & { name: string; action: string; item: VocItemRef | null };
export type VocMarketDiff = { code: string; name: string; count: number; prev: number | null; scenes: string[]; eligible: number; rate: number | null; low: boolean; concern: { code: string; name: string; count: number } | null; advice: string };
/** 和一个竞品逐项比：aspects 按提到的会话从多到少 */
export type VocRivalCompare = { id: string; name: string; now: number; prev: number | null; us: number; them: number; none: number; small: boolean; aspects: Array<{ name: string; count: number; us: number; them: number }>; quote: { text: string; zh: string | null } | null; item: VocItemRef | null };
export type VocMarketPage = PageBase & {
  page: "market";
  sceneSegments: number;
  presale: number;
  avg: number | null;
  scenes: VocSceneRowV5[];
  /** total 是这段时间的全部会话，covered 是其中有痛点数据的；更早提取的会话没有 */
  pains: { total: number; covered: number; rows: VocPainRow[] };
  concerns: VocMarketConcern[];
  markets: VocMarketDiff[];
  rivals: VocRivalCompare[];
};

// ---------- 产品 ----------

/** fix 要修的；tell 说清楚就行的；build 买家要而没有的 */
export type VocWorkType = "fix" | "tell" | "build";
export const VOC_WORK_LABEL: Record<VocWorkType, string> = { fix: "要修", tell: "说清楚", build: "新功能" };
/** amount：要修的是涉及订单的售后金额；说清楚与新功能是问了没买的估算成交额；算不了为 null */
export type VocWorkRow = {
  key: string;
  type: VocWorkType;
  name: string;
  productIds: string[];
  count: number;
  prev: number | null;
  rising: boolean;
  small: boolean;
  orders: number | null;
  afterSales: number | null;
  amount: VocMoney | null;
  team: VocTeam;
  note: string;
  item: VocItemRef | null;
};
export type VocFeatureVerdict = "fix" | "tell" | "sell" | "watch" | "small";
export const VOC_FEATURE_VERDICT: Record<VocFeatureVerdict, string> = { fix: "要修", tell: "没说清", sell: "可以当卖点", watch: "先看着", small: "样本少" };
export type VocFeatureScore = { key: string | null; featureId: string | null; productId: string; name: string; productName: string; ask: number; praise: number; complain: number; complainPrev: number | null; verdict: VocFeatureVerdict; item: VocItemRef | null };
/** 一次改动（趋势图上的标注）前后各几周的问题率或每周段数 */
export type VocReleaseEffect = { id: string; day: string; label: string; productId: string; productName: string; weeksAfter: number; basis: "rate" | "count"; before: number | null; after: number | null; result: "better" | "same" | "worse" | "wait" | "small" };
export type VocProductPage = PageBase & { page: "product"; work: VocWorkRow[]; features: VocFeatureScore[]; rivals: VocRivalCompare[]; releases: VocReleaseEffect[] };

/** 一个问题是怎么来的：收货时间没有数据，按发货后第几天来问；cohorts 按发货那周分批，数发货 14 天内来问的 */
export type VocDiagnosis = {
  key: string;
  name: string;
  count: number;
  /** 对得上发货时间的会话 */
  known: number;
  days: Array<{ label: string; now: number; share: number; usual: number | null }>;
  cohorts: Array<{ week: string; label: string; shipped: number; count: number; rate: number | null; pending: boolean }>;
  /** 买家说了系统、固件或连接方式的 known 段里各占多少；detailed 是有这项数据的会话，一段可以说几样 */
  conditions: { detailed: number; known: number; rows: Array<{ kind: IssueCondition["kind"]; name: string; now: number; share: number; usual: number | null }> };
  verdict: { code: "batch" | "unbox" | "wear" | "none" | "small"; title: string; text: string };
};

// ---------- 售后 ----------

export const VOC_STAGES = ["presale", "waiting", "transit", "arrived", "using", "return"] as const;
export type VocStageCode = (typeof VOC_STAGES)[number];
export const VOC_STAGE_NAME: Record<VocStageCode, string> = { presale: "下单前", waiting: "等发货", transit: "运输中", arrived: "刚收到", using: "使用中", return: "退换与保修" };
/** usual 是平时同样长的时段会有几段；算不出为 null */
export type VocStageRow = { stage: VocStageCode; name: string; count: number; usual: number | null; deltaPct: number | null; hot: boolean; top: Array<{ categoryId: string; name: string; count: number }>; item: VocItemRef | null };
/** repeat：同一买家 7 天内又来问同一类的次数，是能少来的上限 */
export type VocAvoidRow = { key: string; categoryId: string; name: string; count: number; total: number; repeat: number; minutes: number | null; team: VocTeam; act: string; item: VocItemRef | null };
/** 比例 0–1；一次解决是 7 天内同一买家没再来问同一类 */
export type VocSolveRow = { key: string; categoryId: string; name: string; n: number; ai: number | null; aiN: number; handoff: number; once: number; onceBase: number | null; minutes: number | null; low: boolean; small: boolean; item: VocItemRef | null };
/** 要退、要换的会话；kept 是到现在也没有售后单的 */
export type VocReturnRow = { categoryId: string; name: string; refund: number; exchange: number; matched: number; kept: number; act: string };
/** 买家说出的退换原因：share 占说了原因的会话，说了原因的不够时为 null；usual 是平时的占比 */
export type VocReasonRow = { code: IssueReturnReason; name: string; count: number; share: number | null; usual: number | null; matched: number; kept: number; act: string };
export type VocAfterPage = PageBase & {
  page: "after";
  stages: VocStageRow[];
  unknownStage: number;
  avoid: VocAvoidRow[];
  solve: { from: string; to: string; total: Omit<VocSolveRow, "key" | "categoryId" | "name" | "item"> | null; rows: VocSolveRow[] };
  /** detailed 是有退换原因数据的会话，known 是买家说了原因的 */
  returns: { rows: VocReturnRow[]; total: number; reasons: { detailed: number; known: number; rows: VocReasonRow[] } };
};

export type VocPageData = VocMarketPage | VocProductPage | VocAfterPage;
/** 本周页最上面三张卡：每页的第一条结论；这页没有够样本的结论时 finding 为 null */
export type VocWeekPages = { cards: Array<{ page: VocPage; from: string; to: string; finding: VocFinding | null }> };

/** 整页分享：结论、几张只有名称与数字的表、确认过的说法与遮蔽后的原话；不带任何编号 */
export type VocPageShare = {
  page: VocPage;
  findings: Array<Pick<VocFinding, "tag" | "tone" | "title" | "proof" | "act">>;
  sections: Array<{ title: string; note: string | null; columns: string[]; numeric: number[]; rows: string[][] }>;
  says: Array<{ scene: string; title: string; image: string; video: string; avoid: string[] }>;
  quotes: VocQuote[];
};
export type VocBasis = VocMeasure["basis"];
