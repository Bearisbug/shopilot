import { route } from "@/server/http/route";
import { deleteChat, getChat } from "@/server/assistant/chat";

// API-ASSIST-003 一段助手对话的全部消息（只能看本人的）
export const GET = route({ auth: "member", handler: ({ ctx, params }) => getChat(ctx, String(params.id)) });

// API-ASSIST-004 删除一段助手对话
export const DELETE = route({ auth: "member", handler: async ({ ctx, params }) => deleteChat(ctx, String(params.id)) });
