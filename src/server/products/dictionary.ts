// 产品清单（API-KB-020 至 API-KB-025）：物料编码 → 官方产品名称（+ 别名）；平台商品先按本店人工关联（product_sku_binding），再按套装与物料编码（resolve.ts）对应到产品。
// 一款产品有几个规格或几个编码时各占一行，对外只列产品本身（parent_id 为空的行）；对应关系、问答与统计都落在产品上。
// 对应结果存在 product_listing.product_id：拉商品目录时写入（catalog.ts），目录、产品清单或人工关联变更时重算。比较卖家 SKU 与编码时去首尾空白、不分大小写。
// 改产品清单、人工关联、平台商品对应的写入都在事务里先拿 lockProductMerchant，同一商户串行。
import { and, asc, count, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import type { ShopProduct } from "@/contracts/conversations";
import { PRODUCT_ALIAS_MAX, PRODUCT_ALIASES_MAX, PRODUCT_ATTR_NAME_MAX, PRODUCT_ATTR_VALUE_MAX, PRODUCT_ATTRS_MAX, PRODUCT_CODE_LIMIT, PRODUCT_CODE_MAX, PRODUCT_IMPORT_ROWS_MAX, PRODUCT_LIMIT, PRODUCT_NAME_MAX, PRODUCT_SERIES_MAX, type Product, type ProductAttr, type ProductImportResult, type ProductKind, type ProductList, type ProductDetail, type ProductPatch, type UnmappedListings } from "@/contracts/products";
import { charCount } from "@/contracts/reception";
import type { MemberContext } from "@/server/auth/context";
import { audit } from "@/server/core/audit";
import { db, schema, type Executor } from "@/server/db/client";
import { conflict, notAllowed, notFound } from "@/server/http/problem";
import { enqueue } from "@/server/jobs/boss";
import type { ShopRow } from "@/server/platforms/clients";
import { familySql, loadResolver } from "./family";
import { productUrl } from "./info";
import { bundlesWith, variantView, variantsOf } from "./library";
import { normCode } from "./resolve";

export { normCode };

const p = schema.product;
const pl = schema.productListing;
const sb = schema.productSkuBinding;
type ProductRow = typeof p.$inferSelect;

/** 同一商户的产品清单、人工关联、平台商品对应串行写入：在事务里先拿这把锁，再读对应关系；事务结束自动释放，同一事务里重复拿不等待 */
export async function lockProductMerchant(merchantId: string, tx: Executor): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`product:${merchantId}`}))`);
}

/** rows 是产品本身的行；编码与平台商品数把它的规格行一起算 */
async function productViews(rows: ProductRow[]): Promise<Product[]> {
  if (rows.length === 0) return [];
  const merchantId = rows[0].merchantId;
  const ids = new Set(rows.map((r) => r.id));
  const [counts, codes] = await Promise.all([
    db()
      .select({ id: sql<string>`coalesce(${p.parentId}, ${p.id})`, n: count() })
      .from(pl)
      .innerJoin(p, eq(p.id, pl.productId))
      .where(eq(pl.merchantId, merchantId))
      .groupBy(sql`1`),
    db().select({ id: p.id, parentId: p.parentId, code: p.code }).from(p).where(and(eq(p.merchantId, merchantId), eq(p.codeHidden, false))).orderBy(asc(p.sort), asc(p.code)),
  ]);
  const n = new Map(counts.map((c) => [c.id, c.n]));
  const codesOf = new Map<string, string[]>();
  for (const c of codes) {
    const root = c.parentId ?? c.id;
    if (ids.has(root)) codesOf.set(root, [...(codesOf.get(root) ?? []), c.code]);
  }
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    aliases: r.aliases,
    series: r.series,
    category: r.category,
    listingCount: n.get(r.id) ?? 0,
    kind: r.kind,
    accessoryInBundle: r.accessoryInBundle,
    codes: codesOf.get(r.id) ?? [r.code],
    points: r.points,
    params: r.params,
    dontSay: r.dontSay,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt?.toISOString() ?? null,
  }));
}

export async function listProducts(ctx: MemberContext, query: { q?: string }): Promise<ProductList> {
  const all = and(eq(p.merchantId, ctx.merchant.id), isNull(p.parentId));
  const where = [all];
  if (query.q) {
    const like = `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push(sql`(${p.name} ilike ${like} or array_to_string(${p.aliases}, ' ') ilike ${like} or exists (select 1 from product f where coalesce(f.parent_id, f.id) = ${p.id} and f.code ilike ${like}))`);
  }
  const rows = await db().select().from(p).where(and(...where)).orderBy(asc(p.code)).limit(PRODUCT_LIMIT);
  const [{ n }] = await db().select({ n: count() }).from(p).where(all);
  return { items: await productViews(rows), total: n, limit: PRODUCT_LIMIT };
}

