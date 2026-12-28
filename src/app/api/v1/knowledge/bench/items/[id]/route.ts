import { benchOverruleBody } from "@/contracts/bench";
import { overruleItem } from "@/server/bench/run";
import { route } from "@/server/http/route";

// API-KB-073 改判：AI 判错了，这题其实答对
export const PATCH = route({ auth: "member", perm: "knowledge.manage", body: benchOverruleBody, handler: ({ ctx, params, body }) => overruleItem(ctx, String(params.id), body.overruled) });
