import { practiceRemindBody } from "@/contracts/bench";
import { remindPractice } from "@/server/bench/practice";
import { route } from "@/server/http/route";

// API-KB-079 提醒组员去练必练场景
export const POST = route({ auth: "member", perm: "knowledge.manage", body: practiceRemindBody, handler: ({ ctx, body }) => remindPractice(ctx, body.membershipId) });
