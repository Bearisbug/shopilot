import { vocIssuesQuery } from "@/contracts/voc-v2";
import { route } from "@/server/http/route";
import { withRootProducts } from "@/server/products/family";
import { vocIssues } from "@/server/voc/issues";

// API-VOC-026 买家之声·分析的问题表：按拆法（类别、格子、产品、诉求、市场、店铺）一行一个，带口径、影响摘要、状态与事项
export const GET = route({ auth: "member", perm: "dashboard.view", query: vocIssuesQuery, handler: async ({ ctx, query }) => vocIssues(ctx, await withRootProducts(ctx.merchant.id, query)) });
