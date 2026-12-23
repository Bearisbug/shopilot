import { route } from "@/server/http/route";
import { undoOp } from "@/server/knowledge/changes";

// API-KB-063
export const POST = route({ auth: "member", handler: ({ ctx, params }) => undoOp(ctx, String(params.id)) });
