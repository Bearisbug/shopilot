// 买家之声月报（FLOW-VOC、REQ-OPS-002，API-VOC-024、API-VOC-025）：每月 1 日商户当地 VOC_PUSH_HOUR 点，任务 voc.weekly 顺带给上个月出一份
// （voc_monthly 一商户一月一行，只出、只通知一次），站内通知管理员与组长。内容打开时按查看人的范围算：场景、售前在问与下单率、功能口碑、
// 买家想要的与竞品，对上个月；组长分享给产品、市场时按分享人的范围定格，和汇总分享同一套白名单与原话遮蔽。
import { and, desc, eq } from "drizzle-orm";
import { VOC_MONTHLY_LIST, VOC_REPORT_FACETS, VOC_SHARE_QUOTES, VOC_SHARE_TO_LABEL, type VocMonthlyList, type VocShareTo, type VocShareView } from "@/contracts/voc";
import type { MemberContext } from "@/server/auth/context";
import { admins, notify } from "@/server/core/notify";
import { db, schema } from "@/server/db/client";
import { notFound } from "@/server/http/problem";
import { categoriesOf } from "@/server/issues/categories";
import { vocMonthlyFacets } from "@/server/issues/facets";
import { toShareView } from "./calc";
import { lastMonthAt, monthRange } from "./date-period";
import { maskedQuotes } from "./quotes";
import { counted, loadSegments, loadSpan, ordersByProduct, periodRows, productRefs, shippedDaily, skuIndex, vocScope, type VocScope } from "./service";
import { categoryTeams, teamOf } from "./teams";
import { insightTops } from "./topics";

const MO = schema.vocMonthly;

/** 一个月的月报内容：scope 是查看人或分享人的店铺范围；本期是这个自然月，上期是上个自然月 */
export async function monthlyView(scope: VocScope, month: string, now = new Date(), recipients: VocShareTo[] = []): Promise<VocShareView> {
  const range = monthRange(scope.tz, month, now);
  const span = loadSpan(range, scope.tz);
  const [{ segs }, idx, categories, products, teams] = await Promise.all([
    loadSegments(scope, span, undefined, now),
    skuIndex(scope.merchantId),
    categoriesOf(scope.merchantId),
    productRefs(scope.merchantId),
    categoryTeams(scope.merchantId),
  ]);
  const [orders, shipped] = await Promise.all([ordersByProduct(scope, range.span, idx), shippedDaily(scope, span, idx)]);
  const r = periodRows({ range, segs, f: {}, orders, shipped, products, categories, team: teamOf(categories, teams) });
  const current = segs.filter((s) => counted(s, {}) && s.day >= range.from && s.day <= range.to);
  const [tops, facets, quotes] = await Promise.all([insightTops(scope, current, products, now), vocMonthlyFacets(scope, month, VOC_REPORT_FACETS.features, segs), maskedQuotes(scope, current, VOC_SHARE_QUOTES)]);
  return toShareView({
    kind: "monthly",
    periodLabel: `${month} 月（${range.from} 至 ${range.to}），对比 ${range.prev.from.slice(0, 7)} 月`,
    filterLabel: null,
    generatedAt: now,
    weeks: range.weeks,
    total: r.total,
    prevTotal: r.prevTotal,
    categories: r.categories,
    products: r.products,
    markets: r.markets,
    categoryNames: Object.fromEntries(categories.map((c) => [c.id, c.name])),
    productNames: Object.fromEntries(products.map((p) => [p.id, p.name])),
    scenes: tops.scenes,
    concerns: tops.concerns,
    features: facets.features.slice(0, VOC_REPORT_FACETS.monthProducts),
    wants: facets.needs.map((n) => ({ name: n.name, now: n.now, prev: n.prev, cannot: n.verdict === "cannot" })),
    rivals: facets.competitors.map((c) => ({ name: c.name, now: c.now, prev: c.prev, aspects: c.aspects })),
    quotes,
    ...(recipients.length ? { to: recipients.map((x) => VOC_SHARE_TO_LABEL[x]) } : {}),
  });
}

/** 已出的月报，新的在前 */
export async function listVocMonthly(ctx: MemberContext): Promise<VocMonthlyList> {
  vocScope(ctx);
  const rows = await db().select().from(MO).where(eq(MO.merchantId, ctx.merchant.id)).orderBy(desc(MO.month)).limit(VOC_MONTHLY_LIST);
  return { items: rows.map((r) => ({ month: r.month, createdAt: r.createdAt.toISOString() })) };
}

/** 这个月的月报出了没有；没出 404 */
export async function requireMonthly(merchantId: string, month: string): Promise<void> {
  const [row] = await db()
    .select({ month: MO.month })
    .from(MO)
    .where(and(eq(MO.merchantId, merchantId), eq(MO.month, month)))
    .limit(1);
  if (!row) throw notFound("这个月的月报还没出。");
}

/** 打开一份月报：按查看人的范围现算 */
export async function vocMonthlyReport(ctx: MemberContext, month: string): Promise<VocShareView> {
  const scope = vocScope(ctx);
  await requireMonthly(scope.merchantId, month);
  return monthlyView(scope, month);
}

/** 给一个商户出上个月的月报并通知管理员与组长；这个月已出过返回 null */
export async function monthlyMerchant(merchant: { id: string; timezone: string }, now = new Date()): Promise<{ month: string; notified: number } | null> {
  const month = lastMonthAt(merchant.timezone, now);
  const [row] = await db().insert(MO).values({ merchantId: merchant.id, month }).onConflictDoNothing().returning({ month: MO.month });
  if (!row) return null;
  const leads = await db()
    .select({ id: schema.membership.id })
    .from(schema.membership)
    .where(and(eq(schema.membership.merchantId, merchant.id), eq(schema.membership.role, "lead"), eq(schema.membership.status, "active")));
  const ids = [...new Set([...(await admins(merchant.id)), ...leads.map((l) => l.id)])];
  await notify({
    merchantId: merchant.id,
    membershipIds: ids,
    event: "voc_monthly",
    title: `买家之声 ${month} 月报已出`,
    body: "场景、售前下单率、功能口碑、买家想要的与竞品，对比上个月；可以分享给产品、市场团队",
    link: `/voc?tab=topics&month=${month}`,
    dedupeKey: `voc_monthly:${month}`,
  });
  return { month, notified: ids.length };
}
