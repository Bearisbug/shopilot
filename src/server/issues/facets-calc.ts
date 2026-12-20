// 买家之声里靠 AI 抽取的几块的纯计算（FLOW-VOC、REQ-OPS-002）：二级拆分、客户诉求、功能口碑、买家要的功能、竞品。不碰数据库，单测直接调。
import { ISSUE_APPEALS, type IssueFacets, type IssueSubcategory } from "@/contracts/issues";
import {
  VOC_FEATURE_SMALL,
  VOC_NEED_SMALL,
  complainRising,
  needRising,
  type VocAppealRow,
  type VocCompetitorRow,
  type VocFacetQuote,
  type VocNeedRow,
  type VocProductFeatures,
  type VocSubBreakdown,
} from "@/contracts/voc-facets";
import { facetKey } from "./catalog";

/** 一段与它的抽取结果：categoryId、subcategoryId、productId 已合并纠错；facets 为空是旧版提取 */
export type FacetSeg = {
  id: string;
  day: string;
  productId: string | null;
  categoryId: string;
  subcategoryId: string | null;
  platform: "shopee" | "tiktok";
  market: string;
  appeal: string | null;
  facets: IssueFacets | null;
};

export type Catalog = {
  features: Array<{ id: string; category: string; name: string }>;
  subcategories: IssueSubcategory[];
  needs: Map<string, string>;
  competitors: Map<string, string>;
  /** 产品 → 类目（产品清单里没填类目为 null） */
  productCategory: Map<string, string | null>;
};

const quoteOf = (s: FacetSeg, q: { quote: string | null; quoteZh: string | null }): VocFacetQuote | null =>
  q.quote ? { text: q.quote, zh: q.quoteZh, platform: s.platform, market: s.market, day: s.day } : null;

/**
 * 功能口碑：按产品、功能数问 / 夸 / 抱怨（一段几个功能各记一次），抱怨另数前一段。功能先按清单 id 认（改过名的显示新名），
 * id 不在了按名字认，再认不出算清单外按原名字。没认出产品的段不进功能口碑
 */
export function featureRows(cur: FacetSeg[], prev: FacetSeg[], cat: Catalog, weeks: number): { products: VocProductFeatures[]; mentions: number } {
  const byId = new Map(cat.features.map((f) => [f.id, f]));
  type Acc = { featureId: string | null; name: string; listed: boolean; ask: number; praise: number; complain: number; complainPrev: number };
  const table = new Map<string, Map<string, Acc>>();
  let mentions = 0;
  const add = (s: FacetSeg, isPrev: boolean) => {
    if (!s.productId || !s.facets) return;
    const category = cat.productCategory.get(s.productId) ?? null;
    for (const f of s.facets.features) {
      const ref = (f.id ? byId.get(f.id) : undefined) ?? cat.features.find((x) => facetKey(x.name) === facetKey(f.name) && (category === null || x.category === category));
      const key = ref ? ref.id : `name:${facetKey(f.name)}`;
      const rows = table.get(s.productId) ?? new Map<string, Acc>();
      const row = rows.get(key) ?? { featureId: ref?.id ?? null, name: ref?.name ?? f.name, listed: Boolean(ref), ask: 0, praise: 0, complain: 0, complainPrev: 0 };
      if (isPrev) {
        if (f.attitude === "complain") row.complainPrev += 1;
      } else {
        row[f.attitude] += 1;
        mentions += 1;
      }
      rows.set(key, row);
      table.set(s.productId, rows);
    }
  };
  for (const s of cur) add(s, false);
  for (const s of prev) add(s, true);
  const products = [...table].map(([productId, rows]): VocProductFeatures => ({
    productId,
    category: cat.productCategory.get(productId) ?? null,
    rows: [...rows.values()]
      .map((r) => {
        const total = r.ask + r.praise + r.complain;
        return { ...r, total, small: total < VOC_FEATURE_SMALL, complainRising: complainRising(r.complain, r.complainPrev, weeks) };
      })
      .filter((r) => r.total > 0 || r.complainPrev > 0)
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)),
  }));
  products.sort((a, b) => b.rows.reduce((n, r) => n + r.total, 0) - a.rows.reduce((n, r) => n + r.total, 0));
  return { products, mentions };
}

/** 买家要的功能：按归并后的需求数段，本期有一段有依据说做不到就标做不到；原话取本期最近一段带原话的 */
export function needRows(cur: FacetSeg[], prev: FacetSeg[], cat: Catalog, weeks: number): VocNeedRow[] {
  type Acc = { now: number; prev: number; cannot: boolean; products: Set<string>; quote: VocFacetQuote | null; quoteDay: string };
  const acc = new Map<string, Acc>();
  const get = (id: string) => acc.get(id) ?? { now: 0, prev: 0, cannot: false, products: new Set<string>(), quote: null, quoteDay: "" };
  for (const s of cur) {
    for (const n of s.facets?.needs ?? []) {
      if (!cat.needs.has(n.id)) continue;
      const a = get(n.id);
      a.now += 1;
      a.cannot ||= n.verdict === "cannot";
      if (s.productId) a.products.add(s.productId);
      const q = quoteOf(s, n);
      if (q && s.day >= a.quoteDay) {
        a.quote = q;
        a.quoteDay = s.day;
      }
      acc.set(n.id, a);
    }
  }
  for (const s of prev) {
    for (const n of s.facets?.needs ?? []) {
      if (!cat.needs.has(n.id)) continue;
      const a = get(n.id);
      a.prev += 1;
      acc.set(n.id, a);
    }
  }
  return [...acc]
    .filter(([, a]) => a.now > 0)
    .map(([needId, a]) => ({
      needId,
      name: cat.needs.get(needId)!,
      verdict: a.cannot ? ("cannot" as const) : ("unknown" as const),
      productIds: [...a.products],
      now: a.now,
      prev: a.prev,
      rising: needRising(a.now, a.prev, weeks),
      small: a.now < VOC_NEED_SMALL,
      quote: a.quote,
    }))
    .sort((a, b) => (a.verdict === b.verdict ? b.now - a.now || a.name.localeCompare(b.name) : a.verdict === "cannot" ? -1 : 1));
}

