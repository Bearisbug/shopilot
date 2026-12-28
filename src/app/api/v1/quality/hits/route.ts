import { qualityHitsQuery } from "@/contracts/quality";
import { route } from "@/server/http/route";
import { listHits } from "@/server/quality/hits";

// FLOW-QUALITY 平台规则命中列表（API-QA-008）：全量检查记下的命中，管理员与组长看范围内的（角色在服务里校验，员工 403）
export const GET = route({
  auth: "member",
  perm: "dashboard.view",
  query: qualityHitsQuery,
  handler: ({ ctx, query }) => listHits(ctx, query),
});
