// 按一份整理好的清单建商户的产品库（系列、规格、编码、短编码套装），给 scripts/product-catalog.ts 用。
// 只新增和修改，不删行；人工关联（product_sku_binding）和人确认过的套装不动；改动前的值全部留在 restore 里，可以原样还原。
// 同一份清单再跑一次没有改动。
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { PRODUCT_ORDER_DAYS, type ProductAttr, type ProductKind } from "@/contracts/products";
import { audit, systemActor } from "@/server/core/audit";
import { db, schema, type Executor } from "@/server/db/client";
import { lockProductMerchant, recomputeListings } from "./dictionary";
import { buildResolver, normCode, type Resolver } from "./resolve";

export type CatalogProduct = {
  series: string | null;
  name: string;
  kind: ProductKind;
  /** 单卖是主产品，和别的主产品装在一起时算配件 */
  accessoryInBundle: boolean;
  /** codes 列在产品库里；hidden 是旧编码，只用来认历史订单 */
  variants: Array<{ attrs: ProductAttr[]; codes: string[]; hidden?: string[] }>;
};
export type CatalogBundle = { sku: string; name: string; state: "auto" | "pending"; note: string | null; items: Array<{ code: string; qty: number; role: ProductKind }> };
/** existingOnly：清单里已经有这一行时才归进来，没有就不新建的旧编码 */
export type Catalog = { products: CatalogProduct[]; bundles: CatalogBundle[]; existingOnly: string[] };

const p = schema.product;
const b = schema.productBundle;
type ProductRow = typeof p.$inferSelect;
type BundleRow = typeof b.$inferSelect;
const PRODUCT_FIELDS = ["name", "series", "parentId", "attrs", "kind", "accessoryInBundle", "codeHidden", "sort"] as const;
const BUNDLE_FIELDS = ["name", "state", "items", "note"] as const;
type ProductSet = Pick<ProductRow, (typeof PRODUCT_FIELDS)[number]>;
type BundleSet = Pick<BundleRow, (typeof BUNDLE_FIELDS)[number]>;
type Change<T> = { id: string; key: string; before: Partial<T>; after: Partial<T> };

export type CatalogPlan = {
  merchantId: string;
  addProducts: Array<ProductSet & { id: string; code: string }>;
  changeProducts: Change<ProductSet>[];
  addBundles: Array<BundleSet & { id: string; sku: string }>;
  changeBundles: Change<BundleSet>[];
  /** 不动的：人确认过的套装、清单里没提到的产品、归成规格行后档案不再单独显示的 */
  notes: string[];
  /** 行编号 → 物料编码，打印时用 */
  codes: Map<string, string>;
  /** 平台商品：现在对得上几个、之后几个，一共几个 */
  listings: { before: number; after: number; total: number };
  /** 近 90 天有效订单按产品：现在、之后各多少单 */
  orders: Array<{ code: string; name: string; before: number; after: number }>;
};
/** 还原要用的：新增的行编号，和改过的行原来的值 */
export type CatalogRestore = { merchantId: string; addedProducts: string[]; addedBundles: string[]; products: Array<{ id: string; before: Partial<ProductSet> }>; bundles: Array<{ id: string; before: Partial<BundleSet> }> };

/** jsonb 读回来键的先后会变，比较前按键排好 */
const canon = (v: unknown): unknown => (Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => x.localeCompare(y)).map(([k, x]) => [k, canon(x)])) : v);
function diff<T extends object>(cur: T, next: T, fields: readonly (keyof T)[]): { before: Partial<T>; after: Partial<T> } | null {
  const keys = fields.filter((f) => JSON.stringify(canon(cur[f])) !== JSON.stringify(canon(next[f])));
  const of = (x: T) => Object.fromEntries(keys.map((f) => [f, x[f]])) as Partial<T>;
  return keys.length ? { before: of(cur), after: of(next) } : null;
}

