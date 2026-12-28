import { vocSayBody, vocSayScene } from "@/contracts/voc-pages";
import { route } from "@/server/http/route";
import { editSay } from "@/server/voc/says";

// API-VOC-044 改一个场景的说法；改完要重新确认
export const PUT = route({ auth: "member", perm: "dashboard.view", body: vocSayBody, handler: ({ ctx, params, body }) => editSay(ctx, vocSayScene.parse(params.scene), body) });
