import { vocWeekPageQuery } from "@/contracts/voc-pages";
import { route } from "@/server/http/route";
import { withRootProducts } from "@/server/products/family";
import { vocWeekPages } from "@/server/voc/pages";

// API-VOC-042 本周页最上面的三张卡：市场、产品、售后各自的第一条结论
export const GET = route({ auth: "member", perm: "dashboard.view", query: vocWeekPageQuery, handler: async ({ ctx, query }) => vocWeekPages(ctx, await withRootProducts(ctx.merchant.id, query)) });
