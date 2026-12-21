import { vocTeamContactsBody } from "@/contracts/voc-v2";
import { route } from "@/server/http/route";
import { listTeamContacts, saveTeamContacts } from "@/server/voc/items";

// API-VOC-034 四个团队的对接人：事项建出来时默认交给谁；只有管理员能改
export const GET = route({ auth: "member", perm: "dashboard.view", handler: ({ ctx }) => listTeamContacts(ctx) });

export const PUT = route({ auth: "member", perm: "dashboard.view", body: vocTeamContactsBody, handler: ({ ctx, body }) => saveTeamContacts(ctx, body) });
