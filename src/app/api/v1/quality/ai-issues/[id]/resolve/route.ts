import { route } from "@/server/http/route";
import { resolveAiIssue } from "@/server/quality/service";

// FLOW-QUALITY 把一条 AI 问题标成已处理（API-QA-014）
export const POST = route({
  auth: "member",
  idempotency: "optional",
  handler: ({ ctx, params }) => resolveAiIssue(ctx, String(params.id)),
});
