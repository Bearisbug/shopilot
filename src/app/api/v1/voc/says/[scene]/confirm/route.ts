import { vocSayConfirm, vocSayScene } from "@/contracts/voc-pages";
import { route } from "@/server/http/route";
import { confirmSay } from "@/server/voc/says";

// API-VOC-045 记下市场确认过这份说法
export const POST = route({ auth: "member", perm: "dashboard.view", body: vocSayConfirm, handler: ({ ctx, params, body }) => confirmSay(ctx, vocSayScene.parse(params.scene), body.updatedAt) });
