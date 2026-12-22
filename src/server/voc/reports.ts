// 突增专题（FLOW-VOC、REQ-OPS-002）：组长、管理员从最后一个完整周的一条确认突增一键生成，同一商户同一周同一条只生成一次。
// 生成时把结论用到的数字、趋势、（整列偏高时）每个产品的问题率、（设了二级时）集中在哪几个二级和遮蔽后的原话存成快照，之后参数、纠错变了也不改；
// 建议给几条默认文字，生成人或管理员在定稿前可以改，定稿后只读。看得到：管理员全部，组长只看店铺范围在自己负责店铺之内的。
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  VOC_REPORT_QUOTES,
  VOC_TEAM_ACTION,
  VOC_HANDOFF_UP_PP,
  VOC_SPIKE,
  ofName,
  type VocReportBody,
  type VocReportPatch,
  type VocReportSnapshot,
  type VocSpike,
  type VocSpikeReport,
  type VocSpikeReportList,
} from "@/contracts/voc";
import type { IssueSubcategory } from "@/contracts/issues";
import type { MemberContext } from "@/server/auth/context";
import { audit } from "@/server/core/audit";
import { db, schema } from "@/server/db/client";
import { Problem, conflict, forbidden, notFound } from "@/server/http/problem";
import { subcategoriesOf } from "@/server/issues/catalog";
import { subBreakdown } from "@/server/issues/facets-calc";
import { plusDays } from "./date-period";
import { rowKeyOfSpike } from "./issues";
import { noteItemEvent } from "./items";
import { maskedQuotes } from "./quotes";
import { cellNow, weeklyRates } from "./rates";
import { productRoots, rootKey } from "@/server/products/family";
import { counted, currentSpikes, vocScope, type Labeled, type VocScope } from "./service";
import { withinShops } from "./shares";

const R = schema.vocSpikeReport;
type Row = typeof R.$inferSelect;

const pct = (n: number) => `${Math.round(n * 100)}%`;

/** 默认建议：负责团队先做什么；转人工明显升了让组长挑原文提交学习；同类目或整列的判断；最后核对问答 */
export function defaultAdvice(s: VocSpike, categoryName: string): string[] {
  const out = [`${VOC_TEAM_ACTION[s.team]}。`];
  if (s.spread?.column) out.push("全部产品一起升，先核对活动规则、物流商或平台规则这周有没有变。");
  else if (s.productId && s.peers && !s.peers.up) out.push("同类目其他型号没有一起升，先查这个产品自己的批次、固件或商品页。");
  if (s.handoff && s.handoff.base !== null && (s.handoff.now - s.handoff.base) * 100 >= VOC_HANDOFF_UP_PP) {
    out.push(`转人工比例从 ${pct(s.handoff.base)} 升到 ${pct(s.handoff.now)}：组长从原文里挑消息提交会话学习，让 AI 学会怎么答。`);
  }
  out.push(`组长核对问答库里「${categoryName}」相关的问答，必要时更新。`);
  return out;
}

function canSee(ctx: MemberContext, row: Row): boolean {
  return ctx.membership.role === "admin" || row.createdBy === ctx.membership.id || withinShops(row.shopIds, ctx.shopIds);
}

async function names(ids: Array<string | null>): Promise<Map<string, string>> {
  const list = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (!list.length) return new Map();
  const rows = await db()
    .select({ id: schema.membership.id, name: schema.user.name })
    .from(schema.membership)
    .innerJoin(schema.user, eq(schema.user.id, schema.membership.userId))
    .where(inArray(schema.membership.id, list));
  return new Map(rows.map((r) => [r.id, r.name]));
}

function toReport(ctx: MemberContext, row: Row, by: string | null): VocSpikeReport {
  return {
    id: row.id,
    key: row.spikeKey,
    week: row.week,
    categoryId: row.categoryId,
    productId: row.productId,
    title: row.title,
    team: row.team,
    status: row.status,
    advice: row.advice,
    snapshot: row.snapshot as VocReportSnapshot,
    createdBy: by,
    createdAt: row.createdAt.toISOString(),
    finalizedAt: row.finalizedAt?.toISOString() ?? null,
    canEdit: row.status === "draft" && (ctx.membership.role === "admin" || row.createdBy === ctx.membership.id),
  };
}

