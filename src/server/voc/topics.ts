// 买家之声跟踪专题（FLOW-VOC）：按一个产品、问题类别或市场，从起始周起逐周跟踪；结束跟踪后停在结束时最后一个完整周。
// 专题全商户共享，统计按查看人的范围算（组长只算负责店铺）；结束跟踪只有管理员和建专题的人能做。
// 报告可按日期筛：只看起止日与跟踪期重叠的日子，不改专题的起始周、结束时间，也不影响专题分享。
import { addWeeks, format, startOfWeek } from "date-fns";
import { and, desc, eq } from "drizzle-orm";
import { VOC_TOPIC_MAX_WEEKS, type VocTopic, type VocTopicBody, type VocTopicList, type VocTopicReport, type VocTopicReportQuery, type VocTopicTarget, type VocWeek } from "@/contracts/voc";
import type { MemberContext } from "@/server/auth/context";
import { audit } from "@/server/core/audit";
import { db, schema } from "@/server/db/client";
import { conflict, forbidden, notFound, validation } from "@/server/http/problem";
import { categoriesOf } from "@/server/issues/categories";
import { localDay, thisMonday, weeksBetween, weeksSpan } from "./calc";
import { topicDateWindow } from "./date-period";
import { aggregate, loadSegments, marketLabel, marketRefs, ordersByProduct, productRefs, rows, skuIndex, vocScope, type VocFilter, type VocScope } from "./service";

const T = schema.vocTopic;
type TopicRow = typeof T.$inferSelect;
type Names = { products: Map<string, string>; categories: Map<string, string> };

async function names(merchantId: string): Promise<Names> {
  const [products, categories] = await Promise.all([productRefs(merchantId), categoriesOf(merchantId)]);
  return { products: new Map(products.map((p) => [p.id, p.name])), categories: new Map(categories.map((c) => [c.id, c.name])) };
}

export function targetOf(row: TopicRow, n: Names): VocTopicTarget {
  if (row.productId) return { kind: "product", productId: row.productId, label: n.products.get(row.productId) ?? "产品" };
  if (row.categoryId) return { kind: "category", categoryId: row.categoryId, label: n.categories.get(row.categoryId) ?? "问题类别" };
  return { kind: "market", market: row.market!, label: marketLabel(row.market!) };
}

/** 分享网页上的筛选说明：只用产品、类别、市场名，不用专题标题 */
export function targetText(t: VocTopicTarget): string {
  return `${t.kind === "product" ? "产品" : t.kind === "category" ? "问题类别" : "市场"}：${t.label}`;
}

const filterOf = (row: TopicRow): VocFilter => (row.productId ? { productId: row.productId } : row.categoryId ? { categoryId: row.categoryId } : { market: row.market! });

const canStopTopic = (ctx: MemberContext, row: TopicRow) => !row.stoppedAt && (ctx.membership.role === "admin" || row.createdBy === ctx.membership.id);

function toTopic(ctx: MemberContext, row: TopicRow, n: Names, by: string | null): VocTopic {
  return {
    id: row.id,
    title: row.title,
    target: targetOf(row, n),
    fromWeek: row.fromWeek,
    createdBy: by,
    createdAt: row.createdAt.toISOString(),
    stoppedAt: row.stoppedAt?.toISOString() ?? null,
    canStop: canStopTopic(ctx, row),
  };
}

async function topicRows(merchantId: string, id?: string) {
  return db()
    .select({ topic: T, by: schema.user.name })
    .from(T)
    .leftJoin(schema.membership, eq(schema.membership.id, T.createdBy))
    .leftJoin(schema.user, eq(schema.user.id, schema.membership.userId))
    .where(and(eq(T.merchantId, merchantId), id ? eq(T.id, id) : undefined))
    .orderBy(desc(T.createdAt), desc(T.id));
}

async function loadTopic(merchantId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const [row] = await topicRows(merchantId, id);
  if (!row) throw notFound();
  return row;
}

export async function listVocTopics(ctx: MemberContext): Promise<VocTopicList> {
  const scope = vocScope(ctx);
  const [found, n] = await Promise.all([topicRows(scope.merchantId), names(scope.merchantId)]);
  return { items: found.map((r) => toTopic(ctx, r.topic, n, r.by)) };
}

