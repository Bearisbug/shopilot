import { vocItemNote } from "@/contracts/voc-v2";
import { json, route } from "@/server/http/route";
import { addVocItemNote } from "@/server/voc/items";

// API-VOC-033 事项上加一条处理记录
export const POST = route({
  auth: "member",
  perm: "dashboard.view",
  body: vocItemNote,
  handler: async ({ ctx, params, body }) => json(await addVocItemNote(ctx, String(params.id), body), 201),
});
