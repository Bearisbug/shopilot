import { route } from "@/server/http/route";
import { getAsk } from "@/server/voc/ask";

// API-VOC-039 打开一个问题的回答：按打开人的店铺范围用存下的意图重算
export const GET = route({ auth: "member", perm: "dashboard.view", handler: ({ ctx, params }) => getAsk(ctx, String(params.id)) });
