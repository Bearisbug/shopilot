// 买家之声中文提问的提示词与意图校验（voc2 §7.4）：模型只把问题翻成查询意图（指标、分组、时段、筛选），不写 SQL、不看数据、不答问题本身。
// 名称表里的东西只用短编号（ask-catalog.ts），模型回的编号在 resolveIntent 换回真实编号，查不到的丢掉并记进 dropped。
// 替身（AI_MODE=stub）用关键词规则做同一件事：stubAskIntent。
import { z } from "zod";
import { ISSUE_APPEAL_CODES } from "@/contracts/issues";
import { VOC_MAX_DAYS, day, vocDays, vocMonth } from "@/contracts/voc";
import { VOC_ASK_EXAMPLES, VOC_ASK_GROUPS, VOC_ASK_METRICS, VOC_ASK_SHAPES, VOC_ASK_METRIC_LABEL, VOC_ASK_GROUP_LABEL, type VocAskIntent } from "@/contracts/voc-ai";
import type { ChatMessage } from "@/server/ai/client";
import type { AskCatalog } from "./ask-catalog";

const codes = z.array(z.string().max(12)).max(10);
/** 模型的输出：和 vocAskIntent 同形，只是名称表里的东西用短编号；多给字段、给错枚举整条拒绝 */
export const askModelIntent = z
  .object({
    supported: z.boolean(),
    reason: z.string().max(80).nullable(),
    metric: z.enum(VOC_ASK_METRICS).nullable(),
    group: z.enum(VOC_ASK_GROUPS).nullable(),
    period: z.union([z.object({ weeks: z.number().int().min(1).max(26) }).strict(), z.object({ from: day, to: day }).strict(), z.object({ month: vocMonth }).strict()]).nullable(),
    filters: z
      .object({
        products: codes,
        categories: codes,
        subcategories: codes,
        markets: z.array(z.string().max(4)).max(8),
        shops: codes,
        appeal: z.enum(ISSUE_APPEAL_CODES).nullable(),
        attitude: z.enum(["ask", "praise", "complain"]).nullable(),
        stage: z.enum(["presale", "insale", "aftersale"]).nullable(),
      })
      .strict(),
    sort: z.enum(["value", "ratio", "time"]).nullable(),
    limit: z.number().int().min(1).max(20).nullable(),
    wantQuotes: z.boolean(),
    ambiguous: z.array(z.object({ text: z.string().max(40), options: z.array(z.object({ code: z.string().max(12), name: z.string().max(60) }).strict()).max(5) }).strict()).max(2),
    suggestions: z.array(z.string().max(40)).max(3),
  })
  .strict();
export type AskModelIntent = z.infer<typeof askModelIntent>;

// ask-catalog 会连带加载数据库查询；AI 客户端的替身要引用本文件，所以这里只引它的类型
/** 给模型看的紧凑版：[编号, 名称, 附加] */
export function catalogForPrompt(c: AskCatalog) {
  const cat = new Map(c.categories.map((x) => [x.id, x.code]));
  return {
    products: c.products.map((x) => [x.code, x.name, x.category ?? ""]),
    categories: c.categories.map((x) => [x.code, x.name]),
    subcategories: c.subcategories.map((x) => [x.code, x.name, cat.get(x.categoryId) ?? ""]),
    markets: c.markets.map((x) => [x.code, x.name]),
    shops: c.shops.map((x) => [x.code, x.name, x.market]),
    features: c.features.map((x) => [x.code, x.name, x.category]),
    needs: c.needs.map((x) => [x.code, x.name]),
    competitors: c.competitors.map((x) => [x.code, x.name]),
  };
}
export type PromptCatalog = ReturnType<typeof catalogForPrompt>;

const shapes = VOC_ASK_METRICS.map((m) => `${m}（${VOC_ASK_METRIC_LABEL[m]}）：${VOC_ASK_SHAPES[m].join("、")}`).join("\n");

