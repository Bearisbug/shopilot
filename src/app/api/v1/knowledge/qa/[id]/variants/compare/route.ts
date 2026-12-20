import { qaVariantCompareBody } from "@/contracts/knowledge";
import { route } from "@/server/http/route";
import { compareQaVariant } from "@/server/knowledge/qa-variants";

// API-KB-051：AI 比对客服写的语言版本和主回复（不保存）；员工只能比对自己负责站点的语言
export const POST = route({ auth: "member", body: qaVariantCompareBody, handler: ({ ctx, params, body }) => compareQaVariant(ctx, String(params.id), body) });
