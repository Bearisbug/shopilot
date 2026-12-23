// 买家之声分享网页（FLOW-VOC、REQ-OPS-002）：组长、管理员把汇总、市场 / 产品 / 售后整页、跟踪专题、突增专题、月报或周简报生成免登录链接，对方只看脱敏汇总，可随时停止。
// 网页内容经 toShareView 白名单：数字与类别、产品、市场名，加几句遮蔽了姓名、订单号、电话、邮箱、地址的买家原话；
// 标题按类型固定生成，不带分享人或专题填的标题、会话链接、买家、店铺。突增专题每次打开读专题现在的建议与定稿状态。
// 每次打开都按分享人现在的权限核对：分享人被移除、停用或不再是管理员、组长时链接当作已停止；
// 专题分享按「分享时的店铺 ∩ 分享人现在的店铺」重算，汇总、整页、月报与周简报快照超出分享人现在的范围时同样当作已停止。
import { randomBytes } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import {
  VOC_NO_PRODUCT,
  VOC_SHARE_FACETS,
  VOC_SHARE_QUOTES,
  VOC_SHARE_TO_LABEL,
  VOC_TEAM_LABEL,
  VOC_TOP_RATES,
  ofName,
  type VocReportSnapshot,
  type VocShare,
  type VocShareBody,
  type VocShareList,
  type VocShareTo,
  type VocShareView,
  productsOf,
} from "@/contracts/voc";
import { can } from "@/lib/permissions";
import type { MemberContext } from "@/server/auth/context";
import { audit } from "@/server/core/audit";
import { db, schema } from "@/server/db/client";
import { env } from "@/server/env";
import { conflict, forbidden, notFound } from "@/server/http/problem";
import { categoriesOf } from "@/server/issues/categories";
import { vocShareFacets } from "@/server/issues/facets";
import { briefShareView } from "./brief";
import { toShareView } from "./calc";
import { plusDays, rangeLabel, resolveRange } from "./date-period";
import { rowKeyOfSpike } from "./issues";
import { noteItemEvent } from "./items";
import { monthlyView, requireMonthly } from "./monthly";
import { pageShareView } from "./page-share";
import { maskedQuotes } from "./quotes";
import { counted, loadSegments, loadSpan, marketLabel, ordersByProduct, periodRows, productRefs, scopeFor, shippedDaily, skuIndex, vocScope, type VocScope } from "./service";
import { categoryTeams, teamOf } from "./teams";
import { targetOf, targetText, topicStats } from "./topics";

const SH = schema.vocShare;
const T = schema.vocTopic;
const R = schema.vocSpikeReport;
type ShareRow = typeof SH.$inferSelect;

async function names(merchantId: string) {
  const [products, categories] = await Promise.all([productRefs(merchantId), categoriesOf(merchantId)]);
  return { products: new Map(products.map((p) => [p.id, p.name])), categories: new Map(categories.map((c) => [c.id, c.name])) };
}

const recipientLabels = (to: VocShareTo[] | null | undefined) => (to?.length ? { to: to.map((x) => VOC_SHARE_TO_LABEL[x]) } : {});
const cellName = (nm: { products: Map<string, string>; categories: Map<string, string> }, categoryId: string | null, productId: string | null) =>
  ofName(productId === null ? "全部产品" : (nm.products.get(productId) ?? "产品"), (categoryId && nm.categories.get(categoryId)) || "已删除的类别");

