import { vocNameBody } from "@/contracts/voc-facets";
import { route } from "@/server/http/route";
import { deleteFeature, renameFeature } from "@/server/issues/catalog";

// 功能清单改名、删除（API-VOC-022）：已提取的段按功能 id 记，改名跟着变；删除后提到它的段算清单外
export const PATCH = route({ auth: "member", perm: "reception.manage", body: vocNameBody, handler: ({ ctx, params, body }) => renameFeature(ctx, String(params.id), body.name) });

export const DELETE = route({
  auth: "member",
  perm: "reception.manage",
  handler: async ({ ctx, params }) => {
    await deleteFeature(ctx, String(params.id));
    return new Response(null, { status: 204 });
  },
});
