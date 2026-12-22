// 知识贡献（REQ-DASH-004）：每个成员本月给问答与经验卡提交、审核了多少，名下的知识本月被 AI 用了多少次、用得好不好。
// 名下 = 本人写的、提交的、审核或确认过的，不限哪个月；知识全商户共用，用量也按全商户算。
// 客服补的语言版本算提交，但出稿没有记用的是哪个语言，这类用量不算到补的人头上。
import { sql } from "drizzle-orm";
import { KNOWLEDGE_VALID_MIN_RATE, KNOWLEDGE_VALID_MIN_USES, type TodayKnowledgeCredit, type TodayKnowledgeCreditRow } from "@/contracts/today";
import type { MemberContext } from "@/server/auth/context";
import { ratio } from "@/server/dashboard/service";
import { db } from "@/server/db/client";

type Kind = "qa" | "card";
type Use = { used: number; judged: number; good: number };

export async function knowledgeCredit(ctx: MemberContext, month: { start: Date; end: Date }): Promise<(memberId: string) => TodayKnowledgeCredit> {
  const mid = ctx.merchant.id;
  const [actions, owners, uses] = await Promise.all([
    db().execute<{ member: string; kind: Kind; submitted: number; reviewed: number }>(sql`
      select member, kind, sum(submitted)::int as submitted, sum(reviewed)::int as reviewed from (
        select submitted_by as member, 'card' as kind, 1 as submitted, 0 as reviewed from learning_task
          where merchant_id = ${mid} and created_at >= ${month.start} and created_at < ${month.end}
        union all
        select reviewed_by, 'card', 0, 1 from learning_task
          where merchant_id = ${mid} and reviewed_at >= ${month.start} and reviewed_at < ${month.end}
        union all
        -- 手写的经验卡；从学习任务发布的已经算在任务上
        select c.created_by, 'card', 1, 0 from experience_card c
          where c.merchant_id = ${mid} and c.created_at >= ${month.start} and c.created_at < ${month.end}
            and not exists (select 1 from learning_task t where t.published_card_id = c.id and t.result = 'new_card')
        union all
        select created_by, 'qa', 1, 0 from knowledge_qa
          where merchant_id = ${mid} and created_at >= ${month.start} and created_at < ${month.end}
        union all
        select (v->>'by')::uuid, 'qa', 1, 0 from knowledge_qa, jsonb_array_elements(answer_variants) v
          where merchant_id = ${mid} and v->>'by' is not null and (v->>'at')::timestamptz >= ${month.start} and (v->>'at')::timestamptz < ${month.end}
        union all
        -- 手写问答保存即发布，不算审核
        select reviewed_by, 'qa', 0, 1 from knowledge_qa
          where merchant_id = ${mid} and source = 'import' and reviewed_at >= ${month.start} and reviewed_at < ${month.end}
      ) x where member is not null group by 1, 2`),
    db().execute<{ member: string; kind: Kind; item: string }>(sql`
      select m.member, 'card' as kind, c.id as item from experience_card c
        cross join lateral (
          select c.created_by as member union select c.confirmed_by
          union select t.submitted_by from learning_task t where t.published_card_id = c.id and t.status = 'published'
          union select t.reviewed_by from learning_task t where t.published_card_id = c.id and t.status = 'published'
        ) m where c.merchant_id = ${mid} and m.member is not null
      union all
      select m.member, 'qa', q.id from knowledge_qa q
        cross join lateral (select q.created_by as member union select q.reviewed_by) m
        where q.merchant_id = ${mid} and q.published_at is not null and m.member is not null`),
    // 发出去的才算用到；原样发出算好，改后发出、弃用、复核判定知识或 AI 答错的不算好
    db().execute<{ kind: Kind; item: string } & Use>(sql`
      with d as (
        select id, card_id, citations, status, status = 'sent' and not exists (
            select 1 from quality_sample s where s.segment_id = draft.segment_id and s.review_fact = 'incorrect' and s.review_attribution in ('knowledge', 'ai')
          ) as good
        from draft where merchant_id = ${mid} and created_at >= ${month.start} and created_at < ${month.end} and status in ('sent', 'edited_sent', 'ignored')
      ), u as (
        select 'card' as kind, card_id::text as item, id, status, good from d where card_id is not null
        union
        select 'qa', c->>'qaId', id, status, good from d, jsonb_array_elements(case when jsonb_typeof(citations) = 'array' then citations else '[]'::jsonb end) c where c->>'qaId' is not null
      )
      select kind, item, (count(*) filter (where status <> 'ignored'))::int as used, count(*)::int as judged, (count(*) filter (where good))::int as good from u group by 1, 2`),
  ]);
  const useOf = new Map(uses.rows.map((u) => [`${u.kind}:${u.item}`, u]));
  const row = (memberId: string, kind: Kind): TodayKnowledgeCreditRow => {
    const a = actions.rows.find((x) => x.member === memberId && x.kind === kind);
    const mine = owners.rows.filter((o) => o.member === memberId && o.kind === kind);
    const used = mine.map((o) => useOf.get(`${kind}:${o.item}`)).filter((u) => u !== undefined);
    const sum = (k: keyof Use) => used.reduce((n, u) => n + u[k], 0);
    return {
      submitted: a?.submitted ?? 0,
      reviewed: a?.reviewed ?? 0,
      owned: mine.length,
      used: sum("used"),
      asIs: ratio(sum("good"), sum("judged")),
      valid: used.filter((u) => u.used >= KNOWLEDGE_VALID_MIN_USES && u.good / u.judged >= KNOWLEDGE_VALID_MIN_RATE).length,
    };
  };
  return (id) => ({ qa: row(id, "qa"), card: row(id, "card") });
}
