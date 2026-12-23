CREATE TABLE "market_head" (
	"merchant_id" uuid NOT NULL,
	"market" text NOT NULL,
	"platform" text NOT NULL,
	"membership_id" uuid NOT NULL,
	"updated_at" timestamp with time zone,
	CONSTRAINT "market_head_merchant_id_market_platform_pk" PRIMARY KEY("merchant_id","market","platform")
);
--> statement-breakpoint
CREATE TABLE "membership_scope" (
	"membership_id" uuid NOT NULL,
	"market" text NOT NULL,
	"platform" text NOT NULL,
	CONSTRAINT "membership_scope_membership_id_market_platform_pk" PRIMARY KEY("membership_id","market","platform")
);
--> statement-breakpoint
ALTER TABLE "invitation" ADD COLUMN "cells" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "invitation" ADD COLUMN "level_overrides" jsonb;--> statement-breakpoint
ALTER TABLE "membership" ADD COLUMN "level_overrides" jsonb;--> statement-breakpoint
ALTER TABLE "membership" ADD COLUMN "legacy_lead" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "market_head" ADD CONSTRAINT "market_head_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_head" ADD CONSTRAINT "market_head_membership_id_membership_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."membership"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_scope" ADD CONSTRAINT "membership_scope_membership_id_membership_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."membership"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- 上线时已有的组长在知识库里能做的事不变：记成个人档位「能改共用内容」。之后升的组长按默认的「管本国内容」
UPDATE "membership" SET "level_overrides" = '{"role":"lead","levels":{"kb":3}}', "legacy_lead" = true WHERE "role" = 'lead' AND "level_overrides" IS NULL;--> statement-breakpoint
-- 负责某个国家和平台全部在用的店，就把这一格勾上；只负责其中几家的不勾，原来的店铺清单原样保留，看得到的店不变
INSERT INTO "membership_scope" ("membership_id", "market", "platform") SELECT m."id", s."market", s."platform" FROM "membership" m JOIN "shop" s ON s."merchant_id" = m."merchant_id" AND s."status" <> 'disconnected' LEFT JOIN "membership_shop" ms ON ms."membership_id" = m."id" AND ms."shop_id" = s."id" GROUP BY m."id", s."market", s."platform" HAVING count(*) = count(ms."shop_id") ON CONFLICT DO NOTHING;--> statement-breakpoint
UPDATE "invitation" i SET "cells" = (SELECT coalesce(jsonb_agg(c."cell"), '[]'::jsonb) FROM (SELECT s."market" || ':' || s."platform" AS "cell" FROM "shop" s WHERE s."merchant_id" = i."merchant_id" AND s."status" <> 'disconnected' GROUP BY s."market", s."platform" HAVING bool_and(i."shop_ids" ? s."id"::text)) c) WHERE i."role" <> 'admin' AND i."status" IN ('pending', 'expired') AND i."cells" = '[]'::jsonb;--> statement-breakpoint
-- 主负责人按原来的找人规则预填：这一格每家在用的店，最早加入的启用组长都是同一位，就填他；不是同一位或有店没有组长时留空
INSERT INTO "market_head" ("merchant_id", "market", "platform", "membership_id") SELECT f."merchant_id", f."market", f."platform", min(f."lead"::text)::uuid FROM (SELECT DISTINCT ON (s."id") s."id", s."merchant_id", s."market", s."platform", m."id" AS "lead" FROM "shop" s LEFT JOIN ("membership_shop" ms JOIN "membership" m ON m."id" = ms."membership_id" AND m."role" = 'lead' AND m."status" = 'active') ON ms."shop_id" = s."id" WHERE s."status" <> 'disconnected' ORDER BY s."id", m."created_at", m."id") f GROUP BY f."merchant_id", f."market", f."platform" HAVING count(*) = count(f."lead") AND count(DISTINCT f."lead") = 1 ON CONFLICT DO NOTHING;
