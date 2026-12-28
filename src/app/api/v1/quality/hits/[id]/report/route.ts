import { route } from "@/server/http/route";
import { reportHit } from "@/server/quality/hits";

// FLOW-QUALITY 报「规则判错」，命中改成误判并写审计（API-QA-011）
export const POST = route({
  auth: "member",
  perm: "dashboard.view",
  idempotency: "optional",
  handler: ({ ctx, params }) => reportHit(ctx, String(params.id)),
});
