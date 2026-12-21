// 线 A（voc2-core）的口径、事项、影响、新冒出来的还没合入，周简报和提问先用这里按契约类型顶替：
// measureOf → measure.ts，topItemsFromSpikes → items.ts 的 topItems(scope, week, team)，impactOf / impactByGroup → impact.ts，emergingOf → emerging.ts。
// 合并时把调用处换成线 A 的真函数，再删掉本文件。顶替的口径：事项直接由这周的突增生成（不进库、状态都是待认领），
// 金额按整单成交额、不折人民币（参考汇率表在线 A），售后单按涉及订单在 after_sale 里有没有记录数。
import { and, eq, inArray } from "drizzle-orm";
import { VOC_SPIKE, ofName, type VocSpike, type VocTeam } from "@/contracts/voc";
import { VOC_EMERGING_MIN, VOC_TOP_ITEMS, type VocImpactLite, type VocItem, type VocMeasure, type VocMoney } from "@/contracts/voc-v2";
import { db, schema } from "@/server/db/client";
import type { FacetSeg } from "@/server/issues/facets-calc";
import { dayCount, rateOf, shippedPerWeek, type DayCounts } from "./rates";
import type { Labeled, VocScope } from "./service";

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Wilson 95% 区间 */
function wilson(k: number, n: number): { low: number; high: number } {
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const r = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return { low: (c - r) / d, high: (c + r) / d };
}

/**
 * 一个带口径的数。shipped 为 null 时按段数（问题会话本身）；给了发货就按问题率，发货不够退回段数并注明。
 * baseCount 是 [baseFrom, baseTo] 的合计段数，平时按每周平均折到本期长度
 */
export function measureOf(count: number, from: string, to: string, shipped: DayCounts | undefined | null, baseCount: number | null, baseFrom: string | null, baseTo: string | null): VocMeasure {
  const weeks = dayCount(from, to) / 7;
  const hasBase = baseCount !== null && baseFrom !== null && baseTo !== null;
  const low = count < VOC_SPIKE.minCount ? `不到 ${VOC_SPIKE.minCount} 段` : null;
  if (shipped !== null) {
    const rate = rateOf(count, from, to, shipped);
    if (rate !== null) {
      const base = hasBase ? rateOf(baseCount, baseFrom, baseTo, shipped) : null;
      const n = Math.round((shippedPerWeek(shipped, from, to) ?? 0) * weeks);
      const iv = n > 0 ? wilson(count, n) : null;
      return {
        basis: "rate",
        value: rate,
        base,
        ratio: base ? round1(rate / base) : null,
        count,
        n,
        interval: iv ? { low: round1(iv.low * 1000), high: round1(iv.high * 1000) } : null,
        reliability: low ? "low" : base === null ? "none" : "ok",
        note: low ?? (base === null ? "还没有可比的 4 周" : null),
      };
    }
  }
  const base = hasBase ? round1((baseCount / (dayCount(baseFrom, baseTo) / 7)) * weeks) : null;
  const usable = base !== null && base > 0;
  return {
    basis: "count",
    value: count,
    base: usable ? base : null,
    ratio: usable ? round1(count / base) : null,
    count,
    n: null,
    interval: null,
    reliability: low ? "low" : usable ? "ok" : "none",
    note: low ?? (!usable ? "还没有可比的 4 周" : shipped === null ? null : "发货不够"),
  };
}

const money = (byCurrency: Record<string, number>): VocMoney => ({ cny: 0, byCurrency, unconverted: Object.keys(byCurrency).sort() });
const add = (m: Record<string, number>, c: string, v: number) => (m[c] = Math.round(((m[c] ?? 0) + v) * 100) / 100);

export type ImpactRow = VocImpactLite & { skus: Array<{ sellerSku: string | null; orders: number; amount: VocMoney }> };

