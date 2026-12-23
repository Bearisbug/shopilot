import { route } from "@/server/http/route";
import { scopeView } from "@/server/knowledge/check";

// API-KB-054：我能直接改哪些内容；所有成员可读，页面据此给「直接改」或「提交修改」
export const GET = route({ auth: "member", handler: ({ ctx }) => scopeView(ctx) });
