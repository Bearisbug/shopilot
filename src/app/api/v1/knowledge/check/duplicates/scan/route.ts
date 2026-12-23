import { json, route } from "@/server/http/route";
import { requestScan } from "@/server/knowledge/duplicates";

// API-KB-065：手动重新比对
export const POST = route({ auth: "member", handler: async ({ ctx }) => json(await requestScan(ctx), 202) });
