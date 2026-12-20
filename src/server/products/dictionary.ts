// 产品清单（API-KB-020 至 API-KB-025）：物料编码 → 官方产品名称（+ 别名）；平台商品先按本店人工关联（product_sku_binding），再按卖家 SKU = 物料编码对应到产品。
// 对应结果存在 product_listing.product_id：拉商品目录时写入（catalog.ts），目录、产品清单或人工关联变更时重算。比较卖家 SKU 与编码时去首尾空白、不分大小写。
// 改产品清单、人工关联、平台商品对应的写入都在事务里先拿 lockProductMerchant，同一商户串行。
import { and, asc, count, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import type { ShopProduct } from "@/contracts/conversations";
import { PRODUCT_ALIAS_MAX, PRODUCT_ALIASES_MAX, PRODUCT_CODE_MAX, PRODUCT_IMPORT_ROWS_MAX, PRODUCT_LIMIT, PRODUCT_NAME_MAX, type Product, type ProductImportResult, type ProductList, type ProductDetail, type ProductPatch, type UnmappedListings } from "@/contracts/products";
import { charCount } from "@/contracts/reception";
import type { MemberContext } from "@/server/auth/context";
import { audit } from "@/server/core/audit";
import { db, schema, type Executor } from "@/server/db/client";
import { conflict, notAllowed, notFound } from "@/server/http/problem";
import { enqueue } from "@/server/jobs/boss";
import type { ShopRow } from "@/server/platforms/clients";

const p = schema.product;
const pl = schema.productListing;
const sb = schema.productSkuBinding;
type ProductRow = typeof p.$inferSelect;

export const normCode = (s: string) => s.trim().toUpperCase();

/** 同一商户的产品清单、人工关联、平台商品对应串行写入：在事务里先拿这把锁，再读对应关系；事务结束自动释放，同一事务里重复拿不等待 */
export async function lockProductMerchant(merchantId: string, tx: Executor): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`product:${merchantId}`}))`);
}

async function productViews(rows: ProductRow[]): Promise<Product[]> {
  if (rows.length === 0) return [];
  const counts = await db()
    .select({ id: pl.productId, n: count() })
    .from(pl)
    .where(inArray(pl.productId, rows.map((r) => r.id)))
    .groupBy(pl.productId);
  const n = new Map(counts.map((c) => [c.id, c.n]));
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    aliases: r.aliases,
    series: r.series,
    category: r.category,
    listingCount: n.get(r.id) ?? 0,
    points: r.points,
    params: r.params,
    dontSay: r.dontSay,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt?.toISOString() ?? null,
  }));
}

export async function listProducts(ctx: MemberContext, query: { q?: string }): Promise<ProductList> {
  const where = [eq(p.merchantId, ctx.merchant.id)];
  if (query.q) {
    const like = `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push(sql`(${p.code} ilike ${like} or ${p.name} ilike ${like} or array_to_string(${p.aliases}, ' ') ilike ${like})`);
  }
  const rows = await db().select().from(p).where(and(...where)).orderBy(asc(p.code)).limit(PRODUCT_LIMIT);
  const [{ n }] = await db().select({ n: count() }).from(p).where(eq(p.merchantId, ctx.merchant.id));
  return { items: await productViews(rows), total: n, limit: PRODUCT_LIMIT };
}

type ParsedRow = { line: number; code: string; name: string; aliases: string[] | null };

/** 一行按制表符（有就用）或逗号切开，去掉成对的引号；别名列按「;」或「；」再切 */
function splitLine(line: string): string[] {
  const sep = line.includes("\t") ? "\t" : ",";
  const cells: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else quoted = !quoted;
    } else if (ch === sep && !quoted) {
      cells.push(cur);
      cur = "";
    } else cur += ch;
  }
  cells.push(cur);
  return cells.map((c) => c.trim());
}

