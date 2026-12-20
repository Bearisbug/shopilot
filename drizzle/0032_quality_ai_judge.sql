CREATE TABLE "quality_judge_day" (
	"merchant_id" uuid NOT NULL,
	"day" date NOT NULL,
	"judged" integer DEFAULT 0 NOT NULL,
	"model_calls" integer DEFAULT 0 NOT NULL,
	"input_tokens" bigint DEFAULT 0 NOT NULL,
	"cache_hit_tokens" bigint DEFAULT 0 NOT NULL,
	"output_tokens" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quality_judge_day_merchant_id_day_pk" PRIMARY KEY("merchant_id","day")
);
--> statement-breakpoint
CREATE TABLE "quality_judge_start" (
	"merchant_id" uuid PRIMARY KEY NOT NULL,
	"start_from" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quality_judgement" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"shop_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"segment_id" uuid NOT NULL,
	"subject" text NOT NULL,
	"member_id" uuid,
	"day" date NOT NULL,
	"segment_ended_at" timestamp with time zone NOT NULL,
	"version" integer NOT NULL,
	"status" text NOT NULL,
	"verdict" text,
	"confidence" real,
	"reason" text,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"message_id" uuid,
	"model" text,
	"error" text,
	"trigger" text NOT NULL,
	"claimed_at" timestamp with time zone NOT NULL,
	"judged_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quality_judgement_segment_id_unique" UNIQUE("segment_id")
);
--> statement-breakpoint
ALTER TABLE "quality_sample" ADD COLUMN "fact_confidence" real;--> statement-breakpoint
ALTER TABLE "quality_judge_day" ADD CONSTRAINT "quality_judge_day_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_judge_start" ADD CONSTRAINT "quality_judge_start_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_judgement" ADD CONSTRAINT "quality_judgement_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_judgement" ADD CONSTRAINT "quality_judgement_shop_id_shop_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shop"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_judgement" ADD CONSTRAINT "quality_judgement_conversation_id_conversation_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_judgement" ADD CONSTRAINT "quality_judgement_segment_id_segment_id_fk" FOREIGN KEY ("segment_id") REFERENCES "public"."segment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_judgement" ADD CONSTRAINT "quality_judgement_member_id_membership_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "quality_judgement_merchant_day_idx" ON "quality_judgement" USING btree ("merchant_id","day");