import { assistantChatBody } from "@/contracts/assistant";
import { route } from "@/server/http/route";
import { askAssistant } from "@/server/assistant/chat";

// API-ASSIST-001 悬浮助手提问：带当前页面快照，按行流式返回（NDJSON）；全部角色可用，工具按成员权限挑，只读
export const POST = route({ auth: "member", body: assistantChatBody, handler: ({ ctx, body, req }) => askAssistant(ctx, body, req.signal) });
