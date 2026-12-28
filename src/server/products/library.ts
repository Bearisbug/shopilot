// 产品库与套装（API-KB-055 至 API-KB-057，FLOW-PRODUCT-DICT）：系列 → 产品 → 规格 → 编码 → 各店链接；套装按主产品和配件列组成。
// 能从卖家 SKU 拆出来的套装不存，每次按现在的清单现算；拆不出来的、人确认过的在 product_bundle。
// 商品数、订单数都按查看人负责的店铺算；人工关联（product_sku_binding）只管本店，优先于套装与编码。
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import {
  PRODUCT_LIBRARY_PAGE,
  PRODUCT_ORDER_DAYS,
  type BundleItem,
  type BundleItemView,
  type BundleLink,
  type ProductAttr,
  type ProductBundle,
  type ProductBundleBody,
  type ProductBundles,
  type ProductBundlesQuery,
  type ProductKind,
  type ProductLibrary,
  type ProductLibraryQuery,
  type ProductVariant,
} from "@/contracts/products";
import type { MemberContext } from "@/server/auth/context";
import { audit } from "@/server/core/audit";
import { db, schema } from "@/server/db/client";
import { conflict, forbidden, validation } from "@/server/http/problem";
import { lockProductMerchant, recomputeListings } from "./dictionary";
import { productUrl } from "./info";
import { buildResolver, normCode, type Resolved } from "./resolve";

const p = schema.product;
const pl = schema.productListing;
const b = schema.productBundle;
/** 一个套装最多带几条商品链接 */
const LINKS_SHOWN = 20;
/** 订单与商品目录里的卖家 SKU 汇总留多久：同一页的产品和套装两个接口、翻页、搜索共用一份 */
const USAGE_TTL_MS = 60_000;

const inShops = (col: ReturnType<typeof sql>, shopIds: string[] | null) => (shopIds === null ? sql`true` : shopIds.length ? sql`${col} in (${sql.join(shopIds.map((x) => sql`${x}`), sql`, `)})` : sql`false`);

type Usage = {
  /** 商品目录里每家店出现过的卖家 SKU */
  listed: Array<{ shopId: string; sku: string }>;
  /** 有效订单按「店铺 + 一单里的卖家 SKU 组合」归并后的单数 */
  orders: Array<{ shopId: string; skus: string[]; n: number }>;
};
const usageCache = new Map<string, { at: number; done: Promise<Usage> }>();

async function loadUsage(merchantId: string, shopIds: string[] | null): Promise<Usage> {
  const [listed, orders] = await Promise.all([
    db().execute<{ shopId: string; sku: string }>(sql`
      select distinct l.shop_id as "shopId", upper(btrim(l.sku)) as sku from product_listing l
      where l.merchant_id = ${merchantId} and ${inShops(sql`l.shop_id`, shopIds)} and btrim(l.sku) <> ''`),
    db().execute<{ shopId: string; skus: string[]; n: number }>(sql`
      select t.shop_id as "shopId", t.skus, count(*)::int as n from (
        select o.id, o.shop_id, array_agg(distinct upper(btrim(it->>'sellerSku'))) as skus
        from "order" o cross join lateral jsonb_array_elements(o.items) it
        where o.merchant_id = ${merchantId} and ${inShops(sql`o.shop_id`, shopIds)}
          and o.platform_created_at >= now() - make_interval(days => ${PRODUCT_ORDER_DAYS})
          and o.status_group not in ('unpaid', 'cancelled', 'in_cancel') and btrim(it->>'sellerSku') <> ''
        group by o.id
      ) t group by t.shop_id, t.skus`),
  ]);
  return { listed: listed.rows, orders: orders.rows };
}

function usageOf(merchantId: string, shopIds: string[] | null): Promise<Usage> {
  const now = Date.now();
  for (const [k, v] of usageCache) if (now - v.at > USAGE_TTL_MS) usageCache.delete(k);
  const key = `${merchantId}:${shopIds === null ? "*" : [...shopIds].sort().join(",")}`;
  const hit = usageCache.get(key);
  if (hit) return hit.done;
  const entry = { at: now, done: loadUsage(merchantId, shopIds) };
  usageCache.set(key, entry);
  entry.done.catch(() => usageCache.get(key) === entry && usageCache.delete(key));
  return entry.done;
}
/** 目录刚同步过、测试里换了数据时重新汇总 */
export const clearUsage = () => usageCache.clear();

