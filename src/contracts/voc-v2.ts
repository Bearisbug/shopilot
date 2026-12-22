// 买家之声重做的共用契约（voc2 方案 §9.1）：视图、看法、带口径的数、事项、影响、下钻。
import { z } from "zod";
import { checkDates, day, market, uuid, VOC_TEAMS, vocQueryBase, type VocSpike, type VocTeam, type VocTrendPoint } from "./voc";

export const VOC_VIEWS = ["week", "market", "product", "after", "follow"] as const;
export type VocView = (typeof VOC_VIEWS)[number];
export const VOC_LENSES = ["issue", "product", "feature", "presale", "rival"] as const;
export type VocLens = (typeof VOC_LENSES)[number];
export const VOC_ISSUE_DIMS = ["category", "cell", "product", "appeal", "market", "shop"] as const;
export type VocIssueDim = (typeof VOC_ISSUE_DIMS)[number];

/** 可靠程度：ok 够；low 样本少（数字变灰、不标升降、不进首屏）；none 算不了（显示「—」） */
export type VocReliability = "ok" | "low" | "none";
/** 一个带口径的数：value 本期（rate 时是 ‰，count 时是段数，pct 时是 0–100 的百分数，n 是它的分母），base 平时，ratio 倍数，count 去重会话，n 分母（本期折合发货单数，按段数判时为 null），interval 95% Wilson 区间（‰） */
export type VocMeasure = {
  basis: "rate" | "count" | "pct";
  value: number | null;
  base: number | null;
  ratio: number | null;
  count: number;
  n: number | null;
  interval: { low: number; high: number } | null;
  reliability: VocReliability;
  /** 算不了或样本少的原因，页面直接显示：「发货不够」「还没有可比的 4 周」「不到 10 段」 */
  note: string | null;
};

/** 金额：cny 折成人民币的估算（四舍五入到元）；byCurrency 各币种原值；unconverted 是参考汇率表里没有、没折进 cny 的币种 */
export type VocMoney = { cny: number; byCurrency: Record<string, number>; unconverted: string[] };
/** 影响摘要：表格和卡片用 */
export type VocImpactLite = {
  orders: number;
  amount: VocMoney;
  afterSales: number;
  afterSalesAmount: VocMoney;
  /** 对上订单的会话占比 0–1 */
  matchRate: number;
  reliability: VocReliability;
  /** 售后单比平时多几单（同详情的 excess.afterSales）；平时算不出为 null，旧快照没有这个字段 */
  excessAfterSales?: number | null;
};
/** 影响明细：详情抽屉用 */
export type VocImpact = VocImpactLite & {
  segments: number;
  withOrder: number;
  returns: number;
  cancels: number;
  /** 平时每周的售后单；前面不足 4 个整周为 null */
  baseAfterSalesPerWeek: number | null;
  /** 比平时多出的售后单与金额；算不了为 null */
  excess: { afterSales: number; amount: VocMoney } | null;
  refundIntent: number;
  skus: Array<{ sellerSku: string | null; name: string; orders: number; amount: VocMoney; afterSales: number }>;
  fxAsOf: string;
  /** 本期结束距今不足 14 天：售后单还会增加 */
  maturing: boolean;
};

export type VocQuoteRef = { segmentId: string; messageId: string | null; text: string; translation: string | null; platform: "shopee" | "tiktok"; market: string; shopName: string; day: string };