export const ASK_SYSTEM = [
  "你把电商客服负责人用中文问的问题翻成查询意图，交给程序去查买家之声的数据。你不回答问题本身，不写 SQL，不编数字。",
  "数据只有：买家来问的会话（按问题类别、二级、产品、市场、店铺、诉求、阶段），发货订单，售后单，AI 从会话里抽的功能口碑、买家想要的功能、竞品、售前顾虑、使用场景。",
  `指标 metric 与它能用的分组 group（不在表里的组合不支持）：\n${shapes}`,
  `分组名：${VOC_ASK_GROUPS.map((g) => `${g}（${VOC_ASK_GROUP_LABEL[g]}）`).join("、")}。`,
  "诉求 appeal：progress 查进度、howto 指导使用、refund 退款、exchange 换货、repair 维修或保修、parts 补发配件、promo 优惠咨询、other 其他。问「退款最多」用 metric=intent 加 appeal=refund。",
  "其余枚举只能填这些值，问题没提到就填 null（filters 里的数组没有就填 []，不填 null）：态度 attitude 为 ask 问、praise 夸、complain 抱怨；阶段 stage 为 presale 售前、insale 售中、aftersale 售后；排序 sort 为 value 按数值、ratio 按比平时的倍数、time 按时间；limit 为 1 到 20 的整数。",
  "时段 period：相对时间换成具体的。「上周」= {\"weeks\":1}（最近一个完整周），「近 N 周」= {\"weeks\":N}，「上个月」= {\"month\":\"YYYY-MM\"}，明确日期用 {\"from\",\"to\"}；问题里没提时间填 null（沿用页面的时段）。",
  "筛选 filters 里的产品、类别、二级、店铺只能填名称表里的编号；市场填两位代码。拿不准指哪个时不要猜，放进 ambiguous 让用户选。",
  "问原因、要预测、问别的系统（库存、广告、利润）的，supported=false，reason 写一句为什么查不了，suggestions 给 3 个这份数据能答的改写，每个不超过 40 个字。",
  "问题里要买家原话（「买家怎么说」「都说什么」）时 wantQuotes=true。",
  "只输出 JSON：{\"supported\",\"reason\",\"metric\",\"group\",\"period\",\"filters\":{\"products\",\"categories\",\"subcategories\",\"markets\",\"shops\",\"appeal\",\"attitude\",\"stage\"},\"sort\",\"limit\",\"wantQuotes\",\"ambiguous\":[{\"text\",\"options\":[{\"code\",\"name\"}]}],\"suggestions\"}。数组没有就给 []，其余没有给 null。",
].join("\n");

export type AskPromptInput = { today: string; tz: string; context: Record<string, unknown>; question: string };

/** system 固定在最前；名称表其次（同一商户一天内基本不变）；日期、页面筛选、问题放最后。这样前两部分能命中缓存 */
export function askMessages(cat: AskCatalog, input: AskPromptInput): ChatMessage[] {
  return [
    { role: "system", content: ASK_SYSTEM },
    { role: "user", content: JSON.stringify({ catalog: catalogForPrompt(cat), ...input }) },
  ];
}

// ── 替身 ──

const MARKET_WORDS: Array<[RegExp, string]> = [
  [/泰国/, "TH"],
  [/马来西亚|马来/, "MY"],
  [/新加坡/, "SG"],
  [/菲律宾/, "PH"],
  [/越南/, "VN"],
  [/印尼|印度尼西亚/, "ID"],
  [/台湾/, "TW"],
  [/巴西/, "BR"],
];
const UNSUPPORTED = /会涨吗|会不会|预测|将来|未来|下个月|明年|下周会/;

/** 名称表里完整出现在问题里的名称，长的先认（「Tiny 2 Pro」不会被认成「Tiny 2」） */
function namesIn(q: string, rows: Array<[string, string, ...string[]]>): string[] {
  let rest = q;
  const out: string[] = [];
  for (const [code, name] of [...rows].sort((a, b) => b[1].length - a[1].length)) {
    if (name && rest.toLowerCase().includes(name.toLowerCase())) {
      out.push(code);
      rest = rest.replace(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), " ");
    }
  }
  return out;
}

