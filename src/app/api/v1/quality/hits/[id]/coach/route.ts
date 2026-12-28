import { route } from "@/server/http/route";
import { coachHit } from "@/server/quality/hits";

// FLOW-QUALITY 标「已一对一辅导」并关闭客服的命中（API-QA-010）
export const POST = route({
  auth: "member",
  perm: "dashboard.view",
  idempotency: "optional",
  handler: ({ ctx, params }) => coachHit(ctx, String(params.id)),
});
