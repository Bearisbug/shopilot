import { getPractice } from "@/server/bench/practice";
import { route } from "@/server/http/route";

// API-KB-074 一次练习的对话与点评；本人和负责他的组长能看
export const GET = route({ auth: "member", handler: ({ ctx, params }) => getPractice(ctx, String(params.id)) });
