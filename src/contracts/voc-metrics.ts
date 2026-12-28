// 买家之声的指标口径表（voc2 方案 §6.2）：页面的口径弹层、口径面板、提问回答的脚注、分享网页的脚注都读这里，文案只此一份。
import { VOC_HANDOFF_UP_PP, VOC_MIN_ORDERS, VOC_PRESALE_ORDER_DAYS, VOC_RATE_WINDOW, VOC_SHARE_DELTA_PP, VOC_SPIKE } from "./voc";

export const VOC_METRIC_KEYS = ["segments", "rate", "base", "ratio", "share", "handoff", "intent", "orders", "amount", "afterSales", "lost", "presaleRate", "once", "feature", "need", "match"] as const;
export type VocMetricKey = (typeof VOC_METRIC_KEYS)[number];

/** 对比只有两种说法：base 比平时（本期开始前 4 个整周的每周平均），prev 比上一段（紧挨着的同样长的前一段） */
export type VocCompare = "base" | "prev";
export const VOC_COMPARE_LABEL: Record<VocCompare, string> = { base: "比平时", prev: "比上一段" };
export const VOC_COMPARE_TEXT: Record<VocCompare, string> = {
  base: `比平时：和本期开始前 ${VOC_SPIKE.baseline} 个整周的每周平均比`,
  prev: "比上一段：和紧挨着的同样长的前一段比",
};

export type VocMetricDef = {
  key: VocMetricKey;
  name: string;
  /** 一句话定义 */
  definition: string;
  /** 分子、分母各是什么；没有分母的计数类为 null */
  numerator: string | null;
  denominator: string | null;
  compare: VocCompare | null;
  /** 什么时候算样本少或算不了 */
  reliability: string;
};

