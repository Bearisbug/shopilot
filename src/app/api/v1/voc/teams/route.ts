import { vocTeamBody } from "@/contracts/voc";
import { route } from "@/server/http/route";
import { setCategoryTeam } from "@/server/voc/teams";

// FLOW-VOC 突增交给哪个团队（API-VOC-003）：管理员改一个问题类别的归属团队
export const PUT = route({ auth: "member", perm: "dashboard.view", body: vocTeamBody, idempotency: "optional", handler: ({ ctx, body }) => setCategoryTeam(ctx, body) });
