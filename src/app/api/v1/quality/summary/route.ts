import { route } from "@/server/http/route";
import { qualitySummary } from "@/server/quality/service";

// FLOW-QUALITY 待复核数与未关闭的命中数（API-QA-015），给页签用；员工都是 0
export const GET = route({
  auth: "member",
  handler: ({ ctx }) => qualitySummary(ctx),
});
