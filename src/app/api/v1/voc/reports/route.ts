import { vocReportBody } from "@/contracts/voc";
import { json, route } from "@/server/http/route";
import { createVocReport, listVocReports } from "@/server/voc/reports";

// FLOW-VOC 突增专题（API-VOC-004、005）：列出看得到的专题；从最后一个完整周的一条确认突增生成专题，同一周同一条只生成一次
export const GET = route({ auth: "member", perm: "dashboard.view", handler: ({ ctx }) => listVocReports(ctx) });

export const POST = route({
  auth: "member",
  perm: "dashboard.view",
  body: vocReportBody,
  idempotency: "optional",
  handler: async ({ ctx, body }) => json(await createVocReport(ctx, body), 201),
});