async function loadRow(ctx: MemberContext, id: string): Promise<Row> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const [row] = await db().select().from(R).where(and(eq(R.id, id), eq(R.merchantId, ctx.merchant.id))).limit(1);
  if (!row || !canSee(ctx, row)) throw notFound("专题分析不存在或不在你负责的店铺范围里。");
  return row;
}

export async function listVocReports(ctx: MemberContext): Promise<VocSpikeReportList> {
  vocScope(ctx);
  const rows = (await db().select().from(R).where(eq(R.merchantId, ctx.merchant.id)).orderBy(desc(R.week), desc(R.createdAt))).filter((r) => canSee(ctx, r));
  const by = await names(rows.map((r) => r.createdBy));
  return {
    items: rows.map((r) => {
      const { snapshot, advice, ...rest } = toReport(ctx, r, r.createdBy ? (by.get(r.createdBy) ?? null) : null);
      void advice;
      return { ...rest, ratio: snapshot.spike.ratio, count: snapshot.spike.count, state: snapshot.spike.state };
    }),
  };
}

export async function getVocReport(ctx: MemberContext, id: string): Promise<VocSpikeReport> {
  vocScope(ctx);
  const row = await loadRow(ctx, id);
  const by = row.createdBy ? (await names([row.createdBy])).get(row.createdBy) ?? null : null;
  return toReport(ctx, row, by);
}

/** 集中在哪：突增那周这一格的段按二级拆开，取段数最多的 3 个二级，对前几周平均每周；没设二级或都归不进时为 undefined */
const CONCENTRATION_TOP = 3;
type CellSeg = Pick<Labeled, "id" | "day" | "productId" | "categoryId" | "subcategoryId" | "platform" | "market">;
export function concentrationOf(categoryId: string, now: CellSeg[], base: CellSeg[], baseWeeks: number, subs: IssueSubcategory[]): VocReportSnapshot["concentration"] {
  const asFacet = (x: CellSeg) => ({ ...x, appeal: null, facets: null });
  const rows = subBreakdown(categoryId, now.map(asFacet), base.map(asFacet), subs, 1, Math.max(1, baseWeeks))
    .rows.filter((r) => r.subcategoryId !== null && r.now > 0)
    .slice(0, CONCENTRATION_TOP);
  return rows.length ? rows.map((r) => ({ name: r.name, count: r.now, usual: baseWeeks ? r.base : null })) : undefined;
}

/** 生成时的快照：结论数字、趋势、整列偏高时每个产品的问题率、集中在哪、遮蔽后的原话 */
async function snapshotOf(scope: VocScope, cur: Awaited<ReturnType<typeof currentSpikes>>, s: VocSpike): Promise<VocReportSnapshot> {
  const w = cur.weeks.length - 1;
  const week = cur.weeks[w];
  const category = cur.categories.find((c) => c.id === s.categoryId);
  const productNames = new Map(cur.products.map((p) => [p.id, p.name]));
  const products = s.spread?.column
    ? cur.products
        .flatMap((p) => {
          const counts = cur.agg.products.get(p.id)?.byCategory.get(s.categoryId);
          if (!counts) return [];
          const now = cellNow({ counts, rates: weeklyRates(counts, cur.weeks, cur.shipped.byProduct.get(p.id)), handoff: [] }, w);
          return [{ name: p.name, ...now }];
        })
        .sort((a, b) => Number(b.up) - Number(a.up) || (b.rate ?? -1) - (a.rate ?? -1))
    : undefined;
  const cell = { categoryId: s.categoryId, ...(s.productId ? { productId: s.productId } : {}) };
  const inWeek = (start: string, x: Labeled) => x.day >= start && x.day <= plusDays(start, 6) && counted(x, cell);
  const inCell = cur.segs.filter((x) => inWeek(week.start, x));
  const baseWeeks = cur.weeks.slice(Math.max(0, w - VOC_SPIKE.baseline), w);
  const inBase = cur.segs.filter((x) => baseWeeks.some((b) => inWeek(b.start, x)));
  const concentration = concentrationOf(s.categoryId, inCell, inBase, baseWeeks.length, await subcategoriesOf(scope.merchantId));
  return {
    spike: { ...s, reportId: undefined },
    week,
    categoryName: category?.name ?? "已删除的类别",
    productName: s.productId ? (productNames.get(s.productId) ?? "已删除的产品") : null,
    ...(products ? { products } : {}),
    ...(concentration ? { concentration } : {}),
    quotes: await maskedQuotes(scope, inCell, VOC_REPORT_QUOTES),
  };
}

