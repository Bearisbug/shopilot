import { route } from "@/server/http/route";
import { runFactCheck } from "@/server/quality/service";

// FLOW-QUALITY 组长手动触发事实初判：还没初判、没有依据或初判失败的样本可以再判一次；已初判过 409
export const POST = route({
  auth: "member",
  perm: "dashboard.view",
  idempotency: "optional",
  handler: ({ ctx, params }) => runFactCheck(ctx, String(params.id)),
});
