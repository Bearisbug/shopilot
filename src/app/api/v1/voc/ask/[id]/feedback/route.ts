import { vocAskFeedback } from "@/contracts/voc-ai";
import { route } from "@/server/http/route";
import { askFeedback } from "@/server/voc/ask";

// API-VOC-039 这个回答有用 / 没用：记进 voc_question.feedback，用来挑失败的问法改提示词
export const POST = route({
  auth: "member",
  perm: "dashboard.view",
  body: vocAskFeedback,
  handler: async ({ ctx, params, body }) => {
    await askFeedback(ctx, String(params.id), body.feedback);
    return new Response(null, { status: 204 });
  },
});