/** 汇总分享的内容：和统计页同一套时段与口径（完整周或自选起止日），带突增、问题率前几位、买家想要的与竞品前 3、2 句遮蔽原话，分享时定格 */
export async function summaryView(
  scope: VocScope,
  q: { weeks: number; from?: string; to?: string; productId?: string; productIds?: string[]; market?: string },
  now = new Date(),
  recipients: VocShareTo[] = [],
): Promise<VocShareView> {
  const range = resolveRange(scope.tz, q, now);
  const span = loadSpan(range, scope.tz);
  const picked = productsOf(q);
  const f = { productIds: picked, market: q.market };
  const [{ segs }, idx, categories, products, teams] = await Promise.all([
    loadSegments(scope, span, undefined, now),
    skuIndex(scope.merchantId),
    categoriesOf(scope.merchantId),
    productRefs(scope.merchantId),
    categoryTeams(scope.merchantId),
  ]);
  const [orders, shipped, facets] = await Promise.all([ordersByProduct(scope, range.span, idx, q.market), shippedDaily(scope, span, idx, q.market), vocShareFacets(scope, range, f, VOC_SHARE_FACETS, segs)]);
  const r = periodRows({ range, segs, f, orders, shipped, products, categories, team: teamOf(categories, teams) });
  const nm = { products: new Map(products.map((p) => [p.id, p.name])), categories: new Map(categories.map((c) => [c.id, c.name])) };
  const current = segs.filter((s) => counted(s, f) && s.day >= range.from && s.day <= range.to);
  const filters = [
    picked && `产品：${picked.map((p) => (p === VOC_NO_PRODUCT ? "未识别产品" : (nm.products.get(p) ?? "产品"))).join("、")}`,
    q.market && `市场：${marketLabel(q.market)}`,
  ].filter(Boolean);
  return toShareView({
    kind: "summary",
    periodLabel: rangeLabel(range),
    filterLabel: filters.length ? filters.join("，") : null,
    generatedAt: now,
    weeks: range.weeks,
    total: r.total,
    prevTotal: r.prevTotal,
    categories: r.categories,
    products: r.products,
    markets: r.markets,
    categoryNames: Object.fromEntries(nm.categories),
    productNames: Object.fromEntries(nm.products),
    spikes: r.spikes.map((x) => ({ name: cellName(nm, x.categoryId, x.productId), state: x.state, team: VOC_TEAM_LABEL[x.team], rate: x.rate, baseRate: x.baseRate, count: x.count, base: x.base })),
    topRates: r.topRates.slice(0, VOC_TOP_RATES).map((x) => ({ name: cellName(nm, x.categoryId, x.productId), rate: x.rate, count: x.count })),
    ...facets,
    quotes: await maskedQuotes(scope, current, VOC_SHARE_QUOTES),
    ...recipientLabels(recipients),
  });
}

async function topicView(scope: VocScope, topic: typeof T.$inferSelect, recipients: VocShareTo[] | null, now = new Date()): Promise<VocShareView> {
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
    ...(s.rates && { rates: s.rates.map((x) => ({ name: nm.categories.get(x.categoryId) ?? "已删除的类别", weekly: x.weekly, states: x.states })) }),
    moves: s.moves,
    scenes: s.scenes,
    concerns: s.concerns,
    features: s.features,
    wants: s.wants,
    rivals: s.rivals,
    quotes: s.quotes,
    ...recipientLabels(recipients),
  });
}

/** 突增专题的分享内容：专题里定格的数字与原话，加现在的建议与定稿状态 */
function spikeView(report: typeof R.$inferSelect, recipients: VocShareTo[] | null, now = new Date()): VocShareView {
  const snapshot = report.snapshot as VocReportSnapshot;
  return toShareView({
    kind: "spike",
    periodLabel: `${snapshot.week.start} 至 ${plusDays(snapshot.week.start, 6)} 这周`,
    filterLabel: ofName(snapshot.productName ?? "全部产品", snapshot.categoryName),
    generatedAt: now,
    weeks: [],
    total: snapshot.spike.count,
    prevTotal: null,
    categories: [],
    products: [],
    markets: [],
    categoryNames: {},
    productNames: {},
    report: { snapshot, advice: report.advice, team: VOC_TEAM_LABEL[report.team], finalizedAt: report.finalizedAt?.toISOString() ?? null },
    ...recipientLabels(recipients),
  });
}

const urlOf = (token: string) => `${env().APP_BASE_URL.replace(/\/$/, "")}/voc-share/${token}`;

