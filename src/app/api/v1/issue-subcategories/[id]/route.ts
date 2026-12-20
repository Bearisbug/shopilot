import { vocNameBody } from "@/contracts/voc-facets";
import { route } from "@/server/http/route";
import { deleteSubcategory, renameSubcategory } from "@/server/issues/catalog";

// 二级问题类别改名、删除（API-VOC-021）；删除后其中会话段算「未细分」，不重新提取
export const PATCH = route({ auth: "member", perm: "reception.manage", body: vocNameBody, handler: ({ ctx, params, body }) => renameSubcategory(ctx, String(params.id), body.name) });

export const DELETE = route({ auth: "member", perm: "reception.manage", handler: ({ ctx, params }) => deleteSubcategory(ctx, String(params.id)) });
