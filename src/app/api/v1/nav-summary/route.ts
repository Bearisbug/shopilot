import { and, count, eq, inArray, isNull, lte } from "drizzle-orm";
import type { NavSummary } from "@/contracts/nav";
import { db, schema } from "@/server/db/client";
import { route } from "@/server/http/route";
import { viewCounts } from "@/server/conversations/queries";
import { qualitySummary } from "@/server/quality/service";
import { knowledgeBadge } from "@/server/knowledge/badge";
import { countShopsNeedingAttention } from "@/server/shops/service";
import { OPEN_STATUSES, visibleTickets } from "@/server/tickets/scope";
import { cachedSpikeCount } from "@/server/voc/digest";
import { vocScope } from "@/server/voc/service";

// API-NAV-001
export const GET = route({
  auth: "member",
  allowTwoFactorPending: true,
  handler: async ({ ctx }): Promise<NavSummary> => {
    const counts = await viewCounts(ctx);
    const soon = new Date(Date.now() + 6 * 3600_000);
    const [tb] = await db()
      .select({ n: count() })
      .from(schema.ticket)
      .where(and(visibleTickets(ctx), inArray(schema.ticket.status, [...OPEN_STATUSES]), lte(schema.ticket.dueAt, soon)));
    const [un] = await db()
      .select({ n: count() })
      .from(schema.notification)
      .where(and(eq(schema.notification.membershipId, ctx.membership.id), isNull(schema.notification.readAt)));
    let shopsAttention = 0;
    if (ctx.can("shops.manage")) shopsAttention = await countShopsNeedingAttention(ctx.merchant.id);
    const { todo: qualityTodo } = await qualitySummary(ctx);
    // 买家之声角标只用缓存，不拖慢侧栏
    const vocSpikes = ctx.membership.role !== "agent" && ctx.can("dashboard.view") ? cachedSpikeCount(vocScope(ctx)) : undefined;
    return {
      counts,
      ticketsBadge: tb.n,
      knowledgeBadge: await knowledgeBadge(ctx),
      shopsAttention,
      qualityTodo,
      unreadNotifications: un.n,
      ...(vocSpikes !== undefined && { vocSpikes }),
    };
  },
});