/** 算出要新增、要改哪些行；不写库 */
export async function planCatalog(merchantId: string, catalog: Catalog, ex: Executor = db()): Promise<CatalogPlan> {
  const rows = await ex.select().from(p).where(eq(p.merchantId, merchantId)).orderBy(asc(p.code));
  const stored = await ex.select().from(b).where(eq(b.merchantId, merchantId)).orderBy(asc(b.sku));
  const byCode = new Map<string, ProductRow>();
  for (const r of rows) {
    const twin = byCode.get(normCode(r.code));
    if (twin) throw new Error(`产品清单里「${twin.code}」和「${r.code}」去空白、不分大小写后相同，先在产品库里留一个再跑`);
    byCode.set(normCode(r.code), r);
  }
  const existingOnly = new Set(catalog.existingOnly.map(normCode));
  const idOf = new Map<string, string>();
  const plan: CatalogPlan = { merchantId, addProducts: [], changeProducts: [], addBundles: [], changeBundles: [], notes: [], codes: new Map(), listings: { before: 0, after: 0, total: 0 }, orders: [] };
  let sort = 0;
  for (const x of catalog.products) {
    let rootId: string | null = null;
    for (const v of x.variants) {
      const codes = [...v.codes.map((code) => ({ code, hidden: false })), ...(v.hidden ?? []).map((code) => ({ code, hidden: true }))];
      for (const { code, hidden } of codes) {
        const key = normCode(code);
        const cur = byCode.get(key);
        if (idOf.has(key)) throw new Error(`编码 ${code} 在整理好的清单里写了两次`);
        if (!cur && existingOnly.has(key)) continue;
        const id: string = cur?.id ?? uuidv7();
        idOf.set(key, id);
        sort += 1;
        const next: ProductSet = { name: x.name, series: rootId ? null : x.series, parentId: rootId, attrs: v.attrs, kind: x.kind, accessoryInBundle: x.accessoryInBundle, codeHidden: hidden, sort };
        if (!cur) plan.addProducts.push({ id, code, ...next });
        else {
          const d = diff<ProductSet>(cur, next, PRODUCT_FIELDS);
          if (d) plan.changeProducts.push({ id, key: cur.code, ...d });
          if (rootId && (cur.points.length || cur.params.length || cur.dontSay.length || cur.aliases.length)) plan.notes.push(`${cur.code} 归进「${x.name}」后，它自己填过的别名和产品资料不再显示，需要的话先挪到「${x.name}」`);
        }
        rootId ??= id;
      }
    }
  }
  for (const r of rows) if (!idOf.has(normCode(r.code))) plan.notes.push(`清单里没提到，保持原样：${r.code} ${r.name}`);

  const bySku = new Map(stored.map((r) => [r.sku, r]));
  for (const x of catalog.bundles) {
    const sku = normCode(x.sku);
    const items = x.items.map((i) => {
      const id = idOf.get(normCode(i.code));
      if (!id) throw new Error(`套装 ${x.sku} 里的编码 ${i.code} 不在整理好的清单里`);
      return { productId: id, qty: i.qty, role: i.role };
    });
    const next: BundleSet = { name: x.name, state: x.state, items, note: x.note };
    const cur = bySku.get(sku);
    if (!cur) plan.addBundles.push({ id: uuidv7(), sku, ...next });
    else if (cur.state === "confirmed") plan.notes.push(`有人确认过，不动：套装 ${sku}`);
    else {
      const d = diff<BundleSet>(cur, next, BUNDLE_FIELDS);
      if (d) plan.changeBundles.push({ id: cur.id, key: sku, ...d });
    }
  }

  const changed = new Map(plan.changeProducts.map((c) => [c.id, c.after]));
  const rebundled = new Map(plan.changeBundles.map((c) => [c.id, c.after]));
  const nextRows = [...rows.map((r) => ({ ...r, ...changed.get(r.id) })), ...plan.addProducts];
  plan.codes = new Map(nextRows.map((r) => [r.id, r.code]));
  const now = buildResolver(rows, stored);
  const then = buildResolver(nextRows, [...stored.map((r) => ({ ...r, ...rebundled.get(r.id) })), ...plan.addBundles]);
  await measure(plan, ex, now, then, nextRows);
  return plan;
}

