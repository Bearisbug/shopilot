import { route } from "@/server/http/route";
import { stopAnswer } from "@/server/assistant/chat";

// API-ASSIST-006 停止生成：正在写的回答停下，已写出的部分照存、记「已停止」
export const POST = route({ auth: "member", handler: async ({ ctx, params }) => stopAnswer(ctx, String(params.id)) });
