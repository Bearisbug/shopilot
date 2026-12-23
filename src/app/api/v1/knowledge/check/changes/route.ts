import { kbChangesQuery, kbSubmitBody } from "@/contracts/kb-check";
import { json, route } from "@/server/http/route";
import { listChanges, submitChange } from "@/server/knowledge/changes";

// API-KB-061
export const GET = route({ auth: "member", query: kbChangesQuery, handler: ({ ctx, query }) => listChanges(ctx, query.box) });

// API-KB-060
export const POST = route({ auth: "member", body: kbSubmitBody, idempotency: "optional", handler: async ({ ctx, body }) => json(await submitChange(ctx, body), 201) });
