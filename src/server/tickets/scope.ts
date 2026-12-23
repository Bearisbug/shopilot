// 工单行级可见性：能管全部工单的人看负责店铺的全部工单；其他人只看指派给自己的（DESIGN §10）。
import { and, eq, inArray, or, type SQL } from "drizzle-orm";
import { schema } from "../db/client";
import type { MemberContext } from "../auth/context";

const t = schema.ticket;

export const OPEN_STATUSES = ["open", "in_progress", "waiting"] as const;

export function visibleTickets(ctx: MemberContext): SQL {
  const conds = [eq(t.merchantId, ctx.merchant.id)];
  if (ctx.shopIds !== null) conds.push(inArray(t.shopId, ctx.shopIds.length ? ctx.shopIds : ["00000000-0000-0000-0000-000000000000"]));
  if (!ctx.can("tickets.manage")) conds.push(eq(t.assigneeId, ctx.membership.id));
  // 负责范围缩小后，名下还没结束的工单仍能打开、处理完
  const ownOpen = and(eq(t.merchantId, ctx.merchant.id), eq(t.assigneeId, ctx.membership.id), inArray(t.status, [...OPEN_STATUSES]));
  return or(and(...conds), ownOpen)!;
}
