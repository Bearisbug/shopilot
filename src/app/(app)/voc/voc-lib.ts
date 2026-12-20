// 买家之声页面（PAGE-VOC、FLOW-VOC、REQ-OPS-002）的共用小件：URL 上的筛选与视图、请求地址、名称查找、时段与环比文案。
import { TZDate } from "@date-fns/tz";
import { addWeeks, format, startOfWeek } from "date-fns";
import { usePathname, useSearchParams } from "next/navigation";
import { VOC_CONCERN_CODES, VOC_SCENE_CODES } from "@/contracts/voc-insights";
import {
  VOC_HANDOFF_UP_PP,
  VOC_NO_PRODUCT,
  VOC_TAB_DEFAULT_WEEKS,
  VOC_WEEK_OPTIONS,
  ofName,
  type VocCategoryRef,
  type VocOverview,
  type VocQuery,
  type VocSpike,
  type VocStage,
  type VocStructureRow,
  type VocWeek,
} from "@/contracts/voc";
import { dateText, readRange, todayIn, weekEnd as rangeWeekEnd, weekSpan, weeksName, type DateRangeYmd } from "./voc-range";

export const VOC_TABS = ["product", "market", "aftersale", "topics"] as const;
export type VocTab = (typeof VOC_TABS)[number];
export const TAB_LABEL: Record<VocTab, string> = { product: "产品", market: "市场", aftersale: "售后", topics: "专题与分享" };
export const STAGE_LABEL: Record<VocStage, string> = { presale: "售前", insale: "售中", aftersale: "售后", unknown: "阶段未判断" };
export const NO_PRODUCT_LABEL = "未识别产品";

/** 原文追溯的范围：在页面筛选之上再限定类别、产品、统计时段里的第几周（0 起）、使用场景、产品类目、售前顾虑 */
export type Evidence = { categoryId?: string; productId?: string; week?: number; scene?: string; productCategory?: string; concern?: string };

const UUID = /^[0-9a-f-]{36}$/i;
const SPIKE_KEY = /^[0-9a-f-]{36}:([0-9a-f-]{36}|\*)$/i;
const uuidOr = (v: string | null) => (v && UUID.test(v) ? v : undefined);
const productOr = (v: string | null) => (v === VOC_NO_PRODUCT ? v : uuidOr(v));
const knownCode = (options: readonly string[], v: string | null) => (v && options.includes(v) ? v : undefined);

const CLOSED = { ev: null, evc: null, evp: null, evw: null, evs: null, evpc: null, evcn: null, seg: null };

/** 没选时间时这个页签看几周：售后看最近整周，产品、市场、专题看近 4 周 */
export const defaultWeeks = (tab: VocTab): number => VOC_TAB_DEFAULT_WEEKS[tab];

/** 这个页签的默认时段名，如「最近整周」「近 4 周」 */
export const defaultRangeName = (tab: VocTab): string => weeksName(defaultWeeks(tab));

/** 地址里的突增键（类别:产品，全部产品写 *）；格式不对时为 null */
export const parseSpike = (v: string | null): string | null => (v && SPIKE_KEY.test(v) ? v : null);

/** 用原生 history 改地址：useSearchParams 当场跟着变，不向服务端要页面 */
function useUrl() {
  const params = useSearchParams();
  const pathname = usePathname();
  const build = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    return next;
  };
  const write = (next: URLSearchParams, mode: "push" | "replace") => {
    const qs = next.toString();
    window.history[`${mode}State`](null, "", qs ? `${pathname}?${qs}` : pathname);
  };
  return { params, build, write, go: (patch: Record<string, string | null>, mode: "push" | "replace") => write(build(patch), mode) };
}

/**
 * 选中的突增（URL 参数 spike）：产品、市场、售后三页共用，选中一条用 replace；
 * 出专题分析后 openReport 进「专题与分享」页签看那一份（push，后退回到突增）
 */
export function useSpikeSelection() {
  const { params, go } = useUrl();
  return {
    spike: parseSpike(params.get("spike")),
    setSpike: (key: string) => go({ spike: key }, "replace"),
    openReport: (id: string) => go({ ...CLOSED, tab: "topics", report: id }, "push"),
  };
}