/** 分析·问题的一行。key：cat:<类别> | sub:<二级> | cell:<类别>:<产品或 none> | product:<产品> | appeal:<代码> | market:<代码> | shop:<店铺> */
export type VocIssueRow = {
  key: string;
  name: string;
  categoryId: string | null;
  productId: string | null;
  team: VocTeam | null;
  measure: VocMeasure;
  /** 占比（0–1）、平时占比、变化的百分点、是否「变了」；不适用的拆法为 null */
  share: { now: number; base: number | null; deltaPp: number | null; changed: boolean } | null;
  /** 近 8 周：与 VocTrendPoint 同形 */
  trend: VocTrendPoint[];
  state: "confirm" | "observe" | "high" | null;
  spread: { up: number; of: number; column: boolean } | null;
  /** 最多的三类问题（product、market、shop 拆法才有） */
  top: Array<{ categoryId: string; count: number }> | null;
  impact: VocImpactLite | null;
  /** 未关闭的事项 */
  item: { id: string; status: VocItemStatus } | null;
  /** cat 行可展开的二级行 */
  children?: VocIssueRow[];
  /** cat 行：这个类别下正在突增的格子（某个产品或某个市场）；类别整体没判突增时页面据此提示「下面有格子在突增」 */
  inner?: Array<{ key: string; name: string; state: "confirm" | "observe" }>;
};
export type VocIssueList = {
  generatedAt: string;
  scopeLabel: string;
  period: { from: string; to: string; weeks: number; baseFrom: string | null; baseTo: string | null };
  dim: VocIssueDim;
  totals: { segments: VocMeasure; changed: number; openItems: number };
  rows: VocIssueRow[];
  /** 矩阵用：列的顺序（类别 id） */
  columns?: string[];
};

/** 详情抽屉：一个键的全部内容 */
export type VocIssueDetail = {
  row: VocIssueRow;
  why: VocSpike["why"] | null;
  peers: VocSpike["peers"];
  handoff: { now: number; base: number | null } | null;
  breakdowns: Partial<Record<"sub" | "product" | "market" | "shop" | "appeal", Array<{ key: string; name: string; now: number; base: number | null }>>>;
  impact: VocImpact | null;
  quotes: VocQuoteRef[];
  annotations: VocAnnotation[];
  item: VocItem | null;
  /** 这条突增这一周的突增专题 */
  reportId: string | null;
};

export const VOC_ITEM_STATUS = ["new", "doing", "resolved", "reviewed", "dismissed"] as const;
export type VocItemStatus = (typeof VOC_ITEM_STATUS)[number];
export const VOC_ITEM_STATUS_LABEL: Record<VocItemStatus, string> = { new: "待认领", doing: "处理中", resolved: "已解决", reviewed: "已复盘", dismissed: "不处理" };
/** scene 场景加推、rival 竞品、stage 购买环节、solve 一次解决：从市场、产品、售后三页的结论与各块转来 */
export const VOC_ITEM_KINDS = ["spike", "high", "need", "feature", "concern", "manual", "scene", "rival", "stage", "solve", "pain"] as const;
export const VOC_DISMISS_REASONS = ["normal", "campaign", "mislabel", "other"] as const;
export const VOC_DISMISS_LABEL = { normal: "正常波动", campaign: "活动带来的", mislabel: "归类错了", other: "其他" } as const;
export const VOC_ITEM_NOTE_MAX = 500;
export const VOC_CONTACT_MAX = 40;
/** 解决后满几个整周自动回看；回到平时的多少倍以内算有效 */
export const VOC_REVIEW = { weeks: 2, effectiveMultiple: 1.2 } as const;
/** 按段数、按比例跟进的事（需求、功能、顾虑、场景等）回看：处理后比处理前两周少 20% 以上，或比例高 5 个百分点以上算有效；处理前不足 10 段不判 */
export const VOC_REVIEW_PLAIN = { lessBy: 0.2, upPp: 5, min: 10 } as const;
/** 确认突增的事项几个自然日没人认领提醒管理员一次 */
export const VOC_STALE_DAYS = 3;

export type VocItem = {
  id: string;
  key: string;
  kind: (typeof VOC_ITEM_KINDS)[number];
  title: string;
  categoryId: string | null;
  productId: string | null;
  team: VocTeam;
  contact: string | null;
  assignee: { id: string; name: string } | null;
  status: VocItemStatus;
  /** 判定标签：确认突增、观察中、持续偏高、机会；手动加的为 null */
  state: "confirm" | "observe" | "high" | "chance" | null;
  firstWeek: string;
  lastWeek: string;
  /** 达到过几周 */
  hitWeeks: number;
  /** 发现时与最近一次达到线那周的数（全部店铺口径），没再达到的周不更新 */
  found: VocMeasure;
  latest: VocMeasure;
  impact: VocImpactLite | null;
  trend: VocTrendPoint[];
  quote: VocQuoteRef | null;
  reportId: string | null;
  /** 又升了：解决后回看仍达到突增线 */
  relapsed: boolean;
  /** 同一个键之前处理过的那件 */
  previousId: string | null;
  resolution: string | null;
  resolvedAt: string | null;
  review: { result: "effective" | "relapsed" | "unclear"; before: number | null; after: number | null; base: number | null; at: string } | null;
  dismiss: { reason: (typeof VOC_DISMISS_REASONS)[number]; note: string | null } | null;
  createdAt: string;
  updatedAt: string;
  /** 当前成员能做的事 */
  can: { claim: boolean; edit: boolean };
  /** 详情地址 */
  href: string;
};
export type VocItemEvent = {
  id: string;
  type: "detected" | "hit" | "upgraded" | "claimed" | "assigned" | "team" | "note" | "report" | "shared" | "resolved" | "dismissed" | "reopened" | "reviewed" | "stale";
  by: string | null;
  at: string;
  text: string;
};
export type VocItemDetail = VocItem & { events: VocItemEvent[] };
export type VocItemList = { items: VocItem[]; counts: Record<VocItemStatus, number> };