type ParsedRow = { line: number; code: string; name: string; aliases: string[] | null; attrs?: ProductAttr[]; series?: string; kind?: ProductKind };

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

const KINDS: Record<string, ProductKind> = { 主产品: "main", 配件: "accessory" };

/** 规格列「颜色:黑色;尺码:XL」：每段一个属性，名称不能重复；写错时返回原因 */
function parseAttrs(cell: string): ProductAttr[] | string {
  const attrs: ProductAttr[] = [];
  for (const part of cell.split(/[;；]/).map((x) => x.trim()).filter(Boolean)) {
    const at = part.search(/[:：]/);
    const [name, value] = at < 0 ? ["", ""] : [part.slice(0, at).trim(), part.slice(at + 1).trim()];
    if (!name || !value) return "规格要写成「颜色:黑色;尺码:XL」这样";
    if (charCount(name) > PRODUCT_ATTR_NAME_MAX || charCount(value) > PRODUCT_ATTR_VALUE_MAX) return `规格名称最多 ${PRODUCT_ATTR_NAME_MAX} 个字，取值最多 ${PRODUCT_ATTR_VALUE_MAX} 个字`;
    if (attrs.some((a) => a.name === name)) return `规格「${name}」写了两次`;
    attrs.push({ name, value });
  }
  return attrs.length > PRODUCT_ATTRS_MAX ? `规格最多 ${PRODUCT_ATTRS_MAX} 项` : attrs;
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
    const [code = "", name = "", aliasCell, attrCell, seriesCell, kindCell] = cells;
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
    const attrs = attrCell ? parseAttrs(attrCell) : undefined;
    if (typeof attrs === "string") {
      errors.push({ line, message: attrs });
      continue;
    }
    if (seriesCell && charCount(seriesCell) > PRODUCT_SERIES_MAX) {
      errors.push({ line, message: `系列最多 ${PRODUCT_SERIES_MAX} 个字` });
      continue;
    }
    if (kindCell && !KINDS[kindCell]) {
      errors.push({ line, message: "类型只能写「主产品」或「配件」" });
      continue;
    }
    seen.set(key, line);
    rows.push({ line, code, name, aliases, ...(attrs?.length ? { attrs } : {}), ...(seriesCell ? { series: seriesCell } : {}), ...(kindCell ? { kind: KINDS[kindCell] } : {}) });
  }
  return { rows, skipped, errors };
}

type Draft = Pick<ProductRow, "code" | "name" | "aliases" | "attrs" | "series" | "kind" | "parentId">;
const draftOf = (r: Draft): Draft => ({ code: r.code, name: r.name, aliases: r.aliases, attrs: r.attrs, series: r.series, kind: r.kind, parentId: r.parentId });

/**
 * API-KB-021：按编码新增或更新；别名、规格、系列、类型列为空时保留原有内容；超过 2,000 行 422。
 * 填了规格的行，名称相同的归成一款：清单里已有同名的多规格产品就归进去，否则第一行作产品。系列、类型、别名记在产品上。
 * 已经归在一款里的行，没填规格时不改名称（ERP 里的名称常常是分规格写的）
 */
