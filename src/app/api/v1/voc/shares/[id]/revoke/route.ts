import { route } from "@/server/http/route";
import { revokeVocShare } from "@/server/voc/shares";

// FLOW-VOC 停止分享：管理员或创建人可停，停止后链接打不开；已停止返回 409
export const POST = route({ auth: "member", perm: "dashboard.view", idempotency: "optional", handler: ({ ctx, params }) => revokeVocShare(ctx, String(params.id)) });
