CREATE TABLE "member_guide" (
	"membership_id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"view" text DEFAULT 'open' NOT NULL,
	"skipped" text[] DEFAULT '{}'::text[] NOT NULL,
	"toured" text[] DEFAULT '{}'::text[] NOT NULL,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "member_guide" ADD CONSTRAINT "member_guide_membership_id_membership_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."membership"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_guide" ADD CONSTRAINT "member_guide_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- 上线时已有的成员身份一律记为已关闭：老员工不自动弹出新手指南，可从帮助里打开；之后接受邀请的员工没有这一行，默认展开
INSERT INTO "member_guide" ("membership_id", "merchant_id", "view") SELECT "id", "merchant_id", 'closed' FROM "membership" ON CONFLICT DO NOTHING;