/** 解析粘贴的产品清单；表头（首个非空行含「编码」或 code）跳过；同一编码后出现的行报错 */
export function parseProductImport(text: string): { rows: ParsedRow[]; skipped: number; errors: Array<{ line: number; message: string }> } {
  const rows: ParsedRow[] = [];
  const errors: Array<{ line: number; message: string }> = [];
  let skipped = 0;
  let seenContent = false;
  const seen = new Map<string, number>();
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  for (const [i, raw] of lines.entries()) {
    const line = i + 1;
    if (!raw.trim()) {
      skipped += 1;
      continue;
    }
    const cells = splitLine(raw);
    if (!seenContent) {
      seenContent = true;
      if (/编码|物料|code/i.test(cells[0] ?? "")) {
        skipped += 1;
        continue;
      }
    }
    const [code = "", name = "", aliasCell] = cells;
    if (!code) {
      errors.push({ line, message: "缺少物料编码" });
      continue;
    }
    if (charCount(code) > PRODUCT_CODE_MAX) {
      errors.push({ line, message: `物料编码最多 ${PRODUCT_CODE_MAX} 个字` });
      continue;
    }
    if (!name) {
      errors.push({ line, message: "缺少官方产品名称" });
      continue;
    }
    if (charCount(name) > PRODUCT_NAME_MAX) {
      errors.push({ line, message: `产品名称最多 ${PRODUCT_NAME_MAX} 个字` });
      continue;
    }
    const aliases = aliasCell === undefined || aliasCell === "" ? null : [...new Set(aliasCell.split(/[;；]/).map((a) => a.trim()).filter(Boolean))];
    if (aliases && aliases.length > PRODUCT_ALIASES_MAX) {
      errors.push({ line, message: `别名最多 ${PRODUCT_ALIASES_MAX} 个` });
      continue;
    }
    if (aliases?.some((a) => charCount(a) > PRODUCT_ALIAS_MAX)) {
      errors.push({ line, message: `每个别名最多 ${PRODUCT_ALIAS_MAX} 个字` });
      continue;
    }
    const key = normCode(code);
    const first = seen.get(key);
    if (first !== undefined) {
      errors.push({ line, message: `物料编码和第 ${first} 行重复` });
      continue;
    }
    seen.set(key, line);
    rows.push({ line, code, name, aliases });
  }
  return { rows, skipped, errors };
}

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** API-KB-021：按物料编码新增或更新；别名列为空时保留原有别名；超过 2,000 行 422 */
export async function importProducts(ctx: MemberContext, text: string): Promise<ProductImportResult> {
  const parsed = parseProductImport(text);
  if (parsed.rows.length + parsed.errors.length > PRODUCT_IMPORT_ROWS_MAX) throw notAllowed(`一次最多导入 ${PRODUCT_IMPORT_ROWS_MAX.toLocaleString("en-US")} 行，请分批导入。`, "too_many_rows");
  const merchantId = ctx.merchant.id;
  let created = 0;
  let updated = 0;
  let skipped = parsed.skipped;
  await db().transaction(async (tx) => {
    await lockProductMerchant(merchantId, tx);
    const existing = await tx.select().from(p).where(eq(p.merchantId, merchantId));
    const byCode = new Map(existing.map((r) => [normCode(r.code), r]));
    const fresh = parsed.rows.filter((r) => !byCode.has(normCode(r.code)));
    if (existing.length + fresh.length > PRODUCT_LIMIT) throw notAllowed(`产品清单最多 ${PRODUCT_LIMIT.toLocaleString("en-US")} 个。`, "product_limit");
    for (const r of parsed.rows) {
      const cur = byCode.get(normCode(r.code));
      if (!cur) {
        await tx.insert(p).values({ merchantId, code: r.code, name: r.name, aliases: r.aliases ?? [] });
        created += 1;
      } else if (cur.name !== r.name || (r.aliases && !sameList(cur.aliases, r.aliases))) {
        await tx
          .update(p)
          .set({ name: r.name, ...(r.aliases ? { aliases: r.aliases } : {}), updatedAt: new Date() })
          .where(eq(p.id, cur.id));
        updated += 1;
      } else skipped += 1;
    }
    await recomputeListings(merchantId, tx);
    await audit(ctx.actor, { module: "reception", action: "products_imported", summary: `导入产品清单：新增 ${created}、更新 ${updated}`, targetType: "merchant", targetId: merchantId, data: { created, updated, skipped, errors: parsed.errors.length } }, tx);
  });
  return { created, updated, skipped, errors: parsed.errors };
}

