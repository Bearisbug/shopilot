import { quickReplyPatch } from "@/contracts/reception";
import { route } from "@/server/http/route";
import { deleteQuickReply, updateQuickReply } from "@/server/reception/quick-replies";

// API-RCP-009：自己加的才能改，管理员能改全部
export const PATCH = route({ auth: "member", body: quickReplyPatch, handler: ({ ctx, body, params }) => updateQuickReply(ctx, String(params.id), body) });

// API-RCP-010：自己加的才能删，管理员能删全部
export const DELETE = route({
  auth: "member",
  handler: async ({ ctx, params }) => {
    await deleteQuickReply(ctx, String(params.id));
    return new Response(null, { status: 204 });
  },
});
