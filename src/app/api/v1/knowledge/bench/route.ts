import { benchHome } from "@/server/bench/run";
import { route } from "@/server/http/route";

// API-KB-070 测试台「测 AI」：最近几次测试、今天剩余次数、线上版提示词
export const GET = route({ auth: "member", perm: "knowledge.manage", handler: ({ ctx }) => benchHome(ctx) });
