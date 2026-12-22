// 一款产品的几行（规格、编码）归到产品本身。历史引用（问答、经验卡、学习任务、买家之声的纠错与事项）可能指着其中一个规格行，读的时候在这里换成产品。
import { and, eq, inArray, isNotNull, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, schema, type Executor } from "@/server/db/client";
import { buildResolver, type Resolver } from "./resolve";

const p = schema.product;
const parent = alias(p, "product_parent");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ProductLabel = { id: string; code: string; name: string };

/** 引用里的产品编号 → 产品（规格行换成它的产品）；labelsOf 按先后取并去重 */
export async function productLabels(ids: string[], ex: Executor = db()): Promise<Map<string, ProductLabel>> {
  const list = [...new Set(ids)];
  if (!list.length) return new Map();
  const rows = await ex
    .select({ ref: p.id, id: sql<string>`coalesce(${parent.id}, ${p.id})`, code: sql<string>`coalesce(${parent.code}, ${p.code})`, name: sql<string>`coalesce(${parent.name}, ${p.name})` })
    .from(p)
    .leftJoin(parent, eq(parent.id, p.parentId))
    .where(inArray(p.id, list));
  return new Map(rows.map(({ ref, ...x }) => [ref, x]));
}
export const labelsOf = <T extends { id: string }>(ids: string[], of: Map<string, T>): T[] => [...new Map(ids.flatMap((id) => (of.has(id) ? [[of.get(id)!.id, of.get(id)!] as const] : []))).values()];

/**
 * 和这几款产品有关的全部行编号（uuid[] 字面量）：产品本身加它的各规格行，用来和存下的 product_ids 求交集。
 * 先查出来再拼成字面量，不写成子查询：向量检索的 SQL 里带子查询时，库会改走近似索引，漏掉本该召回的
 */
export async function familySql(merchantId: string, ids: string[]): Promise<SQL> {
  const list = ids.filter((id) => UUID.test(id));
  const family = list.length
    ? (await db().execute<{ id: string }>(sql`
        select f.id from product f where f.merchant_id = ${merchantId}
          and coalesce(f.parent_id, f.id) in (select coalesce(s.parent_id, s.id) from product s where s.id in (${sql.join(list.map((id) => sql`${id}::uuid`), sql`, `)}))`)).rows.map((r) => r.id)
    : [];
  return sql.raw(`'{${[...new Set([...list, ...family])].join(",")}}'::uuid[]`);
}

/** 规格行 → 产品；只含有上级的行 */
export async function productRoots(merchantId: string, ex: Executor = db()): Promise<Map<string, string>> {
  const rows = await ex.select({ id: p.id, parentId: p.parentId }).from(p).where(and(eq(p.merchantId, merchantId), isNotNull(p.parentId)));
  return new Map(rows.map((r) => [r.id, r.parentId!]));
}
/** 只查给定的几个编号，返回其中的规格行 → 产品 */
export async function rootsOfRefs(merchantId: string, ids: string[]): Promise<Map<string, string>> {
  const rows = await db().select({ id: p.id, parentId: p.parentId }).from(p).where(and(eq(p.merchantId, merchantId), isNotNull(p.parentId), inArray(p.id, ids)));
  return new Map(rows.map((r) => [r.id, r.parentId!]));
}
export const rootOf = (roots: ReadonlyMap<string, string>, id: string) => roots.get(id) ?? id;
/** 买家之声的行键里的产品编号换成产品（cell:<类别>:<产品>、product:<产品>、feature:<功能>:<产品>） */
export const rootKey = (roots: ReadonlyMap<string, string>, key: string) => key.split(":").map((x) => rootOf(roots, x)).join(":");
/** 同一行问题存过的几种键：产品合并之前建的事项，键里可能是现在的某个规格行 */
export function keyAliases(roots: ReadonlyMap<string, string>, key: string): string[] {
  const main = rootKey(roots, key);
  return [main, ...[...roots].filter(([, root]) => main.includes(root)).map(([id, root]) => main.replace(root, id))];
}

/** 查询里的产品编号（旧链接可能指着规格行）换成产品，重复的只留一个 */
export async function withRootProducts<T extends object>(merchantId: string, q: T): Promise<T> {
  const { productId, productIds, key } = q as { productId?: string; productIds?: string[]; key?: string };
  if (!productId && !productIds?.length && !key) return q;
  const roots = await productRoots(merchantId);
  if (!roots.size) return q;
  return {
    ...q,
    ...(productId ? { productId: rootOf(roots, productId) } : {}),
    ...(productIds ? { productIds: [...new Set(productIds.map((id) => rootOf(roots, id)))] } : {}),
    ...(key ? { key: rootKey(roots, key) } : {}),
  };
}

/** 本商户的产品清单和套装表，做成认卖家 SKU 用的对照 */
export async function loadResolver(merchantId: string, ex: Executor = db()): Promise<Resolver> {
  const b = schema.productBundle;
  const [rows, bundles] = await Promise.all([
    ex.select({ id: p.id, code: p.code, parentId: p.parentId, kind: p.kind, accessoryInBundle: p.accessoryInBundle }).from(p).where(eq(p.merchantId, merchantId)),
    ex.select({ sku: b.sku, items: b.items }).from(b).where(eq(b.merchantId, merchantId)),
  ]);
  return buildResolver(rows, bundles);
}