async function loadProduct(merchantId: string, id: string): Promise<ProductRow> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const [row] = await db().select().from(p).where(and(eq(p.id, id), eq(p.merchantId, merchantId))).limit(1);
  if (!row) throw notFound("产品不存在或已删除。");
  return row;
}

/** API-KB-022：改名称、别名、系列与类目，不传的字段不改；编码不能改 */
export async function updateProduct(ctx: MemberContext, id: string, body: ProductPatch): Promise<{ product: Product }> {
  const row = await loadProduct(ctx.merchant.id, id);
  const [updated] = await db()
    .update(p)
    .set({
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.aliases !== undefined ? { aliases: body.aliases } : {}),
      ...(body.series !== undefined ? { series: body.series } : {}),
      ...(body.category !== undefined ? { category: body.category } : {}),
      ...(body.points !== undefined ? { points: body.points } : {}),
      ...(body.params !== undefined ? { params: body.params } : {}),
      ...(body.dontSay !== undefined ? { dontSay: body.dontSay } : {}),
      updatedAt: new Date(),
    })
    .where(eq(p.id, row.id))
    .returning();
  await audit(ctx.actor, {
    module: "reception",
    action: "product_updated",
    summary: `修改产品「${row.code}」`,
    targetType: "product",
    targetId: row.id,
    data: { name: body.name !== undefined, aliases: body.aliases !== undefined, series: body.series !== undefined, category: body.category !== undefined, profile: body.points !== undefined || body.params !== undefined || body.dontSay !== undefined },
  });
  return { product: (await productViews([updated]))[0] };
}

/**
 * API-KB-054：产品档案、常见问题（关联这个产品的已发布问答）与商品明细。全部成员可读；员工只列负责店铺的商品。
 * 价格取商品信息缓存（product_info）的价格区间与币种；在售 = 最近一次目录同步里还在、商品信息可取（每天 08:30 由 product.daily_sync 刷新）
 */
export async function productDetail(ctx: MemberContext, id: string): Promise<ProductDetail> {
  const row = await loadProduct(ctx.merchant.id, id);
  const pi = schema.productInfo;
  const [qa, listings] = await Promise.all([
    db()
      .select({ id: schema.knowledgeQa.id, questions: schema.knowledgeQa.questions })
      .from(schema.knowledgeQa)
      .where(and(eq(schema.knowledgeQa.merchantId, ctx.merchant.id), eq(schema.knowledgeQa.status, "published"), sql`${row.id}::uuid = any(${schema.knowledgeQa.productIds})`))
      .limit(50),
    db()
      .select({
        shopId: pl.shopId,
        shopName: schema.shop.name,
        platform: schema.shop.platform,
        market: schema.shop.market,
        sku: pl.sku,
        externalProductId: pl.externalProductId,
        syncedAt: pl.updatedAt,
        title: pi.name,
        status: pi.status,
        priceMin: pi.priceMin,
        priceMax: pi.priceMax,
        currency: pi.currency,
      })
      .from(pl)
      .innerJoin(schema.shop, eq(schema.shop.id, pl.shopId))
      .leftJoin(pi, and(eq(pi.shopId, pl.shopId), eq(pi.externalProductId, pl.externalProductId)))
      .where(and(eq(pl.merchantId, ctx.merchant.id), eq(pl.productId, row.id), ...(ctx.shopIds === null ? [] : [ctx.shopIds.length ? inArray(pl.shopId, ctx.shopIds) : sql`false`])))
      .orderBy(asc(schema.shop.name), asc(pl.sku))
      .limit(200),
  ]);
  const price = (min: string | null, max: string | null, cur: string | null) => (min ? `${min}${max && max !== min ? `–${max}` : ""}${cur ? ` ${cur}` : ""}` : null);
  return {
    product: (await productViews([row]))[0],
    qa: qa.map((x) => ({ id: x.id, question: x.questions[0] ?? "" })),
    listings: listings.map((l) => ({
      shopId: l.shopId,
      shopName: l.shopName,
      platform: l.platform,
      market: l.market,
      sku: l.sku,
      externalProductId: l.externalProductId,
      title: l.title ?? null,
      price: price(l.priceMin ?? null, l.priceMax ?? null, l.currency ?? null),
      onSale: l.status !== "unavailable",
      syncedAt: l.syncedAt.toISOString(),
    })),
  };
}

