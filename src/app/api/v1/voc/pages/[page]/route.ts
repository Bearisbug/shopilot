import { vocPageQuery } from "@/contracts/voc-pages";
import { route } from "@/server/http/route";
import { vocPage } from "@/server/voc/pages";

// API-VOC-040 买家之声的市场、产品、售后页（page = market、product、after）：结论与各块的数字一次给齐
export const GET = route({ auth: "member", perm: "dashboard.view", query: vocPageQuery, handler: ({ ctx, params, query }) => vocPage(ctx, String(params.page), query) });
