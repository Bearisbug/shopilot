// 买家之声分享网页（FLOW-VOC、REQ-OPS-002）：组长、管理员把汇总或跟踪专题生成免登录链接，对方只看脱敏汇总，可随时停止。
// 网页内容经 toShareView 白名单：只有数字与类别、产品、市场名，标题按类型固定生成，不带分享人或专题填的标题、会话文字、买家、店铺、订单号、链接。
// 每次打开都按分享人现在的权限核对：分享人被移除、停用或不再是管理员、组长时链接当作已停止；
// 专题分享按「分享时的店铺 ∩ 分享人现在的店铺」重算，汇总快照超出分享人现在的范围时同样当作已停止。
import { randomBytes } from "node:crypto";
import { addDays, format, parseISO } from "date-fns";
import { and, desc, eq, sql } from "drizzle-orm";
import { VOC_NO_PRODUCT, type VocShare, type VocShareBody, type VocShareList, type VocShareView, type VocWeek } from "@/contracts/voc";
import type { MemberContext } from "@/server/auth/context";
import { audit } from "@/server/core/audit";
import { db, schema } from "@/server/db/client";
import { env } from "@/server/env";
import { conflict, forbidden, notFound } from "@/server/http/problem";
import { categoriesOf } from "@/server/issues/categories";
import { completeWeeks, toShareView, weeksSpan } from "./calc";
import { aggregate, loadSegments, marketLabel, ordersByProduct, productRefs, rows, skuIndex, vocScope, type VocScope } from "./service";
import { targetOf, targetText, topicStats } from "./topics";

const SH = schema.vocShare;
const T = schema.vocTopic;
type ShareRow = typeof SH.$inferSelect;

const lastDay = (w: VocWeek) => format(addDays(parseISO(w.start), 6), "yyyy-MM-dd");
const period = (weeks: VocWeek[]) => (weeks.length ? `${weeks[0].start} 至 ${lastDay(weeks[weeks.length - 1])}（${weeks.length} 周）` : "还没有完整的一周");

async function names(merchantId: string) {
  const [products, categories] = await Promise.all([productRefs(merchantId), categoriesOf(merchantId)]);
  return { products: new Map(products.map((p) => [p.id, p.name])), categories: new Map(categories.map((c) => [c.id, c.name])) };
}

/** 汇总分享的内容：和统计页同一套口径，分享时定格 */
export async function summaryView(scope: VocScope, q: { weeks: number; productId?: string; market?: string }, now = new Date()): Promise<VocShareView> {
  const n = q.weeks;
  const loaded = completeWeeks(scope.tz, 2 * n, now);
  const weeks = loaded.slice(n);
  const [{ segs }, idx, nm] = await Promise.all([loadSegments(scope, weeksSpan(loaded, scope.tz)), skuIndex(scope.merchantId), names(scope.merchantId)]);
  const agg = aggregate(segs, loaded, { productId: q.productId, market: q.market });
  const r = rows(agg, n, n, await ordersByProduct(scope, weeksSpan(weeks, scope.tz), idx, q.market));
  const filters = [
    q.productId && `产品：${q.productId === VOC_NO_PRODUCT ? "未识别产品" : (nm.products.get(q.productId) ?? "产品")}`,
    q.market && `市场：${marketLabel(q.market)}`,
  ].filter(Boolean);
  return toShareView({
    kind: "summary",
    periodLabel: period(weeks),
    filterLabel: filters.length ? filters.join("，") : null,
    generatedAt: now,
    weeks,
    total: r.total,
    prevTotal: r.prevTotal,
    categories: r.categories,
    products: r.products,
    markets: r.markets,
    categoryNames: Object.fromEntries(nm.categories),
    productNames: Object.fromEntries(nm.products),
  });
}

