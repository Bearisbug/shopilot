import { vocAskRerun } from "@/contracts/voc-ai";
import { route } from "@/server/http/route";
import { rerunAsk } from "@/server/voc/ask";

// API-VOC-039 改了「我是这样理解的」标签后重算：不调模型、不扣次数
export const POST = route({ auth: "member", perm: "dashboard.view", body: vocAskRerun, handler: ({ ctx, params, body }) => rerunAsk(ctx, String(params.id), body) });
