import { route } from "@/server/http/route";
import { myQuality } from "@/server/quality/service";

// FLOW-QUALITY 客服查看本人的质检结果：近 30 天已复核的样本、需要关注的条目与正确率
export const GET = route({
  auth: "member",
  handler: ({ ctx }) => myQuality(ctx),
});