/** 改筛选：weeks 和 range 二选一，选了哪个就清掉另一个；weeks 为 null 是清掉所选时间、回到默认（专题看整个跟踪期） */
export type FilterPatch = { weeks?: number | null; range?: DateRangeYmd; product?: string | null; market?: string | null };

/**
 * 筛选、页签、原文抽屉与选中的专题都写进 URL（INT-020）：切页签、打开抽屉、选专题进历史（push），改筛选、关抽屉回原地址（replace）。
 * 用原生 history 改地址：useSearchParams 当场跟着变，不向服务端要页面，点下去立刻切换。
 * 用地址作唯一状态来源，刷新、后退和直接打开分享的筛选地址都按对应历史记录还原。
 * 没写时间或周数不合法时按页签取默认（售后最近整周，其余近 4 周）；产品与市场不合法时不筛、页签不合法时为「产品」；起止日有问题时不回退，给 rangeError 说明原因。
 * 地址里明确写了 weeks（手选的近几周，或带 weeks 的旧链接）时 weeksPinned 为真：四个页签共用这段时间，专题也按它看；没写时专题看整个跟踪期
 */
export function useVocParams(tz: string) {
  const { params, build, write, go } = useUrl();
  const spikes = useSpikeSelection();
  const f = params;
  const rawWeeks = Number(f.get("weeks"));
  const market = f.get("market");
  const rawTab = params.get("tab");
  const tab: VocTab = (VOC_TABS as readonly string[]).includes(rawTab ?? "") ? (rawTab as VocTab) : "product";
  const dates = readRange(f.get("from"), f.get("to"), todayIn(tz));
  const weeksOk = f.has("weeks") && (VOC_WEEK_OPTIONS as readonly number[]).includes(rawWeeks);
  const query: VocQuery = {
    weeks: weeksOk ? rawWeeks : defaultWeeks(tab),
    productId: productOr(f.get("product")),
    market: market && /^[A-Z]{2}$/.test(market) ? market : undefined,
    ...(dates.range ?? {}),
  };
  const weekCount = dates.range ? weekSpan(dates.range) : query.weeks;
  const week = Number(params.get("evw"));
  const evidence: Evidence | null =
    params.get("ev") === "1"
      ? {
          categoryId: uuidOr(params.get("evc")),
          productId: productOr(params.get("evp")),
          week: Number.isInteger(week) && week >= 0 && week < weekCount && params.get("evw") !== null ? week : undefined,
          scene: knownCode(VOC_SCENE_CODES, params.get("evs")),
          productCategory: params.get("evpc")?.trim(),
          concern: knownCode(VOC_CONCERN_CODES, params.get("evcn")),
        }
      : null;
  /** 改筛选一律顺带关掉原文抽屉：抽屉里的周序号和限定条件只对原来的筛选有效 */
  const filter = (patch: Record<string, string | null>) => {
    const next = build({ ...CLOSED, ...patch });
    write(next, "replace");
  };
  return {
    query,
    tab,
    evidence,
    /** 地址里的起止日用不了的原因；为空表示没问题或没选起止日 */
    rangeError: dates.error,
    /** 手选了近几周（地址里有合法的 weeks，且没选起止日） */
    weeksPinned: weeksOk && !dates.range,
    segment: evidence ? (uuidOr(params.get("seg")) ?? null) : null,
    topic: uuidOr(params.get("topic")) ?? null,
    ...spikes,
    /** 改筛选：手选的近几周照写进 URL（含默认的 8 周），清掉所选时间时 weeks、from、to 都不留 */
    setFilter: (patch: FilterPatch) =>
      filter({
        ...(patch.weeks !== undefined ? { weeks: patch.weeks === null ? null : String(patch.weeks), from: null, to: null } : {}),
        ...(patch.range ? { weeks: null, from: patch.range.from, to: patch.range.to } : {}),
        ...(patch.product !== undefined ? { product: patch.product } : {}),
        ...(patch.market !== undefined ? { market: patch.market } : {}),
      }),
    resetFilter: () => filter({ weeks: null, from: null, to: null, product: null, market: null }),
    setTab: (t: VocTab) => go({ tab: t === "product" ? null : t }, "push"),
    openEvidence: (e: Evidence) =>
      go(
        {
          ...CLOSED,
          ev: "1",
          evc: e.categoryId ?? null,
          evp: e.productId ?? null,
          evw: e.week === undefined ? null : String(e.week),
          evs: e.scene ?? null,
          evpc: e.productCategory ?? null,
          evcn: e.concern ?? null,
        },
        "push",
      ),
    closeEvidence: () => go(CLOSED, "replace"),
    openSegment: (id: string) => go({ seg: id }, "push"),
    closeSegment: () => go({ seg: null }, "replace"),
    setTopic: (id: string) => go({ topic: id }, "push"),
  };
}

