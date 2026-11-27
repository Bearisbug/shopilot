import { messageSearchQuery } from "@/contracts/conversations";
import { searchConversationMessages } from "@/server/conversations/queries";
import { route } from "@/server/http/route";

// API-CONV-020 会话内搜索
export const GET = route({ auth: "member", perm: "wb.handle", query: messageSearchQuery, handler: ({ ctx, params, query }) => searchConversationMessages(ctx, String(params.id), query.q) });