type Row = Pick<typeof p.$inferSelect, "id" | "code" | "name" | "aliases" | "series" | "parentId" | "attrs" | "kind" | "accessoryInBundle" | "codeHidden">;
type Family = { root: Row; variants: Array<{ id: string; attrs: ProductAttr[]; codes: string[]; rowIds: string[] }> };
type StoredBundle = typeof b.$inferSelect;
type Catalog = Awaited<ReturnType<typeof loadCatalog>>;

const attrsKey = (attrs: ProductAttr[]) => JSON.stringify(attrs.map((a) => [a.name, a.value]));

/** 一款产品的几行归成规格：attrs 相同的是同一个规格的几个编码；只有旧编码的规格不列，全是旧编码时照列 */
export function familiesOf(rows: Row[]): Family[] {
  const roots = new Map(rows.filter((r) => !r.parentId).map((r) => [r.id, { root: r, variants: [] as Family["variants"] }]));
  const byKey = new Map<string, Family["variants"][number]>();
  const mine = [...rows].sort((x, y) => Number(Boolean(x.parentId)) - Number(Boolean(y.parentId)));
  for (const r of mine) {
    const f = roots.get(r.parentId ?? r.id);
    if (!f) continue;
    const key = `${f.root.id}:${attrsKey(r.attrs)}`;
    const v = byKey.get(key) ?? { id: r.id, attrs: r.attrs, codes: [], rowIds: [] };
    if (!byKey.has(key)) {
      byKey.set(key, v);
      f.variants.push(v);
    }
    v.rowIds.push(r.id);
    if (!r.codeHidden) v.codes.push(r.code);
  }
  for (const f of roots.values()) {
    const listed = f.variants.filter((v) => v.codes.length);
    if (listed.length) f.variants = listed;
  }
  return [...roots.values()];
}

async function loadCatalog(merchantId: string) {
  const B = schema.productSkuBinding;
  const [rows, bundles, bindings] = await Promise.all([
    db()
      .select({ id: p.id, code: p.code, name: p.name, aliases: p.aliases, series: p.series, parentId: p.parentId, attrs: p.attrs, kind: p.kind, accessoryInBundle: p.accessoryInBundle, codeHidden: p.codeHidden })
      .from(p)
      .where(eq(p.merchantId, merchantId))
      .orderBy(asc(p.sort), asc(p.code)),
    db().select().from(b).where(eq(b.merchantId, merchantId)).orderBy(asc(b.createdAt), asc(b.sku)),
    db().select({ shopId: B.shopId, sku: B.sku, productId: B.productId, color: B.color }).from(B).where(eq(B.merchantId, merchantId)),
  ]);
  const families = familiesOf(rows);
  const byRoot = new Map(families.map((f) => [f.root.id, f]));
  const variantOfRow = new Map(families.flatMap((f) => f.variants.flatMap((v) => v.rowIds.map((id) => [id, v.id] as const))));
  // 只剩旧编码的行没有自己的规格，算到产品的第一个规格
  for (const r of rows) if (!variantOfRow.has(r.id)) variantOfRow.set(r.id, byRoot.get(r.parentId ?? r.id)?.variants[0]?.id ?? r.id);
  const resolver = buildResolver(rows, bundles);
  const manual = new Map(
    bindings.map((x) => {
      // 人工关联填了颜色时算到那个颜色的规格
      const f = byRoot.get(resolver.root(x.productId));
      const v = x.color ? f?.variants.find((y) => y.attrs.some((a) => a.value === x.color)) : undefined;
      return [`${x.shopId}:${x.sku}`, v?.id ?? x.productId];
    }),
  );
  /** 这家店的这个卖家 SKU 是哪一样或哪几样 */
  const at = (shopId: string, sku: string): Resolved | null => {
    const id = manual.get(`${shopId}:${sku}`);
    return id ? { type: "single", id } : resolver.resolve(sku);
  };
  return { rows: new Map(rows.map((r) => [r.id, r])), families, byRoot, variantOfRow, resolver, manual, at, stored: new Map(bundles.map((x) => [x.sku, x])) };
}

/** 各规格的单数：同一单里买了几件、又单买又在套装里，都只算一单 */
function orderCounts(cat: Catalog, usage: Usage) {
  const total = new Map<string, number>();
  const bundled = new Map<string, number>();
  const bump = (m: Map<string, number>, ids: Iterable<string>, n: number) => {
    for (const id of new Set(ids)) m.set(id, (m.get(id) ?? 0) + n);
  };
  for (const o of usage.orders) {
    const inside: string[] = [];
    const single: string[] = [];
    for (const sku of o.skus) {
      const r = cat.at(o.shopId, sku);
      if (r?.type === "single") single.push(cat.variantOfRow.get(r.id)!);
      else if (r) inside.push(...r.items.map((i) => cat.variantOfRow.get(i.productId)!));
    }
    bump(total, [...single, ...inside], o.n);
    bump(bundled, inside, o.n);
  }
  return { total, bundled };
}

