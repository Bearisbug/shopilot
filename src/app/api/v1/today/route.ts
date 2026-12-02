import { route } from "@/server/http/route";
import { today } from "@/server/today/service";

// API-DASH-008 今日看板：按调用者角色实时计算，no-store（route 的 json 默认带）
export const GET = route({
  auth: "member",
  perm: "today.view",
  handler: ({ ctx }) => today(ctx),
});
