import { route } from "@/server/http/route";
import { getSample } from "@/server/quality/service";

// FLOW-QUALITY 打开一条样本：整段对话、平台规则命中、事实初判与复核结论；员工只能看本人已复核的
export const GET = route({
  auth: "member",
  perm: "data.own",
  handler: ({ ctx, params }) => getSample(ctx, String(params.id)),
});
