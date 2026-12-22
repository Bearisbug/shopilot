import { vocQuery } from "@/contracts/voc";
import { route } from "@/server/http/route";
import { withRootProducts } from "@/server/products/family";
import { vocFacets } from "@/server/issues/facets";

// FLOW-VOC 靠 AI 抽取的几块（API-VOC-020）：功能口碑、买家要的功能、竞品、客户诉求、二级拆分；筛选与范围同 API-VOC-001
export const GET = route({ auth: "member", perm: "dashboard.view", query: vocQuery, handler: async ({ ctx, query }) => vocFacets(ctx, await withRootProducts(ctx.merchant.id, query)) });