/** product.daily_sync：每天北京 08:30 给每个正常商户排一次平台商品目录同步（刷新价格与在售状态） */
export async function dailyListingSync(): Promise<{ merchants: number }> {
  const merchants = await db().select({ id: schema.merchant.id }).from(schema.merchant).where(eq(schema.merchant.status, "active"));
  let queued = 0;
  for (const m of merchants) {
    if (!(await catalogShops(m.id)).length) continue;
    await enqueue("product.listing_sync", { merchantId: m.id }, { singletonKey: m.id });
    queued += 1;
  }
  return { merchants: queued };
}

/** API-KB-023：还有问答关联这个产品时 409（删了会让那些问答失去适用范围，先改问答） */
export async function deleteProduct(ctx: MemberContext, id: string): Promise<void> {
  const row = await loadProduct(ctx.merchant.id, id);
  const [{ n }] = await db()
    .select({ n: count() })
    .from(schema.knowledgeQa)
    .where(and(eq(schema.knowledgeQa.merchantId, ctx.merchant.id), sql`${row.id}::uuid = any(${schema.knowledgeQa.productIds})`));
  if (n > 0) throw conflict(`有 ${n} 条问答关联这个产品，请先在问答里去掉它再删除。`, { qaCount: n }, "product_in_use");
  await db().transaction(async (tx) => {
    await lockProductMerchant(ctx.merchant.id, tx);
    // 关联到它的人工关联随产品一起删掉，重算让那些卖家 SKU 回到按物料编码对应
    await tx.delete(p).where(eq(p.id, row.id));
    await recomputeListings(ctx.merchant.id, tx);
    await audit(ctx.actor, { module: "reception", action: "product_deleted", summary: `删除产品「${row.code}」`, targetType: "product", targetId: row.id }, tx);
  });
}

/**
 * 重算本商户全部 product_listing.product_id：先取本店人工关联的产品，没有再按物料编码，都对不上置空；只改结果变了的行。
 * 去空白、转大写后有多个产品编码相同时不猜，按对不上处理，等人工关联。
 * 产品清单、人工关联、商品目录有变更后在同一事务里调用；不传 tx 时自己开事务。
 */
export async function recomputeListings(merchantId: string, tx?: Executor): Promise<void> {
  if (!tx) return db().transaction((t) => recomputeListings(merchantId, t));
  await lockProductMerchant(merchantId, tx);
  await tx.execute(sql`
    update product_listing pl set product_id = t.product_id
    from (
      select l.id, coalesce(bp.id, m.id) as product_id
      from product_listing l
      left join product_sku_binding b on b.merchant_id = ${merchantId} and b.shop_id = l.shop_id and b.sku = upper(trim(l.sku))
      left join product bp on bp.id = b.product_id and bp.merchant_id = ${merchantId}
      left join (
        select upper(trim(code)) as k, (array_agg(id))[1] as id
        from product where merchant_id = ${merchantId}
        group by upper(trim(code)) having count(*) = 1
      ) m on m.k = upper(trim(l.sku))
      where l.merchant_id = ${merchantId}
    ) t
    where pl.merchant_id = ${merchantId} and pl.id = t.id and pl.product_id is distinct from t.product_id`);
}

/**
 * 拉到商品目录后写对应关系：每个商品的每个卖家 SKU 一行，写完按人工关联、物料编码重算对应的产品；
 * 目录没被截断时删掉这家店本轮没出现的旧行（下架、删除、改了 SKU 的），人工关联不删。
 */
