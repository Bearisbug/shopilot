CREATE TABLE "quick_reply_use" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"quick_reply_id" uuid NOT NULL,
	"member_id" uuid,
	"used_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "experience_card" ADD COLUMN "confirmed_by" uuid;--> statement-breakpoint
ALTER TABLE "experience_card" ADD COLUMN "sampled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "experience_card" ADD COLUMN "sample_seen_by" uuid;--> statement-breakpoint
ALTER TABLE "experience_card" ADD COLUMN "sample_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "learning_task" ADD COLUMN "assignee_id" uuid;--> statement-breakpoint
ALTER TABLE "learning_task" ADD COLUMN "assigned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "learning_task" ADD COLUMN "lead_reason" text;--> statement-breakpoint
ALTER TABLE "learning_task" ADD COLUMN "merged_segment_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "learning_task" ADD COLUMN "merged_count" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "points" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "params" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "dont_say" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "quick_reply" ADD COLUMN "scope" text DEFAULT 'merchant' NOT NULL;--> statement-breakpoint
ALTER TABLE "quick_reply" ADD COLUMN "owner_id" uuid;--> statement-breakpoint
ALTER TABLE "quick_reply" ADD COLUMN "shop_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "quick_reply" ADD COLUMN "source" text DEFAULT 'own' NOT NULL;--> statement-breakpoint
ALTER TABLE "quick_reply" ADD COLUMN "source_qa_id" uuid;--> statement-breakpoint
ALTER TABLE "quick_reply" ADD COLUMN "source_card_id" uuid;--> statement-breakpoint
ALTER TABLE "quick_reply" ADD COLUMN "source_step" integer;--> statement-breakpoint
ALTER TABLE "quick_reply_use" ADD CONSTRAINT "quick_reply_use_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quick_reply_use" ADD CONSTRAINT "quick_reply_use_quick_reply_id_quick_reply_id_fk" FOREIGN KEY ("quick_reply_id") REFERENCES "public"."quick_reply"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quick_reply_use" ADD CONSTRAINT "quick_reply_use_member_id_membership_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "quick_reply_use_reply_idx" ON "quick_reply_use" USING btree ("quick_reply_id","used_at");--> statement-breakpoint
ALTER TABLE "experience_card" ADD CONSTRAINT "experience_card_confirmed_by_membership_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experience_card" ADD CONSTRAINT "experience_card_sample_seen_by_membership_id_fk" FOREIGN KEY ("sample_seen_by") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_task" ADD CONSTRAINT "learning_task_assignee_id_membership_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quick_reply" ADD CONSTRAINT "quick_reply_owner_id_membership_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quick_reply" ADD CONSTRAINT "quick_reply_source_qa_id_knowledge_qa_id_fk" FOREIGN KEY ("source_qa_id") REFERENCES "public"."knowledge_qa"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quick_reply" ADD CONSTRAINT "quick_reply_source_card_id_experience_card_id_fk" FOREIGN KEY ("source_card_id") REFERENCES "public"."experience_card"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "learning_task_assignee_idx" ON "learning_task" USING btree ("assignee_id","status");