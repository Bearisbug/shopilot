import { vocItemPatch } from "@/contracts/voc-v2";
import { route } from "@/server/http/route";
import { getVocItem, patchVocItem } from "@/server/voc/items";

// API-VOC-031 / 032 一件事项的详情与流转（认领、指派、解决、不处理、重新打开、改团队和对接人）
export const GET = route({ auth: "member", perm: "dashboard.view", handler: ({ ctx, params }) => getVocItem(ctx, String(params.id)) });

export const PATCH = route({ auth: "member", perm: "dashboard.view", body: vocItemPatch, handler: ({ ctx, params, body }) => patchVocItem(ctx, String(params.id), body) });
