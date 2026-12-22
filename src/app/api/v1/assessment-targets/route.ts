import { assessmentTargetsBody, type AssessmentTargetsResponse } from "@/contracts/today";
import { route } from "@/server/http/route";
import { assessmentTargets, saveAssessmentTargets } from "@/server/today/targets";

// API-DASH-009 考核目标线：管理员、组长可读写（组长只能改 12 小时回复率），员工 403
export const GET = route({
  auth: "member",
  perm: "assessment.manage",
  handler: async ({ ctx }): Promise<AssessmentTargetsResponse> => ({ targets: await assessmentTargets(ctx.merchant.id) }),
});

export const PUT = route({
  auth: "member",
  perm: "assessment.manage",
  body: assessmentTargetsBody,
  handler: ({ ctx, body }) => saveAssessmentTargets(ctx, body),
});
