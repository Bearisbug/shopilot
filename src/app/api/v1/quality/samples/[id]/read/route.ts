import { route } from "@/server/http/route";
import { markSampleRead } from "@/server/quality/service";

// FLOW-QUALITY 客服对本人已复核的样本点「我知道了」（API-QA-005），只记第一次的时间
export const POST = route({
  auth: "member",
  perm: "data.own",
  idempotency: "optional",
  handler: ({ ctx, params }) => markSampleRead(ctx, String(params.id)),
});
