import { vocItemCreate, vocItemListQuery } from "@/contracts/voc-v2";
import { json, route } from "@/server/http/route";
import { createVocItem, listVocItems } from "@/server/voc/items";

// API-VOC-029 / 030 买家之声跟进的事项：列表按状态计数；手动加入跟进，同键已有未关闭的返回 200 和那一件
export const GET = route({ auth: "member", perm: "dashboard.view", query: vocItemListQuery, handler: ({ ctx, query }) => listVocItems(ctx, query) });

export const POST = route({
  auth: "member",
  perm: "dashboard.view",
  body: vocItemCreate,
  idempotency: "optional",
  handler: async ({ ctx, body }) => {
    const { item, created } = await createVocItem(ctx, body);
    return json(item, created ? 201 : 200);
  },
});
