import { qualityJudgementsQuery } from "@/contracts/quality";
import { route } from "@/server/http/route";
import { listUnsampledFails } from "@/server/quality/judgements";

// FLOW-QUALITY 没抽到的不合格初判（API-QA-016）：某一周全量 AI 初判不合格、没被抽中的段，附本月初判用量；管理员与组长看范围内的
export const GET = route({
  auth: "member",
  perm: "data.own",
  query: qualityJudgementsQuery,
  handler: ({ ctx, query }) => listUnsampledFails(ctx, query.week),
});