export async function writeListings(shop: Pick<ShopRow, "id" | "merchantId">, items: Array<Pick<ShopProduct, "productId" | "skus">>, truncated: boolean): Promise<void> {
  const pairs = items.flatMap((i) => [...new Set(i.skus.map((s) => s.trim()).filter(Boolean))].map((sku) => ({ externalProductId: i.productId, sku })));
  await db().transaction(async (tx) => {
    await lockProductMerchant(shop.merchantId, tx);
    const started = new Date();
    for (let i = 0; i < pairs.length; i += 500) {
      const values = pairs.slice(i, i + 500).map((x) => ({ merchantId: shop.merchantId, shopId: shop.id, externalProductId: x.externalProductId, sku: x.sku, updatedAt: started }));
      await tx
        .insert(pl)
        .values(values)
        .onConflictDoUpdate({ target: [pl.shopId, pl.externalProductId, pl.sku], set: { updatedAt: sql`excluded.updated_at` } });
    }
    if (!truncated) await tx.delete(pl).where(and(eq(pl.shopId, shop.id), lt(pl.updatedAt, started)));
    await recomputeListings(shop.merchantId, tx);
  });
}

/** API-KB-024：卖家 SKU 没对应到产品的平台商品，按店铺分组，最多 500 条 */
export async function unmappedListings(ctx: MemberContext): Promise<UnmappedListings> {
  const rows = await db()
    .select({ shopId: schema.shop.id, shopName: schema.shop.name, platform: schema.shop.platform, market: schema.shop.market, externalProductId: pl.externalProductId, sku: pl.sku, name: schema.productInfo.name })
    .from(pl)
    .innerJoin(schema.shop, eq(schema.shop.id, pl.shopId))
    .leftJoin(schema.productInfo, and(eq(schema.productInfo.shopId, pl.shopId), eq(schema.productInfo.externalProductId, pl.externalProductId)))
    .where(and(eq(pl.merchantId, ctx.merchant.id), isNull(pl.productId)))
    .orderBy(asc(schema.shop.name), asc(pl.sku))
    .limit(500);
  const [{ n }] = await db()
    .select({ n: count() })
    .from(pl)
    .where(and(eq(pl.merchantId, ctx.merchant.id), isNull(pl.productId)));
  const shops = new Map<string, UnmappedListings["shops"][number]>();
  for (const r of rows) {
    const g = shops.get(r.shopId) ?? { shop: { id: r.shopId, name: r.shopName, platform: r.platform, market: r.market }, items: [] };
    g.items.push({ externalProductId: r.externalProductId, sku: r.sku, name: r.name });
    shops.set(r.shopId, g);
  }
  return { shops: [...shops.values()], total: n };
}

/** 可以拉商品目录的店：已连接且授予了商品读取权限 */
async function catalogShops(merchantId: string): Promise<ShopRow[]> {
  const rows = await db()
    .select()
    .from(schema.shop)
    .where(and(eq(schema.shop.merchantId, merchantId), eq(schema.shop.status, "connected")));
  return rows.filter((s) => s.capabilities.productScope);
}

/** API-KB-025：排队重新拉各店商品目录（写对应关系）；导入产品清单后也会排一次 */
export async function queueListingSync(ctx: MemberContext): Promise<{ queuedShops: number }> {
  const shops = await catalogShops(ctx.merchant.id);
  if (shops.length) await enqueue("product.listing_sync", { merchantId: ctx.merchant.id }, { singletonKey: ctx.merchant.id });
  return { queuedShops: shops.length };
}

/** product.listing_sync：逐店强制刷新商品目录（catalog.ts 拉到后写 product_listing）；单店失败不影响其他店 */
export async function syncListings(data: Record<string, unknown>): Promise<void> {
  const merchantId = String(data.merchantId ?? "");
  if (!merchantId) return;
  const { shopProducts } = await import("./catalog");
  for (const shop of await catalogShops(merchantId)) {
    try {
      await shopProducts(shop, true);
    } catch (e) {
      console.log(JSON.stringify({ t: new Date().toISOString(), level: "warn", msg: "listing sync failed", shopId: shop.id, err: e instanceof Error ? e.message : String(e) }));
    }
  }
}

