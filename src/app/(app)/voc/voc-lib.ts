// 买家之声页面（PAGE-VOC、FLOW-VOC、REQ-OPS-002）的共用小件：URL 上的筛选与视图、请求地址、名称查找、时段与环比文案。
import { TZDate } from "@date-fns/tz";
import { addDays, addWeeks, format, parseISO, startOfWeek } from "date-fns";
import { usePathname, useSearchParams } from "next/navigation";
import { VOC_DEFAULT_WEEKS, VOC_NO_PRODUCT, VOC_WEEK_OPTIONS, type VocOverview, type VocQuery, type VocStage, type VocWeek } from "@/contracts/voc";

export const VOC_TABS = ["product", "market", "aftersale", "topics"] as const;
export type VocTab = (typeof VOC_TABS)[number];
export const TAB_LABEL: Record<VocTab, string> = { product: "产品", market: "市场", aftersale: "售后", topics: "专题与分享" };
export const STAGE_LABEL: Record<VocStage, string> = { presale: "售前", insale: "售中", aftersale: "售后", unknown: "阶段未判断" };
export const NO_PRODUCT_LABEL = "未识别产品";

/** 原文追溯的范围：在页面筛选之上再限定类别、产品、统计时段里的第几周（0 起） */
export type Evidence = { categoryId?: string; productId?: string; week?: number };

const UUID = /^[0-9a-f-]{36}$/i;
const uuidOr = (v: string | null) => (v && UUID.test(v) ? v : undefined);
const productOr = (v: string | null) => (v === VOC_NO_PRODUCT ? v : uuidOr(v));

/**
 * 筛选、页签、原文抽屉与选中的专题都写进 URL（INT-020）：切页签、打开抽屉、选专题进历史（push），改筛选、关抽屉回原地址（replace）。
 * 用原生 history 改地址：useSearchParams 当场跟着变，不向服务端要页面，点下去立刻切换。
 * 非法值回默认：时段 8 周、产品与市场不筛、页签「产品」
 */
export function useVocParams() {
  const params = useSearchParams();
  const pathname = usePathname();
  const rawWeeks = Number(params.get("weeks"));
  const market = params.get("market");
  const rawTab = params.get("tab");
  const tab: VocTab = (VOC_TABS as readonly string[]).includes(rawTab ?? "") ? (rawTab as VocTab) : "product";
  const query: VocQuery = {
    weeks: (VOC_WEEK_OPTIONS as readonly number[]).includes(rawWeeks) ? rawWeeks : VOC_DEFAULT_WEEKS,
    productId: productOr(params.get("product")),
    market: market && /^[A-Z]{2}$/.test(market) ? market : undefined,
  };
  const week = Number(params.get("evw"));
  const evidence: Evidence | null =
    params.get("ev") === "1"
      ? { categoryId: uuidOr(params.get("evc")), productId: productOr(params.get("evp")), week: Number.isInteger(week) && week >= 0 && week < query.weeks && params.get("evw") !== null ? week : undefined }
      : null;
  const go = (patch: Record<string, string | null>, mode: "push" | "replace") => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    const qs = next.toString();
    window.history[`${mode}State`](null, "", qs ? `${pathname}?${qs}` : pathname);
  };
  const closed = { ev: null, evc: null, evp: null, evw: null, seg: null };
  return {
    query,
    tab,
    evidence,
    segment: evidence ? (uuidOr(params.get("seg")) ?? null) : null,
    topic: uuidOr(params.get("topic")) ?? null,
    /** 改筛选：时段回默认时不写进 URL；顺带关掉原文抽屉，抽屉里的周序号只对原来的时段有效 */
    setFilter: (patch: { weeks?: number; product?: string | null; market?: string | null }) =>
      go(
        {
          ...closed,
          ...(patch.weeks !== undefined ? { weeks: patch.weeks === VOC_DEFAULT_WEEKS ? null : String(patch.weeks) } : {}),
          ...(patch.product !== undefined ? { product: patch.product } : {}),
          ...(patch.market !== undefined ? { market: patch.market } : {}),
        },
        "replace",
      ),
    resetFilter: () => go({ ...closed, weeks: null, product: null, market: null }, "replace"),
    setTab: (t: VocTab) => go({ tab: t === "product" ? null : t }, "push"),
    openEvidence: (e: Evidence) => go({ ev: "1", evc: e.categoryId ?? null, evp: e.productId ?? null, evw: e.week === undefined ? null : String(e.week), seg: null }, "push"),
    closeEvidence: () => go(closed, "replace"),
    openSegment: (id: string) => go({ seg: id }, "push"),
    closeSegment: () => go({ seg: null }, "replace"),
    setTopic: (id: string) => go({ topic: id }, "push"),
  };
}

export type VocParams = ReturnType<typeof useVocParams>;

/** 概览的查询串：时段总是带上，产品、市场有才带 */
export function overviewQs(q: VocQuery): string {
  const s = new URLSearchParams({ weeks: String(q.weeks) });
  if (q.productId) s.set("productId", q.productId);
  if (q.market) s.set("market", q.market);
  return s.toString();
}

/** 原文列表的查询串：抽屉限定的产品优先于页面筛选的产品 */
export function segmentsQs(q: VocQuery, e: Evidence): string {
  const s = new URLSearchParams(overviewQs({ ...q, productId: e.productId ?? q.productId }));
  if (e.categoryId) s.set("categoryId", e.categoryId);
  if (e.week !== undefined) s.set("week", String(e.week));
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

export const weekEnd = (w: VocWeek) => format(addDays(parseISO(w.start), 6), "yyyy-MM-dd");

/** 第一周周一到最后一周周日；同一年时结束日省掉年份 */
export function periodLabel(weeks: VocWeek[]): string {
  if (!weeks.length) return "";
  const start = weeks[0].start;
  const end = weekEnd(weeks[weeks.length - 1]);
  return `${start} 至 ${start.slice(0, 4) === end.slice(0, 4) ? end.slice(5) : end}`;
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
