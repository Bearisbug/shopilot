import { productLibraryQuery } from "@/contracts/products";
import { route } from "@/server/http/route";
import { productLibrary } from "@/server/products/library";

// API-KB-055：产品库按系列、产品、规格列编码、链接数与近 90 天订单；全部成员可读，数字按负责店铺算
export const GET = route({ auth: "member", perm: "products.view", query: productLibraryQuery, handler: ({ ctx, query }) => productLibrary(ctx, query) });
