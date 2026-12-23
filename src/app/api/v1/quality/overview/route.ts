import { qualityOverviewQuery } from "@/contracts/quality";
import { route } from "@/server/http/route";
import { qualityOverview } from "@/server/quality/service";

// FLOW-QUALITY 看质检概览（API-QA-006）：某一周的复核进度、合格率（只算随机抽样）、规则命中、归属分布、按人、近 4 周与 AI 对人工，不排名
export const GET = route({
  auth: "member",
  perm: "dashboard.view",
  query: qualityOverviewQuery,
  handler: ({ ctx, query }) => qualityOverview(ctx, query.week),
});
