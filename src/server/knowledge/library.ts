// 知识库只读视图（REQ-OPS-003）：全部成员可看，只列已发布、适用本人可服务站点的问答与经验卡。
// 可服务站点 = 本人负责且没断开的店铺的站点，管理员不限；没有这样的店铺什么都看不到，店铺站点知识库都不认得时只看适用全部站点的。
import { and, desc, eq, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import { zUuid } from "@/contracts/common";
import { KNOWLEDGE_MARKETS, type KnowledgeMarket } from "@/contracts/knowledge";
import type { LibraryCard, LibraryPage, LibraryProduct, LibraryQaPage, LibraryQuery } from "@/contracts/knowledge-library";
import { ownLangs } from "@/contracts/reception";
import type { MemberContext } from "@/server/auth/context";
import { db, schema } from "@/server/db/client";
import { Problem } from "@/server/http/problem";
import { qaMatches } from "./qa";
import { cardContentOf } from "./card-store";

const q = schema.knowledgeQa;
const c = schema.experienceCard;

/** 本人可服务的范围：hasShops = 有没断开的负责店铺；markets = 其中知识库认得的站点，null = 不限 */
export async function serviceScope(ctx: MemberContext): Promise<{ hasShops: boolean; markets: KnowledgeMarket[] | null }> {
  if (ctx.shopIds === null) return { hasShops: true, markets: null };
  if (ctx.shopIds.length === 0) return { hasShops: false, markets: [] };
  const rows = await db()
    .selectDistinct({ market: schema.shop.market })
    .from(schema.shop)
    .where(and(eq(schema.shop.merchantId, ctx.merchant.id), inArray(schema.shop.id, ctx.shopIds), ne(schema.shop.status, "disconnected")));
  const known = new Set<string>(KNOWLEDGE_MARKETS.filter((m) => m !== "ALL"));
  return { hasShops: rows.length > 0, markets: [...new Set(rows.map((r) => r.market.toUpperCase()))].filter((m): m is KnowledgeMarket => known.has(m)).sort() };
}

/** 适用全部站点，或适用本人任一站点 */
function marketWhere(col: typeof q.markets | typeof c.markets, markets: KnowledgeMarket[]): SQL {
  return or(sql`${col} @> '["ALL"]'::jsonb`, ...markets.map((m) => sql`${col} @> ${JSON.stringify([m])}::jsonb`))!;
}

const like = (s: string) => `%${s.replace(/[\\%_]/g, (x) => `\\${x}`)}%`;
const stagesOf = (stage: NonNullable<LibraryQuery["stage"]>) => (stage === "any" ? ["any" as const] : [stage, "any" as const]);

const sortKey = (t: typeof q | typeof c) => sql<string>`to_char(coalesce(${t.updatedAt}, ${t.createdAt}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')`;
const encodeCursor = (at: string, id: string) => Buffer.from(JSON.stringify([at, id])).toString("base64url");
function cursorWhere(t: typeof q | typeof c, cursor: string): SQL {
  try {
    const [at, id] = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown[];
    // 格式对但日期不存在（13 月、2 月 30 日）的也挡在这里，免得到数据库报 500：截到秒往返一次应原样不变，无效日期在 toISOString 抛错
    if (typeof at === "string" && /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/.test(at) && new Date(`${at.slice(0, 19)}Z`).toISOString().slice(0, 19) === at.slice(0, 19) && typeof id === "string" && zUuid.safeParse(id).success) {
      return sql`(coalesce(${t.updatedAt}, ${t.createdAt}), ${t.id}) < (${at}::timestamp at time zone 'UTC', ${id}::uuid)`;
    }
  } catch {}
  throw new Problem("validation", { detail: "分页参数无效，请刷新后重试。" });
}

async function productNames(merchantId: string, ids: string[]): Promise<Map<string, LibraryProduct>> {
  if (ids.length === 0) return new Map();
  const rows = await db()
    .select({ id: schema.product.id, name: schema.product.name })
    .from(schema.product)
    .where(and(eq(schema.product.merchantId, merchantId), inArray(schema.product.id, ids)));
  return new Map(rows.map((p) => [p.id, p]));
}

const pick = (ids: string[], of: Map<string, LibraryProduct>) => ids.map((id) => of.get(id)).filter((p): p is LibraryProduct => !!p);

/** 缺这种语言版本：没有这个语言的版本，或只有被组长退回的（REQ-KB-017） */
const missingLang = (lang: string) => sql`not exists (select 1 from jsonb_array_elements(${q.answerVariants}) v where v->>'lang' = ${lang} and coalesce(v->>'status', 'live') <> 'returned')`;

/** 只读视图的问答（API：GET /api/v1/knowledge/library/qa）；第一页另带全部与缺各语言版本的数量 */
export async function libraryQa(ctx: MemberContext, query: LibraryQuery): Promise<LibraryQaPage> {
  const { hasShops, markets } = await serviceScope(ctx);
  if (!hasShops) return { items: [], hasShops, markets: [], nextCursor: null };
  const base: SQL[] = [eq(q.merchantId, ctx.merchant.id), eq(q.status, "published")];
  if (markets) base.push(marketWhere(q.markets, markets));
  if (query.stage) base.push(inArray(q.stage, stagesOf(query.stage)));
  if (query.q) base.push(qaMatches(query.q));
  const where = [...base];
  if (query.id) where.push(eq(q.id, query.id));
  if (query.missing) where.push(missingLang(query.missing));
  if (query.cursor) where.push(cursorWhere(q, query.cursor));
  const langs = ownLangs(markets ?? []);
  const counts =
    query.cursor || query.id
      ? undefined
      : await db()
          .select({ all: sql<number>`count(*)::int`, ...Object.fromEntries(langs.map((l) => [l, sql<number>`count(*) filter (where ${missingLang(l)})::int`])) })
          .from(q)
          .where(and(...base))
          .then(([r]) => ({ all: r.all, missing: Object.fromEntries(langs.map((l) => [l, (r as Record<string, number>)[l]])) }));
  const rows = await db()
    .select({ row: q, at: sortKey(q) })
    .from(q)
    .where(and(...where))
    .orderBy(desc(sql`coalesce(${q.updatedAt}, ${q.createdAt})`), desc(q.id))
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  const products = await productNames(ctx.merchant.id, [...new Set(page.flatMap((r) => r.row.productIds))]);
  const last = page[page.length - 1];
  return {
    items: page.map(({ row }) => ({
      id: row.id,
      questions: row.questions,
      answer: row.answer,
      answerVariants: row.answerVariants,
      products: pick(row.productIds, products),
      stage: row.stage,
      markets: row.markets,
      tags: row.tags,
    })),
    hasShops,
    markets,
    nextCursor: rows.length > query.limit && last ? encodeCursor(last.at, last.row.id) : null,
    ...(counts ? { counts } : {}),
  };
}

/** 只读视图的经验卡（API：GET /api/v1/knowledge/library/cards）：步骤上挂的问答同样只留已发布、本人站点可用的 */
export async function libraryCards(ctx: MemberContext, query: LibraryQuery): Promise<LibraryPage<LibraryCard>> {
  const { hasShops, markets } = await serviceScope(ctx);
  if (!hasShops) return { items: [], hasShops, markets: [], nextCursor: null };
  const where: SQL[] = [eq(c.merchantId, ctx.merchant.id), eq(c.status, "published")];
  if (markets) where.push(marketWhere(c.markets, markets));
  if (query.id) where.push(eq(c.id, query.id));
  if (query.stage) where.push(inArray(c.stage, stagesOf(query.stage)));
  if (query.q) where.push(sql`(${c.title} ilike ${like(query.q)} or array_to_string(${c.conditions}, ' ') ilike ${like(query.q)} or jsonb_path_query_array(${c.steps}, '$[*].text')::text ilike ${like(query.q)})`);
  if (query.cursor) where.push(cursorWhere(c, query.cursor));
  const rows = await db()
    .select({ row: c, at: sortKey(c) })
    .from(c)
    .where(and(...where))
    .orderBy(desc(sql`coalesce(${c.updatedAt}, ${c.createdAt})`), desc(c.id))
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit).map((r) => ({ ...r, content: cardContentOf(r.row) }));
  const qaIds = [...new Set(page.flatMap((r) => r.content.qaIds))];
  const qaWhere: SQL[] = [eq(q.merchantId, ctx.merchant.id), eq(q.status, "published")];
  if (markets) qaWhere.push(marketWhere(q.markets, markets));
  const [products, qaRows] = await Promise.all([
    productNames(ctx.merchant.id, [...new Set(page.flatMap((r) => r.content.productIds))]),
    qaIds.length
      ? db()
          .select({ id: q.id, questions: q.questions, variants: q.answerVariants })
          .from(q)
          .where(and(inArray(q.id, qaIds), ...qaWhere))
      : [],
  ]);
  const qaOf = new Map(qaRows.map((r) => [r.id, { id: r.id, question: r.questions[0] ?? "", langs: r.variants.map((v) => v.lang) }]));
  const last = page[page.length - 1];
  return {
    items: page.map(({ row, content }) => {
      const steps = content.steps.map((s) => ({ ...s, qaIds: s.qaIds.filter((id) => qaOf.has(id)) }));
      return {
        id: row.id,
        title: content.title,
        products: pick(content.productIds, products),
        stage: content.stage,
        markets: content.markets,
        tags: content.tags,
        conditions: content.conditions,
        conditionMode: content.conditionMode,
        steps,
        qa: [...new Set(steps.flatMap((s) => s.qaIds))].map((id) => qaOf.get(id)!),
        tips: content.tips,
      };
    }),
    hasShops,
    markets,
    nextCursor: rows.length > query.limit && last ? encodeCursor(last.at, last.row.id) : null,
  };
}
