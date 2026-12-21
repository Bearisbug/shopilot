import { route } from "@/server/http/route";
import { deleteAllChats, listChats } from "@/server/assistant/chat";

// API-ASSIST-002 本人最近的助手对话与剩余次数
export const GET = route({ auth: "member", handler: ({ ctx }) => listChats(ctx) });

// API-ASSIST-004 清空本人的全部助手对话
export const DELETE = route({ auth: "member", handler: ({ ctx }) => deleteAllChats(ctx) });
