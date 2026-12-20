import { qaVariantSubmitBody } from "@/contracts/knowledge";
import { route } from "@/server/http/route";
import { submitQaVariant } from "@/server/knowledge/qa-variants";

// API-KB-052：客服提交自己补的语言版本；AI 判意思一致即生效，不一致交组长（RULE-KB-011）
export const PUT = route({ auth: "member", body: qaVariantSubmitBody, handler: ({ ctx, params, body }) => submitQaVariant(ctx, String(params.id), String(params.lang), body) });
