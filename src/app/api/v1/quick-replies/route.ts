import { quickRepliesQuery, quickReplyBody } from "@/contracts/reception";
import { json, route } from "@/server/http/route";
import { createQuickReply, listQuickReplies } from "@/server/reception/quick-replies";

// API-CONV-014：列出本人能用的（全商户、全组、自己的，RULE-KB-012）；usable=1 是工作台「/」用的，来源已下架的不列
export const GET = route({ auth: "member", query: quickRepliesQuery, handler: ({ ctx, query }) => listQuickReplies(ctx, query.stage, query.usable === "1") });

// API-RCP-008：全部成员可加，范围按角色校验（员工只能自己用，组长不能加全商户）
export const POST = route({
  auth: "member",
  body: quickReplyBody,
  idempotency: "optional",
  handler: async ({ ctx, body }) => json(await createQuickReply(ctx, body), 201),
});
