import { VOC_SAY_AI, vocSayScene } from "@/contracts/voc-pages";
import { notAllowed } from "@/server/http/problem";
import { route } from "@/server/http/route";
import { draftSay } from "@/server/voc/says";

// API-VOC-043 让 AI 起草一个场景的说法
export const POST = route({ auth: "member", perm: "dashboard.view", handler: ({ ctx, params }) => {
  if (!VOC_SAY_AI) throw notAllowed("AI 起草还没开通，可以自己写一份。", "voc_say_off");
  return draftSay(ctx, vocSayScene.parse(params.scene));
} });