async function topicView(scope: VocScope, topic: typeof T.$inferSelect, now = new Date()): Promise<VocShareView> {
  const [s, nm] = await Promise.all([topicStats(scope, topic, now), names(scope.merchantId)]);
  const stopped = topic.stoppedAt ? "，已结束跟踪" : "";
  return toShareView({
    kind: "topic",
    periodLabel: s.weeks.length ? `${s.weeks[0].start} 起逐周跟踪（${s.weeks.length} 周${stopped}）` : `${topic.fromWeek} 起逐周跟踪，还没有完整的一周`,
    filterLabel: targetText(targetOf(topic, nm)),
    generatedAt: now,
    weeks: s.weeks,
    total: s.total,
    prevTotal: null,
    categories: s.categories,
    products: s.products,
    markets: s.markets,
    categoryNames: Object.fromEntries(nm.categories),
    productNames: Object.fromEntries(nm.products),
  });
}

const urlOf = (token: string) => `${env().APP_BASE_URL.replace(/\/$/, "")}/voc-share/${token}`;

function toShare(row: ShareRow, by: string | null): VocShare {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    topicId: row.topicId,
    url: urlOf(row.token),
    createdBy: by,
    createdAt: row.createdAt.toISOString(),
    revokedAt: row.revokedAt?.toISOString() ?? null,
    views: row.views,
    lastViewedAt: row.lastViewedAt?.toISOString() ?? null,
  };
}

async function shareRows(ctx: MemberContext) {
  return db()
    .select({ share: SH, by: schema.user.name })
    .from(SH)
    .leftJoin(schema.membership, eq(schema.membership.id, SH.createdBy))
    .leftJoin(schema.user, eq(schema.user.id, schema.membership.userId))
    .where(and(eq(SH.merchantId, ctx.merchant.id), ctx.membership.role === "admin" ? undefined : eq(SH.createdBy, ctx.membership.id)))
    .orderBy(desc(SH.createdAt), desc(SH.id));
}

/** 管理员看全商户的分享，组长只看自己建的 */
export async function listVocShares(ctx: MemberContext): Promise<VocShareList> {
  vocScope(ctx);
  return { items: (await shareRows(ctx)).map((r) => toShare(r.share, r.by)) };
}

export async function createVocShare(ctx: MemberContext, body: VocShareBody): Promise<VocShare> {
  const scope = vocScope(ctx);
  let snapshot: VocShareView | null = null;
  if (body.kind === "summary") {
    snapshot = await summaryView(scope, { weeks: body.weeks, productId: body.productId, market: body.market });
  } else {
    const [topic] = await db().select({ id: T.id }).from(T).where(and(eq(T.id, body.topicId), eq(T.merchantId, scope.merchantId))).limit(1);
    if (!topic) throw notFound("专题不存在或已删除。");
  }
  const row = await db().transaction(async (tx) => {
    const [created] = await tx
      .insert(SH)
      .values({
        merchantId: scope.merchantId,
        token: randomBytes(24).toString("base64url"),
        kind: body.kind,
        title: body.title,
        topicId: body.kind === "topic" ? body.topicId : null,
        shopIds: scope.shopIds,
        snapshot,
        createdBy: ctx.membership.id,
      })
      .returning();
    await audit(ctx.actor, { module: "reception", action: "voc_share_created", summary: `生成买家之声分享网页「${body.title}」`, targetType: "voc_share", targetId: created.id, data: { kind: body.kind } }, tx);
    return created;
  });
  return toShare(row, ctx.user.name);
}

