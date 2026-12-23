import { marketHeadBody } from "@/contracts/team";
import { route } from "@/server/http/route";
import { setMarketHead } from "@/server/team/service";

// API-TEAM-014
export const PUT = route({ auth: "member", perm: "team.manage", body: marketHeadBody, handler: ({ ctx, body }) => setMarketHead(ctx, body) });