/** 替身：按关键词把问题翻成意图；认不出指标时回答「查不了」 */
export function stubAskIntent(userContent: string): AskModelIntent {
  let p: { catalog?: PromptCatalog; question?: string; today?: string } = {};
  try {
    p = JSON.parse(userContent);
  } catch {
    // 落到空载荷
  }
  const q = p.question ?? "";
  const cat = p.catalog;
  const base: AskModelIntent = {
    supported: true,
    reason: null,
    metric: null,
    group: null,
    period: null,
    filters: { products: [], categories: [], subcategories: [], markets: [], shops: [], appeal: null, attitude: null, stage: null },
    sort: null,
    limit: null,
    wantQuotes: /原话|怎么说|说什么|说了什么/.test(q),
    ambiguous: [],
    suggestions: [],
  };
  const unsupported = (reason: string): AskModelIntent => ({ ...base, supported: false, reason, wantQuotes: false, suggestions: [...VOC_ASK_EXAMPLES] });
  if (UNSUPPORTED.test(q)) return unsupported("这里只有已发生的会话和订单，做不了预测");

  const weeks = q.match(/近\s*(\d{1,2})\s*周/);
  if (/上周/.test(q)) base.period = { weeks: 1 };
  else if (weeks) base.period = { weeks: Math.min(26, Math.max(1, Number(weeks[1]))) };
  else if (/上个月/.test(q) && p.today) {
    const [y, m] = p.today.split("-").map(Number);
    base.period = { month: new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7) };
  }
  for (const [re, code] of MARKET_WORDS) if (re.test(q) && (cat?.markets ?? []).some(([c]) => c === code)) base.filters.markets.push(code);
  if (cat) {
    base.filters.products = namesIn(q, cat.products as Array<[string, string, string]>);
    base.filters.categories = namesIn(q, cat.categories as Array<[string, string]>);
    base.filters.subcategories = namesIn(q, cat.subcategories as Array<[string, string, string]>);
  }

  const groupWord = /哪个产品|哪款|按产品|每个产品/.test(q)
    ? "product"
    : /哪个市场|哪个国家|按市场|每个市场/.test(q)
      ? "market"
      : /哪家店|哪个店|按店铺/.test(q)
        ? "shop"
        : /哪类|哪个类别|按类别/.test(q)
          ? "category"
          : /SKU/i.test(q)
            ? "sku"
            : null;
  const trend = /近\s*\d+\s*周的|每周|逐周|趋势/.test(q);
  let metric: AskModelIntent["metric"] = null;
  let group: AskModelIntent["group"] = groupWord;
  if (/竞品|和谁比|跟谁比|拿我们和/.test(q)) [metric, group] = ["rival", groupWord === "product" ? "product" : "rival"];
  else if (/抱怨|吐槽|夸|好评/.test(q) && /功能/.test(q)) {
    [metric, group] = ["feature", groupWord === "product" ? "product" : "feature"];
    base.filters.attitude = /抱怨|吐槽/.test(q) ? "complain" : "praise";
  } else if (/想要|需求|能不能/.test(q)) [metric, group] = ["need", groupWord === "product" ? "product" : "need"];
  else if (/下单率|顾虑/.test(q)) [metric, group] = ["presaleRate", groupWord === "market" ? "market" : "concern"];
  else if (/场景/.test(q)) [metric, group] = ["scene", "scene"];
  else if (/售后单/.test(q)) metric = "afterSales";
  else if (/订单|金额/.test(q)) metric = "amount";
  else if (/退款|退货|换货/.test(q)) {
    metric = "intent";
    base.filters.appeal = /换货/.test(q) && !/退款/.test(q) ? "exchange" : /退款/.test(q) ? "refund" : null;
  } else if (/问题率/.test(q)) metric = "rate";
  else if (/转人工/.test(q)) metric = "handoff";
  else if (/突增/.test(q)) metric = "spike";
  else if (/占比/.test(q)) [metric, group] = ["share", groupWord ?? "category"];
  else if (base.wantQuotes) metric = "quotes";
  else if (/会话|多少段|几段|问题/.test(q)) metric = "segments";
  if (!metric) return unsupported("没认出要查哪个数");
  if (!group) group = trend && VOC_ASK_SHAPES[metric].includes("week") ? "week" : VOC_ASK_SHAPES[metric][0];
  return { ...base, metric, group };
}

