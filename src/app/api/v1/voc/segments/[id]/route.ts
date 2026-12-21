import { z } from "zod";
import { route } from "@/server/http/route";
import { vocSegment } from "@/server/voc/service";

// FLOW-VOC 追溯原文：一个会话段的标签与段内消息（仅管理员、组长）；quote 是列表里引用的那条消息，详情里标 quoted
export const GET = route({
  auth: "member",
  perm: "dashboard.view",
  query: z.object({ quote: z.string().uuid().optional() }),
  handler: ({ ctx, params, query }) => vocSegment(ctx, String(params.id), query.quote),
});
