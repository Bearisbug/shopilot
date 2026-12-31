import { allot, daily, solved } from "./dashboard-data";
import { SHOPS } from "./dashboard-global-data";

/* 「用量与套餐」的演示数据，今天是 12-07，和看板同一天。每天的次数加起来就是本期已用，各店、各模式也加得出同一个数 */

const sum = (list: readonly number[]) => list.reduce((a, b) => a + b, 0);
/** 本期从 11-21 到今天有 17 天 */
const DAYS = 17;
const WEEK = 7;
const perDrafts = [...allot(333, daily.slice(-DAYS, -WEEK)), ...allot(287, daily.slice(-WEEK))];
/** 每天按自动发送、辅助草稿、影子生成拆开 */
const split = perDrafts.map((n, i) => allot(n, [6, 3 + (i % 4), 0.6]));
const used = sum(perDrafts);
const quota = 8000;
const topup = 0;
const left = 14;
const perDay = Math.round(sum(perDrafts.slice(-WEEK)) / WEEK);

export const USAGE = { used, quota, topup, total: quota + topup, perDay, start: "11-21", end: "12-21", left, projected: used + perDay * left };

export const MODES = [
  { label: "自动发送", icon: "send", note: "AI 直接回复买家" },
  { label: "辅助草稿", icon: "edit", note: "员工采纳或改写后发送" },
  { label: "影子生成", icon: "visibility", note: "只生成不发送，也计出稿" },
] as const;
export const BY_MODE = MODES.map((m, k) => ({ ...m, count: sum(split.map((d) => d[k])) }));

export const RANGES = [
  { value: "week", label: "近 7 天" },
  { value: "period", label: "本期" },
] as const;
export function draftsBy(range: string) {
  const n = range === "week" ? WEEK : DAYS;
  return {
    labels: Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 11, 7 - n + 1 + i)).toISOString().slice(5, 10)),
    series: MODES.map((m, k) => ({ label: m.label, values: split.slice(-n).map((d) => d[k]) })),
  };
}

/** 超过 6 家时，后面的合成一段 */
const TOP = 5;
const shopsOf = (total: number, weights: number[]) => {
  const all = allot(total, weights)
    .map((count, i) => ({ label: SHOPS[i].name, count }))
    .sort((a, b) => b.count - a.count);
  return [...all.slice(0, TOP), { label: `其他 ${all.length - TOP} 家`, count: sum(all.slice(TOP).map((x) => x.count)) }];
};
export const PERIODS = [
  { value: "now", label: "本期", note: "11-21 至 12-21", shops: shopsOf(used, [2, 9, 12, 5, 1, 1, 4, 16, 2, 20, 8]) },
  { value: "last", label: "上期", note: "10-21 至 11-21", shops: shopsOf(1184, [3, 14, 10, 4, 1, 1, 5, 18, 2, 15, 6]) },
] as const;

export const SOLVED = { count: sum(solved.slice(-DAYS)), all: Math.round((sum(daily.slice(-DAYS)) * 1643) / sum(daily)) };

const PRICE = 149;
export const usd = (n: number) => `USD ${n.toFixed(2)}`;
export const PLAN = { name: "成长版", cycle: "月付", price: usd(PRICE), overage: usd(0), shops: `${SHOPS.length} / 15`, owner: "测试店主", alerts: ["80%", "100%"] };

export const BILL_RANGES = [
  { value: "3", label: "近 3 月" },
  { value: "12", label: "近 12 月" },
] as const;
const BILLED = [["11-21", "12-21"], ["10-21", "11-21"], ["09-21", "10-21"], ["08-21", "09-21"], ["07-21", "08-21"]];
export const BILLS = BILLED.map(([from, to], i) => ({ title: `${PLAN.name}月费`, span: `${from} 至 ${to}`, date: `2026-${from}`, amount: PLAN.price, failed: i === 0 }));
