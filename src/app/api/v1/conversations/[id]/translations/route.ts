import { translationRequest } from "@/contracts/conversations";
import { queueVisibleTranslations } from "@/server/ai/translate";
import { loadVisible } from "@/server/conversations/queries";
import { route } from "@/server/http/route";

// API-CONV-021
export const POST = route({
  auth: "member",
  perm: "wb.handle",
  body: translationRequest,
  handler: async ({ ctx, params, body }) => {
    const conv = await loadVisible(ctx, String(params.id));
    return { queued: conv.platform === "shopee" ? await queueVisibleTranslations(conv.id, body.messageIds) : 0 };
  },
});
