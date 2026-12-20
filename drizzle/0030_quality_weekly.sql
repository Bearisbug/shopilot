CREATE TABLE "quality_ai_issue" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"shop_id" uuid NOT NULL,
	"sample_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"segment_id" uuid NOT NULL,
	"message_id" uuid,
	"question" text,
	"reply" text,
	"reply_source" text,
	"note" text,
	"status" text DEFAULT 'open' NOT NULL,
	"created_by" uuid,
	"created_by_name" text NOT NULL,
	"resolved_by" uuid,
	"resolved_by_name" text,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quality_ai_issue_sample_id_unique" UNIQUE("sample_id")
);
--> statement-breakpoint
CREATE TABLE "quality_rule_hit" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"shop_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"segment_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"rule" text NOT NULL,
	"sender_role" text NOT NULL,
	"side" text NOT NULL,
	"member_id" uuid,
	"excerpt" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"day" date NOT NULL,
	"segment_ended_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"closed_by" uuid,
	"closed_by_name" text,
	"closed_at" timestamp with time zone,
	"disputed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quality_rule_scan" (
	"merchant_id" uuid PRIMARY KEY NOT NULL,
	"scanned_to" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quality_week" (
	"merchant_id" uuid NOT NULL,
	"week_start" date NOT NULL,
	"eligible" integer DEFAULT 0 NOT NULL,
	"random_sampled" integer DEFAULT 0 NOT NULL,
	"focus_sampled" integer DEFAULT 0 NOT NULL,
	"cap" integer DEFAULT 0 NOT NULL,
	"sampled_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quality_week_merchant_id_week_start_pk" PRIMARY KEY("merchant_id","week_start")
);
--> statement-breakpoint
ALTER TABLE "quality_sample" ADD COLUMN "subject" text DEFAULT 'member' NOT NULL;--> statement-breakpoint
ALTER TABLE "quality_sample" ADD COLUMN "source" text DEFAULT 'random' NOT NULL;--> statement-breakpoint
ALTER TABLE "quality_sample" ADD COLUMN "focus_reason" text;--> statement-breakpoint
ALTER TABLE "quality_sample" ADD COLUMN "focus_detail" text;--> statement-breakpoint
ALTER TABLE "quality_sample" ADD COLUMN "read_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quality_sample" ADD COLUMN "follow_up" jsonb;--> statement-breakpoint
ALTER TABLE "quality_ai_issue" ADD CONSTRAINT "quality_ai_issue_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_ai_issue" ADD CONSTRAINT "quality_ai_issue_shop_id_shop_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shop"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_ai_issue" ADD CONSTRAINT "quality_ai_issue_sample_id_quality_sample_id_fk" FOREIGN KEY ("sample_id") REFERENCES "public"."quality_sample"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_ai_issue" ADD CONSTRAINT "quality_ai_issue_conversation_id_conversation_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_ai_issue" ADD CONSTRAINT "quality_ai_issue_segment_id_segment_id_fk" FOREIGN KEY ("segment_id") REFERENCES "public"."segment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_ai_issue" ADD CONSTRAINT "quality_ai_issue_created_by_membership_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_ai_issue" ADD CONSTRAINT "quality_ai_issue_resolved_by_membership_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_rule_hit" ADD CONSTRAINT "quality_rule_hit_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_rule_hit" ADD CONSTRAINT "quality_rule_hit_shop_id_shop_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shop"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_rule_hit" ADD CONSTRAINT "quality_rule_hit_conversation_id_conversation_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_rule_hit" ADD CONSTRAINT "quality_rule_hit_segment_id_segment_id_fk" FOREIGN KEY ("segment_id") REFERENCES "public"."segment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_rule_hit" ADD CONSTRAINT "quality_rule_hit_message_id_message_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."message"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_rule_hit" ADD CONSTRAINT "quality_rule_hit_member_id_membership_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_rule_hit" ADD CONSTRAINT "quality_rule_hit_closed_by_membership_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_rule_scan" ADD CONSTRAINT "quality_rule_scan_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_week" ADD CONSTRAINT "quality_week_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "quality_ai_issue_merchant_idx" ON "quality_ai_issue" USING btree ("merchant_id","status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "quality_rule_hit_uq" ON "quality_rule_hit" USING btree ("segment_id","message_id","rule");--> statement-breakpoint
CREATE INDEX "quality_rule_hit_merchant_day_idx" ON "quality_rule_hit" USING btree ("merchant_id","day");--> statement-breakpoint
CREATE INDEX "quality_rule_hit_member_idx" ON "quality_rule_hit" USING btree ("member_id","day");