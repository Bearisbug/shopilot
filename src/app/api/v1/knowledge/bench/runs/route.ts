import { benchRunBody } from "@/contracts/bench";
import { startBench } from "@/server/bench/run";
import { route } from "@/server/http/route";

// API-KB-071 开始一次批量测试，后台跑；每商户同时一次、每天 300 次作答
export const POST = route({ auth: "member", perm: "knowledge.manage", body: benchRunBody, handler: ({ ctx, body }) => startBench(ctx, body) });
