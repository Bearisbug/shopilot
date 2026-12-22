import { vocQuery } from "@/contracts/voc";
import { route } from "@/server/http/route";
import { withRootProducts } from "@/server/products/family";
import { vocClusters } from "@/server/voc/clusters";

// FLOW-VOC「其他」的聚类建议（API-VOC-002）：统计页同一套时段与筛选下，按问题总结字面相似分组
export const GET = route({ auth: "member", perm: "dashboard.view", query: vocQuery, handler: async ({ ctx, query }) => vocClusters(ctx, await withRootProducts(ctx.merchant.id, query)) });
