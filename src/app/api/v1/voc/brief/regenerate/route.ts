import { vocBriefRegenerate } from "@/contracts/voc-ai";
import { json, route } from "@/server/http/route";
import { regenerateBrief } from "@/server/voc/brief";

// API-VOC-037 管理员重新生成某一周的周简报：入队后台写，每周最多 3 次
export const POST = route({ auth: "member", perm: "dashboard.view", body: vocBriefRegenerate, handler: async ({ ctx, body }) => json(await regenerateBrief(ctx, body), 202) });
