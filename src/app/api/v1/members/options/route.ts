import { memberOptionsQuery } from "@/contracts/team";
import { route } from "@/server/http/route";
import { Problem } from "@/server/http/problem";
import { canWorkIn } from "@/server/orders/scope";
import { memberOptions } from "@/server/team/service";

// API-TEAM-012：转交、建工单、指派买家之声事项选人
export const GET = route({
  auth: "member",
  query: memberOptionsQuery,
  handler: async ({ ctx, query }) => {
    if (query.shopId && !(await canWorkIn(ctx, query.shopId))) throw new Problem("not-found");
    return { items: await memberOptions(ctx, query.shopId, query.perm) };
  },
});