/** 这几个规格单卖的平台商品：一件商品在一家店算一个，不管它有几个编码 */
async function linkCounts(merchantId: string, shopIds: string[] | null, cat: Catalog, usage: Usage, variantIds: Set<string>) {
  const hits = usage.listed.flatMap(({ shopId, sku }) => {
    const r = cat.at(shopId, sku);
    const v = r?.type === "single" ? cat.variantOfRow.get(r.id)! : null;
    return v && variantIds.has(v) ? [{ s: shopId, k: sku, v }] : [];
  });
  const out = new Map<string, { shopee: number; tiktok: number }>();
  if (!hits.length) return out;
  const found = await db().execute<{ v: string; platform: "shopee" | "tiktok"; n: number }>(sql`
    select m.v, s.platform, count(distinct (l.shop_id, l.external_product_id))::int as n
    from product_listing l
    join jsonb_to_recordset(${JSON.stringify(hits)}::jsonb) as m(s uuid, k text, v text) on m.s = l.shop_id and m.k = upper(btrim(l.sku))
    join shop s on s.id = l.shop_id
    where l.merchant_id = ${merchantId} and ${inShops(sql`l.shop_id`, shopIds)}
    group by 1, 2`);
  for (const r of found.rows) out.set(r.v, { ...(out.get(r.v) ?? { shopee: 0, tiktok: 0 }), [r.platform]: r.n });
  return out;
}

/** 给页面的规格，不带行编号 */
export const variantView = ({ id, attrs, codes, links, orders, bundled }: ProductVariant): ProductVariant => ({ id, attrs, codes, links, orders, bundled });

async function variantViews(ctx: MemberContext, cat: Catalog, usage: Usage, families: Family[]): Promise<Map<string, Array<ProductVariant & { rowIds: string[] }>>> {
  const ids = new Set(families.flatMap((f) => f.variants.map((v) => v.id)));
  const links = await linkCounts(ctx.merchant.id, ctx.shopIds, cat, usage, ids);
  const { total, bundled } = orderCounts(cat, usage);
  return new Map(families.map((f) => [f.root.id, f.variants.map((v) => ({ ...v, links: links.get(v.id) ?? { shopee: 0, tiktok: 0 }, orders: total.get(v.id) ?? 0, bundled: bundled.get(v.id) ?? 0 }))]));
}

const has = (needle: string, xs: Array<string | null>) => xs.some((x) => x?.toLowerCase().includes(needle));

/** API-KB-055：全部成员可读 */
export async function productLibrary(ctx: MemberContext, q: ProductLibraryQuery): Promise<ProductLibrary> {
  const [cat, usage] = await Promise.all([loadCatalog(ctx.merchant.id), usageOf(ctx.merchant.id, ctx.shopIds)]);
  const needle = (q.q ?? "").toLowerCase();
  const all = cat.families.filter((f) => f.root.kind === q.kind);
  const hit = needle
    ? all.filter(({ root, variants }) => has(needle, [root.series, root.name, ...root.aliases]) || variants.some((v) => has(needle, [...v.attrs.map((a) => a.value), ...v.codes, ...v.rowIds.map((id) => cat.rows.get(id)!.code)])))
    : all;
  // 同一系列排在一起，系列按里面最靠前的产品排，没填系列的在最后
  const rank = new Map<string, number>();
  for (const f of hit) if (f.root.series && !rank.has(f.root.series)) rank.set(f.root.series, rank.size);
  const at = (f: Family) => (f.root.series ? rank.get(f.root.series)! : rank.size);
  const sorted = [...hit].sort((x, y) => at(x) - at(y));
  const page = sorted.slice(q.offset, q.offset + PRODUCT_LIBRARY_PAGE);
  const views = await variantViews(ctx, cat, usage, page);
  const bundles = bundleSkus(cat, usage);
  const count = (kind: ProductKind) => cat.families.filter((f) => f.root.kind === kind).length;
  return {
    items: page.map(({ root }) => ({ id: root.id, name: root.name, series: root.series, kind: root.kind, variants: views.get(root.id)!.map(variantView) })),
    total: hit.length,
    hasSeries: all.some((f) => f.root.series),
    counts: { main: count("main"), accessory: count("accessory"), bundles: bundles.length, todo: bundles.filter((x) => isTodo(x.state)).length },
  };
}

