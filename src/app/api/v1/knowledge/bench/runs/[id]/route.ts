import { getBench } from "@/server/bench/run";
import { route } from "@/server/http/route";

// API-KB-072 一次测试的进度与逐题结果
export const GET = route({ auth: "member", perm: "knowledge.manage", handler: ({ ctx, params }) => getBench(ctx, String(params.id)) });
