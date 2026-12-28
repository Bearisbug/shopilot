// 订单、售后单、发票的行级可见性：管理员全部店铺；组长、员工只看负责店铺（DESIGN §10 行级表）。
// 负责范围缩小后，按编号打开时还放行本人没做完的：已认领未结束的会话的买家、名下未结工单牵涉到的那几张。
import { and, eq, exists, inArray, isNotNull, or, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { db, schema } from "../db/client";
import type { MemberContext } from "../auth/context";
import { OPEN_STATUSES } from "../tickets/scope";

/** 「订单与开票」只能查的人，处理按钮置灰的原因 */
export const VIEW_ONLY_REASON = "你的权限只能查订单，要处理请联系管理员调整";

const NONE = "00000000-0000-0000-0000-000000000000";

function scoped(ctx: MemberContext, merchantCol: PgColumn, shopCol: PgColumn): SQL {
  const conds = [eq(merchantCol, ctx.merchant.id)];
  if (ctx.shopIds !== null) conds.push(inArray(shopCol, ctx.shopIds.length ? ctx.shopIds : [NONE]));
  return and(...conds)!;
}

export const visibleOrders = (ctx: MemberContext) => scoped(ctx, schema.order.merchantId, schema.order.shopId);
export const visibleAfterSales = (ctx: MemberContext) => scoped(ctx, schema.afterSale.merchantId, schema.afterSale.shopId);
export const visibleInvoices = (ctx: MemberContext) => scoped(ctx, schema.invoice.merchantId, schema.invoice.shopId);
/** 售后待处理按店铺收窄（订单页口径），不按工单负责人 */
export const scopedTickets = (ctx: MemberContext) => scoped(ctx, schema.ticket.merchantId, schema.ticket.shopId);
export const visibleShops = (ctx: MemberContext) => scoped(ctx, schema.shop.merchantId, schema.shop.id);

export const canSeeShop = (ctx: MemberContext, shopId: string) => ctx.shopIds === null || ctx.shopIds.includes(shopId);

const c = schema.conversation;
const t = schema.ticket;
/** 本人已认领、还没结束的会话 */
const ownConversation = (ctx: MemberContext, more: SQL) =>
  exists(db().select({ id: c.id }).from(c).where(and(eq(c.merchantId, ctx.merchant.id), eq(c.handlingState, "human"), eq(c.claimedBy, ctx.membership.id), more)));
/** 本人名下还没结束的工单 */
const ownTicket = (ctx: MemberContext, more: SQL) =>
  exists(db().select({ id: t.id }).from(t).where(and(eq(t.merchantId, ctx.merchant.id), eq(t.assigneeId, ctx.membership.id), inArray(t.status, [...OPEN_STATUSES]), more)));

export function openableOrder(ctx: MemberContext): SQL {
  const o = schema.order;
  if (ctx.shopIds === null) return visibleOrders(ctx);
  return or(visibleOrders(ctx), and(eq(o.merchantId, ctx.merchant.id), or(ownTicket(ctx, eq(t.orderId, o.id)), and(isNotNull(o.buyerExternalId), ownConversation(ctx, and(eq(c.shopId, o.shopId), eq(c.buyerExternalId, o.buyerExternalId))!)))))!;
}

export function openableAfterSale(ctx: MemberContext): SQL {
  const a = schema.afterSale;
  if (ctx.shopIds === null) return visibleAfterSales(ctx);
  return or(
    visibleAfterSales(ctx),
    and(eq(a.merchantId, ctx.merchant.id), or(ownTicket(ctx, or(eq(t.afterSaleId, a.id), eq(t.orderId, a.orderId))!), and(isNotNull(a.buyerExternalId), ownConversation(ctx, and(eq(c.shopId, a.shopId), eq(c.buyerExternalId, a.buyerExternalId))!)))),
  )!;
}

/** 这家店能不能用来选商品、选券、选转交的人：负责它，或本人在这家店还有没做完的会话或工单 */
export async function canWorkIn(ctx: MemberContext, shopId: string): Promise<boolean> {
  if (canSeeShop(ctx, shopId)) return true;
  const [row] = await db()
    .select({ id: schema.shop.id })
    .from(schema.shop)
    .where(and(eq(schema.shop.id, shopId), eq(schema.shop.merchantId, ctx.merchant.id), or(ownConversation(ctx, eq(c.shopId, shopId)), ownTicket(ctx, eq(t.shopId, shopId)))))
    .limit(1);
  return !!row;
}