/** 竞品：本期、前一段提到它的段数，比的方面按次数取前 3，倾向按本期段数算占比 */
export function competitorRows(cur: FacetSeg[], prev: FacetSeg[], cat: Catalog): VocCompetitorRow[] {
  type Acc = { now: number; prev: number; aspects: Map<string, number>; lean: { us: number; them: number; none: number }; cats: Map<string, number>; quote: VocFacetQuote | null; quoteDay: string };
  const acc = new Map<string, Acc>();
  const get = (id: string) => acc.get(id) ?? { now: 0, prev: 0, aspects: new Map(), lean: { us: 0, them: 0, none: 0 }, cats: new Map(), quote: null, quoteDay: "" };
  for (const s of cur) {
    for (const c of s.facets?.competitors ?? []) {
      if (!cat.competitors.has(c.id)) continue;
      const a = get(c.id);
      a.now += 1;
      a.lean[c.lean] += 1;
      for (const x of c.aspects) a.aspects.set(x, (a.aspects.get(x) ?? 0) + 1);
      const pc = s.productId ? cat.productCategory.get(s.productId) : null;
      if (pc) a.cats.set(pc, (a.cats.get(pc) ?? 0) + 1);
      const q = quoteOf(s, c);
      if (q && s.day >= a.quoteDay) {
        a.quote = q;
        a.quoteDay = s.day;
      }
      acc.set(c.id, a);
    }
  }
  for (const s of prev) {
    for (const c of s.facets?.competitors ?? []) {
      if (!cat.competitors.has(c.id)) continue;
      const a = get(c.id);
      a.prev += 1;
      acc.set(c.id, a);
    }
  }
  const top = (m: Map<string, number>, n: number) => [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([k]) => k);
  return [...acc]
    .filter(([, a]) => a.now > 0)
    .map(([competitorId, a]) => ({
      competitorId,
      name: cat.competitors.get(competitorId)!,
      category: top(a.cats, 1)[0] ?? null,
      now: a.now,
      prev: a.prev,
      aspects: top(a.aspects, 3),
      us: a.lean.us / a.now,
      them: a.lean.them / a.now,
      none: a.lean.none / a.now,
      quote: a.quote,
    }))
    .sort((a, b) => b.now - a.now || a.name.localeCompare(b.name));
}

/** 客户诉求：本期段数、平均每周，对前几周平均每周（旧版提取的段没有诉求，不计） */
export function appealRows(cur: FacetSeg[], base: FacetSeg[], weeks: number, baseWeeks: number): VocAppealRow[] {
  const tally = (xs: FacetSeg[]) => {
    const m = new Map<string, number>();
    for (const s of xs) if (s.appeal) m.set(s.appeal, (m.get(s.appeal) ?? 0) + 1);
    return m;
  };
  const now = tally(cur);
  const b = tally(base);
  return ISSUE_APPEALS.map((a) => ({ code: a.code, name: a.name, now: now.get(a.code) ?? 0, avg: (now.get(a.code) ?? 0) / weeks, base: (b.get(a.code) ?? 0) / baseWeeks }));
}

/**
 * 一个一级类别的二级拆分：设了的二级逐项列（本期和前几周都是 0 的不列），归不进的合成「未细分」一行；
 * productId 给了只算这个产品。买家之声的突增详情、专题「集中在哪」也用它（取前 3 行）
 */
export function subBreakdown(categoryId: string, cur: FacetSeg[], base: FacetSeg[], subs: IssueSubcategory[], weeks: number, baseWeeks: number, productId?: string | null): VocSubBreakdown {
  const mine = subs.filter((s) => s.categoryId === categoryId);
  const known = new Set(mine.map((s) => s.id));
  const pick = (xs: FacetSeg[]) => xs.filter((s) => s.categoryId === categoryId && (productId === undefined || s.productId === productId));
  const tally = (xs: FacetSeg[]) => {
    const m = new Map<string | null, number>();
    for (const s of pick(xs)) {
      const k = s.subcategoryId && known.has(s.subcategoryId) ? s.subcategoryId : null;
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  };
  const now = tally(cur);
  const b = tally(base);
  const rows = [...mine.map((s) => ({ subcategoryId: s.id as string | null, name: s.name })), { subcategoryId: null, name: "未细分" }]
    .map((r) => ({ ...r, now: now.get(r.subcategoryId) ?? 0, avg: (now.get(r.subcategoryId) ?? 0) / weeks, base: (b.get(r.subcategoryId) ?? 0) / baseWeeks }))
    .filter((r) => r.now > 0 || r.base > 0)
    .sort((a, b2) => (a.subcategoryId === null ? 1 : b2.subcategoryId === null ? -1 : b2.now - a.now || b2.base - a.base));
  return { categoryId, now: pick(cur).length, rows };
}
