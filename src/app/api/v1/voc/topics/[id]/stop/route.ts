import { route } from "@/server/http/route";
import { stopVocTopic } from "@/server/voc/topics";

// FLOW-VOC 结束跟踪专题：管理员或创建人可停，已结束返回 409
export const POST = route({ auth: "member", perm: "dashboard.view", idempotency: "optional", handler: ({ ctx, params }) => stopVocTopic(ctx, String(params.id)) });
