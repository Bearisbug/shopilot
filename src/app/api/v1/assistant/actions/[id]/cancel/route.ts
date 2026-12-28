import { route } from "@/server/http/route";
import { cancelAction } from "@/server/assistant/actions";

// API-ASSIST-011 取消助手填好的一张卡
export const POST = route({ auth: "member", handler: ({ ctx, params }) => cancelAction(ctx, String(params.id)) });