/** 一款产品的各规格（产品详情用）；rowIds 是这个规格的几行 */
export async function variantsOf(ctx: MemberContext, rootId: string): Promise<Array<ProductVariant & { rowIds: string[] }>> {
  const [cat, usage] = await Promise.all([loadCatalog(ctx.merchant.id), usageOf(ctx.merchant.id, ctx.shopIds)]);
  const f = cat.byRoot.get(rootId);
  return f ? (await variantViews(ctx, cat, usage, [f])).get(rootId)! : [];
}

// ---------- 套装 ----------

type BundleRow = { sku: string; state: ProductBundle["state"]; items: BundleItem[]; note: string | null; orders: number; stored: StoredBundle | null };
const isTodo = (state: ProductBundle["state"]) => state === "pending" || state === "unknown";

/** 商品目录和近 90 天订单里出现过的套装、认不出的卖家 SKU，加上存过的；要处理的在前，再按单数从多到少 */
function bundleSkus(cat: Catalog, usage: Usage): BundleRow[] {
  const orders = new Map<string, number>();
  /** 至少有一家店没做人工关联的卖家 SKU */
  const open = new Set<string>();
  const seen = (shopId: string, sku: string) => {
    if (!cat.manual.has(`${shopId}:${sku}`)) open.add(sku);
  };
  for (const l of usage.listed) seen(l.shopId, l.sku);
  for (const o of usage.orders)
    for (const sku of o.skus) {
      seen(o.shopId, sku);
      if (!cat.manual.has(`${o.shopId}:${sku}`)) orders.set(sku, (orders.get(sku) ?? 0) + o.n);
    }
  const out: BundleRow[] = [];
  for (const sku of new Set([...cat.stored.keys(), ...open])) {
    const stored = cat.stored.get(sku) ?? null;
    const r = cat.resolver.resolve(sku);
    const n = orders.get(sku) ?? 0;
    // 存过但负责的店里没出现过的，确认过的才列
    if (stored && stored.state !== "confirmed" && !open.has(sku)) continue;
    if (r?.type === "bundle") out.push({ sku, state: stored && r.stored ? stored.state : "auto", items: r.items, note: stored?.note ?? null, orders: n, stored });
    else if (!r) {
      const part = cat.resolver.partial(sku);
      const note = cat.resolver.ambiguous(sku) ? "有两个产品的编码都是它，先在产品里去掉一个" : part.unknown.length ? `产品库里没有 ${part.unknown.join("、")}` : null;
      out.push({ sku, state: "unknown", items: part.items, note, orders: n, stored });
    }
  }
  return out.sort((x, y) => Number(isTodo(y.state)) - Number(isTodo(x.state)) || y.orders - x.orders || x.sku.localeCompare(y.sku));
}

async function bundleLinks(ctx: MemberContext, cat: Catalog, skus: string[]): Promise<Map<string, { count: ProductBundle["linkCount"]; links: BundleLink[] }>> {
  const out = new Map<string, { count: ProductBundle["linkCount"]; links: BundleLink[] }>();
  if (!skus.length) return out;
  const S = schema.shop;
  const pi = schema.productInfo;
  const key = sql<string>`upper(btrim(${pl.sku}))`;
  const rows = await db()
    .select({ sku: key, shopId: S.id, shopName: S.name, platform: S.platform, market: S.market, externalShopId: S.externalShopId, externalProductId: pl.externalProductId, title: pi.name })
    .from(pl)
    .innerJoin(S, eq(S.id, pl.shopId))
    .leftJoin(pi, and(eq(pi.shopId, pl.shopId), eq(pi.externalProductId, pl.externalProductId)))
    .where(and(eq(pl.merchantId, ctx.merchant.id), inArray(key, skus), ctx.shopIds === null ? undefined : inShops(sql`${pl.shopId}`, ctx.shopIds)))
    .orderBy(asc(S.platform), asc(S.market), asc(S.name), asc(pl.externalProductId));
  for (const { sku, externalShopId, ...r } of rows) {
    if (cat.manual.has(`${r.shopId}:${sku}`)) continue;
    const x = out.get(sku) ?? { count: { shopee: 0, tiktok: 0 }, links: [] };
    x.count[r.platform] += 1;
    if (x.links.length < LINKS_SHOWN) x.links.push({ ...r, url: productUrl({ ...r, externalShopId }, r.externalProductId) });
    out.set(sku, x);
  }
  return out;
}

/** 没起名的套装：几样主产品连起来；只有一样时写「名称 × 数量」 */
function nameOf(items: BundleItemView[], state: ProductBundle["state"]): string {
  if (state === "unknown") return "还没认出来";
  if (items.length === 1) return `${items[0].name} × ${items[0].qty}`;
  return `${[...new Set(items.filter((i) => i.role === "main").map((i) => i.name))].join(" + ")} 套装`;
}

