import { practiceSayBody } from "@/contracts/bench";
import { sayPractice } from "@/server/bench/practice";
import { route } from "@/server/http/route";

// API-KB-077 回一句，买家接着说
export const POST = route({ auth: "member", body: practiceSayBody, handler: ({ ctx, params, body }) => sayPractice(ctx, String(params.id), body) });