export type VocParams = ReturnType<typeof useVocParams>;

/** 概览的查询串：时段总是带上周数，选了起止日再带 from、to（接口以起止日为准）；产品、市场有才带；市场页签要洞察时带 insights=1 */
export function overviewQs(q: VocQuery, insights = false): string {
  const s = new URLSearchParams({ weeks: String(q.weeks) });
  if (q.from && q.to) {
    s.set("from", q.from);
    s.set("to", q.to);
  }
  if (q.productId) s.set("productId", q.productId);
  if (q.market) s.set("market", q.market);
  if (insights) s.set("insights", "1");
  return s.toString();
}

/** 两个概览查询串看的是不是同一段时间（周数、起止日都相同）；产品、市场、洞察不管 */
export function samePeriod(a: string, b: string): boolean {
  const x = new URLSearchParams(a);
  const y = new URLSearchParams(b);
  return ["weeks", "from", "to"].every((k) => x.get(k) === y.get(k));
}

/** 去掉洞察开关后的概览查询串：带洞察的那份数据包含不带的，筛选相同时可以直接给别的页签用 */
export function withoutInsights(qs: string): string {
  const s = new URLSearchParams(qs);
  s.delete("insights");
  return s.toString();
}

/** 原文列表的查询串：抽屉限定的产品优先于页面筛选的产品；场景、产品类目、售前顾虑原样转给接口 */
export function segmentsQs(q: VocQuery, e: Evidence): string {
  const s = new URLSearchParams(overviewQs({ ...q, productId: e.productId ?? q.productId }));
  if (e.categoryId) s.set("categoryId", e.categoryId);
  if (e.week !== undefined) s.set("week", String(e.week));
  if (e.scene) s.set("scene", e.scene);
  if (e.productCategory !== undefined) s.set("productCategory", e.productCategory);
  if (e.concern) s.set("concern", e.concern);
  return s.toString();
}

export type VocNames = { category: (id: string) => string; product: (id: string | null) => string; market: (code: string) => string };

/** 名称查找：类别、产品已被删除时给一句说明，不显示编号 */
export function namesOf(d: VocOverview): VocNames {
  const categories = new Map(d.filters.categories.map((c) => [c.id, c.name]));
  const products = new Map(d.filters.products.map((p) => [p.id, p.name]));
  const markets = new Map(d.filters.markets.map((m) => [m.code, m.label]));
  return {
    category: (id) => categories.get(id) ?? "已删除的类别",
    product: (id) => (id === null || id === VOC_NO_PRODUCT ? NO_PRODUCT_LABEL : (products.get(id) ?? "已删除的产品")),
    market: (code) => markets.get(code) ?? code,
  };
}

/** 这一周在统计范围里的最后一天：接口给了 end 用 end，否则周一加 6 天 */
export const weekEnd = (w: VocWeek) => rangeWeekEnd(w);

/** 第一周的首日到最后一周的末日（残周按实际日期）；同一年时结束日省掉年份，同一天只写一个日期 */
export function periodLabel(weeks: VocWeek[]): string {
  if (!weeks.length) return "";
  return dateText({ from: weeks[0].start, to: weekEnd(weeks[weeks.length - 1]) });
}

/** 环比：和紧挨着的前一个同长时段比；前一段数据不够时为 null */
export function change(total: number, prev: number | null): { text: string; up: boolean } | null {
  if (prev === null) return null;
  if (prev === 0) return { text: total === 0 ? "持平" : "前一段为 0", up: total > 0 };
  const r = Math.round(((total - prev) / prev) * 100);
  return { text: r === 0 ? "持平" : `${r > 0 ? "+" : "−"}${Math.abs(r)}%`, up: r > 0 };
}

/** 段数最多的几类问题，按段数从多到少 */
export function topCategories(byCategory: Record<string, number>, n = 3): Array<[string, number]> {
  return Object.entries(byCategory)
    .filter(([, c]) => c > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n);
}

