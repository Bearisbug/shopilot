import { vocSegmentQuery } from "@/contracts/voc";
import { route } from "@/server/http/route";
import { withRootProducts } from "@/server/products/family";
import { vocSegments } from "@/server/voc/service";

// FLOW-VOC 追溯会话段列表：按纠错后的标签筛，cursor 是偏移量
export const GET = route({ auth: "member", perm: "dashboard.view", query: vocSegmentQuery, handler: async ({ ctx, query }) => vocSegments(ctx, await withRootProducts(ctx.merchant.id, query)) });
