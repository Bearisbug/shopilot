import { route } from "@/server/http/route";
import { recordQuickReplyUse } from "@/server/reception/quick-replies";

// API-KB-050：工作台插入一次快捷回复记一次使用（本周次数与闲置提示用）
export const POST = route({
  auth: "member",
  handler: async ({ ctx, params }) => {
    await recordQuickReplyUse(ctx, String(params.id));
    return new Response(null, { status: 204 });
  },
});
