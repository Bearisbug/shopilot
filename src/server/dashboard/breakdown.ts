// 数据页的两张拆分表：按店铺对比（API-DASH-010）、按人统计（API-DASH-011）。算法与同页汇总、看板「团队 › 本月」相同，只是拆开。
import { and, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import type { DashboardShops, DashRangeSpec } from "@/contracts/dashboard";
import type { AssessmentPlatform, DashboardPeople } from "@/contracts/today";
import type { MemberContext } from "@/server/auth/context";
import { db, schema } from "@/server/db/client";
import { scopedTickets, visibleShops } from "@/server/orders/scope";
import { OPEN_STATUSES } from "@/server/tickets/scope";
import { buyerConversion } from "@/server/today/sales";
import { leadProgress, personFigures, segmentsByShop, segStats } from "@/server/today/service";
import { assessmentTargets } from "@/server/today/targets";
import { narrowToShop, rangeBounds, ratio, ticketsOnTimeByShop } from "./service";

const S = schema.shop;
const T = schema.ticket;
const MB = schema.membership;
const MS = schema.membershipShop;

const shopsIn = (ctx: MemberContext) =>
  db().select({ id: S.id, name: S.name, platform: S.platform }).from(S).where(and(visibleShops(ctx), ne(S.status, "disconnected"))).orderBy(S.platform, S.name);

export async function dashboardShops(ctx: MemberContext, spec: DashRangeSpec): Promise<DashboardShops> {
  const b = rangeBounds(spec, ctx.merchant.timezone);
  const [shops, seg, tickets] = await Promise.all([shopsIn(ctx), segStats({ ctx }, b), ticketsOnTimeByShop(ctx, b)]);
  return {
    shops: shops.map((s) => {
      const t = seg.byShop.find((r) => r.shopId === s.id);
      const r12 = seg.r12.byShop.get(s.id);
      return {
        shopId: s.id,
        name: s.name,
        platform: s.platform,
        segments: t?.segments ?? 0,
        firstReplyAvgSec: seg.replies.byShopMean.get(s.id) ?? null,
        replied12h: ratio(r12?.num ?? 0, r12?.den ?? 0),
        aiResolved: ratio(t?.aiResolved ?? 0, t?.aiEnded ?? 0),
        handoffRate: ratio(t?.handedOff ?? 0, t?.aiSegments ?? 0),
        ticketsOnTimeRate: tickets.get(s.id) ?? ratio(0, 0),
      };
    }),
  };
}

/** 这段时间接过会话、转交过或解决过工单的人，加上手里还有未结工单的人；管理员看全部，组长只看负责店铺里的 */
export async function dashboardPeople(full: MemberContext, spec: DashRangeSpec, shopId?: string): Promise<DashboardPeople> {
  const ctx = narrowToShop(full, shopId);
  const b = rangeBounds(spec, ctx.merchant.timezone);
  const now = new Date();
  const shops = await shopsIn(ctx);
  const platforms = [...new Set(shops.map((s) => s.platform))] as AssessmentPlatform[];
  const [figures, conversion, open, targets, byShop] = await Promise.all([
    personFigures(ctx, b, platforms),
    buyerConversion(ctx, b),
    db()
      .select({ id: T.assigneeId, open: sql<number>`count(*)::int`, overdue: sql<number>`count(*) filter (where ${T.dueAt} < ${now})::int` })
      .from(T)
      .where(and(scopedTickets(ctx), inArray(T.status, [...OPEN_STATUSES]), isNotNull(T.assigneeId)))
      .groupBy(T.assigneeId),
    assessmentTargets(ctx.merchant.id),
    segmentsByShop({ ctx }, b),
  ]);
  const ids = [...new Set([...figures.stats.map((p) => p.membershipId), ...open.map((t) => t.id!)])];
  if (!ids.length) return { people: [] };
  const [members, links] = await Promise.all([
    db().select({ id: MB.id, name: schema.user.name, role: MB.role }).from(MB).innerJoin(schema.user, eq(schema.user.id, MB.userId)).where(and(eq(MB.merchantId, ctx.merchant.id), inArray(MB.id, ids))),
    db().select({ id: MS.membershipId, shopId: MS.shopId }).from(MS).where(inArray(MS.membershipId, ids)),
  ]);
  return {
    people: members
      .map((m) => {
        const own = shops.filter((s) => links.some((l) => l.id === m.id && l.shopId === s.id));
        const f = figures.of({ ...m, platforms: new Set(own.map((s) => s.platform)) });
        // 组长只看得到自己负责的店，别的组长的考核算不全
        const lead = m.role === "lead" && (full.shopIds === null || m.id === ctx.membership.id);
        const t = open.find((x) => x.id === m.id);
        return { membershipId: m.id, name: m.name, role: m.role, ...f, assessment: lead ? leadProgress(targets, own, byShop) : f.assessment, conversion: conversion(m.id), openTickets: t?.open ?? 0, overdueTickets: t?.overdue ?? 0 };
      })
      .sort((x, y) => y.segments - x.segments || x.name.localeCompare(y.name, "zh-CN")),
  };
}
