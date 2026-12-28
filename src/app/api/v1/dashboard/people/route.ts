import { dashboardQuery } from "@/contracts/dashboard";
import { dashboardPeople } from "@/server/dashboard/breakdown";
import { route } from "@/server/http/route";

// API-DASH-011 按人统计：考核、转化率、引导 GMV、知识贡献、未结工单等
export const GET = route({
  auth: "member",
  perm: "dashboard.view",
  query: dashboardQuery,
  handler: ({ ctx, query }) => dashboardPeople(ctx, query.spec, query.shopId),
});
