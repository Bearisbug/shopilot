import { qualityListQuery } from "@/contracts/quality";
import { route } from "@/server/http/route";
import { listSamples } from "@/server/quality/service";

// FLOW-QUALITY 组长打开质检页（API-QA-001）：先补抽已结算的周，再列待复核或已复核的样本（角色在服务里校验，员工 403）
export const GET = route({
  auth: "member",
  perm: "dashboard.view",
  query: qualityListQuery,
  handler: ({ ctx, query }) => listSamples(ctx, query),
});
