import { productPatch } from "@/contracts/products";
import { route } from "@/server/http/route";
import { deleteProduct, productDetail, updateProduct } from "@/server/products/dictionary";

// API-KB-054：产品档案、常见问题与商品明细（全部成员可读，员工只列负责店铺的商品）
export const GET = route({ auth: "member", perm: "products.view", handler: ({ ctx, params }) => productDetail(ctx, String(params.id)) });

// API-KB-022
export const PATCH = route({ auth: "member", perm: "products.manage", body: productPatch, handler: ({ ctx, params, body }) => updateProduct(ctx, String(params.id), body) });

// API-KB-023：还有问答关联时 409 product_in_use
export const DELETE = route({
  auth: "member",
  perm: "products.manage",
  handler: async ({ ctx, params }) => {
    await deleteProduct(ctx, String(params.id));
    return new Response(null, { status: 204 });
  },
});
