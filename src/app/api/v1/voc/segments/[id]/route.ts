import { route } from "@/server/http/route";
import { vocSegment } from "@/server/voc/service";

// FLOW-VOC 追溯原文：一个会话段的标签与段内消息（仅管理员、组长）
export const GET = route({ auth: "member", perm: "dashboard.view", handler: ({ ctx, params }) => vocSegment(ctx, String(params.id)) });
