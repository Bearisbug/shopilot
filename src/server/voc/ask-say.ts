// 买家之声中文提问的成文（voc2 §7.4 第 4 步）：不调模型，按「指标 × 分组」的固定句式拼回答，按结果形状选图表，
// 再列出「我是这样理解的」标签。句子里的数都取自 ask-run 算出的行（display），和表里一字不差。
import { VOC_ASK_GROUP_LABEL, VOC_ASK_METRIC_LABEL, type VocAskAnswer, type VocAskIntent } from "@/contracts/voc-ai";
import { ISSUE_APPEALS } from "@/contracts/issues";
import { VOC_SCENES } from "@/contracts/voc-insights";
import type { AskCatalog } from "./ask-catalog";
import { changeText, type AskResult, type AskRow } from "./ask-run";
import { monthLast } from "./date-period";
import { marketLabel } from "./service";

/** 排行条最多几行，其余只进表 */
const BAR_ROWS = 10;
/** 「最高」而不是「最多」的指标：比例、倍数 */
const RATIO = new Set(["rate", "handoff", "share", "presaleRate", "spike"]);
const ATTITUDE = { ask: "问", praise: "夸", complain: "抱怨" } as const;
const STAGE = { presale: "售前", insale: "售中", aftersale: "售后" } as const;

const short = (d: string) => d.slice(5);
const fmtNum = (n: number) => (Math.round(n * 10) / 10).toLocaleString("en-US", { maximumFractionDigits: 1 });
export function periodText(r: AskResult["range"]): string {
  return r.kind === "weeks" ? (r.weeks.length === 1 ? `${short(r.from)} 那周` : `近 ${r.weeks.length} 周`) : `${short(r.from)} 至 ${short(r.to)}`;
}
/** 两段对比时的叫法：周一到周日写「12-08 那周」，整个自然月写「11 月」，其余写起止日（免得两段都叫「近 4 周」） */
function spanText(r: AskResult["range"]): string {
  const monday = new Date(`${r.from}T00:00:00Z`).getUTCDay() === 1;
  if (r.days === 7 && monday) return `${short(r.from)} 那周`;
  if (r.from.endsWith("-01") && r.to === monthLast(r.from.slice(0, 7))) return `${Number(r.from.slice(5, 7))} 月`;
  return `${short(r.from)} 至 ${short(r.to)}`;
}

const namesOf = (ids: string[], xs: Array<{ id: string; name: string }>) => ids.map((id) => xs.find((x) => x.id === id)?.name).filter((x): x is string => !!x);

/** 问题里的范围：市场、店铺、产品、类别、诉求等筛选拼成一个前缀，如「泰国 · Tiny 2」 */
export function scopeText(i: VocAskIntent, cat: AskCatalog): string {
  const f = i.filters;
  const parts = [
    f.markets.map(marketLabel).join("、"),
    namesOf(f.shopIds, cat.shops).join("、"),
    namesOf(f.productIds, cat.products).join("、"),
    namesOf(f.categoryIds, cat.categories).join("、"),
    namesOf(f.subcategoryIds, cat.subcategories).join("、"),
    f.stage ? STAGE[f.stage] : "",
    f.appeal && i.metric !== "intent" && i.metric !== "appeal" ? `想${ISSUE_APPEALS.find((a) => a.code === f.appeal)?.name}` : "",
    sceneText(i),
  ].filter(Boolean);
  return parts.join(" · ");
}

const sceneText = (i: VocAskIntent) => ((i.filters.scenes ?? []).length ? `${i.filters.scenes!.map((c) => VOC_SCENES[c]).join("、")}场景` : "");

function metricText(i: VocAskIntent): string {
  if (i.metric === "intent" && i.filters.appeal) return `想${ISSUE_APPEALS.find((a) => a.code === i.filters.appeal)?.name}的会话`;
  if (i.metric === "feature" && i.filters.attitude) return `功能被${ATTITUDE[i.filters.attitude]}`;
  return VOC_ASK_METRIC_LABEL[i.metric!];
}

