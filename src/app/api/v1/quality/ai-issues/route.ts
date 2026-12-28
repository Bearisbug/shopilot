import { qualityAiIssuesQuery } from "@/contracts/quality";
import { route } from "@/server/http/route";
import { listAiIssues } from "@/server/quality/service";

// FLOW-QUALITY AI 问题清单（API-QA-013）：复核确认「AI 没按知识回答」记下的问题，管理员与组长看范围内的
export const GET = route({
  auth: "member",
  perm: "dashboard.view",
  query: qualityAiIssuesQuery,
  handler: ({ ctx, query }) => listAiIssues(ctx, query.status),
});
