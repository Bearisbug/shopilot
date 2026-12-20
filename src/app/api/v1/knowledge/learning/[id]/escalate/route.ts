import { learningEscalateBody } from "@/contracts/cards";
import { route } from "@/server/http/route";
import { escalateLearning } from "@/server/knowledge/learning";

// API-KB-048：确认人「我确认不了，交给组长」（员工只能处理交给自己确认的任务，见 RULE-KB-010）
export const POST = route({ auth: "member", body: learningEscalateBody, handler: ({ ctx, params, body }) => escalateLearning(ctx, String(params.id), body) });
