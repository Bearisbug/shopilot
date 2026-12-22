// 客服引导的销售额（REQ-DASH-004）：买家下单前 7 天内，同店会话里最后一位人工回复他的成员算这一单，一单只算一个人。
// 与 TikTok 后台「客服引导成交」同一窗口；AI 自动回复和卖家后台直接回复的不算。金额按参考汇率折成人民币，只作归因估算。
import { sql } from "drizzle-orm";
import type { VocMoney } from "@/contracts/voc-v2";
import { addMoney, toCny } from "@/lib/fx-reference";
import type { MemberContext } from "@/server/auth/context";
import { db, schema } from "@/server/db/client";

export const GUIDED_DAYS = 7;

const O = schema.order;
const A = schema.afterSale;
const C = schema.conversation;
const M = schema.message;

/** 平台已同意或已完成的退货退款；还在处理、被拒绝、买家撤销的不扣 */
const REFUNDED = sql`${A.kind} = 'return' and ${A.platformStatus} in ('ACCEPTED', 'RETURN_OR_REFUND_REQUEST_COMPLETE', 'REPLACEMENT_REQUEST_REFUND_SUCCESS', 'EXCHANGE_REQUEST_REFUND_SUCCESS')`;

export type GuidedSales = { orders: number; gmv: VocMoney; net: VocMoney };
type Tally = { orders: number; gmv: Record<string, number>; net: Record<string, number> };
const tally = (): Tally => ({ orders: 0, gmv: {}, net: {} });
const done = (t: Tally): GuidedSales => ({ orders: t.orders, gmv: toCny(t.gmv), net: toCny(t.net) });

/** GMV 只算付过款的单（没付款、付款前就取消的不算，货到付款按已进入发货算）；净 GMV 再去掉已取消的单和已退的金额 */
export async function guidedSales(ctx: MemberContext, b: { start: Date; end: Date }): Promise<{ total: GuidedSales; of: (memberId: string) => GuidedSales }> {
  if (ctx.shopIds && !ctx.shopIds.length) return { total: done(tally()), of: () => done(tally()) };
  const shops = ctx.shopIds ? sql`and ${O.shopId} in (${sql.join(ctx.shopIds.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``;
  const { rows } = await db().execute<{ member: string; currency: string; total: string; cancelled: boolean; refunded: string }>(sql`
    select g.member, ${O.currency} as currency, ${O.totalAmount} as total, ${O.statusGroup} = 'cancelled' as cancelled,
      (select coalesce(sum(coalesce(${A.amount}, ${O.totalAmount})), 0) from ${A} where ${A.shopId} = ${O.shopId} and ${A.externalOrderId} = ${O.externalOrderId} and ${REFUNDED}) as refunded
    from ${O}
    cross join lateral (
      select ${M.sentBy} as member from ${C} join ${M} on ${M.conversationId} = ${C.id}
      where ${C.shopId} = ${O.shopId} and ${C.buyerExternalId} = ${O.buyerExternalId} and ${C.buyerKind} = 'buyer'
        and ${M.senderRole} = 'agent' and ${M.sentBy} is not null and ${M.sendStatus} = 'sent'
        and ${M.sentAt} <= ${O.platformCreatedAt} and ${M.sentAt} > ${O.platformCreatedAt} - make_interval(days => ${GUIDED_DAYS})
      order by ${M.sentAt} desc limit 1
    ) g
    where ${O.merchantId} = ${ctx.merchant.id} ${shops}
      and ${O.platformCreatedAt} >= ${b.start} and ${O.platformCreatedAt} < ${b.end}
      and ${O.statusGroup} <> 'unpaid' and (${O.statusGroup} <> 'cancelled' or ${O.payment}->>'paidAt' is not null)`);
  const total = tally();
  const byMember = new Map<string, Tally>();
  for (const r of rows) {
    const amount = Number(r.total) || 0;
    const net = r.cancelled ? 0 : Math.max(0, amount - Number(r.refunded));
    for (const t of [total, byMember.get(r.member) ?? byMember.set(r.member, tally()).get(r.member)!]) {
      t.orders += 1;
      addMoney(t.gmv, r.currency, amount);
      addMoney(t.net, r.currency, net);
    }
  }
  return { total: done(total), of: (id) => done(byMember.get(id) ?? tally()) };
}
