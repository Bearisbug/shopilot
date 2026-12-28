import { vocSubcategoryQuery } from "@/contracts/voc";
import { route } from "@/server/http/route";
import { withRootProducts } from "@/server/products/family";
import { vocCellSubcategories } from "@/server/issues/facets";

// FLOW-VOC 一格（产品 × 问题类别）的二级拆分（API-VOC-023）：突增详情与格子抽屉用，时段、筛选与范围同 API-VOC-001
export const GET = route({ auth: "member", perm: "dashboard.view", query: vocSubcategoryQuery, handler: async ({ ctx, query }) => vocCellSubcategories(ctx, await withRootProducts(ctx.merchant.id, query)) });
