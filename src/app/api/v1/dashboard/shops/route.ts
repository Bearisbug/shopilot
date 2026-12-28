import { dashboardQuery } from "@/contracts/dashboard";
import { dashboardShops } from "@/server/dashboard/breakdown";
import { route } from "@/server/http/route";

// API-DASH-010 按店铺对比：每家店的会话段、首响、回复率、AI 独立解决、转人工与工单按时率
export const GET = route({
  auth: "member",
  perm: "dashboard.view",
  query: dashboardQuery,
  handler: ({ ctx, query }) => dashboardShops(ctx, query.spec),
});