/** 排行句的主语：「被抱怨最多的功能」「买家最想要的」「问题率最高的市场」 */
function rankSubject(i: VocAskIntent, group: string): string {
  const att = i.filters.attitude ? ATTITUDE[i.filters.attitude] : "提到";
  if (i.metric === "feature") return group === "product" ? `功能被${att}最多的产品` : `被${att}最多的功能`;
  if (i.metric === "need") return group === "product" ? "买家想要的功能最多的产品" : "买家最想要的";
  if (i.metric === "rival") return group === "product" ? "被拿来和竞品比最多的产品" : "买家最常拿来比的竞品";
  if (i.metric === "concern" && group === "concern") return "买家买之前最担心的";
  if (i.metric === "scene") return group === "scene" ? "买家说得最多的使用场景" : `说到使用场景最多的${groupNoun(group)}`;
  return `${metricText(i)}${RATIO.has(i.metric!) ? "最高" : "最多"}的${groupNoun(group)}`;
}

/** 回答的那句话 */
export function sentenceOf(i: VocAskIntent, r: AskResult, cat: AskCatalog): string {
  const scope = scopeText(i, cat);
  const head = `${periodText(r.range)}${scope ? `（${scope}）` : ""}`;
  const metric = metricText(i);
  const rows = r.rows;
  if (i.metric === "quotes") return r.quotes.length ? `${head}挑了 ${r.quotes.length} 句有代表性的买家原话。` : `${head}没有够长的买家原话。`;
  if (i.metric === "spike") {
    const w = r.range.spikeWeeks.at(-1);
    const when = w ? `${short(w.start)} 那周` : head;
    return rows.length ? `${when}有 ${rows.length} 个突增，最明显的是 ${rows[0].name}：${rows[0].display}。` : `${when}没有突增。`;
  }
  if (!rows.length || rows.every((x) => x.value === 0 && !x.other)) return `${head}没有符合条件的会话${r.compare ? `，${spanText(r.compare.range)}也没有` : ""}。`;
  // 分组后只剩一行、它的名字已在范围里（如筛了泰国又按市场分）：照不分组的句式说，不写「最多的市场是 泰国」
  const single = rows.length === 1 && i.group !== "week" && scope.split(" · ").some((p) => p.split("、").includes(rows[0].name));
  const group = single ? "none" : (i.group ?? "none");
  if (r.compare) {
    const a = spanText(r.range);
    const b = spanText(r.compare.range);
    const by = r.compare.perWeek ? "按每周算" : "";
    const where = scope ? `（${scope}）` : "";
    if (group === "none") return `${a}${where}${metric} ${rows[0].display}，${b} ${rows[0].extra?.other}：${by}${rows[0].extra?.change}。`;
    const [x, y] = rows;
    const pair = (z: AskRow) => `${z.extra?.other} → ${z.display}，${z.extra?.change}`;
    // 数量类先写合计（各组不重叠，加起来就是合计），再写最多的那组
    const t = r.compare.total;
    const unit = r.unit ? ` ${r.unit}` : "";
    const total = t ? `${metric}合计${r.compare.perWeek ? "每周" : ""} ${fmtNum(t.other)}${unit} → ${fmtNum(t.cur)}${unit}，${changeText(t.cur, t.other, true)}；其中` : "";
    return `${a} 对比 ${b}${where}，${total}${metric}${RATIO.has(i.metric!) ? "最高" : "最多"}的${groupNoun(group)}是 ${x.name}（${pair(x)}）${y ? `；其次是 ${y.name}（${pair(y)}）` : ""}。`;
  }
  if (group === "none") {
    const x = rows[0];
    if (i.metric === "amount" || i.metric === "afterSales") {
      const amount = x.extra?.amount ?? "—";
      const orders = `涉及 ${x.extra?.orders}，金额${amount.startsWith("约") ? "" : " "}${amount}（估算）`;
      const after = `售后单 ${x.extra?.afterSales}`;
      return `${head}${i.metric === "amount" ? `${orders}；${after}` : `${after}；${orders}`}。`;
    }
    return `${head}${metric}：${x.display}。`;
  }
  if (group === "week") {
    const first = rows[0];
    const last = rows[rows.length - 1];
    const top = [...rows].filter((x) => x.value !== null).sort((a, b) => b.value! - a.value!)[0];
    const peak = !top ? "" : top === last ? "，最近一周最高" : `，最高是 ${top.name}（${top.display}）`;
    return `${head}每周${metric}：从 ${first.name}的 ${first.display} 到最近一周的 ${last.display}${peak}。`;
  }
  if (r.ratio) {
    const [x, y] = rows;
    const how = (z: AskRow) => `${z.extra?.prev} → ${z.display}${z.extra?.change && z.extra.change !== "—" ? `，${z.extra.change}` : ""}`;
    return `${head}比前一段涨得最快的${groupNoun(group)}是 ${x.name}（${how(x)}）${y ? `；其次是 ${y.name}（${how(y)}）` : ""}。`;
  }
  const [a, b] = rows;
  const total = rows.reduce((n, x) => n + (x.count ?? 0), 0);
  // 顾虑的占比按全部售前会话算（同表里那列），不按各行加起来算
  const share =
    i.metric === "concern" && a.extra?.share ? `，占售前会话 ${a.extra.share}` : !RATIO.has(i.metric!) && a.count !== null && total > 0 && rows.length > 1 ? `，占 ${Math.round((a.count / total) * 1000) / 10}%` : "";
  return `${head}${rankSubject(i, group)}是 ${a.name}：${a.display}${share}${b ? `；其次是 ${b.name}（${b.display}）` : ""}。`;
}

