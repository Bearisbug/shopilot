import { vocNameBody } from "@/contracts/voc-facets";
import { json, route } from "@/server/http/route";
import { createSubcategory } from "@/server/issues/catalog";

// 二级问题类别（API-VOC-021）：管理员在一级下新增；同名 409，满 12 个 409
export const POST = route({
  auth: "member",
  perm: "reception.manage",
  body: vocNameBody,
  idempotency: "optional",
  handler: async ({ ctx, params, body }) => json(await createSubcategory(ctx, String(params.id), body.name), 201),
});
