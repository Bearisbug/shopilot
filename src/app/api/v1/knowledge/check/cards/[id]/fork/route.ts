import { cardForkBody } from "@/contracts/kb-check";
import { json, route } from "@/server/http/route";
import { forkCard } from "@/server/knowledge/changes";

// API-KB-059
export const POST = route({ auth: "member", body: cardForkBody, idempotency: "optional", handler: async ({ ctx, params, body }) => json(await forkCard(ctx, String(params.id), body), 201) });