export async function importProducts(ctx: MemberContext, text: string): Promise<ProductImportResult> {
  const parsed = parseProductImport(text);
  if (parsed.rows.length + parsed.errors.length > PRODUCT_IMPORT_ROWS_MAX) throw notAllowed(`一次最多导入 ${PRODUCT_IMPORT_ROWS_MAX.toLocaleString("en-US")} 行，请分批导入。`, "too_many_rows");
  const merchantId = ctx.merchant.id;
  let created = 0;
  let updated = 0;
  let skipped = parsed.skipped;
  await db().transaction(async (tx) => {
    await lockProductMerchant(merchantId, tx);
    const existing = await tx.select().from(p).where(eq(p.merchantId, merchantId)).orderBy(asc(p.sort), asc(p.code));
    const byCode = new Map(existing.map((r) => [normCode(r.code), r]));
    const fresh = parsed.rows.filter((r) => !byCode.has(normCode(r.code)));
    if (existing.length + fresh.length > PRODUCT_CODE_LIMIT) throw notAllowed(`产品清单最多 ${PRODUCT_CODE_LIMIT.toLocaleString("en-US")} 个编码。`, "product_limit");
    // 先在内存里算好每一行的结果，再写变了的行
    const rows = new Map<string, Draft>(existing.map((r) => [r.id, draftOf(r)]));
    const idOf = new Map<string, string>(existing.map((r) => [normCode(r.code), r.id]));
    for (const r of fresh) {
      const id = uuidv7();
      idOf.set(normCode(r.code), id);
      rows.set(id, { code: r.code, name: r.name, aliases: [], attrs: [], series: null, kind: "main", parentId: null });
    }
    const children = new Map<string, Set<string>>();
    for (const [id, r] of rows) if (r.parentId) children.set(r.parentId, (children.get(r.parentId) ?? new Set()).add(id));
    const move = (id: string, parentId: string | null) => {
      const r = rows.get(id)!;
      if (r.parentId) children.get(r.parentId)?.delete(id);
      r.parentId = parentId;
      if (parentId) children.set(parentId, (children.get(parentId) ?? new Set()).add(id));
    };
    const groups = new Map<string, string[]>();
    for (const r of parsed.rows) {
      const id = idOf.get(normCode(r.code))!;
      const row = rows.get(id)!;
      if (r.attrs || (!row.parentId && !children.get(id)?.size)) row.name = r.name;
      if (!r.attrs) continue;
      row.attrs = r.attrs;
      groups.set(r.name, [...(groups.get(r.name) ?? []), id]);
    }
    for (const [name, ids] of groups) {
      const mine = new Set(ids);
      const root = [...rows].find(([id, r]) => !r.parentId && r.name === name && (mine.has(id) || r.attrs.length > 0 || Boolean(children.get(id)?.size)))?.[0] ?? ids[0];
      move(root, null);
      for (const id of ids) {
        if (id === root) continue;
        for (const c of [...(children.get(id) ?? [])]) move(c, root);
        move(id, root);
      }
    }
    // 别名、系列、类型属于产品：写在规格行上的记到它的产品
    for (const r of parsed.rows) {
      const id = idOf.get(normCode(r.code))!;
      const root = rows.get(rows.get(id)!.parentId ?? id)!;
      if (r.aliases) root.aliases = r.aliases;
      if (r.series) root.series = r.series;
      if (r.kind) root.kind = r.kind;
    }
    if ([...rows.values()].filter((r) => !r.parentId).length > PRODUCT_LIMIT) throw notAllowed(`产品清单最多 ${PRODUCT_LIMIT.toLocaleString("en-US")} 个。`, "product_limit");

    const inserts = fresh.map((r, i) => ({ id: idOf.get(normCode(r.code))!, merchantId, sort: (existing.at(-1)?.sort ?? 0) + i + 1, ...rows.get(idOf.get(normCode(r.code))!)! }));
    // 产品在前、规格行在后：规格行要指到已经写进去的产品
    inserts.sort((a, b) => Number(Boolean(a.parentId)) - Number(Boolean(b.parentId)));
    for (let i = 0; i < inserts.length; i += 500) await tx.insert(p).values(inserts.slice(i, i + 500));
    created = inserts.length;
    const changed = new Set(existing.filter((r) => JSON.stringify(draftOf(r)) !== JSON.stringify(rows.get(r.id))).map((r) => r.id));
    for (const id of changed) await tx.update(p).set({ ...rows.get(id)!, updatedAt: new Date() }).where(eq(p.id, id));
    updated = changed.size;
    skipped += parsed.rows.filter((r) => byCode.has(normCode(r.code)) && !changed.has(idOf.get(normCode(r.code))!)).length;
    await recomputeListings(merchantId, tx);
    await audit(ctx.actor, { module: "reception", action: "products_imported", summary: `导入产品清单：新增 ${created}、更新 ${updated}`, targetType: "merchant", targetId: merchantId, data: { created, updated, skipped, errors: parsed.errors.length } }, tx);
  });
  return { created, updated, skipped, errors: parsed.errors };
}