/** 每组（已去重的段）涉及的订单、金额、售后单；订单按 orderKey（店铺:平台订单号）去重 */
export async function impactByGroup(scope: VocScope, groups: Map<string, Labeled[]>): Promise<Map<string, ImpactRow>> {
  const keys = [...new Set([...groups.values()].flat().flatMap((s) => (s.orderKey ? [s.orderKey] : [])))];
  const orders = new Map<string, { total: number; currency: string; items: Array<{ sellerSku?: string | null; qty: number; unitPrice: string }> }>();
  const after = new Map<string, { amount: number | null; currency: string | null }>();
  const ext = [...new Set(keys.map((k) => k.slice(k.indexOf(":") + 1)))];
  for (let i = 0; i < ext.length; i += 1000) {
    const part = ext.slice(i, i + 1000);
    const [os, as] = await Promise.all([
      db()
        .select({ shopId: schema.order.shopId, ext: schema.order.externalOrderId, total: schema.order.totalAmount, currency: schema.order.currency, items: schema.order.items })
        .from(schema.order)
        .where(and(eq(schema.order.merchantId, scope.merchantId), inArray(schema.order.externalOrderId, part))),
      db()
        .select({ shopId: schema.afterSale.shopId, ext: schema.afterSale.externalOrderId, amount: schema.afterSale.amount, currency: schema.afterSale.currency })
        .from(schema.afterSale)
        .where(and(eq(schema.afterSale.merchantId, scope.merchantId), inArray(schema.afterSale.externalOrderId, part))),
    ]);
    for (const o of os) orders.set(`${o.shopId}:${o.ext}`, { total: Number(o.total), currency: o.currency, items: o.items });
    for (const a of as) after.set(`${a.shopId}:${a.ext}`, { amount: a.amount === null ? null : Number(a.amount), currency: a.currency });
  }
  const out = new Map<string, ImpactRow>();
  for (const [key, segs] of groups) {
    const mine = [...new Set(segs.flatMap((s) => (s.orderKey && orders.has(s.orderKey) ? [s.orderKey] : [])))];
    const amount: Record<string, number> = {};
    const afterAmount: Record<string, number> = {};
    const skus = new Map<string | null, { orders: number; amount: Record<string, number> }>();
    let afterSales = 0;
    for (const k of mine) {
      const o = orders.get(k)!;
      add(amount, o.currency, o.total);
      const a = after.get(k);
      if (a) {
        afterSales += 1;
        add(afterAmount, a.currency ?? o.currency, a.amount ?? o.total);
      }
      for (const sku of new Set(o.items.map((it) => it.sellerSku?.trim() || null))) {
        const acc = skus.get(sku) ?? { orders: 0, amount: {} };
        acc.orders += 1;
        for (const it of o.items.filter((x) => (x.sellerSku?.trim() || null) === sku)) add(acc.amount, o.currency, it.qty * Number(it.unitPrice));
        skus.set(sku, acc);
      }
    }
    const withOrder = segs.filter((s) => s.orderKey).length;
    const matchRate = segs.length ? withOrder / segs.length : 0;
    out.set(key, {
      orders: mine.length,
      amount: money(amount),
      afterSales,
      afterSalesAmount: money(afterAmount),
      matchRate,
      reliability: mine.length === 0 ? "none" : matchRate < 0.6 || mine.length < 5 ? "low" : "ok",
      skus: [...skus].map(([sellerSku, v]) => ({ sellerSku, orders: v.orders, amount: money(v.amount) })).sort((a, b) => b.orders - a.orders),
    });
  }
  return out;
}

const STATE_RANK: Record<NonNullable<VocItem["state"]>, number> = { confirm: 0, observe: 1, high: 2, chance: 3 };

/**
 * 由这周的突增生成首屏的几件事（§6.4）：确认突增在前、观察中在后，同档按涉及金额、再按段数；按团队筛。
 * 顶替线 A 的 topItems：不进库，id 用突增键，链接指向分析视图里这一格的详情
 */
