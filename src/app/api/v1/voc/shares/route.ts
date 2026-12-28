import { vocShareBody } from "@/contracts/voc";
import { json, route } from "@/server/http/route";
import { withRootProducts } from "@/server/products/family";
import { createVocShare, listVocShares } from "@/server/voc/shares";

// FLOW-VOC 对外分享：列出分享（管理员看全商户，组长看自己建的）；生成只含脱敏汇总的免登录网页链接
export const GET = route({ auth: "member", perm: "dashboard.view", handler: ({ ctx }) => listVocShares(ctx) });

export const POST = route({
  auth: "member",
  perm: "dashboard.view",
  body: vocShareBody,
  idempotency: "optional",
  handler: async ({ ctx, body }) => json(await createVocShare(ctx, await withRootProducts(ctx.merchant.id, body)), 201),
});
