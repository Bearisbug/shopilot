import { kbReviewBody } from "@/contracts/kb-check";
import { route } from "@/server/http/route";
import { reviewChange } from "@/server/knowledge/changes";

// API-KB-065：通过、退回、撤回
export const PATCH = route({ auth: "member", body: kbReviewBody, handler: ({ ctx, params, body }) => reviewChange(ctx, String(params.id), body) });
