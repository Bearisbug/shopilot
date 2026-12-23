import { kbActionBody } from "@/contracts/kb-check";
import { route } from "@/server/http/route";
import { applyChange } from "@/server/knowledge/changes";

// API-KB-058
export const POST = route({ auth: "member", body: kbActionBody, handler: ({ ctx, body }) => applyChange(ctx, body) });
