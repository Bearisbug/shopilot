// 会话行级可见性（DESIGN §10 行级表）。所有会话查询都经这里拼条件（ADR-003）。
import { and, eq, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { schema } from "../db/client";
import type { MemberContext } from "../auth/context";

const c = schema.conversation;
const NONE = "00000000-0000-0000-0000-000000000000";

export type ConvView = "queue" | "ai" | "mine" | "team" | "done";

function shopCond(ctx: MemberContext): SQL | undefined {
  if (ctx.shopIds === null) return undefined;
  return inArray(c.shopId, ctx.shopIds.length ? ctx.shopIds : [NONE]);
}

/** 本商户、负责店铺内的会话（不看是谁在处理；看板、今日看板等统计用） */
export function shopScopedConversations(ctx: MemberContext): SQL {
  const base = [eq(c.merchantId, ctx.merchant.id)];
  const shops = shopCond(ctx);
  if (shops) base.push(shops);
  return and(...base)!;
}

/** 本人已认领、还没结束的会话。负责范围缩小后，这些会话仍能打开、处理完 */
const ownOpen = (ctx: MemberContext) => and(eq(c.merchantId, ctx.merchant.id), eq(c.handlingState, "human"), eq(c.claimedBy, ctx.membership.id))!;

/** 只处理自己会话的人看得到的：还没人接的、本人在处理的、本人首个认领且已结束的，不含同事处理中的 */
export function personalConversations(ctx: MemberContext): SQL {
  return or(
    and(
      shopScopedConversations(ctx),
      or(
        inArray(c.handlingState, ["bot", "awaiting_human"]),
        // 平台后台有人回复过、没有 Shopilot 处理人的：负责店铺的成员可以打开并接手
        and(eq(c.handlingState, "human"), isNull(c.claimedBy)),
        eq(c.claimedBy, ctx.membership.id),
        and(eq(c.handlingState, "closed"), sql`exists (select 1 from segment s where s.conversation_id = ${c.id} and s.first_claimed_by = ${ctx.membership.id})`),
      ),
    ),
    ownOpen(ctx),
  )!;
}

/** 成员可见的全部会话 */
export function visibleConversations(ctx: MemberContext): SQL {
  return ctx.can("wb.team") ? or(shopScopedConversations(ctx), ownOpen(ctx))! : personalConversations(ctx);
}

export function viewCondition(ctx: MemberContext, view: ConvView): SQL {
  switch (view) {
    case "queue":
      return and(eq(c.handlingState, "awaiting_human"), eq(c.buyerKind, "buyer"))!;
    case "ai":
      return eq(c.handlingState, "bot");
    case "mine":
      return and(eq(c.handlingState, "human"), eq(c.claimedBy, ctx.membership.id))!;
    case "team":
      // 他人处理中：同事处理中的，加平台后台处理、没有 Shopilot 处理人的（claimed_by 为空，ne 比不出来要单列）
      return and(eq(c.handlingState, "human"), or(isNull(c.claimedBy), ne(c.claimedBy, ctx.membership.id)))!;
    case "done":
      return eq(c.handlingState, "closed");
  }
}
