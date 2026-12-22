import { vocDiagnosisQuery } from "@/contracts/voc-pages";
import { route } from "@/server/http/route";
import { withRootProducts } from "@/server/products/family";
import { vocDiagnosis } from "@/server/voc/pages";

// API-VOC-041 产品页「问题是怎么来的」：发货后第几天来问、哪一批货特别多
export const GET = route({ auth: "member", perm: "dashboard.view", query: vocDiagnosisQuery, handler: async ({ ctx, query }) => vocDiagnosis(ctx, await withRootProducts(ctx.merchant.id, query)) });
