import { route } from "@/server/http/route";
import { markSampleSeen } from "@/server/knowledge/cards";

// API-KB-049：组长抽查客服确认发布的卡，看过没问题
export const POST = route({ auth: "member", perm: "knowledge.manage", handler: ({ ctx, params }) => markSampleSeen(ctx, String(params.id)) });