/** 这次改动对平台商品对应、各产品订单数的影响；人工关联优先，前后都一样算 */
async function measure(plan: CatalogPlan, ex: Executor, now: Resolver, then: Resolver, rows: Array<{ id: string; code: string; name: string }>) {
  const B = schema.productSkuBinding;
  const bound = await ex.select({ shopId: B.shopId, sku: B.sku, productId: B.productId }).from(B).where(eq(B.merchantId, plan.merchantId));
  const manual = new Map(bound.map((x) => [`${x.shopId}:${x.sku}`, x.productId]));
  // 归到产品时前后都按之后的归法，才比得出每一款多了多少
  const at = (r: Resolver, shopId: string, sku: string) => {
    const id = manual.get(`${shopId}:${sku}`);
    return (id ? [id] : r.products(sku)).map((x) => then.root(x));
  };
  const listings = await ex.execute<{ shopId: string; sku: string; n: number }>(sql`select shop_id as "shopId", upper(btrim(sku)) as sku, count(*)::int as n from product_listing where merchant_id = ${plan.merchantId} group by 1, 2`);
  for (const l of listings.rows) {
    plan.listings.total += l.n;
    if (at(now, l.shopId, l.sku).length) plan.listings.before += l.n;
    if (at(then, l.shopId, l.sku).length) plan.listings.after += l.n;
  }
  const orders = await ex.execute<{ shopId: string; skus: string[]; n: number }>(sql`
    select t.shop_id as "shopId", t.skus, count(*)::int as n from (
      select o.id, o.shop_id, array_agg(distinct upper(btrim(it->>'sellerSku'))) as skus
      from "order" o cross join lateral jsonb_array_elements(o.items) it
      where o.merchant_id = ${plan.merchantId} and o.platform_created_at >= now() - make_interval(days => ${PRODUCT_ORDER_DAYS})
        and o.status_group not in ('unpaid', 'cancelled', 'in_cancel') and btrim(it->>'sellerSku') <> ''
      group by o.id
    ) t group by t.shop_id, t.skus`);
  const count = new Map<string, { before: number; after: number }>();
  for (const o of orders.rows) {
    for (const [side, r] of [["before", now], ["after", then]] as const) {
      for (const id of new Set(o.skus.flatMap((s) => at(r, o.shopId, s)))) {
        const c = count.get(id) ?? { before: 0, after: 0 };
        c[side] += o.n;
        count.set(id, c);
      }
    }
  }
  const byId = new Map(rows.map((r) => [r.id, r]));
  plan.orders = [...count].map(([id, c]) => ({ code: byId.get(id)?.code ?? id, name: byId.get(id)?.name ?? "", ...c })).sort((x, y) => y.after - x.after);
}

export const planSize = (x: CatalogPlan) => x.addProducts.length + x.changeProducts.length + x.addBundles.length + x.changeBundles.length;

/** 在一个事务里照计划写；计划是拿到锁之后重新算的，返回真正写下去的那一份 */
export async function applyCatalog(merchantId: string, catalog: Catalog): Promise<{ plan: CatalogPlan; restore: CatalogRestore }> {
  return db().transaction(async (tx) => {
    await lockProductMerchant(merchantId, tx);
    const plan = await planCatalog(merchantId, catalog, tx);
    const now = new Date();
    // 产品在前、规格行在后：规格行要指到已经写进去的产品
    const add = [...plan.addProducts].sort((x, y) => Number(Boolean(x.parentId)) - Number(Boolean(y.parentId)));
    if (add.length) await tx.insert(p).values(add.map((x) => ({ ...x, merchantId })));
    for (const c of plan.changeProducts) await tx.update(p).set({ ...c.after, updatedAt: now }).where(eq(p.id, c.id));
    if (plan.addBundles.length) await tx.insert(b).values(plan.addBundles.map((x) => ({ ...x, merchantId })));
    for (const c of plan.changeBundles) await tx.update(b).set({ ...c.after, updatedAt: now }).where(eq(b.id, c.id));
    if (planSize(plan)) {
      await recomputeListings(merchantId, tx);
      await audit(systemActor(merchantId), { module: "reception", action: "product_catalog_seeded", summary: `整理产品库：新增 ${plan.addProducts.length} 个编码、${plan.addBundles.length} 个套装，修改 ${plan.changeProducts.length + plan.changeBundles.length} 行`, targetType: "merchant", targetId: merchantId }, tx);
    }
    const restore: CatalogRestore = {
      merchantId,
      addedProducts: plan.addProducts.map((x) => x.id),
      addedBundles: plan.addBundles.map((x) => x.id),
      products: plan.changeProducts.map(({ id, before }) => ({ id, before })),
      bundles: plan.changeBundles.map(({ id, before }) => ({ id, before })),
    };
    return { plan, restore };
  });
}