/** 管理员或建分享的人可以停止；停止后链接打不开 */
export async function revokeVocShare(ctx: MemberContext, id: string): Promise<VocShare> {
  vocScope(ctx);
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const [row] = await db()
    .select({ share: SH, by: schema.user.name })
    .from(SH)
    .leftJoin(schema.membership, eq(schema.membership.id, SH.createdBy))
    .leftJoin(schema.user, eq(schema.user.id, schema.membership.userId))
    .where(and(eq(SH.id, id), eq(SH.merchantId, ctx.merchant.id)))
    .limit(1);
  if (!row) throw notFound();
  if (ctx.membership.role !== "admin" && row.share.createdBy !== ctx.membership.id) throw forbidden("只有管理员和建这个分享的人能停止分享。", "voc_share_not_owner");
  if (row.share.revokedAt) throw conflict("这个分享已经停止。", undefined, "voc_share_revoked");
  const updated = await db().transaction(async (tx) => {
    const [u] = await tx.update(SH).set({ revokedAt: new Date() }).where(eq(SH.id, id)).returning();
    await audit(ctx.actor, { module: "reception", action: "voc_share_revoked", summary: `停止买家之声分享网页「${u.title}」`, targetType: "voc_share", targetId: id }, tx);
    return u;
  });
  return toShare(updated, row.by);
}

/** 分享人现在的店铺范围：null = 全部店铺；分享人不在了、停用或不再是管理员、组长时返回 undefined */
async function sharerShops(merchantId: string, membershipId: string | null): Promise<string[] | null | undefined> {
  if (!membershipId) return undefined;
  const [m] = await db()
    .select({ role: schema.membership.role, status: schema.membership.status })
    .from(schema.membership)
    .where(and(eq(schema.membership.id, membershipId), eq(schema.membership.merchantId, merchantId)))
    .limit(1);
  if (!m || m.status !== "active" || (m.role !== "admin" && m.role !== "lead")) return undefined;
  if (m.role === "admin") return null;
  const shops = await db().select({ shopId: schema.membershipShop.shopId }).from(schema.membershipShop).where(eq(schema.membershipShop.membershipId, membershipId));
  return shops.map((s) => s.shopId);
}

/** 分享时的范围与分享人现在的范围取交集；null = 全部店铺 */
export function narrowShops(atShare: string[] | null, now: string[] | null): string[] | null {
  if (atShare === null) return now;
  if (now === null) return atShare;
  return atShare.filter((id) => now.includes(id));
}

/** 分享时的范围是否还在分享人现在的范围之内 */
export function withinShops(atShare: string[] | null, now: string[] | null): boolean {
  if (now === null) return true;
  return atShare !== null && atShare.every((id) => now.includes(id));
}

export type PublicShare = { state: "ok"; view: VocShareView } | { state: "revoked" } | { state: "missing" };

/** 免登录打开分享网页；只有能看时浏览次数加一 */
export async function publicVocShare(token: string): Promise<PublicShare> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return { state: "missing" };
  const [row] = await db()
    .select({ share: SH, merchant: { status: schema.merchant.status, timezone: schema.merchant.timezone } })
    .from(SH)
    .innerJoin(schema.merchant, eq(schema.merchant.id, SH.merchantId))
    .where(eq(SH.token, token))
    .limit(1);
  if (!row || row.merchant.status !== "active") return { state: "missing" };
  const share = row.share;
  if (share.revokedAt) return { state: "revoked" };
  const current = await sharerShops(share.merchantId, share.createdBy);
  if (current === undefined) return { state: "revoked" };

  let view: VocShareView;
  if (share.kind === "summary") {
    if (!share.snapshot || !withinShops(share.shopIds, current)) return { state: "revoked" };
    view = share.snapshot as VocShareView;
  } else {
    const [topic] = share.topicId ? await db().select().from(T).where(and(eq(T.id, share.topicId), eq(T.merchantId, share.merchantId))).limit(1) : [];
    if (!topic) return { state: "missing" };
    view = await topicView({ merchantId: share.merchantId, tz: row.merchant.timezone, shopIds: narrowShops(share.shopIds, current) }, topic);
  }
  await db()
    .update(SH)
    .set({ views: sql`${SH.views} + 1`, lastViewedAt: new Date() })
    .where(eq(SH.id, share.id));
  return { state: "ok", view };
}
