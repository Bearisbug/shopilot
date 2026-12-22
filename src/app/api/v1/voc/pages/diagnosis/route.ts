import { vocDiagnosisQuery } from "@/contracts/voc-pages";
import { route } from "@/server/http/route";
import { vocDiagnosis } from "@/server/voc/pages";

// API-VOC-041 产品页「问题是怎么来的」：发货后第几天来问、哪一批货特别多
export const GET = route({ auth: "member", perm: "dashboard.view", query: vocDiagnosisQuery, handler: ({ ctx, query }) => vocDiagnosis(ctx, query) });
