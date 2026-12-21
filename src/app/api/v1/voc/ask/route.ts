import { vocAskBody } from "@/contracts/voc-ai";
import { route } from "@/server/http/route";
import { askVoc } from "@/server/voc/ask";

// API-VOC-038 买家之声中文提问：模型只把问题翻成查询意图，数、图表、原话由程序按意图算；每人每天 50 次、每商户 300 次
export const POST = route({ auth: "member", perm: "dashboard.view", body: vocAskBody, handler: ({ ctx, body }) => askVoc(ctx, body) });
