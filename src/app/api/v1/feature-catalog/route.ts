import { vocFeatureBody } from "@/contracts/voc-facets";
import { json, route } from "@/server/http/route";
import { createFeature } from "@/server/issues/catalog";

// 功能清单（API-VOC-022）：管理员在某个产品类目下新增功能；同类目同名 409
export const POST = route({
  auth: "member",
  perm: "reception.manage",
  body: vocFeatureBody,
  idempotency: "optional",
  handler: async ({ ctx, body }) => json(await createFeature(ctx, body.category, body.name), 201),
});
