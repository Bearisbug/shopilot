import { vocSayScene } from "@/contracts/voc-pages";
import { route } from "@/server/http/route";
import { draftSay } from "@/server/voc/says";

// API-VOC-043 让 AI 起草一个场景的说法
export const POST = route({ auth: "member", perm: "dashboard.view", handler: ({ ctx, params }) => draftSay(ctx, vocSayScene.parse(params.scene)) });