export const VOC_METRICS: Record<VocMetricKey, VocMetricDef> = {
  segments: {
    key: "segments",
    name: "问题会话",
    definition: "买家来问并且 AI 已经提取出问题的会话段，同一买家同一订单同一类问题一周内反复问只算一次。",
    numerator: "去重后的会话段",
    denominator: null,
    compare: "base",
    reliability: `不到 ${VOC_SPIKE.minCount} 段标「样本少」；前面不足 ${VOC_SPIKE.baseline} 个整周不比平时。`,
  },
  rate: {
    key: "rate",
    name: "问题率",
    definition: "每发出 1,000 单里有几段问题会话。",
    numerator: "去重会话 ÷ 本期周数",
    denominator: `近 ${VOC_RATE_WINDOW} 周平均每周发货订单`,
    compare: "base",
    reliability: `本期不到 ${VOC_SPIKE.minCount} 段标「样本少」；近 ${VOC_RATE_WINDOW} 周发货不足 ${VOC_MIN_ORDERS} 单算不了，改写段数。`,
  },
  base: {
    key: "base",
    name: "平时",
    definition: `本期开始前 ${VOC_SPIKE.baseline} 个整周的每周平均；判突增时不算已经判过突增的周。`,
    numerator: null,
    denominator: null,
    compare: null,
    reliability: `前面不足 ${VOC_SPIKE.baseline} 个整周时没有平时，写「还没有可比的 4 周」。`,
  },
  ratio: {
    key: "ratio",
    name: "倍数",
    definition: `本期 ÷ 平时。达到 ${VOC_SPIKE.multiple} 倍且不少于 ${VOC_SPIKE.minCount} 段判突增：只有一周是「观察中」，连续 ${VOC_SPIKE.confirm} 周是「确认突增」。`,
    numerator: "本期",
    denominator: "平时",
    compare: null,
    reliability: "平时为 0 或没有平时时不给倍数。",
  },
  share: {
    key: "share",
    name: "占比",
    definition: `这一类占本期全部问题会话的比例；和平时差 ${VOC_SHARE_DELTA_PP} 个百分点以上标「变了」。`,
    numerator: "这一类的去重会话",
    denominator: "本期全部去重会话",
    compare: "base",
    reliability: "本期没有问题会话时不算占比。",
  },
  handoff: {
    key: "handoff",
    name: "转人工比例",
    definition: `这些会话里转给人工的比例；比平时高 ${VOC_HANDOFF_UP_PP} 个百分点以上提示「AI 答不上来」。`,
    numerator: "转过人工的段",
    denominator: "去重会话",
    compare: "base",
    reliability: "本期没有会话时不算。",
  },
  intent: {
    key: "intent",
    name: "想退款或换货",
    definition: "AI 判断买家的诉求是退款或换货的会话。",
    numerator: "诉求为退款、换货的段",
    denominator: "本期去重会话",
    compare: "base",
    reliability: "旧版提取的段没有诉求，不计入。",
  },
  orders: {
    key: "orders",
    name: "涉及订单",
    definition: "这些会话问的是哪些订单，去重后几单。",
    numerator: "对上订单的会话所指的订单",
    denominator: null,
    compare: null,
    reliability: "对上订单的会话不足 60% 或涉及订单不足 5 单标「样本少」。",
  },
  amount: {
    key: "amount",
    name: "涉及金额",
    definition: "涉及订单里相关商品的成交金额，折成人民币的估算；不是损失。",
    numerator: "限定了产品时是相关商品行的数量 × 单价之和，否则是整单金额",
    denominator: null,
    compare: null,
    reliability: "对上订单的会话不足 60% 或涉及订单不足 5 单标「样本少」；参考汇率表里没有的币种不折算，单列原币。",
  },
  afterSales: {
    key: "afterSales",
    name: "售后单",
    definition: "涉及订单里已经在平台发起退货退款或取消的单数与金额。",
    numerator: "涉及订单里有售后记录的订单",
    denominator: null,
    compare: "base",
    reliability: "本期结束不足 14 天时售后单还会继续增加。",
  },
  lost: {
    key: "lost",
    name: "少成交（估算）",
    definition: "这个顾虑的下单率如果和售前平均一样，会多成交几单。按下单率差推算，没有排除其他原因。",
    numerator: "满 7 天的售前段 ×（售前平均下单率 − 这个顾虑的下单率）",
    denominator: null,
    compare: null,
    reliability: "满 7 天的售前段不足 15 段，或没标「下单少」时不估。",
  },
  presaleRate: {
    key: "presaleRate",
    name: `满 ${VOC_PRESALE_ORDER_DAYS} 天下单率`,
    definition: `售前会话开始后 ${VOC_PRESALE_ORDER_DAYS} 天内，同一买家在同一家店下单的比例；只算已经满 ${VOC_PRESALE_ORDER_DAYS} 天的。`,
    numerator: "下了单的售前段",
    denominator: `满 ${VOC_PRESALE_ORDER_DAYS} 天的售前段`,
    compare: "prev",
    reliability: "满 7 天的售前段不足 15 段标「样本少」。",
  },
  once: {
    key: "once",
    name: "一次解决",
    definition: "同一买家 7 天内没有再来问同一类问题的会话占比；要等满 7 天才算，所以比页面选的时段早。",
    numerator: "7 天内没再来问的段",
    denominator: "满 7 天的会话段",
    compare: null,
    reliability: `不到 ${VOC_SPIKE.minCount} 段标「样本少」。`,
  },
  feature: {
    key: "feature",
    name: "功能口碑",
    definition: "买家每提到一个功能，记一次问、夸或抱怨。",
    numerator: "次数",
    denominator: null,
    compare: "prev",
    reliability: "问、夸、抱怨合计不到 15 次标「样本少」。",
  },
  need: {
    key: "need",
    name: "买家想要的",
    definition: "买家问「能不能……」的功能，同一件事合并；有依据说做不到才标「做不到」。",
    numerator: "段数",
    denominator: null,
    compare: "prev",
    reliability: "不到 5 段标「样本少」。",
  },
  match: {
    key: "match",
    name: "对上订单",
    definition: "这组会话里能确定问的是哪一单的比例。",
    numerator: "有订单的段",
    denominator: "全部段",
    compare: null,
    reliability: "不足 60% 时金额偏低，仅供参考。",
  },
};