async function bundleViews(ctx: MemberContext, cat: Catalog, rows: BundleRow[]): Promise<ProductBundle[]> {
  const links = await bundleLinks(ctx, cat, rows.map((r) => r.sku));
  return rows.map((r) => {
    const items = r.items.map((i): BundleItemView => {
      const rootId = cat.resolver.root(i.productId);
      const id = cat.variantOfRow.get(i.productId)!;
      return { ...i, productId: id, rootId, name: cat.rows.get(rootId)!.name, attrs: cat.rows.get(id)!.attrs };
    });
    const link = links.get(r.sku);
    return {
      sku: r.sku,
      name: r.stored?.name ?? nameOf(items, r.state),
      state: r.state,
      note: r.note,
      items,
      orders: r.orders,
      linkCount: link?.count ?? { shopee: 0, tiktok: 0 },
      links: link?.links ?? [],
      updatedAt: r.stored ? (r.stored.updatedAt ?? r.stored.createdAt).toISOString() : null,
    };
  });
}

/** API-KB-056：全部成员可读 */
export async function productBundles(ctx: MemberContext, q: ProductBundlesQuery): Promise<ProductBundles> {
  const [cat, usage] = await Promise.all([loadCatalog(ctx.merchant.id), usageOf(ctx.merchant.id, ctx.shopIds)]);
  const all = bundleSkus(cat, usage);
  const todo = all.filter((x) => isTodo(x.state));
  const needle = (q.q ?? "").toLowerCase();
  const shown = (q.filter === "todo" ? todo : all).filter((x) => !needle || has(needle, [x.sku, x.stored?.name ?? null, ...x.items.flatMap((i) => [cat.rows.get(i.productId)!.name, cat.rows.get(cat.resolver.root(i.productId))!.name])]));
  return { items: await bundleViews(ctx, cat, shown.slice(q.offset, q.offset + PRODUCT_LIBRARY_PAGE)), total: shown.length, counts: { todo: todo.length, all: all.length } };
}

/** 装着这款产品的套装 */
export async function bundlesWith(ctx: MemberContext, rootId: string): Promise<ProductBundle[]> {
  const [cat, usage] = await Promise.all([loadCatalog(ctx.merchant.id), usageOf(ctx.merchant.id, ctx.shopIds)]);
  const rows = bundleSkus(cat, usage).filter((x) => x.state !== "unknown" && x.items.some((i) => cat.resolver.root(i.productId) === rootId));
  return bundleViews(ctx, cat, rows.slice(0, PRODUCT_LIBRARY_PAGE));
}

/** API-KB-057：确认一个套装的组成，全部店铺里同一个卖家 SKU 都按它算；别人刚改过时 409 */
export async function saveBundle(ctx: MemberContext, body: ProductBundleBody): Promise<{ sku: string }> {
  if (!ctx.can("products.manage")) throw forbidden("当前角色没有这个操作的权限。", "products.manage");
  const merchantId = ctx.merchant.id;
  const sku = normCode(body.sku);
  await db().transaction(async (tx) => {
    await lockProductMerchant(merchantId, tx);
    const ids = body.items.map((i) => i.productId);
    const found = await tx.select({ id: p.id }).from(p).where(and(eq(p.merchantId, merchantId), inArray(p.id, ids)));
    if (found.length !== ids.length) throw validation("有产品不存在或已删除，请刷新后重新选择。", { items: "有产品不存在或已删除" });
    const [cur] = await tx.select().from(b).where(and(eq(b.merchantId, merchantId), eq(b.sku, sku))).limit(1);
    if ((cur ? (cur.updatedAt ?? cur.createdAt).toISOString() : null) !== body.expected) throw conflict("这个套装刚被别人改过，请刷新后再确认。", undefined, "bundle_stale");
    const set = { name: body.name, state: "confirmed" as const, items: body.items, note: null, updatedAt: new Date() };
    await tx.insert(b).values({ merchantId, sku, ...set }).onConflictDoUpdate({ target: [b.merchantId, b.sku], set });
    await recomputeListings(merchantId, tx);
    await audit(
      ctx.actor,
      { module: "reception", action: "product_bundle_saved", summary: `确认套装「${sku}」的组成`, targetType: "merchant", targetId: merchantId, data: { sku, from: cur ? { name: cur.name, state: cur.state, items: cur.items } : null, to: { name: body.name, items: body.items } } },
      tx,
    );
  });
  return { sku };
}
