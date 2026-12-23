import { kbCoverageQuery } from "@/contracts/kb-check";
import { route } from "@/server/http/route";
import { coverage } from "@/server/knowledge/check";

// API-KB-055：档位在服务里校验（RULE-KB-013），检查页其余接口相同
export const GET = route({ auth: "member", query: kbCoverageQuery, handler: ({ ctx, query }) => coverage(ctx, query) });