// ── 换回真实编号 ──

export type ResolvedIntent = { intent: VocAskIntent; dropped: string[]; unsupported: string | null };

/**
 * 模型的编号换成真实编号：名称表里查不到的、店铺不在提问人范围里的丢掉并记进 dropped；
 * 指标 × 分组不在允许的组合里、时段超过 182 天的回答「查不了」
 */
export function resolveIntent(m: AskModelIntent, cat: AskCatalog): ResolvedIntent {
  const dropped: string[] = [];
  const pick = <T extends { code: string; id: string }>(what: string, list: T[], xs: string[]) =>
    xs.flatMap((c) => {
      const hit = list.find((x) => x.code === c);
      if (!hit) dropped.push(`名称表里没有的${what}（${c}）`);
      return hit ? [hit.id] : [];
    });
  const markets = m.filters.markets.filter((x) => {
    const ok = cat.markets.some((y) => y.code === x);
    if (!ok) dropped.push(`你负责的店铺里没有这个市场（${x}）`);
    return ok;
  });
  const shops = pick("店铺", cat.shops, m.filters.shops);
  const intent: VocAskIntent = {
    supported: m.supported,
    reason: m.reason,
    metric: m.metric,
    group: m.group,
    period: m.period,
    filters: {
      productIds: [...new Set(pick("产品", cat.products, m.filters.products))].slice(0, 5),
      categoryIds: [...new Set(pick("问题类别", cat.categories, m.filters.categories))].slice(0, 5),
      subcategoryIds: [...new Set(pick("二级", cat.subcategories, m.filters.subcategories))].slice(0, 5),
      markets: [...new Set(markets)],
      shopIds: [...new Set(shops)],
      appeal: m.filters.appeal,
      attitude: m.filters.attitude,
      stage: m.filters.stage,
    },
    sort: m.sort,
    limit: m.limit,
    wantQuotes: m.wantQuotes,
    ambiguous: m.ambiguous.map((a) => ({
      text: a.text,
      options: a.options.flatMap((o) => {
        const all = [...cat.products, ...cat.categories, ...cat.subcategories, ...cat.shops];
        const hit = all.find((x) => x.code === o.code);
        return hit ? [{ id: hit.id, name: hit.name }] : [];
      }),
    })),
    suggestions: m.suggestions,
  };
  return { intent, dropped, unsupported: shapeProblem(intent) };
}

/** 意图本身能不能查：不支持、缺指标、组合不允许、时段太长 */
export function shapeProblem(i: VocAskIntent): string | null {
  if (!i.supported) return i.reason ?? "这份数据答不了这个问题";
  if (!i.metric) return "没认出要查哪个数";
  const group = i.group ?? VOC_ASK_SHAPES[i.metric][0];
  if (!VOC_ASK_SHAPES[i.metric].includes(group)) return `「${VOC_ASK_METRIC_LABEL[i.metric]}」不能${VOC_ASK_GROUP_LABEL[group]}看`;
  if (i.period && "from" in i.period) {
    const n = vocDays(i.period.from, i.period.to);
    if (n === null || n < 1) return "时段的起止日不对";
    if (n > VOC_MAX_DAYS) return `时段最长 ${VOC_MAX_DAYS} 天`;
  }
  return null;
}
