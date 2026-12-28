import { vocIssueKeyQuery } from "@/contracts/voc-v2";
import { route } from "@/server/http/route";
import { withRootProducts } from "@/server/products/family";
import { vocImpact } from "@/server/voc/issues";

// API-VOC-028 一行问题的影响明细：对上的订单、售后单、成交额、超出平时的部分与 SKU
export const GET = route({ auth: "member", perm: "dashboard.view", query: vocIssueKeyQuery, handler: async ({ ctx, query }) => vocImpact(ctx, await withRootProducts(ctx.merchant.id, query)) });
