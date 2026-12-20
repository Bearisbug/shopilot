import { vocReportPatch } from "@/contracts/voc";
import { route } from "@/server/http/route";
import { getVocReport, patchVocReport } from "@/server/voc/reports";

// FLOW-VOC 一份突增专题（API-VOC-006、007）：看；生成人或管理员定稿前改建议、定稿
export const GET = route({ auth: "member", perm: "dashboard.view", handler: ({ ctx, params }) => getVocReport(ctx, String(params.id)) });

export const PATCH = route({ auth: "member", perm: "dashboard.view", body: vocReportPatch, idempotency: "optional", handler: ({ ctx, params, body }) => patchVocReport(ctx, String(params.id), body) });
