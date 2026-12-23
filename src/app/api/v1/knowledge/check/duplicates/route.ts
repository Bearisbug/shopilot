import { kbDupQuery } from "@/contracts/kb-check";
import { route } from "@/server/http/route";
import { listDuplicates } from "@/server/knowledge/duplicates";

// API-KB-062
export const GET = route({ auth: "member", query: kbDupQuery, handler: ({ ctx, query }) => listDuplicates(ctx, query.kind) });