/** 商户时区里本周周一往前 back 周的各个周一，新的在前（跟踪专题的起始周） */
export function recentMondays(tz: string, back: number, now = new Date()): string[] {
  const local = new TZDate(now.getTime(), tz);
  const monday = startOfWeek(new TZDate(local.getFullYear(), local.getMonth(), local.getDate(), 0, 0, 0, tz), { weekStartsOn: 1 });
  return Array.from({ length: back + 1 }, (_, i) => format(addWeeks(monday, -i), "yyyy-MM-dd"));
}

export { ofName };

/** 突增、格子的名称：「产品 的 类别」，全部产品那条写「全部产品 的 类别」 */
export const cellName = (names: VocNames, categoryId: string, productId: string | null) => ofName(productId === null ? "全部产品" : names.product(productId), names.category(categoryId));

/** ‰ 与倍数保留一位小数 */
export const fmtRate = (n: number) => n.toFixed(1);

/** 比例（0–1）写成百分数 */
export const pct = (n: number) => `${Math.round(n * 100)}%`;

/** 缺发货时间的占比：不到 1% 写「不到 1%」，避免有缺口却显示 0% */
export const approxShare = (approx: number, shipped: number) => (approx / shipped < 0.01 ? "不到 1%" : pct(approx / shipped));

/** 转人工比例比前几周高出 VOC_HANDOFF_UP_PP 个百分点以上：AI 答不上来 */
// 百分点先按 0.0001 取整再比，免得 0.35 − 0.25 这类浮点误差（9.999…）落在门槛下面
export const handoffUp = (h: VocSpike["handoff"]) => Boolean(h && h.base !== null && Math.round((h.now - h.base) * 1e6) / 1e4 >= VOC_HANDOFF_UP_PP);

/** 突增列表顺序：确认在前，同一状态按倍数从高到低（没有倍数的排后），再按段数 */
export function sortSpikes(list: VocSpike[]): VocSpike[] {
  return [...list].sort((a, b) => (a.state === b.state ? (b.ratio ?? -1) - (a.ratio ?? -1) || b.count - a.count : a.state === "confirm" ? -1 : 1));
}

/** 「其他」（内置类别）和名称含「投诉」「纠纷」的类别始终单独成行 */
export const fixedCategory = (c: VocCategoryRef | undefined) => Boolean(c && (c.builtin || /投诉|纠纷|投訴|糾紛/u.test(c.name)));

/** 问题结构「其余 N 类合计」：占比相加；任何一类没有前 4 周数据时前 4 周与变化为 null */
export type StructureRest = { categoryIds: string[]; count: number; share: number; baseShare: number | null; deltaPp: number | null };

/**
 * 问题结构显示哪些行：占比前 top 类（不含固定行）+ 变了的 + 固定行（内置「其他」、投诉与纠纷），其余合成一行。
 * 固定行排在最后，其余按本期占比从高到低
 */
export function structureRows(rows: VocStructureRow[], categories: VocCategoryRef[], top = 5): { rows: VocStructureRow[]; rest: StructureRest | null } {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const fixed = (r: VocStructureRow) => fixedCategory(byId.get(r.categoryId));
  const big = new Set(
    rows
      .filter((r) => !fixed(r))
      .sort((a, b) => b.share - a.share)
      .slice(0, top)
      .map((r) => r.categoryId),
  );
  const shown = rows.filter((r) => big.has(r.categoryId) || r.changed || fixed(r));
  const others = rows.filter((r) => !shown.includes(r));
  const order = (r: VocStructureRow) => (fixed(r) ? 1 : 0);
  const sum = (f: (r: VocStructureRow) => number) => others.reduce((s, r) => s + f(r), 0);
  const baseKnown = others.every((r) => r.baseShare !== null);
  const share = sum((r) => r.share);
  const baseShare = baseKnown ? sum((r) => r.baseShare ?? 0) : null;
  return {
    rows: [...shown].sort((a, b) => order(a) - order(b) || b.share - a.share),
    rest: others.length ? { categoryIds: others.map((r) => r.categoryId), count: sum((r) => r.count), share, baseShare, deltaPp: baseShare === null ? null : (share - baseShare) * 100 } : null,
  };
}
