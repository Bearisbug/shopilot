import { learningListQuery } from "@/contracts/cards";
import { route } from "@/server/http/route";
import { listLearning } from "@/server/knowledge/learning";

// API-KB-038：组长、管理员看负责店铺的全部任务；员工只看交给自己确认的和自己处理过的（RULE-KB-010）
export const GET = route({ auth: "member", query: learningListQuery, handler: ({ ctx, query }) => listLearning(ctx, query) });
