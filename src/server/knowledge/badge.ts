// 底栏「知识库」入口的待办数（REQ-KB-016）：组长、管理员 = 要你处理的学习任务 + 等审的语言版本 + 抽查还没看的卡 + 提交来的修改，都只数本人处理得了的；员工 = 待我确认的学习任务
import { and, count, eq, inArray, isNull, sql } from "drizzle-orm";
import type { MemberContext } from "@/server/auth/context";
import { db, schema } from "@/server/db/client";
import { waitingChanges } from "./changes";
import { variantReviewCount } from "./qa-variants";
import { checkLangs, writeScope } from "./scope";

const T = schema.learningTask;
const C = schema.experienceCard;

export async function knowledgeBadge(ctx: MemberContext): Promise<number> {
  const m = ctx.merchant.id;
  if (!ctx.permissions.includes("knowledge.manage")) {
    const [r] = await db()
      .select({ n: count() })
      .from(T)
      .where(and(eq(T.merchantId, m), eq(T.assigneeId, ctx.membership.id), eq(T.status, "pending_review")));
    return r?.n ?? 0;
  }
  const scope = ctx.shopIds === null ? [] : [ctx.shopIds.length ? inArray(T.shopId, ctx.shopIds) : sql`false`];
  const { markets } = await writeScope(ctx);
  const [[tasks], versions, [sample], changes] = await Promise.all([
    db()
      .select({ n: count() })
      .from(T)
      .where(and(eq(T.merchantId, m), ...scope, sql`((${T.status} = 'pending_review' and ${T.assigneeId} is null) or ${T.status} = 'failed')`)),
    variantReviewCount(m, markets === null ? undefined : await checkLangs(ctx)),
    db()
      .select({ n: count() })
      .from(C)
      .where(and(eq(C.merchantId, m), eq(C.status, "published"), eq(C.sampled, true), sql`${C.confirmedBy} is not null`, isNull(C.sampleSeenAt), ...(markets === null ? [] : [sql`${C.markets} <@ ${JSON.stringify(markets)}::jsonb`]))),
    waitingChanges(ctx),
  ]);
  return (tasks?.n ?? 0) + versions + (sample?.n ?? 0) + changes;
}