function toShare(row: ShareRow, by: string | null): VocShare {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    topicId: row.topicId,
    reportId: row.reportId,
    month: row.month,
    recipients: row.recipients ?? [],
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
    .where(and(eq(SH.merchantId, ctx.merchant.id), ctx.can("voc.manage") ? undefined : eq(SH.createdBy, ctx.membership.id)))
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
  let spikeKey: string | null = null;
  if (body.kind === "summary") {
    snapshot = await summaryView(scope, { weeks: body.weeks, from: body.from, to: body.to, productIds: productsOf(body), market: body.market }, new Date(), body.recipients);
  } else if (body.kind === "brief") {
    snapshot = await briefShareView(scope, body.week, body.team ?? null, new Date(), body.recipients);
  } else if (body.kind === "monthly") {
    await requireMonthly(scope.merchantId, body.month);
    snapshot = await monthlyView(scope, body.month, new Date(), body.recipients);
  } else if (body.kind === "page") {
    snapshot = await pageShareView(scopeFor(ctx, body.shopId), body);
  } else if (body.kind === "topic") {
    const [topic] = await db().select({ id: T.id }).from(T).where(and(eq(T.id, body.topicId), eq(T.merchantId, scope.merchantId))).limit(1);
    if (!topic) throw notFound("专题不存在或已删除。");
  } else {
    const [report] = await db().select({ shopIds: R.shopIds, createdBy: R.createdBy, spikeKey: R.spikeKey }).from(R).where(and(eq(R.id, body.reportId), eq(R.merchantId, scope.merchantId))).limit(1);
    if (!report || !(ctx.can("voc.manage") || report.createdBy === ctx.membership.id || withinShops(report.shopIds, scope.shopIds))) throw notFound("突增专题不存在或已删除。");
    spikeKey = report.spikeKey;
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
        reportId: body.kind === "spike" ? body.reportId : null,
        month: body.kind === "monthly" ? body.month : null,
        recipients: body.recipients,
        shopIds: scope.shopIds,
        snapshot,
        createdBy: ctx.membership.id,
      })
      .returning();
    await audit(ctx.actor, { module: "reception", action: "voc_share_created", summary: `生成买家之声分享网页「${body.title}」`, targetType: "voc_share", targetId: created.id, data: { kind: body.kind } }, tx);
    return created;
  });
  if (spikeKey) await noteItemEvent(scope.merchantId, rowKeyOfSpike(spikeKey), "shared", ctx.membership.id, `${ctx.user.name} 分享了专题分析「${body.title}」`);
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
  if (!ctx.can("voc.manage") && row.share.createdBy !== ctx.membership.id) throw forbidden("只有管理员和建这个分享的人能停止分享。", "voc_share_not_owner");
  if (row.share.revokedAt) throw conflict("这个分享已经停止。", undefined, "voc_share_revoked");
  const updated = await db().transaction(async (tx) => {
    const [u] = await tx.update(SH).set({ revokedAt: new Date() }).where(eq(SH.id, id)).returning();
    await audit(ctx.actor, { module: "reception", action: "voc_share_revoked", summary: `停止买家之声分享网页「${u.title}」`, targetType: "voc_share", targetId: id }, tx);
    return u;
  });
  return toShare(updated, row.by);
}

/** 分享人现在的店铺范围：null = 全部店铺；分享人不在了、停用或不再能看买家之声时返回 undefined */
async function sharerShops(merchantId: string, membershipId: string | null): Promise<string[] | null | undefined> {
  if (!membershipId) return undefined;
  const [m] = await db()
    .select({ role: schema.membership.role, status: schema.membership.status, overrides: schema.membership.levelOverrides })
    .from(schema.membership)
    .where(and(eq(schema.membership.id, membershipId), eq(schema.membership.merchantId, merchantId)))
    .limit(1);
  if (!m || m.status !== "active" || !can(m.role, false, "dashboard.view", m.overrides)) return undefined;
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
  if (share.kind === "summary" || share.kind === "monthly" || share.kind === "brief" || share.kind === "page") {
    if (!share.snapshot || !withinShops(share.shopIds, current)) return { state: "revoked" };
    view = share.snapshot as VocShareView;
  } else if (share.kind === "topic") {
    const [topic] = share.topicId ? await db().select().from(T).where(and(eq(T.id, share.topicId), eq(T.merchantId, share.merchantId))).limit(1) : [];
    if (!topic) return { state: "missing" };
    view = await topicView({ merchantId: share.merchantId, tz: row.merchant.timezone, shopIds: narrowShops(share.shopIds, current) }, topic, share.recipients);
  } else {
    const [report] = share.reportId ? await db().select().from(R).where(and(eq(R.id, share.reportId), eq(R.merchantId, share.merchantId))).limit(1) : [];
    if (!report) return { state: "missing" };
    if (!withinShops(report.shopIds, current)) return { state: "revoked" };
    view = spikeView(report, share.recipients);
  }
  await db()
    .update(SH)
    .set({ views: sql`${SH.views} + 1`, lastViewedAt: new Date() })
    .where(eq(SH.id, share.id));
  return { state: "ok", view };
}
