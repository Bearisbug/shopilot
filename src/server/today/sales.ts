// 客服引导的销售额（REQ-DASH-004）：买家下单前 7 天内，同店会话里最后一位人工回复他的成员算这一单，一单只算一个人。
// 与 TikTok 后台「客服引导成交」同一窗口；AI 自动回复和卖家后台直接回复的不算。金额按参考汇率折成人民币，只作归因估算。
import { sql } from "drizzle-orm";
import type { Ratio } from "@/contracts/dashboard";
import type { VocMoney } from "@/contracts/voc-v2";
import { addMoney, toCny } from "@/lib/fx-reference";
import type { MemberContext } from "@/server/auth/context";
import { ratio } from "@/server/dashboard/service";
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

/** 付过款的单：没付款、付款前就取消的不算，货到付款按已进入发货算 */
const PAID = sql`${O.statusGroup} <> 'unpaid' and (${O.statusGroup} <> 'cancelled' or ${O.payment}->>'paidAt' is not null)`;

/** 下单前 7 天内同店会话里最后一位人工回复他的成员 */
const LAST_REPLY = sql`
      select ${M.sentBy} as member, ${M.sentAt} as at from ${C} join ${M} on ${M.conversationId} = ${C.id}
      where ${C.shopId} = ${O.shopId} and ${C.buyerExternalId} = ${O.buyerExternalId} and ${C.buyerKind} = 'buyer'
        and ${M.senderRole} = 'agent' and ${M.sentBy} is not null and ${M.sendStatus} = 'sent'
        and ${M.sentAt} <= ${O.platformCreatedAt} and ${M.sentAt} > ${O.platformCreatedAt} - make_interval(days => ${GUIDED_DAYS})
      order by ${M.sentAt} desc limit 1`;

const inShops = (ctx: MemberContext, col: typeof O.shopId | typeof C.shopId) => (ctx.shopIds ? sql`and ${col} in (${sql.join(ctx.shopIds.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``);

/**
 * 按人的转化：分母是这段时间里本人人工回复过的买家（同一家店的同一位买家算一个），分子是其中在回复后 7 天内下单付款、
 * 并且下单前最后回复的也是本人的。段末 7 天的买家还可能下单，近期的数之后会涨。
 */
export async function buyerConversion(ctx: MemberContext, b: { start: Date; end: Date }): Promise<(memberId: string) => Ratio> {
  if (ctx.shopIds && !ctx.shopIds.length) return () => ratio(0, 0);
  const [replied, bought] = await Promise.all([
    db().execute<{ member: string; n: number }>(sql`
      select ${M.sentBy} as member, count(distinct (${C.shopId}, ${C.buyerExternalId}))::int as n from ${M} join ${C} on ${C.id} = ${M.conversationId}
      where ${C.merchantId} = ${ctx.merchant.id} ${inShops(ctx, C.shopId)} and ${C.buyerKind} = 'buyer' and ${C.buyerExternalId} is not null
        and ${M.senderRole} = 'agent' and ${M.sentBy} is not null and ${M.sendStatus} = 'sent' and ${M.sentAt} >= ${b.start} and ${M.sentAt} < ${b.end}
      group by 1`),
    db().execute<{ member: string; n: number }>(sql`
      select g.member, count(distinct (${O.shopId}, ${O.buyerExternalId}))::int as n from ${O} cross join lateral (${LAST_REPLY}) g
      where ${O.merchantId} = ${ctx.merchant.id} ${inShops(ctx, O.shopId)} and ${PAID} and g.at >= ${b.start} and g.at < ${b.end}
        and ${O.platformCreatedAt} >= ${b.start} and ${O.platformCreatedAt} < ${new Date(b.end.getTime() + GUIDED_DAYS * 86_400_000)}
      group by 1`),
  ]);
  const of = (rows: { member: string; n: number }[], id: string) => rows.find((r) => r.member === id)?.n ?? 0;
  return (id) => ratio(of(bought.rows, id), of(replied.rows, id));
}

/** GMV 只算付过款的单；净 GMV 再去掉已取消的单和已退的金额 */
export async function guidedSales(ctx: MemberContext, b: { start: Date; end: Date }): Promise<{ total: GuidedSales; of: (memberId: string) => GuidedSales }> {
  if (ctx.shopIds && !ctx.shopIds.length) return { total: done(tally()), of: () => done(tally()) };
  const { rows } = await db().execute<{ member: string; currency: string; total: string; cancelled: boolean; refunded: string }>(sql`
    select g.member, ${O.currency} as currency, ${O.totalAmount} as total, ${O.statusGroup} = 'cancelled' as cancelled,
      (select coalesce(sum(coalesce(${A.amount}, ${O.totalAmount})), 0) from ${A} where ${A.shopId} = ${O.shopId} and ${A.externalOrderId} = ${O.externalOrderId} and ${REFUNDED}) as refunded
    from ${O}
    cross join lateral (${LAST_REPLY}) g
    where ${O.merchantId} = ${ctx.merchant.id} ${inShops(ctx, O.shopId)}
      and ${O.platformCreatedAt} >= ${b.start} and ${O.platformCreatedAt} < ${b.end}
      and ${PAID}`);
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
