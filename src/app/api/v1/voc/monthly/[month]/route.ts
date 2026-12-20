import { vocMonth } from "@/contracts/voc";
import { notFound } from "@/server/http/problem";
import { route } from "@/server/http/route";
import { vocMonthlyReport } from "@/server/voc/monthly";

// FLOW-VOC 一份月报（API-VOC-025）：按查看人的范围现算，内容同月报分享网页
export const GET = route({
  auth: "member",
  perm: "dashboard.view",
  handler: ({ ctx, params }) => {
    const month = vocMonth.safeParse(params.month);
    if (!month.success) throw notFound();
    return vocMonthlyReport(ctx, month.data);
  },
});
