import { vocTopicBody } from "@/contracts/voc";
import { json, route } from "@/server/http/route";
import { createVocTopic, listVocTopics } from "@/server/voc/topics";

// FLOW-VOC 跟踪专题：列出本商户的专题；新建一个按产品、问题类别或市场从起始周往后跟踪的专题
export const GET = route({ auth: "member", perm: "dashboard.view", handler: ({ ctx }) => listVocTopics(ctx) });

export const POST = route({
  auth: "member",
  perm: "dashboard.view",
  body: vocTopicBody,
  idempotency: "optional",
  handler: async ({ ctx, body }) => json(await createVocTopic(ctx, body), 201),
});
