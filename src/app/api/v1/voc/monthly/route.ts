import { route } from "@/server/http/route";
import { listVocMonthly } from "@/server/voc/monthly";

// FLOW-VOC 已出的月报（API-VOC-024）：每月 1 日出上个月的，新的在前
export const GET = route({ auth: "member", perm: "dashboard.view", handler: ({ ctx }) => listVocMonthly(ctx) });
