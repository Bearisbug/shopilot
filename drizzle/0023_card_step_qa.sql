ALTER TABLE "experience_card_version" ADD COLUMN "benefits" jsonb;--> statement-breakpoint
-- 经验卡问答改挂到每一步（Q-KB-CARD-1）：已有整卡问答全挂到第 1 步，其余步骤补空数组；整卡 qa_ids 原样保留，之后等于各步问答的并集
UPDATE "experience_card" SET "steps" = (
	SELECT jsonb_agg(CASE WHEN t.ord = 1 THEN t.s || jsonb_build_object('qaIds', to_jsonb("experience_card"."qa_ids")) ELSE t.s || '{"qaIds":[]}'::jsonb END ORDER BY t.ord)
	FROM jsonb_array_elements("experience_card"."steps") WITH ORDINALITY AS t(s, ord)
) WHERE jsonb_array_length("steps") > 0 AND NOT (("steps"->0) ? 'qaIds');--> statement-breakpoint
-- 版本快照与学习任务的拟发布内容同样处理，回退旧版本、审核旧任务时问答仍在第 1 步
UPDATE "experience_card_version" SET "snapshot" = jsonb_set("snapshot", '{steps}', (
	SELECT jsonb_agg(CASE WHEN t.ord = 1 THEN t.s || jsonb_build_object('qaIds', coalesce("experience_card_version"."snapshot"->'qaIds', '[]'::jsonb)) ELSE t.s || '{"qaIds":[]}'::jsonb END ORDER BY t.ord)
	FROM jsonb_array_elements("experience_card_version"."snapshot"->'steps') WITH ORDINALITY AS t(s, ord)
)) WHERE jsonb_typeof("snapshot"->'steps') = 'array' AND jsonb_array_length("snapshot"->'steps') > 0 AND NOT (("snapshot"->'steps'->0) ? 'qaIds');--> statement-breakpoint
UPDATE "learning_task" SET "proposal" = jsonb_set("proposal", '{steps}', (
	SELECT jsonb_agg(CASE WHEN t.ord = 1 THEN t.s || jsonb_build_object('qaIds', coalesce("learning_task"."proposal"->'qaIds', '[]'::jsonb)) ELSE t.s || '{"qaIds":[]}'::jsonb END ORDER BY t.ord)
	FROM jsonb_array_elements("learning_task"."proposal"->'steps') WITH ORDINALITY AS t(s, ord)
)) WHERE jsonb_typeof("proposal"->'steps') = 'array' AND jsonb_array_length("proposal"->'steps') > 0 AND NOT (("proposal"->'steps'->0) ? 'qaIds');