function groupNoun(g: string): string {
  return VOC_ASK_GROUP_LABEL[g as keyof typeof VOC_ASK_GROUP_LABEL].replace(/^按/, "");
}

/** 图的类型：一个数 → 数字块；按周 → 折线；按类别、产品、市场等 → 横向排行条（最多 10 行）；SKU 与原话只给表 */
export function viewOf(i: VocAskIntent, r: AskResult): VocAskAnswer["view"] {
  if (!r.rows.length || i.metric === "quotes") return null;
  const g = i.group ?? "none";
  const point = (x: AskRow) => ({ x: x.name, y: x.value });
  if (r.compare) {
    const rows = r.rows.slice(0, BAR_ROWS);
    const name = (x: AskRow) => (g === "none" ? metricText(i) : x.name);
    return {
      type: "compare",
      unit: r.compare.perWeek && r.unit ? `${r.unit}/周` : r.unit,
      series: [
        { name: spanText(r.range), points: rows.map((x) => ({ x: name(x), y: x.value })) },
        { name: spanText(r.compare.range), points: rows.map((x) => ({ x: name(x), y: x.other ?? null })) },
      ],
    };
  }
  if (g === "none" || (r.rows.length === 1 && g !== "week")) return { type: "stat", unit: r.unit, series: [{ name: metricText(i), points: [point(r.rows[0])] }] };
  if (g === "week") return { type: "line", unit: r.unit, series: [{ name: metricText(i), points: r.rows.map(point) }] };
  if (g === "sku" || i.metric === "spike") return { type: "table", unit: r.unit };
  return { type: "bar", unit: r.unit, series: [{ name: metricText(i), points: r.rows.slice(0, BAR_ROWS).map(point) }] };
}

