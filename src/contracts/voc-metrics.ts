// 买家之声的指标口径（voc2 §6.2）：页面的指标名弹层、口径面板、提问回答的脚注、分享网页的脚注都读这一份，文案只此一处。
// compare：base「比平时」（本期开始前 4 个整周的每周平均）；prev「比上一段」（紧挨着的同样长的前一段）；null 不比。
import type { VocReliability } from "./voc-v2";

export type VocMetricKey =
  | "segments"
  | "rate"
  | "base"
  | "ratio"
  | "share"
  | "handoff"
  | "intent"
  | "orders"
  | "amount"
  | "afterSales"
  | "lost"
  | "presaleRate"
  | "feature"
  | "need"
  | "match";

export type VocMetricDef = {
  key: VocMetricKey;
  name: string;
  /** 一句话定义 */
  def: string;
  numerator: string | null;
  denominator: string | null;
  compare: "base" | "prev" | null;
  /** 显示单位：段、‰、%、倍、单、¥ */
  unit: "段" | "‰" | "%" | "倍" | "单" | "¥" | "次" | null;
  /** 带入数字的算式模板：{名字} 换成这一格的实际数（UI 填） */
  formula: string | null;
};

export const VOC_METRICS: Record<VocMetricKey, VocMetricDef> = {
  segments: {
    key: "segments",
    name: "问题会话",
    def: "买家来问并且 AI 已经提取出问题的会话段，同一买家同一订单同一类问题一周内反复问只算一次。",
    numerator: "去重后的会话段",
    denominator: null,
    compare: "base",
    unit: "段",
    formula: "{count} 段（另有 {duplicates} 段是同一订单重复问，不计）",
  },
  rate: {
    key: "rate",
    name: "问题率",
    def: "每发出 1,000 单里有几段问题会话。",
    numerator: "去重会话 ÷ 本期周数",
    denominator: "近 4 周平均每周发货订单",
    compare: "base",
    unit: "‰",
    formula: "{count} 段 ÷ {weeks} 周 ÷ 每周发货 {perWeek} 单 × 1000 = {value}‰",
  },
  base: {
    key: "base",
    name: "平时",
    def: "本期开始前 4 个整周的每周平均；判突增时不算已经判过突增的周。",
    numerator: null,
    denominator: null,
    compare: null,
    unit: null,
    formula: "前 4 周 {weeks}，平均 {base}",
  },
  ratio: {
    key: "ratio",
    name: "倍数",
    def: "本期 ÷ 平时。",
    numerator: "本期",
    denominator: "平时",
    compare: null,
    unit: "倍",
    formula: "{value} ÷ {base} = {ratio} 倍",
  },
  share: {
    key: "share",
    name: "占比",
    def: "这一类占本期全部问题会话的比例；和平时差 3 个百分点以上标「变了」。",
    numerator: "这一类的去重会话",
    denominator: "本期全部去重会话",
    compare: "base",
    unit: "%",
    formula: "{count} 段 ÷ {total} 段 = {share}%，平时 {baseShare}%",
  },
  handoff: {
    key: "handoff",
    name: "转人工比例",
    def: "这些会话里转给人工的比例；比平时高 10 个百分点以上提示「AI 答不上来」。",
    numerator: "转过人工的段",
    denominator: "去重会话",
    compare: "base",
    unit: "%",
    formula: "{handoff} 段 ÷ {count} 段 = {now}%，平时 {base}%",
  },
  intent: {
    key: "intent",
    name: "想退款或换货",
    def: "AI 判断买家的诉求是退款或换货的会话。",
    numerator: "诉求为退款、换货的段",
    denominator: "本期去重会话",
    compare: "base",
    unit: "段",
    formula: "{count} 段，占 {share}%",
  },
  orders: {
    key: "orders",
    name: "涉及订单",
    def: "这些会话问的是哪些订单，去重后几单。",
    numerator: "对上订单的会话所指的订单",
    denominator: null,
    compare: null,
    unit: "单",
    formula: "{segments} 段里 {withOrder} 段对上订单，去重后 {orders} 单",
  },
  amount: {
    key: "amount",
    name: "涉及金额",
    def: "涉及订单里相关商品的成交金额，按参考汇率折成人民币的估算；不是损失。",
    numerator: "限定产品时是对得上这个产品的商品行 数量 × 单价之和；否则是整单金额",
    denominator: null,
    compare: null,
    unit: "¥",
    formula: "各币种合计折算：{byCurrency}，约 ¥{cny}（{fxAsOf} 参考汇率）",
  },
  afterSales: {
    key: "afterSales",
    name: "售后单",
    def: "涉及订单里已经在平台发起退货退款或取消的单数与金额。",
    numerator: "售后记录对得上的涉及订单",
    denominator: null,
    compare: "base",
    unit: "单",
    formula: "退货退款 {returns} 单、取消 {cancels} 单，平时每周 {base} 单",
  },
  lost: {
    key: "lost",
    name: "少成交（估算）",
    def: "这个顾虑的下单率如果和售前平均一样，会多成交几单；按下单率差推算，没有排除其他原因。",
    numerator: "满 7 天的售前段 ×（售前平均下单率 − 这个顾虑的下单率）",
    denominator: null,
    compare: null,
    unit: "单",
    formula: "{eligible} 段 ×（{avg}% − {rate}%）≈ {orders} 单，× 平均每单 ¥{aov} ≈ ¥{cny}",
  },
  presaleRate: {
    key: "presaleRate",
    name: "满 7 天下单率",
    def: "售前会话开始后 7 天内，同一买家在同一家店下单的比例；只算已经满 7 天的。",
    numerator: "下了单的售前段",
    denominator: "满 7 天的售前段",
    compare: "prev",
    unit: "%",
    formula: "{converted} 段 ÷ {eligible} 段 = {rate}%",
  },
  feature: {
    key: "feature",
    name: "功能口碑",
    def: "买家每提到一个功能，记一次问、夸或抱怨。",
    numerator: "次数",
    denominator: null,
    compare: "prev",
    unit: "次",
    formula: null,
  },
  need: {
    key: "need",
    name: "买家想要的",
    def: "买家问「能不能……」的功能，同一件事合并；有依据说做不到才标「做不到」。",
    numerator: "段数",
    denominator: null,
    compare: "prev",
    unit: "段",
    formula: null,
  },
  match: {
    key: "match",
    name: "对上订单",
    def: "这组会话里能确定问的是哪一单的比例。",
    numerator: "有订单的段",
    denominator: "全部段",
    compare: null,
    unit: "%",
    formula: "{withOrder} 段 ÷ {segments} 段 = {matchRate}%",
  },
};

/** 两种对比说法（页面上只用这两种） */
export const VOC_COMPARE_LABEL = { base: "比平时", prev: "比上一段" } as const;

/** 可靠程度的页面说法 */
export const VOC_RELIABILITY_LABEL: Record<VocReliability, string> = { ok: "够", low: "样本少", none: "算不了" };

/** 影响估算固定的几句说明（详情抽屉 ⑤ 底部） */
export const VOC_IMPACT_NOTES = {
  amount: "涉及金额是这些会话对应订单的成交额，不等于损失。",
  maturing: "上周的售后单还会继续增加：买家通常在签收后几天才发起退货。",
  lost: "按下单率差推算，没有排除其他原因",
} as const;
