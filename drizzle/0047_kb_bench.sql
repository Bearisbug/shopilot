CREATE TABLE "bench_item" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"question" text NOT NULL,
	"question_zh" text,
	"standard" text,
	"stage" text NOT NULL,
	"shop_id" uuid,
	"product_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"conversation_id" uuid,
	"live" jsonb,
	"trial" jsonb,
	"overruled" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bench_run" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"created_by" uuid,
	"set" text NOT NULL,
	"product_id" uuid,
	"shop_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"trial" jsonb,
	"status" text DEFAULT 'running' NOT NULL,
	"planned" integer NOT NULL,
	"total" integer,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "practice_session" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"scenario_id" text,
	"title" text NOT NULL,
	"prompt" text NOT NULL,
	"shop_id" uuid NOT NULL,
	"product_id" uuid,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"over" boolean DEFAULT false NOT NULL,
	"review" jsonb,
	"score" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "bench_item" ADD CONSTRAINT "bench_item_run_id_bench_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."bench_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bench_item" ADD CONSTRAINT "bench_item_shop_id_shop_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shop"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bench_item" ADD CONSTRAINT "bench_item_conversation_id_conversation_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bench_run" ADD CONSTRAINT "bench_run_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bench_run" ADD CONSTRAINT "bench_run_created_by_membership_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bench_run" ADD CONSTRAINT "bench_run_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "practice_session" ADD CONSTRAINT "practice_session_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "practice_session" ADD CONSTRAINT "practice_session_membership_id_membership_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."membership"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "practice_session" ADD CONSTRAINT "practice_session_shop_id_shop_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shop"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "practice_session" ADD CONSTRAINT "practice_session_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bench_item_run_seq_uq" ON "bench_item" USING btree ("run_id","seq");--> statement-breakpoint
CREATE INDEX "bench_run_merchant_idx" ON "bench_run" USING btree ("merchant_id","created_at");--> statement-breakpoint
CREATE INDEX "practice_session_member_idx" ON "practice_session" USING btree ("membership_id","created_at");--> statement-breakpoint
CREATE INDEX "practice_session_merchant_idx" ON "practice_session" USING btree ("merchant_id","created_at");