/** 一款产品；编号指着它的某个规格行时也给产品本身 */
async function loadProduct(merchantId: string, id: string): Promise<ProductRow> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const rows = await db()
    .select()
    .from(p)
    .where(and(eq(p.merchantId, merchantId), or(eq(p.id, id), eq(p.id, sql`(select parent_id from product where id = ${id})`))));
  const row = rows.find((r) => !r.parentId) ?? rows[0];
  if (!row) throw notFound("产品不存在或已删除。");
  return row;
}

/** API-KB-022：改名称、别名、系列、类目、类型与档案，不传的字段不改；编码不能改 */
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
      ...(body.kind !== undefined ? { kind: body.kind } : {}),
      ...(body.accessoryInBundle !== undefined ? { accessoryInBundle: body.accessoryInBundle } : {}),
      updatedAt: new Date(),
    })
    .where(eq(p.id, row.id))
    .returning();
  // 主产品还是配件会改变套装算到谁头上
  if (body.kind !== undefined || body.accessoryInBundle !== undefined) await recomputeListings(ctx.merchant.id);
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

/** 产品详情最多列多少条平台商品 */
const LISTINGS_SHOWN = 500;

/**
 * API-KB-054：产品档案、常见问题（关联这个产品的已发布问答）与商品明细。全部成员可读；员工只列负责店铺的商品。
 * 价格取商品信息缓存（product_info）的价格区间与币种；在售 = 最近一次目录同步里还在、商品信息可取（每天 08:30 由 product.daily_sync 刷新）
 */
export async function productDetail(ctx: MemberContext, id: string): Promise<ProductDetail> {
  const row = await loadProduct(ctx.merchant.id, id);
  const pi = schema.productInfo;
  const [qa, listings, variants, bundles, resolver] = await Promise.all([
    db()
      .select({ id: schema.knowledgeQa.id, questions: schema.knowledgeQa.questions })
      .from(schema.knowledgeQa)
      .where(and(eq(schema.knowledgeQa.merchantId, ctx.merchant.id), eq(schema.knowledgeQa.status, "published"), sql`${schema.knowledgeQa.productIds} && ${await familySql(ctx.merchant.id, [row.id])}`))
      .limit(50),
    db()
      .select({
        shopId: pl.shopId,
        shopName: schema.shop.name,
        platform: schema.shop.platform,
        market: schema.shop.market,
        externalShopId: schema.shop.externalShopId,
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
      .limit(LISTINGS_SHOWN),
    variantsOf(ctx, row.id),
    bundlesWith(ctx, row.id),
    loadResolver(ctx.merchant.id),
  ]);
  const variantOf = (sku: string) => {
    const hit = resolver.resolve(sku);
    if (hit?.type !== "single" || resolver.root(hit.id) !== row.id) return null;
    return variants.find((v) => v.rowIds.includes(hit.id))?.id ?? null;
  };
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
      variantId: variantOf(l.sku),
      url: productUrl(l, l.externalProductId),
      title: l.title ?? null,
      price: price(l.priceMin ?? null, l.priceMax ?? null, l.currency ?? null),
      onSale: l.status !== "unavailable",
      syncedAt: l.syncedAt.toISOString(),
    })),
    variants: variants.map(variantView),
    bundles,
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

/** API-KB-023：连同它的各规格、各编码一起删。还有问答关联，或有保存过的套装装着它时 409（删了会让它们失去内容，先改那边） */
export async function deleteProduct(ctx: MemberContext, id: string): Promise<void> {
  const row = await loadProduct(ctx.merchant.id, id);
  const [{ n }] = await db()
    .select({ n: count() })
    .from(schema.knowledgeQa)
    .where(and(eq(schema.knowledgeQa.merchantId, ctx.merchant.id), sql`${schema.knowledgeQa.productIds} && ${await familySql(ctx.merchant.id, [row.id])}`));
  if (n > 0) throw conflict(`有 ${n} 条问答关联这个产品，请先在问答里去掉它再删除。`, { qaCount: n }, "product_in_use");
  const family = (await db().select({ id: p.id }).from(p).where(or(eq(p.id, row.id), eq(p.parentId, row.id)))).map((r) => r.id);
  const b = schema.productBundle;
  const inside = (await db().select({ sku: b.sku, items: b.items }).from(b).where(eq(b.merchantId, ctx.merchant.id))).filter((x) => x.items.some((i) => family.includes(i.productId)));
  if (inside.length) throw conflict(`有 ${inside.length} 个套装装着这个产品（${inside.slice(0, 3).map((x) => x.sku).join("、")}），请先在套装里去掉它再删除。`, { bundleCount: inside.length }, "product_in_use");
  await db().transaction(async (tx) => {
    await lockProductMerchant(ctx.merchant.id, tx);
    // 关联到它的人工关联随产品一起删掉，重算让那些卖家 SKU 回到按物料编码对应
    await tx.delete(p).where(inArray(p.id, family));
    await recomputeListings(ctx.merchant.id, tx);
    await audit(ctx.actor, { module: "reception", action: "product_deleted", summary: `删除产品「${row.code}」`, targetType: "product", targetId: row.id }, tx);
  });
}

