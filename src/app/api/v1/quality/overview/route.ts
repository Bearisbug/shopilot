import { qualityOverviewQuery } from "@/contracts/quality";
import { route } from "@/server/http/route";
import { qualityOverview } from "@/server/quality/service";

// FLOW-QUALITY 看质检概览：抽样与复核进度、正确率（未检与无依据不计入）、按成员与按天，不排名
export const GET = route({
  auth: "member",
  query: qualityOverviewQuery,
  handler: ({ ctx, query }) => qualityOverview(ctx, query.days),
});
