import { route } from "@/server/http/route";
import { confirmAction } from "@/server/assistant/actions";

// API-ASSIST-010 确认助手填好的一张卡并执行；权限按提问人当时的角色再查一次
export const POST = route({ auth: "member", handler: ({ ctx, params }) => confirmAction(ctx, String(params.id)) });