/**
 * 还原：改过的行写回原来的值，新增的行去掉。新增之后被人用上的（人工关联、问答、经验卡、确认过的套装）留着并列出来；
 * 确认过的套装还装着新增的产品时，那个产品也留着
 */
export async function restoreCatalog(x: CatalogRestore): Promise<{ restored: number; removed: number; kept: string[] }> {
  return db().transaction(async (tx) => {
    await lockProductMerchant(x.merchantId, tx);
    const none = ["00000000-0000-0000-0000-000000000000"];
    const mine = <T extends { merchantId: typeof p.merchantId | typeof b.merchantId; id: typeof p.id | typeof b.id }>(t: T, ids: string[]) => and(eq(t.merchantId, x.merchantId), inArray(t.id, ids.length ? ids : none));
    for (const r of x.products) await tx.update(p).set({ ...r.before, updatedAt: new Date() }).where(mine(p, [r.id]));
    const kept: string[] = [];
    let restored = x.products.length;
    for (const r of x.bundles) {
      const hit = await tx.update(b).set({ ...r.before, updatedAt: new Date() }).where(and(mine(b, [r.id]), sql`${b.state} <> 'confirmed'`)).returning({ id: b.id });
      restored += hit.length;
    }
    const goneBundles = await tx.delete(b).where(and(mine(b, x.addedBundles), sql`${b.state} <> 'confirmed'`)).returning({ id: b.id });
    const confirmed = await tx.select({ id: b.id, sku: b.sku, items: b.items }).from(b).where(eq(b.merchantId, x.merchantId));
    for (const r of confirmed) if (x.addedBundles.includes(r.id)) kept.push(`套装 ${r.sku}（有人确认过）`);
    const inside = new Set(confirmed.flatMap((r) => r.items.map((i) => i.productId)));
    const added = await tx.select({ id: p.id, code: p.code }).from(p).where(mine(p, x.addedProducts));
    const used = await tx.execute<{ id: string }>(sql`
      select product_id as id from product_sku_binding where merchant_id = ${x.merchantId}
      union select product_id from voc_correction where merchant_id = ${x.merchantId} and product_id is not null
      union select unnest(product_ids) from knowledge_qa where merchant_id = ${x.merchantId}
      union select unnest(product_ids) from experience_card where merchant_id = ${x.merchantId}`);
    const usedIds = new Set([...used.rows.map((r) => r.id), ...inside]);
    for (const r of added) if (usedIds.has(r.id)) kept.push(`产品 ${r.code}（已经被用到）`);
    const gone = added.filter((r) => !usedIds.has(r.id)).map((r) => r.id);
    if (gone.length) await tx.delete(p).where(mine(p, gone));
    await recomputeListings(x.merchantId, tx);
    await audit(systemActor(x.merchantId), { module: "reception", action: "product_catalog_restored", summary: `还原产品库整理：写回 ${restored} 行、去掉 ${gone.length + goneBundles.length} 行`, targetType: "merchant", targetId: x.merchantId }, tx);
    return { restored, removed: gone.length + goneBundles.length, kept };
  });
}

export const merchantName = async (id: string) => (await db().select({ name: schema.merchant.name }).from(schema.merchant).where(eq(schema.merchant.id, id)).limit(1))[0]?.name ?? null;
