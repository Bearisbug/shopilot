import { route } from "@/server/http/route";
import { listOps } from "@/server/knowledge/changes";

// API-KB-067
export const GET = route({ auth: "member", handler: ({ ctx }) => listOps(ctx) });
