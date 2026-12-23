import { productBundleBody, productBundlesQuery } from "@/contracts/products";
import { route } from "@/server/http/route";
import { productBundles, saveBundle } from "@/server/products/library";

// API-KB-056：套装与认不出的卖家 SKU，全部成员可读，数字按负责店铺算
export const GET = route({ auth: "member", perm: "products.view", query: productBundlesQuery, handler: ({ ctx, query }) => productBundles(ctx, query) });

// API-KB-057：确认一个套装的组成；别人刚改过时 409 bundle_stale
export const PUT = route({ auth: "member", perm: "products.manage", body: productBundleBody, handler: ({ ctx, body }) => saveBundle(ctx, body) });
