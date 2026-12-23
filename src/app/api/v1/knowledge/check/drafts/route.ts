import { kbDraftBody } from "@/contracts/kb-check";
import { json, route } from "@/server/http/route";
import { requestDrafts } from "@/server/knowledge/variant-drafts";

// API-KB-060
export const POST = route({ auth: "member", body: kbDraftBody, handler: async ({ ctx, body }) => json(await requestDrafts(ctx, body), 202) });