export const vocItemCreate = z.object({ key: z.string().regex(/^(cat|sub|cell|mcell|need|feature|concern|scene|rival|stage|once|pain):[0-9a-z:_*-]{1,120}$/i), note: z.string().trim().max(VOC_ITEM_NOTE_MAX).optional() }).strict();
export const vocItemPatch = z
  .object({
    action: z.enum(["claim", "assign", "resolve", "dismiss", "reopen", "edit"]),
    assigneeId: uuid.optional(),            // assign 必填
    team: z.enum(VOC_TEAMS).optional(),      // edit
    contact: z.string().trim().max(VOC_CONTACT_MAX).nullable().optional(), // edit
    resolution: z.string().trim().min(1).max(VOC_ITEM_NOTE_MAX).optional(), // resolve 必填
    annotate: z.object({ day, label: z.string().trim().min(1).max(30) }).optional(), // resolve 时顺手加标注
    reason: z.enum(VOC_DISMISS_REASONS).optional(), // dismiss 必填
    note: z.string().trim().max(VOC_ITEM_NOTE_MAX).optional(), // dismiss 选 other 时必填
  })
  .strict();
export const vocItemNote = z.object({ text: z.string().trim().min(1).max(VOC_ITEM_NOTE_MAX) }).strict();

export type VocTeamContact = { team: VocTeam; name: string | null; note: string | null };
export const vocTeamContactsBody = z.object({ items: z.array(z.object({ team: z.enum(VOC_TEAMS), name: z.string().trim().max(VOC_CONTACT_MAX).nullable(), note: z.string().trim().max(100).nullable() })).max(4) }).strict();

/** API-VOC-026 至 028 的查询：概览的时段与筛选，加拆法或行键 */
export const vocIssuesQuery = vocQueryBase.extend({ dim: z.enum(VOC_ISSUE_DIMS).optional() }).superRefine(checkDates);
export const vocIssueKeyQuery = vocQueryBase.extend({ key: z.string().min(1).max(200) }).superRefine(checkDates);
/** API-VOC-029：status 可用逗号分隔多个；assignee 是 me 或成员 id；week 是某周周一，列出那周还在冒的事 */
export const vocItemListQuery = z
  .object({
    status: z
      .string()
      .transform((v) => v.split(",").filter(Boolean))
      .pipe(z.array(z.enum(VOC_ITEM_STATUS)))
      .optional(),
    team: z.enum(VOC_TEAMS).optional(),
    assignee: z.union([z.literal("me"), uuid]).optional(),
    week: day.optional(),
  })
  .strict();
export const vocAnnotationQuery = z.object({ from: day, to: day }).strict();

export type VocAnnotation = { id: string; day: string; label: string; productId: string | null; market: string | null; createdBy: string | null };
export const vocAnnotationBody = z.object({ day, label: z.string().trim().min(1).max(30), productId: uuid.optional(), market: market.optional() }).strict();

/** 首屏排序常量 */
export const VOC_TOP_ITEMS = 3;
export const VOC_HIGH_PEER_MULTIPLE = 2;
export const VOC_MOVERS = 5;
export const VOC_EMERGING_MIN = 5;
/** 「这页数字有多可靠」超线自动展开 */
export const VOC_QUALITY_WARN = { unmatched: 0.3, other: 0.15, approxShipped: 0.1 } as const;