/** 从最后一个完整周的一条确认突增生成；同一周同一条已有时 409，extra.reportId 指向已有那份 */
export async function createVocReport(ctx: MemberContext, body: VocReportBody, now = new Date()): Promise<VocSpikeReport> {
  const scope = vocScope(ctx);
  const cur = await currentSpikes(scope, now);
  const week = cur.weeks.at(-1)?.start;
  const key = rootKey(await productRoots(scope.merchantId), body.key);
  const s = cur.spikes.find((x) => x.key === key);
  if (!week || !s || s.state !== "confirm") {
    throw new Problem("validation", { detail: "只有最近整周确认的突增能出专题分析，请刷新后再试。", code: "voc_report_not_confirmed" });
  }
  const [existing] = await db()
    .select({ id: R.id })
    .from(R)
    .where(and(eq(R.merchantId, scope.merchantId), eq(R.week, week), eq(R.spikeKey, s.key)))
    .limit(1);
  if (existing) throw conflict("这条突增本周已经有专题分析了。", { reportId: existing.id }, "voc_report_exists");
  const snapshot = await snapshotOf(scope, cur, s);
  const title = ofName(snapshot.productName ?? "全部产品", snapshot.categoryName);
  const row = await db().transaction(async (tx) => {
    const [created] = await tx
      .insert(R)
      .values({
        merchantId: scope.merchantId,
        spikeKey: s.key,
        week,
        categoryId: s.categoryId,
        productId: s.productId,
        team: s.team,
        title,
        advice: defaultAdvice(s, snapshot.categoryName),
        snapshot,
        shopIds: scope.shopIds,
        createdBy: ctx.membership.id,
      })
      .onConflictDoNothing()
      .returning();
    if (!created) return null;
    await audit(ctx.actor, { module: "reception", action: "voc_report_created", summary: `生成买家之声专题分析「${title}」`, targetType: "voc_spike_report", targetId: created.id, data: { week, key: s.key } }, tx);
    return created;
  });
  if (!row) {
    // 两个人同时点：后到的拿已有那份
    const [again] = await db().select({ id: R.id }).from(R).where(and(eq(R.merchantId, scope.merchantId), eq(R.week, week), eq(R.spikeKey, s.key))).limit(1);
    throw conflict("这条突增本周已经有专题分析了。", { reportId: again?.id }, "voc_report_exists");
  }
  await noteItemEvent(scope.merchantId, rowKeyOfSpike(s.key), "report", ctx.membership.id, `${ctx.user.name} 出了专题分析「${title}」`, row.id);
  return toReport(ctx, row, ctx.user.name);
}

/** 改建议或定稿：生成人或管理员，定稿后 409 */
export async function patchVocReport(ctx: MemberContext, id: string, body: VocReportPatch): Promise<VocSpikeReport> {
  vocScope(ctx);
  const row = await loadRow(ctx, id);
  if (ctx.membership.role !== "admin" && row.createdBy !== ctx.membership.id) throw forbidden("只有管理员和生成这份专题分析的人能改。", "voc_report_not_owner");
  if (row.status === "final") throw conflict("这份专题分析已经定稿，不能再改。", undefined, "voc_report_final");
  const updated = await db().transaction(async (tx) => {
    const [u] = await tx
      .update(R)
      .set({ ...(body.advice ? { advice: body.advice } : {}), ...(body.final ? { status: "final" as const, finalizedAt: new Date() } : {}), updatedAt: new Date() })
      .where(and(eq(R.id, id), eq(R.status, "draft")))
      .returning();
    if (!u) return null;
    await audit(ctx.actor, { module: "reception", action: body.final ? "voc_report_finalized" : "voc_report_edited", summary: `${body.final ? "定稿" : "修改"}买家之声专题分析「${u.title}」`, targetType: "voc_spike_report", targetId: id }, tx);
    return u;
  });
  if (!updated) throw conflict("这份专题分析已经定稿，不能再改。", undefined, "voc_report_final");
  const by = updated.createdBy ? (await names([updated.createdBy])).get(updated.createdBy) ?? null : null;
  return toReport(ctx, updated, by);
}
