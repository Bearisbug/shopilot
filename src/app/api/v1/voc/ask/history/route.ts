import { route } from "@/server/http/route";
import { askHistory } from "@/server/voc/ask";

// API-VOC-039 提问框聚焦时的列表：本人最近 5 个问题、推荐问题、今天还剩几次
export const GET = route({ auth: "member", perm: "dashboard.view", handler: ({ ctx }) => askHistory(ctx) });
