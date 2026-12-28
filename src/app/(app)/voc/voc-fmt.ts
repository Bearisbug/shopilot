// 买家之声里数字的写法（voc2 方案 §6）：问题率 ‰ 与倍数留一位小数，金额写「约 ¥12,400」，算不了一律写「—」。
import { VOC_TEAM_LABEL, type VocTeam } from "@/contracts/voc";
import type { VocMetricKey } from "@/contracts/voc-metrics";
import type { VocItem, VocMeasure, VocMoney } from "@/contracts/voc-v2";
import { num } from "../dashboard/dashboard-lib";

export const DASH = "—";
export const rateText = (v: number) => `${v.toFixed(1)}‰`;
export const ratioText = (r: number) => `${r.toFixed(1)} 倍`;
/** 比例（0–1）写成百分数 */
export const pctText = (x: number) => `${Math.round(x * 100)}%`;
/** 百分点变化：+4 点、−3 点 */
export const ppText = (pp: number) => `${pp > 0 ? "+" : pp < 0 ? "−" : ""}${Math.abs(Math.round(pp))} 点`;

/** 按口径写一个值：问题率写 ‰，按段数判的写「N 段」 */
export const basisText = (v: number | null, basis: VocMeasure["basis"]) => (v === null ? DASH : basis === "rate" ? rateText(v) : basis === "pct" ? `${v}%` : `${num(Math.round(v * 10) / 10)} 段`);
export const valueText = (m: VocMeasure) => basisText(m.value, m.basis);
export const baseText = (m: VocMeasure) => basisText(m.base, m.basis);

/** 这件事的主数字是哪个指标：需求、功能、顾虑、场景、一次解决各有各的口径，其余是问题率，发货不够时是段数 */
export const itemMetric = (item: Pick<VocItem, "kind" | "latest">): VocMetricKey =>
  item.kind === "need" ? "need" : item.kind === "feature" ? "feature" : item.kind === "concern" || item.kind === "scene" ? "presaleRate" : item.kind === "solve" ? "once" : item.latest.basis === "rate" ? "rate" : "segments";

/** 比平时多或少百分之几；没有平时为 null */
export function deltaText(m: Pick<VocMeasure, "ratio">): string | null {
  if (m.ratio === null) return null;
  const pct = Math.round((m.ratio - 1) * 100);
  return pct === 0 ? "和平时持平" : `比平时 ${pct > 0 ? "+" : "−"}${Math.abs(pct)}%`;
}

/** 折成人民币的估算；参考汇率表里没有的币种没折进去，单列原币 */
export function moneyText(m: VocMoney): string {
  const rest = m.unconverted.map((c) => `${c} ${num(Math.round(m.byCurrency[c] ?? 0))}`);
  if (m.cny === 0 && rest.length === 0) return "¥0";
  return [m.cny > 0 || rest.length === 0 ? `约 ¥${num(m.cny)}` : null, ...rest].filter(Boolean).join(" + ");
}
/** 各币种原值，悬停时给 */
export const currencyText = (m: VocMoney) =>
  Object.entries(m.byCurrency)
    .map(([c, v]) => `${c} ${num(Math.round(v))}`)
    .join("、");

/** 「交给 产品（张工）」 */
export const teamText = (team: VocTeam, contact?: string | null) => `${VOC_TEAM_LABEL[team]}${contact ? `（${contact}）` : ""}`;

/** 带入数字的算式：口径弹层第二行 */
export function formulaText(m: VocMeasure, weeks: number): string {
  if (m.basis === "pct") return m.value === null || m.n === null ? "样本不够，算不了" : `${num(m.n)} 段里占 ${m.value}%`;
  if (m.basis === "count" || m.n === null || m.value === null) return `去重后 ${num(m.count)} 段${m.note === "发货不够" ? "；发货不够，没有算问题率" : ""}`;
  const perWeek = Math.round(m.n / Math.max(1, weeks));
  return `${num(m.count)} 段${weeks > 1 ? ` ÷ ${weeks} 周` : ""} ÷ 平均每周发货 ${num(perWeek)} 单 × 1,000 = ${rateText(m.value)}`;
}

/** 样本一行：分子、分母各是多少，问题率另给 95% 区间 */
export function sampleText(m: VocMeasure): string {
  if (m.basis === "pct") return `${num(m.n ?? 0)} 段`;
  const parts = [`去重会话 ${num(m.count)} 段`];
  if (m.n !== null) parts.push(`本期折合发货 ${num(m.n)} 单`);
  if (m.interval && m.value !== null) parts.push(`${rateText(m.value)}（95% 区间 ${m.interval.low.toFixed(1)} 至 ${m.interval.high.toFixed(1)}）`);
  return parts.join("；");
}

export const RELIABILITY_TEXT = { ok: "够", low: "样本少", none: "算不了" } as const;

/** 触屏上把表格里的小按钮的可点范围撑到 44px，不改看上去的大小 */
export const TOUCH = "relative pointer-coarse:before:absolute pointer-coarse:before:top-1/2 pointer-coarse:before:left-1/2 pointer-coarse:before:h-11 pointer-coarse:before:w-full pointer-coarse:before:min-w-8 pointer-coarse:before:-translate-1/2";

const FOUR_WEEKS = new Set<VocItem["kind"]>(["need", "feature", "concern", "scene", "rival", "stage", "solve", "pain"]);
/** 事项上的数：机会、购买环节、一次解决按近 4 周算，写明时段，别当成那一周的数 */
export const itemValue = (item: VocItem, m: VocMeasure) => `${FOUR_WEEKS.has(item.kind) ? "近 4 周 " : ""}${valueText(m)}`;