export function topItemsFromSpikes(
  list: VocSpike[],
  input: { week: string; end: string; team: VocTeam | null; names: { products: Map<string, string>; categories: Map<string, string> }; measures: Map<string, VocMeasure>; impact: Map<string, VocImpactLite> },
): VocItem[] {
  const now = new Date().toISOString();
  const items = list
    .filter((s) => !input.team || s.team === input.team)
    .map((s): VocItem => {
      const d = s.productId === null ? `cat:${s.categoryId}` : `cell:${s.categoryId}:${s.productId}`;
      const m = input.measures.get(s.key)!;
      return {
        id: s.key,
        key: s.key,
        kind: "spike",
        title: s.productId === null ? (input.names.categories.get(s.categoryId) ?? "已删除的类别") : ofName(input.names.products.get(s.productId) ?? "产品", input.names.categories.get(s.categoryId) ?? "已删除的类别"),
        categoryId: s.categoryId,
        productId: s.productId,
        team: s.team,
        contact: null,
        assignee: null,
        status: "new",
        state: s.state,
        firstWeek: input.week,
        lastWeek: input.week,
        hitWeeks: s.state === "confirm" ? VOC_SPIKE.confirm : 1,
        found: m,
        latest: m,
        impact: input.impact.get(s.key) ?? null,
        trend: s.trend,
        quote: null,
        reportId: s.reportId ?? null,
        relapsed: false,
        previousId: null,
        resolution: null,
        resolvedAt: null,
        review: null,
        dismiss: null,
        createdAt: now,
        updatedAt: now,
        can: { claim: false, edit: false },
        href: `/voc?view=explore&lens=issue&from=${input.week}&to=${input.end}&d=${encodeURIComponent(d)}`,
      };
    })
    .filter((x) => x.latest.reliability !== "low");
  // 同一类问题整类和某一款都突增时只留一件：只有一款在升就是这一款的事，留这一款；几款一起升留整类
  const cells = (categoryId: string) => items.filter((x) => x.categoryId === categoryId && x.productId !== null);
  const kept = items.filter((x) => {
    const n = cells(x.categoryId!).length;
    const hasColumn = items.some((y) => y.categoryId === x.categoryId && y.productId === null);
    return x.productId === null ? n !== 1 : !(hasColumn && n > 1);
  });
  const amount = (x: VocItem) => x.impact?.amount.cny ?? 0;
  return kept
    .sort((a, b) => STATE_RANK[a.state!] - STATE_RANK[b.state!] || amount(b) - amount(a) || b.latest.count - a.latest.count)
    .slice(0, VOC_TOP_ITEMS);
}

/** 新冒出来的：前 4 周为 0、本周不少于 VOC_EMERGING_MIN 段的二级与买家需求 */
export function emergingOf(cur: FacetSeg[], base: FacetSeg[], names: { subs: Map<string, string>; needs: Map<string, string> }): Array<{ kind: "sub" | "need"; id: string; name: string; count: number }> {
  const tally = (segs: FacetSeg[]) => {
    const subs = new Map<string, number>();
    const needs = new Map<string, number>();
    for (const s of segs) {
      if (s.subcategoryId) subs.set(s.subcategoryId, (subs.get(s.subcategoryId) ?? 0) + 1);
      for (const id of new Set((s.facets?.needs ?? []).map((n) => n.id))) needs.set(id, (needs.get(id) ?? 0) + 1);
    }
    return { subs, needs };
  };
  const now = tally(cur);
  const before = tally(base);
  const pick = (kind: "sub" | "need", m: Map<string, number>, prev: Map<string, number>, nm: Map<string, string>) =>
    [...m].filter(([id, n]) => n >= VOC_EMERGING_MIN && !prev.get(id) && nm.has(id)).map(([id, count]) => ({ kind, id, name: nm.get(id)!, count }));
  return [...pick("sub", now.subs, before.subs, names.subs), ...pick("need", now.needs, before.needs, names.needs)].sort((a, b) => b.count - a.count);
}
