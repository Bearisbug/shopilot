import { route } from "@/server/http/route";
import { getHit } from "@/server/quality/hits";

// FLOW-QUALITY 一条命中所在会话段的原文（API-QA-009）：员工只能看本人的
export const GET = route({
  auth: "member",
  perm: "data.own",
  handler: ({ ctx, params }) => getHit(ctx, String(params.id)),
});
