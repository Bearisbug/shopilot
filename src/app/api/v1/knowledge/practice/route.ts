import { practiceStartBody } from "@/contracts/bench";
import { practiceHome, startPractice } from "@/server/bench/practice";
import { route } from "@/server/http/route";

// API-KB-075 我练过的，组长另有组员情况；API-KB-076 开始练习，买家先开口
export const GET = route({ auth: "member", handler: ({ ctx }) => practiceHome(ctx) });
export const POST = route({ auth: "member", body: practiceStartBody, handler: ({ ctx, body }) => startPractice(ctx, body) });