/**
 * 识别买家在问的产品（§12.8「问答检索」的产品过滤）：按优先级取第一个有结果的来源——
 * ① 最近消息里买家发的商品卡 → product_listing；② 该买家近 180 天本店订单的商品（卖家 SKU 有本店人工关联的只认关联的产品，其余按卖家 SKU = 物料编码，或平台商品 → product_listing）；
 * ③ 买家最近文字里出现的物料编码、产品名或别名（3 个字以上才比）。都没有返回空数组。
 */
export async function identifyProducts(input: IdentifyInput): Promise<string[]> {
  return (await identifyProductsWithBasis(input)).ids;
}

type IdentifyInput = { merchantId: string; shopId: string; buyerExternalId: string; productCardIds: string[]; buyerTexts: string[] };
/** 识别出的产品来自哪一处：商品卡、订单商品、消息文字；都没有为 null */
export type ProductBasis = "card" | "order" | "text" | null;

/** 同 identifyProducts，另给出依据（学习任务记「依据：…」） */
export async function identifyProductsWithBasis(input: IdentifyInput): Promise<{ ids: string[]; basis: ProductBasis }> {
  const viaListings = async (externalIds: string[]) => {
    if (!externalIds.length) return [];
    const rows = await db()
      .selectDistinct({ id: pl.productId })
      .from(pl)
      .where(and(eq(pl.merchantId, input.merchantId), eq(pl.shopId, input.shopId), inArray(pl.externalProductId, externalIds)));
    return rows.map((r) => r.id).filter((v): v is string => !!v);
  };
  const cards = await viaListings([...new Set(input.productCardIds.filter(Boolean))]);
  if (cards.length) return { ids: [...new Set(cards)], basis: "card" };

  const orders = await db()
    .select({ items: schema.order.items })
    .from(schema.order)
    .where(and(eq(schema.order.merchantId, input.merchantId), eq(schema.order.shopId, input.shopId), eq(schema.order.buyerExternalId, input.buyerExternalId), sql`${schema.order.platformCreatedAt} > now() - interval '180 days'`))
    .limit(10);
  const items = orders.flatMap((o) => o.items).map((i) => ({ sku: i.sellerSku ? normCode(i.sellerSku) : "", listingId: i.productId }));
  const skus = [...new Set(items.map((i) => i.sku).filter(Boolean))];
  // 本店人工关联优先：关联到的订单商品只认这一个产品，不再按编码或平台商品带出同一商品的其他规格
  const bound = skus.length
    ? await db()
        .select({ sku: sb.sku, id: sb.productId })
        .from(sb)
        .innerJoin(p, and(eq(p.id, sb.productId), eq(p.merchantId, sb.merchantId)))
        .where(and(eq(sb.merchantId, input.merchantId), eq(sb.shopId, input.shopId), inArray(sb.sku, skus)))
    : [];
  const manual = new Map(bound.map((r) => [r.sku, r.id]));
  const rest = items.filter((i) => !manual.has(i.sku));
  const codes = [...new Set(rest.map((i) => i.sku).filter(Boolean))];
  const bySku = codes.length
    ? (await db().select({ id: p.id }).from(p).where(and(eq(p.merchantId, input.merchantId), inArray(sql`upper(trim(${p.code}))`, codes)))).map((r) => r.id)
    : [];
  const byListing = await viaListings([...new Set(rest.map((i) => i.listingId).filter((v): v is string => !!v))]);
  const fromOrders = [...new Set([...manual.values(), ...bySku, ...byListing])];
  if (fromOrders.length) return { ids: fromOrders, basis: "order" };

  const text = input.buyerTexts.join("\n").toLowerCase();
  if (!text.trim()) return { ids: [], basis: null };
  const all = await db().select({ id: p.id, code: p.code, name: p.name, aliases: p.aliases }).from(p).where(eq(p.merchantId, input.merchantId)).limit(PRODUCT_LIMIT);
  const ids = all.filter((r) => [r.code, r.name, ...r.aliases].some((w) => charCount(w.trim()) >= 3 && text.includes(w.trim().toLowerCase()))).map((r) => r.id);
  return { ids, basis: ids.length ? "text" : null };
}
