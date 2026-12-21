import { vocIssueKeyQuery } from "@/contracts/voc-v2";
import { route } from "@/server/http/route";
import { vocImpact } from "@/server/voc/issues";

// API-VOC-028 一行问题的影响明细：对上的订单、售后单、成交额、超出平时的部分与 SKU
export const GET = route({ auth: "member", perm: "dashboard.view", query: vocIssueKeyQuery, handler: ({ ctx, query }) => vocImpact(ctx, query) });