export async function createVocTopic(ctx: MemberContext, body: VocTopicBody): Promise<VocTopic> {
  const scope = vocScope(ctx);
  const n = await names(scope.merchantId);
  const t = body.target;
  if (t.kind === "product" && !n.products.has(t.productId)) throw validation("产品不在产品清单里，请刷新后重选。", { "target.productId": "产品不存在" });
  if (t.kind === "category" && !n.categories.has(t.categoryId)) throw validation("问题类别不存在，请刷新后重选。", { "target.categoryId": "问题类别不存在" });
  if (t.kind === "market" && !(await marketRefs(scope)).some((m) => m.code === t.market)) throw validation("你负责的店铺里没有这个市场。", { "target.market": "市场不在范围内" });
  const monday = thisMonday(scope.tz);
  const from = startOfWeek(localDay(body.fromWeek, scope.tz), { weekStartsOn: 1 });
  if (from.getTime() > monday.getTime()) throw validation("起始周不能晚于本周。", { fromWeek: "起始周不能晚于本周" });
  if (from.getTime() < addWeeks(monday, -52).getTime()) throw validation("起始周最早是 52 周前。", { fromWeek: "起始周最早是 52 周前" });
  const fromWeek = format(from, "yyyy-MM-dd");
  const row = await db().transaction(async (tx) => {
    const [created] = await tx
      .insert(T)
      .values({
        merchantId: scope.merchantId,
        title: body.title,
        productId: t.kind === "product" ? t.productId : null,
        categoryId: t.kind === "category" ? t.categoryId : null,
        market: t.kind === "market" ? t.market : null,
        fromWeek,
        createdBy: ctx.membership.id,
      })
      .returning();
    await audit(ctx.actor, { module: "reception", action: "voc_topic_created", summary: `新建买家之声跟踪专题「${body.title}」`, targetType: "voc_topic", targetId: created.id }, tx);
    return created;
  });
  return toTopic(ctx, row, n, ctx.user.name);
}

/** 专题的周：从起始周到现在（或结束跟踪时）最后一个完整周，最多 VOC_TOPIC_MAX_WEEKS 周 */
export function topicWeeks(row: TopicRow, tz: string, now = new Date()): VocWeek[] {
  const until = row.stoppedAt && row.stoppedAt.getTime() < now.getTime() ? thisMonday(tz, row.stoppedAt) : thisMonday(tz, now);
  return weeksBetween(tz, row.fromWeek, until, VOC_TOPIC_MAX_WEEKS);
}

/** 专题统计：按给定范围（查看人或分享人的店铺）算；给了起止日只看与跟踪期的交集 */
export async function topicStats(scope: VocScope, row: TopicRow, now = new Date(), dates: VocTopicReportQuery = {}) {
  if ((dates.from === undefined) !== (dates.to === undefined)) throw validation("开始日和结束日要一起选。", { [dates.from === undefined ? "from" : "to"]: "要一起选" });
  const window = dates.from !== undefined && dates.to !== undefined ? topicDateWindow(row, scope.tz, dates.from, dates.to, now) : null;
  const weeks = window ? window.weeks : topicWeeks(row, scope.tz, now);
  if (weeks.length === 0) return { weeks, total: 0, weekly: [] as number[], categories: [], products: [], markets: [] };
  const span = window?.span ?? weeksSpan(weeks, scope.tz);
  const f = filterOf(row);
  const [{ segs }, idx] = await Promise.all([loadSegments(scope, span, undefined, now), skuIndex(scope.merchantId)]);
  const agg = aggregate(segs, weeks, f);
  const r = rows(agg, 0, weeks.length, await ordersByProduct(scope, span, idx, f.market));
  return { weeks, total: r.total, weekly: agg.total, categories: r.categories, products: r.products, markets: r.markets };
}

export async function vocTopicReport(ctx: MemberContext, id: string, q: VocTopicReportQuery = {}): Promise<VocTopicReport> {
  const scope = vocScope(ctx);
  const [row, n] = await Promise.all([loadTopic(scope.merchantId, id), names(scope.merchantId)]);
  const s = await topicStats(scope, row.topic, new Date(), q);
  return {
    topic: toTopic(ctx, row.topic, n, row.by),
    weeks: s.weeks,
    weekly: s.weekly,
    total: s.total,
    categories: s.categories,
    products: s.products,
    markets: s.markets,
    categoryNames: Object.fromEntries(n.categories),
    productNames: Object.fromEntries(n.products),
  };
}

export async function stopVocTopic(ctx: MemberContext, id: string): Promise<VocTopic> {
  const scope = vocScope(ctx);
  const row = await loadTopic(scope.merchantId, id);
  if (row.topic.stoppedAt) throw conflict("这个专题已经结束跟踪。", undefined, "voc_topic_stopped");
  if (!canStopTopic(ctx, row.topic)) throw forbidden("只有管理员和建这个专题的人能结束跟踪。", "voc_topic_not_owner");
  const updated = await db().transaction(async (tx) => {
    const [u] = await tx.update(T).set({ stoppedAt: new Date() }).where(eq(T.id, row.topic.id)).returning();
    await audit(ctx.actor, { module: "reception", action: "voc_topic_stopped", summary: `结束买家之声跟踪专题「${row.topic.title}」`, targetType: "voc_topic", targetId: u.id }, tx);
    return u;
  });
  return toTopic(ctx, updated, await names(scope.merchantId), row.by);
}
