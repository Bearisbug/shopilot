// 店铺卖家 SKU 关联（API-KB-046、API-KB-047；FLOW-PRODUCT-DICT S7、S8）：管理员把一家店的卖家 SKU 关联到已有产品。
// 候选来自本店商品目录、最近 270 天本店订单和已有的人工关联，按「店铺 + 规范化卖家 SKU」合并；
// 生效产品先看人工关联，没有再按套装和物料编码（resolve.ts）：规范化后恰好一个产品是这个编码才算，几个产品编码相同的按未对应处理；套装给它的第一个主产品。
// 只返回商品标题和数量，不带订单号、买家。颜色跟着人工关联存；产品和颜色的建议只供核对，和已保存的分开给，确认才落库。
import { and, asc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { SKU_BINDING_ORDER_DAYS, type SkuBindingBody, type SkuBindingItem, type SkuBindingList, type SkuBindingQuery } from "@/contracts/products";
import type { MemberContext } from "@/server/auth/context";
import { audit } from "@/server/core/audit";
import { db, schema, type Executor } from "@/server/db/client";
import { conflict, forbidden, validation } from "@/server/http/problem";
import { lockProductMerchant, normCode, recomputeListings } from "./dictionary";
import { loadResolver, productRoots, rootOf } from "./family";
import type { Resolver } from "./resolve";
import { buildSuggestIndex, suggestColor, suggestProduct, type SuggestIndex } from "./sku-suggest";

const b = schema.productSkuBinding;
const p = schema.product;

/** 返回的商品标题示例数 */
const EXAMPLES = 3;
/** 算建议时最多看几种商品标题；同一个卖家 SKU 的标题超过这么多种（挂在很多不同商品上）就不给建议 */
const TITLES = 5;
/** 筛「有建议」时一批取多少个未对应的项来算建议 */
const SUGGEST_BATCH = 2000;

/** SQL 里和 normCode 同口径：去掉 JS trim 认的首尾空白（含制表符、不换行空格、全角空格），再转大写 */
const TRIM = String.fromCharCode(0x20, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff);
const norm = (expr: SQL) => sql`upper(btrim(${expr}, ${TRIM}))`;
const list = (xs: string[]) =>
  sql.join(
    xs.map((x) => sql`${x}`),
    sql`, `,
  );
const pairKey = (shopId: string, sku: string) => `${shopId}:${sku}`;

/** 路由已按 products.manage 拦过，这里再拦一次 */
function requireManage(ctx: MemberContext) {
  if (!ctx.can("products.manage")) throw forbidden("当前角色没有这个操作的权限。", "products.manage");
}

type Row = {
  shop_id: string;
  sku: string;
  listings: number;
  orders: number;
  manual_product_id: string | null;
  product_id: string | null;
  color: string | null;
  cat_titles: string[] | null;
  ord_titles: string[] | null;
  /** 同一平台商品下各规格已经对应到的产品 */
  variant_products: string[] | null;
};

const UNMAPPED = sql`and m.product_id is null and pc.id is null`;
const STATE: Record<SkuBindingQuery["state"], SQL> = {
  all: sql``,
  unmapped: UNMAPPED,
  suggested: UNMAPPED,
  manual: sql`and m.product_id is not null`,
  automatic: sql`and m.product_id is null and pc.id is not null`,
};
const ORDER = sql`orders desc, listings desc, sku, shop_id`;

type Filter = Pick<SkuBindingQuery, "q" | "shopId" | "state">;
/** 不靠人工关联就认得的卖家 SKU 与它的产品 */
type Auto = { sku: string; id: string };

/** 编码和存过的套装直接有；能拆的卖家 SKU 要先知道目录和订单里出现过哪些 */
async function autoSkus(merchantId: string, resolver: Resolver): Promise<Auto[]> {
  const SPLIT = "[*;；+[:space:]]";
  const res = await db().execute<{ sku: string }>(sql`
    select ${norm(sql`pl.sku`)} as sku from product_listing pl where pl.merchant_id = ${merchantId} and pl.sku ~ ${SPLIT}
    union
    select ${norm(sql`it->>'sellerSku'`)} from "order" o cross join lateral jsonb_array_elements(o.items) it
    where o.merchant_id = ${merchantId} and o.platform_created_at >= now() - make_interval(days => ${SKU_BINDING_ORDER_DAYS}) and it->>'sellerSku' ~ ${SPLIT}`);
  return [...new Set([...resolver.known(), ...res.rows.map((r) => r.sku)])].flatMap((sku) => {
    const [id] = resolver.products(sku);
    return id ? [{ sku, id }] : [];
  });
}

/**
 * 候选的 with 子句：最后一个 CTE 叫 cand，后面接着写要从 cand 取什么。
 * 合并和筛选都在库里做，订单只按店铺 + 卖家 SKU 聚合，不取回订单行
 */
function withCand(merchantId: string, f: Filter, auto: Auto[]): SQL {
  const like = f.q ? `%${f.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const inShop = (col: SQL) => (f.shopId ? sql`and ${col} = ${f.shopId}` : sql``);
  const hit = (col: SQL) => (like ? sql`coalesce(bool_or(${col} ilike ${like}), false)` : sql`false`);
  return sql`
    with lst as (
      select pl.shop_id, pl.external_product_id as ext, ${norm(sql`pl.sku`)} as sku, pl.product_id
      from product_listing pl
      where pl.merchant_id = ${merchantId} ${inShop(sql`pl.shop_id`)}
    ), cat as (
      select l.shop_id, l.sku, count(distinct l.ext)::int as listings,
        (array_agg(distinct btrim(i.name)) filter (where btrim(i.name) <> ''))[1:${TITLES + 1}] as titles, ${hit(sql`i.name`)} as hit
      from lst l left join product_info i on i.shop_id = l.shop_id and i.external_product_id = l.ext
      where l.sku <> ''
      group by l.shop_id, l.sku
    ), sib as (
      select a.shop_id, a.sku, array_agg(distinct v.product_id::text) as products
      from lst a join lst v on v.shop_id = a.shop_id and v.ext = a.ext
      where a.sku <> '' and v.product_id is not null
      group by a.shop_id, a.sku
    ), ord as (
      select o.shop_id, ${norm(sql`it->>'sellerSku'`)} as sku, count(distinct o.id)::int as orders,
        (array_agg(distinct btrim(it->>'name')) filter (where btrim(it->>'name') <> ''))[1:${TITLES + 1}] as titles, ${hit(sql`it->>'name'`)} as hit
      from "order" o cross join lateral jsonb_array_elements(o.items) it
      where o.merchant_id = ${merchantId} ${inShop(sql`o.shop_id`)}
        and o.platform_created_at >= now() - make_interval(days => ${SKU_BINDING_ORDER_DAYS})
        and ${norm(sql`it->>'sellerSku'`)} <> ''
      group by 1, 2
    ), man as (
      select m.shop_id, m.sku, m.product_id, m.color from product_sku_binding m
      where m.merchant_id = ${merchantId} ${inShop(sql`m.shop_id`)}
    ), pc as (
      select x.sku, x.id from jsonb_to_recordset(${JSON.stringify(auto)}::jsonb) as x(sku text, id uuid)
    ), cand as (
      select k.shop_id, k.sku, coalesce(c.listings, 0) as listings, coalesce(o.orders, 0) as orders,
        m.product_id as manual_product_id, coalesce(m.product_id, pc.id) as product_id, m.color,
        c.titles as cat_titles, o.titles as ord_titles, s.products as variant_products
      from (select shop_id, sku from cat union select shop_id, sku from ord union select shop_id, sku from man) k
      left join cat c on c.shop_id = k.shop_id and c.sku = k.sku
      left join ord o on o.shop_id = k.shop_id and o.sku = k.sku
      left join man m on m.shop_id = k.shop_id and m.sku = k.sku
      left join sib s on s.shop_id = k.shop_id and s.sku = k.sku
      left join pc on pc.sku = k.sku
      where true ${STATE[f.state]} ${like ? sql`and (k.sku ilike ${like} or coalesce(c.hit, false) or coalesce(o.hit, false))` : sql``}
    )`;
}

/** 一页候选和符合筛选的总数：计数、分页也在同一条 SQL 里 */
async function candidatePage(merchantId: string, f: Filter, auto: Auto[], page: { offset: number; limit: number }): Promise<{ rows: Row[]; total: number }> {
  const res = await db().execute<{ total: number; rows: Row[] }>(sql`${withCand(merchantId, f, auto)}
    select (select count(*)::int from cand) as total,
      coalesce((select jsonb_agg(x order by ${ORDER}) from (select * from cand order by ${ORDER} limit ${page.limit} offset ${page.offset}) x), '[]'::jsonb) as rows`);
  return res.rows[0];
}

function toItem(r: Row, index: SuggestIndex | null, root: Resolver["root"]): SkuBindingItem {
  const titles = [...new Set([...(r.cat_titles ?? []), ...(r.ord_titles ?? [])])];
  return {
    shopId: r.shop_id,
    sku: r.sku,
    examples: titles.slice(0, EXAMPLES),
    productId: r.product_id && root(r.product_id),
    manualProductId: r.manual_product_id && root(r.manual_product_id),
    suggestion: index && !r.product_id && titles.length <= TITLES ? suggestProduct(index, [r.sku, ...titles], r.variant_products ?? []) : null,
    color: r.color,
    suggestedColor: r.color ? null : suggestColor(r.sku),
    listingCount: r.listings,
    orderCount: r.orders,
  };
}

/** API-KB-046 */
export async function listSkuBindings(ctx: MemberContext, query: SkuBindingQuery): Promise<SkuBindingList> {
  requireManage(ctx);
  const merchantId = ctx.merchant.id;
  const s = schema.shop;
  const shops = await db().select({ id: s.id, name: s.name, platform: s.platform, market: s.market }).from(s).where(eq(s.merchantId, merchantId)).orderBy(asc(s.name), asc(s.id));
  const shopId = query.shopId?.toLowerCase();
  if (shopId && !shops.some((x) => x.id === shopId)) throw validation("筛选的店铺不存在，请刷新后重试。", { shopId: "店铺不存在" });
  const f = { q: query.q, shopId, state: query.state };
  const resolver = await loadResolver(merchantId);
  const auto = await autoSkus(merchantId, resolver);
  const loadIndex = async () => buildSuggestIndex(await db().select({ id: p.id, code: p.code, name: p.name, aliases: p.aliases }).from(p).where(and(eq(p.merchantId, merchantId), isNull(p.parentId))));
  if (query.state !== "suggested") {
    const found = await candidatePage(merchantId, f, auto, query);
    const index = found.rows.some((r) => !r.product_id) ? await loadIndex() : null;
    return { items: found.rows.map((r) => toItem(r, index, resolver.root)), shops, total: found.total };
  }
  // 有没有建议要算过才知道：未对应的项全部算一遍，数出总数，只留下要的这一页。
  // 用游标取：候选在库里只合并一次，再一批一批取回来算，不会把全部候选同时放进内存
  const index = await loadIndex();
  const items: SkuBindingItem[] = [];
  let total = 0;
  await db().transaction(async (tx) => {
    await tx.execute(sql`declare sku_binding_scan no scroll cursor for ${withCand(merchantId, f, auto)} select * from cand order by ${ORDER}`);
    let rows: Row[];
    do {
      rows = (await tx.execute<Row>(sql`fetch ${sql.raw(String(SUGGEST_BATCH))} from sku_binding_scan`)).rows;
      for (const r of rows) {
        const item = toItem(r, index, resolver.root);
        if (!item.suggestion) continue;
        if (total >= query.offset && items.length < query.limit) items.push(item);
        total++;
      }
    } while (rows.length === SUGGEST_BATCH);
  });
  return { items, shops, total };
}

type Pair = { shopId: string; sku: string };

/** 这些店铺的商品目录（或最近 270 天订单）里出现过的卖家 SKU */
async function seenSkus(tx: Executor, merchantId: string, from: "catalog" | "orders", pairs: Pair[]): Promise<string[]> {
  const shopIds = list([...new Set(pairs.map((x) => x.shopId))]);
  const skus = list([...new Set(pairs.map((x) => x.sku))]);
  const res = await tx.execute<{ shop_id: string; sku: string }>(
    from === "catalog"
      ? sql`
        select distinct pl.shop_id, ${norm(sql`pl.sku`)} as sku from product_listing pl
        where pl.merchant_id = ${merchantId} and pl.shop_id in (${shopIds}) and ${norm(sql`pl.sku`)} in (${skus})`
      : sql`
        select distinct o.shop_id, ${norm(sql`it->>'sellerSku'`)} as sku
        from "order" o cross join lateral jsonb_array_elements(o.items) it
        where o.merchant_id = ${merchantId} and o.shop_id in (${shopIds})
          and o.platform_created_at >= now() - make_interval(days => ${SKU_BINDING_ORDER_DAYS})
          and ${norm(sql`it->>'sellerSku'`)} in (${skus})`,
  );
  return res.rows.map((r) => pairKey(r.shop_id, r.sku));
}

/**
 * API-KB-047：整批要么全存、要么全不存。别家的店铺或产品、本店没出现过的卖家 SKU、重复项 422（不区分是哪一种）；
 * 某一项的人工关联和提交时看到的不一样 409，要改颜色而颜色和提交时看到的不一样也 409；产品和颜色都和库里相同的项不写。
 * 不传颜色时：产品不变保留原颜色，改选产品不沿用，解除时随关联删除。
 */
export async function saveSkuBindings(ctx: MemberContext, body: SkuBindingBody): Promise<{ changed: number }> {
  requireManage(ctx);
  const merchantId = ctx.merchant.id;
  const invalid = () => validation("提交的店铺、卖家 SKU 或产品无效，请刷新后重试。");
  const items = body.items.map((i) => ({
    shopId: i.shopId.toLowerCase(),
    sku: normCode(i.sku),
    productId: i.productId?.toLowerCase() ?? null,
    expected: i.expectedManualProductId?.toLowerCase() ?? null,
    color: i.color,
    expectedColor: i.expectedColor,
  }));
  if (new Set(items.map((i) => pairKey(i.shopId, i.sku))).size !== items.length) throw validation("同一家店的同一个卖家 SKU 只能提交一次。");
  const shopIds = [...new Set(items.map((i) => i.shopId))];
  const productIds = [...new Set(items.flatMap((i) => (i.productId ? [i.productId] : [])))];

  return db().transaction(async (tx) => {
    // 同商户的关联、目录写入排队：下面的校验看到的就是保存时的状态
    await lockProductMerchant(merchantId, tx);
    const shops = await tx.select({ id: schema.shop.id }).from(schema.shop).where(and(eq(schema.shop.merchantId, merchantId), inArray(schema.shop.id, shopIds)));
    const products = productIds.length ? await tx.select({ id: p.id }).from(p).where(and(eq(p.merchantId, merchantId), inArray(p.id, productIds))) : [];
    if (shops.length !== shopIds.length || products.length !== productIds.length) throw invalid();

    const bound = await tx
      .select({ shopId: b.shopId, sku: b.sku, productId: b.productId, color: b.color })
      .from(b)
      .where(and(eq(b.merchantId, merchantId), inArray(b.shopId, shopIds), inArray(b.sku, [...new Set(items.map((i) => i.sku))])));
    // 关联可能存着规格行，读出去的是产品，这里也按产品比
    const roots = await productRoots(merchantId, tx);
    const manual = new Map(bound.map((r) => [pairKey(r.shopId, r.sku), { ...r, productId: rootOf(roots, r.productId) }]));
    const current = (i: Pair) => manual.get(pairKey(i.shopId, i.sku))?.productId ?? null;
    const currentColor = (i: Pair) => manual.get(pairKey(i.shopId, i.sku))?.color ?? null;

    // 卖家 SKU 要在这家店出现过：已有人工关联的算，其余先查目录，目录里没有的再查订单
    const known = new Set(manual.keys());
    const unknown = () => items.filter((i) => !known.has(pairKey(i.shopId, i.sku)));
    for (const from of ["catalog", "orders"] as const) {
      const rest = unknown();
      if (rest.length) for (const k of await seenSkus(tx, merchantId, from, rest)) known.add(k);
    }
    if (unknown().length) throw invalid();

    const next = items.map((i) => ({
      ...i,
      from: current(i),
      fromColor: currentColor(i),
      toColor: !i.productId ? null : i.color !== undefined ? i.color : i.productId === current(i) ? currentColor(i) : null,
    }));
    const changes = next.filter((i) => i.productId !== i.from || i.toColor !== i.fromColor);
    // 同一目标重试已被 changes 排除。只要实际会改动，就核对读到的产品，以及新客户端提供的原色（改绑和解除也会清掉原色）。
    const stale = changes.some((i) => i.expected !== i.from || (i.expectedColor !== undefined && i.expectedColor !== i.fromColor));
    if (stale) throw conflict("有卖家 SKU 的关联或颜色已被别人改过，请刷新后重新选择。", undefined, "sku_binding_stale");
    if (!changes.length) return { changed: 0 };

    const now = new Date();
    const sets = changes.flatMap((i) => (i.productId ? [{ merchantId, shopId: i.shopId, sku: i.sku, productId: i.productId, color: i.toColor, updatedAt: now }] : []));
    const clears = changes.filter((i) => !i.productId);
    if (sets.length) {
      await tx
        .insert(b)
        .values(sets)
        .onConflictDoUpdate({ target: [b.merchantId, b.shopId, b.sku], set: { productId: sql`excluded.product_id`, color: sql`excluded.color`, updatedAt: sql`excluded.updated_at` } });
    }
    if (clears.length) await tx.delete(b).where(and(eq(b.merchantId, merchantId), or(...clears.map((i) => and(eq(b.shopId, i.shopId), eq(b.sku, i.sku))))));
    if (changes.some((i) => i.productId !== i.from)) await recomputeListings(merchantId, tx);
    await audit(
      ctx.actor,
      {
        module: "reception",
        action: "sku_bindings_saved",
        summary: `关联卖家 SKU：确认 ${sets.length} 项、解除 ${clears.length} 项`,
        targetType: "merchant",
        targetId: merchantId,
        data: { bound: sets.length, unbound: clears.length, items: changes.map((i) => ({ shopId: i.shopId, sku: i.sku, from: i.from, to: i.productId, fromColor: i.fromColor, toColor: i.toColor })) },
      },
      tx,
    );
    return { changed: changes.length };
  });
}
