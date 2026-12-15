import { route } from "@/server/http/route";
import { vocTopicReport } from "@/server/voc/topics";

// FLOW-VOC 跟踪专题报告：从起始周到现在的逐周计数与类别、产品、市场分布
export const GET = route({ auth: "member", perm: "dashboard.view", handler: ({ ctx, params }) => vocTopicReport(ctx, String(params.id)) });
