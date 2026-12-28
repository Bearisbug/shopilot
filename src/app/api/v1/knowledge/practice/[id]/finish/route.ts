import { finishPractice } from "@/server/bench/practice";
import { route } from "@/server/http/route";

// API-KB-078 结束练习，逐句点评并打分
export const POST = route({ auth: "member", handler: ({ ctx, params }) => finishPractice(ctx, String(params.id)) });
