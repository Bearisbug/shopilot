import { qaVariantReviewBody } from "@/contracts/knowledge";
import { route } from "@/server/http/route";
import { reviewQaVariant } from "@/server/knowledge/qa-variants";

// API-KB-053：组长处理客服补的语言版本：看过、通过、退回、撤回
export const POST = route({ auth: "member", perm: "knowledge.manage", body: qaVariantReviewBody, handler: ({ ctx, params, body }) => reviewQaVariant(ctx, String(params.id), String(params.lang), body) });
