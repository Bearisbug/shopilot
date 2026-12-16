import { skuBindingBody, skuBindingQuery } from "@/contracts/products";
import { route } from "@/server/http/route";
import { listSkuBindings, saveSkuBindings } from "@/server/products/bindings";

// API-KB-046：按店铺列卖家 SKU、现在生效的产品与建议，只给管理员
export const GET = route({ auth: "member", perm: "products.manage", query: skuBindingQuery, handler: ({ ctx, query }) => listSkuBindings(ctx, query) });

// API-KB-047：确认或解除人工关联；关联已被别人改过时 409 sku_binding_stale
export const PUT = route({ auth: "member", perm: "products.manage", body: skuBindingBody, handler: ({ ctx, body }) => saveSkuBindings(ctx, body) });
