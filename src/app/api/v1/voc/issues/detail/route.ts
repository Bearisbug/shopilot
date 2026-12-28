import { vocIssueKeyQuery } from "@/contracts/voc-v2";
import { route } from "@/server/http/route";
import { withRootProducts } from "@/server/products/family";
import { vocIssueDetail } from "@/server/voc/issues";

// API-VOC-027 一行问题的详情：趋势、拆开看、影响、代表原话、事项与标注
export const GET = route({ auth: "member", perm: "dashboard.view", query: vocIssueKeyQuery, handler: async ({ ctx, query }) => vocIssueDetail(ctx, await withRootProducts(ctx.merchant.id, query)) });
