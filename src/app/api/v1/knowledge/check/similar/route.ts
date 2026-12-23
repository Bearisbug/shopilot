import { kbSimilarBody } from "@/contracts/kb-check";
import { route } from "@/server/http/route";
import { similarTo } from "@/server/knowledge/duplicates";

// API-KB-064：写新内容保存前查相近的
export const POST = route({ auth: "member", body: kbSimilarBody, handler: ({ ctx, body }) => similarTo(ctx, body) });