/**
 * 重算本商户全部 product_listing.product_id：先取本店人工关联的产品，没有再按套装与物料编码（套装取第一个主产品），都对不上置空；只改结果变了的行。
 * 记的都是产品本身，不是规格行。去空白、转大写后有多个产品编码相同时不猜，按对不上处理，等人工关联。
 * 产品清单、人工关联、套装、商品目录有变更后在同一事务里调用；不传 tx 时自己开事务。
 */
export async function recomputeListings(merchantId: string, tx?: Executor): Promise<void> {
  if (!tx) return db().transaction((t) => recomputeListings(merchantId, t));
  await lockProductMerchant(merchantId, tx);
  const [resolver, skus] = await Promise.all([loadResolver(merchantId, tx), tx.selectDistinct({ sku: pl.sku }).from(pl).where(eq(pl.merchantId, merchantId))]);
  const hits = skus.flatMap(({ sku }) => {
    const [id] = resolver.products(sku);
    return id ? [{ sku, id }] : [];
  });
  await tx.execute(sql`
    update product_listing pl set product_id = t.product_id
    from (
      select l.id, coalesce(bp.parent_id, bp.id, m.id) as product_id
      from product_listing l
      left join product_sku_binding b on b.merchant_id = ${merchantId} and b.shop_id = l.shop_id and b.sku = upper(trim(l.sku))
      left join product bp on bp.id = b.product_id and bp.merchant_id = ${merchantId}
      left join jsonb_to_recordset(${JSON.stringify(hits)}::jsonb) as m(sku text, id uuid) on m.sku = l.sku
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
 * ① 最近消息里买家发的商品卡 → product_listing；② 该买家近 180 天本店订单的商品（卖家 SKU 有本店人工关联的只认关联的产品，其余按套装与物料编码，或平台商品 → product_listing）；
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
        .select({ sku: sb.sku, id: sql<string>`coalesce(${p.parentId}, ${p.id})` })
        .from(sb)
        .innerJoin(p, and(eq(p.id, sb.productId), eq(p.merchantId, sb.merchantId)))
        .where(and(eq(sb.merchantId, input.merchantId), eq(sb.shopId, input.shopId), inArray(sb.sku, skus)))
    : [];
  const manual = new Map(bound.map((r) => [r.sku, r.id]));
  const rest = items.filter((i) => !manual.has(i.sku));
  const codes = [...new Set(rest.map((i) => i.sku).filter(Boolean))];
  const resolver = codes.length ? await loadResolver(input.merchantId) : null;
  const bySku = resolver ? codes.flatMap((c) => resolver.products(c)) : [];
  const byListing = await viaListings([...new Set(rest.map((i) => i.listingId).filter((v): v is string => !!v))]);
  const fromOrders = [...new Set([...manual.values(), ...bySku, ...byListing])];
  if (fromOrders.length) return { ids: fromOrders, basis: "order" };

  const text = input.buyerTexts.join("\n").toLowerCase();
  if (!text.trim()) return { ids: [], basis: null };
  const all = await db().select({ id: sql<string>`coalesce(${p.parentId}, ${p.id})`, code: p.code, name: p.name, aliases: p.aliases }).from(p).where(eq(p.merchantId, input.merchantId)).limit(PRODUCT_CODE_LIMIT);
  const ids = [...new Set(all.filter((r) => [r.code, r.name, ...r.aliases].some((w) => charCount(w.trim()) >= 3 && text.includes(w.trim().toLowerCase()))).map((r) => r.id))];
  return { ids, basis: ids.length ? "text" : null };
}
