import { route } from "@/server/http/route";
import { cardUsage } from "@/server/knowledge/check";

// API-KB-061
export const GET = route({ auth: "member", handler: ({ ctx }) => cardUsage(ctx) });
