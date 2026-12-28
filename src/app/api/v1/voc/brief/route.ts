import { vocBriefQuery } from "@/contracts/voc-ai";
import { route } from "@/server/http/route";
import { withRootProducts } from "@/server/products/family";
import { getBrief } from "@/server/voc/brief";

// API-VOC-036 买家之声周简报：某一周（缺省最近完整周）、某个团队版；带店铺、市场、产品、类别筛选时只给规则版。员工在服务层被拒
export const GET = route({ auth: "member", perm: "dashboard.view", query: vocBriefQuery, handler: async ({ ctx, query }) => getBrief(ctx, await withRootProducts(ctx.merchant.id, query)) });
