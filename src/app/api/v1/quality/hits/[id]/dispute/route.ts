import { route } from "@/server/http/route";
import { disputeHit } from "@/server/quality/hits";

// FLOW-QUALITY 客服对本人的命中提出异议，通知负责该店的组长（API-QA-012）
export const POST = route({
  auth: "member",
  perm: "data.own",
  idempotency: "optional",
  handler: ({ ctx, params }) => disputeHit(ctx, String(params.id)),
});
