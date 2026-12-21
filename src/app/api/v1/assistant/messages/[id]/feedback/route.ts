import { assistantFeedbackBody } from "@/contracts/assistant";
import { route } from "@/server/http/route";
import { setFeedback } from "@/server/assistant/chat";

// API-ASSIST-005 给助手的一条回答点有用 / 没用（null 取消）
export const POST = route({ auth: "member", body: assistantFeedbackBody, handler: ({ ctx, params, body }) => setFeedback(ctx, String(params.id), body.feedback) });
