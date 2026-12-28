import { route } from "@/server/http/route";
import { myQuality } from "@/server/quality/service";

// FLOW-QUALITY 客服查看本人的质检结果（API-QA-007）：近 4 周已复核的样本、本人的平台规则命中、需要关注的条目与合格率
export const GET = route({
  auth: "member",
  perm: "data.own",
  handler: ({ ctx }) => myQuality(ctx),
});
