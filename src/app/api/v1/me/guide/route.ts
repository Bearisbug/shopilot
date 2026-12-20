import { guideBody } from "@/contracts/guide";
import { getGuide, updateGuide } from "@/server/guide/service";
import { route } from "@/server/http/route";

// API-GUIDE-001、API-GUIDE-002：员工新手指南；角色在服务里校验（只给员工）
export const GET = route({ auth: "member", handler: ({ ctx }) => getGuide(ctx) });
export const PATCH = route({ auth: "member", body: guideBody, handler: ({ ctx, body }) => updateGuide(ctx, body) });
