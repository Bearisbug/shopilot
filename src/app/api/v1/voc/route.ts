import { vocQuery } from "@/contracts/voc";
import { route } from "@/server/http/route";
import { withRootProducts } from "@/server/products/family";
import { vocOverview } from "@/server/voc/service";

// FLOW-VOC 买家之声汇总（REQ-OPS-002）：最近几个完整自然周按问题类别、产品、市场计数；范围按角色收窄，员工在服务层被拒
export const GET = route({ auth: "member", perm: "dashboard.view", query: vocQuery, handler: async ({ ctx, query }) => vocOverview(ctx, await withRootProducts(ctx.merchant.id, query)) });