/** 表：名称、值、会话数，再加各指标自己的列 */
export function tableOf(i: VocAskIntent, r: AskResult): VocAskAnswer["table"] {
  if (!r.rows.length || i.metric === "quotes") return null;
  const g = i.group ?? "none";
  if (r.compare) {
    const unit = r.compare.perWeek ? null : r.unit || null;
    return {
      columns: [
        { key: "name", label: g === "none" ? "范围" : groupNoun(g), unit: null, metric: null, numeric: false },
        { key: "value", label: spanText(r.range), unit, metric: r.metrics[0] ?? null, numeric: true },
        { key: "other", label: spanText(r.compare.range), unit, metric: null, numeric: true },
        { key: "change", label: "变化", unit: null, metric: null, numeric: false },
      ],
      rows: r.rows.map((x) => ({ name: g === "none" ? metricText(i) : x.name, value: x.display, other: x.extra?.other ?? null, change: x.extra?.change ?? null, ...(x.href ? { href: x.href } : {}) })),
    };
  }
  const columns: NonNullable<VocAskAnswer["table"]>["columns"] = [
    { key: "name", label: g === "none" ? "范围" : groupNoun(g), unit: null, metric: null, numeric: false },
    { key: "value", label: metricText(i), unit: r.unit || null, metric: r.metrics[0] ?? null, numeric: true },
  ];
  const hasCount = r.rows.some((x) => x.count !== null) && !["segments", "intent", "appeal"].includes(i.metric!);
  if (hasCount) columns.push({ key: "count", label: "会话", unit: "段", metric: "segments", numeric: true });
  for (const c of r.extraColumns) columns.push({ key: c.key, label: c.label, unit: null, metric: c.key === "orders" || c.key === "amount" || c.key === "afterSales" || c.key === "match" ? c.key : null, numeric: false });
  const rows = r.rows.map((x) => ({ name: x.name, value: x.display, ...(hasCount ? { count: x.count } : {}), ...(x.extra ?? {}), ...(x.href ? { href: x.href } : {}) }));
  return { columns, rows };
}

/** 「我是这样理解的」：时间、范围、产品、类别、指标、分组，value 是可直接改回意图的值 */
export function chipsOf(i: VocAskIntent, r: AskResult, cat: AskCatalog): VocAskAnswer["chips"] {
  const f = i.filters;
  const p = i.period;
  const chips: VocAskAnswer["chips"] = [
    { field: "period", label: periodText(r.range), value: !p ? "" : "weeks" in p ? `weeks:${p.weeks}` : "month" in p ? `month:${p.month}` : `${p.from}~${p.to}` },
    { field: "scope", label: [f.markets.map(marketLabel).join("、"), namesOf(f.shopIds, cat.shops).join("、")].filter(Boolean).join(" · ") || "全部市场与店铺", value: [...f.markets, ...f.shopIds].join(",") },
    { field: "product", label: namesOf(f.productIds, cat.products).join("、") || "全部产品", value: f.productIds.join(",") },
    { field: "category", label: [...namesOf(f.categoryIds, cat.categories), ...namesOf(f.subcategoryIds, cat.subcategories)].join("、") || "全部类别", value: [...f.categoryIds, ...f.subcategoryIds].join(",") },
    { field: "metric", label: metricText(i), value: i.metric ?? "" },
    { field: "group", label: VOC_ASK_GROUP_LABEL[i.group ?? "none"], value: i.group ?? "none" },
  ];
  const other = [
    f.stage ? STAGE[f.stage] : "",
    f.attitude && i.metric !== "feature" ? ATTITUDE[f.attitude] : "",
    f.appeal && i.metric !== "intent" ? `诉求：${ISSUE_APPEALS.find((a) => a.code === f.appeal)?.name}` : "",
    sceneText(i),
    r.compare ? `和 ${spanText(r.compare.range)} 比` : "",
    r.ratio ? "按比前一段的倍数排" : "",
  ].filter(Boolean);
  if (other.length) chips.push({ field: "other", label: other.join(" · "), value: [f.stage, f.attitude, f.appeal, ...(f.scenes ?? [])].filter(Boolean).join(",") });
  return chips;
}

/** 「在分析里打开」：同样的时段与单选筛选 */
export function exploreLink(i: VocAskIntent, r: AskResult): string {
  const f = i.filters;
  const q = new URLSearchParams({ view: "explore", from: r.range.from, to: r.range.to });
  if (f.markets.length === 1) q.set("market", f.markets[0]);
  if (f.productIds.length === 1) q.set("productId", f.productIds[0]);
  if (f.categoryIds.length === 1) q.set("categoryId", f.categoryIds[0]);
  if (f.shopIds.length === 1) q.set("shopId", f.shopIds[0]);
  const lens = { feature: "feature", need: "feature", rival: "rival", presaleRate: "presale", scene: "presale", amount: "impact", afterSales: "impact" }[i.metric as string];
  q.set("lens", lens ?? (i.group === "product" ? "product" : "issue"));
  return `/voc?${q}`;
}
