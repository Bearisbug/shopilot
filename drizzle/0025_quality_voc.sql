CREATE TABLE "quality_day" (
	"merchant_id" uuid NOT NULL,
	"day" date NOT NULL,
	"eligible" integer DEFAULT 0 NOT NULL,
	"sampled" integer DEFAULT 0 NOT NULL,
	"sampled_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quality_day_merchant_id_day_pk" PRIMARY KEY("merchant_id","day")
);
--> statement-breakpoint
CREATE TABLE "quality_sample" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"shop_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"segment_id" uuid NOT NULL,
	"member_id" uuid,
	"day" date NOT NULL,
	"segment_ended_at" timestamp with time zone NOT NULL,
	"rule_hits" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rule_checked_at" timestamp with time zone NOT NULL,
	"fact_status" text DEFAULT 'pending' NOT NULL,
	"fact_verdict" text,
	"fact_reason" text,
	"fact_evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fact_message_id" uuid,
	"fact_model" text,
	"fact_error" text,
	"fact_checked_at" timestamp with time zone,
	"review_rule" text,
	"review_fact" text,
	"review_attribution" text,
	"review_note" text,
	"reviewed_by" uuid,
	"reviewed_by_name" text,
	"reviewed_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quality_sample_segment_id_unique" UNIQUE("segment_id")
);
--> statement-breakpoint
CREATE TABLE "voc_correction" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"segment_id" uuid NOT NULL,
	"category_id" uuid,
	"product_set" boolean DEFAULT false NOT NULL,
	"product_id" uuid,
	"not_buyer" boolean DEFAULT false NOT NULL,
	"corrected_by" uuid,
	"corrected_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "voc_correction_segment_id_unique" UNIQUE("segment_id")
);
--> statement-breakpoint
CREATE TABLE "voc_share" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"token" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"topic_id" uuid,
	"shop_ids" uuid[],
	"snapshot" jsonb,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"views" integer DEFAULT 0 NOT NULL,
	"last_viewed_at" timestamp with time zone,
	CONSTRAINT "voc_share_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "voc_topic" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"title" text NOT NULL,
	"product_id" uuid,
	"category_id" uuid,
	"market" text,
	"from_week" date NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stopped_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "quality_day" ADD CONSTRAINT "quality_day_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_sample" ADD CONSTRAINT "quality_sample_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_sample" ADD CONSTRAINT "quality_sample_shop_id_shop_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shop"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_sample" ADD CONSTRAINT "quality_sample_conversation_id_conversation_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_sample" ADD CONSTRAINT "quality_sample_segment_id_segment_id_fk" FOREIGN KEY ("segment_id") REFERENCES "public"."segment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_sample" ADD CONSTRAINT "quality_sample_member_id_membership_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_sample" ADD CONSTRAINT "quality_sample_reviewed_by_membership_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_correction" ADD CONSTRAINT "voc_correction_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_correction" ADD CONSTRAINT "voc_correction_segment_id_segment_id_fk" FOREIGN KEY ("segment_id") REFERENCES "public"."segment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_correction" ADD CONSTRAINT "voc_correction_category_id_issue_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."issue_category"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_correction" ADD CONSTRAINT "voc_correction_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_correction" ADD CONSTRAINT "voc_correction_corrected_by_membership_id_fk" FOREIGN KEY ("corrected_by") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_share" ADD CONSTRAINT "voc_share_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_share" ADD CONSTRAINT "voc_share_topic_id_voc_topic_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."voc_topic"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_share" ADD CONSTRAINT "voc_share_created_by_membership_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_topic" ADD CONSTRAINT "voc_topic_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_topic" ADD CONSTRAINT "voc_topic_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_topic" ADD CONSTRAINT "voc_topic_category_id_issue_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."issue_category"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_topic" ADD CONSTRAINT "voc_topic_created_by_membership_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "quality_sample_merchant_day_idx" ON "quality_sample" USING btree ("merchant_id","day");--> statement-breakpoint
CREATE INDEX "quality_sample_member_idx" ON "quality_sample" USING btree ("member_id","reviewed_at");--> statement-breakpoint
CREATE INDEX "quality_sample_fact_pending_idx" ON "quality_sample" USING btree ("fact_status","created_at");--> statement-breakpoint
CREATE INDEX "voc_correction_merchant_idx" ON "voc_correction" USING btree ("merchant_id");--> statement-breakpoint
CREATE INDEX "voc_share_merchant_idx" ON "voc_share" USING btree ("merchant_id","created_at");--> statement-breakpoint
CREATE INDEX "voc_topic_merchant_idx" ON "voc_topic" USING btree ("merchant_id","created_at");