import { qualityReviewBody } from "@/contracts/quality";
import { route } from "@/server/http/route";
import { reviewSample } from "@/server/quality/service";

// FLOW-QUALITY 组长保存复核：平台规则与事实分列判定，记复核人与时间，写审计；版本不一致 409
export const PUT = route({
  auth: "member",
  perm: "data.own",
  body: qualityReviewBody,
  idempotency: "optional",
  handler: ({ ctx, params, body }) => reviewSample(ctx, String(params.id), body),
});
