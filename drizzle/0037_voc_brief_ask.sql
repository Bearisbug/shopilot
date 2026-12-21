CREATE TABLE "voc_ai_usage" (
	"merchant_id" uuid NOT NULL,
	"day" date NOT NULL,
	"kind" text NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	"input_tokens" bigint DEFAULT 0 NOT NULL,
	"cache_hit_tokens" bigint DEFAULT 0 NOT NULL,
	"output_tokens" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "voc_ai_usage_merchant_id_day_kind_pk" PRIMARY KEY("merchant_id","day","kind")
);
--> statement-breakpoint
CREATE TABLE "voc_brief" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"week" date NOT NULL,
	"scope_key" text NOT NULL,
	"team" text DEFAULT '' NOT NULL,
	"facts" jsonb NOT NULL,
	"text" jsonb NOT NULL,
	"source" text NOT NULL,
	"model" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"regenerated" integer DEFAULT 0 NOT NULL,
	"pending_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "voc_question" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"membership_id" uuid,
	"question" text NOT NULL,
	"intent" jsonb,
	"status" text NOT NULL,
	"answer" jsonb,
	"feedback" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "voc_ai_usage" ADD CONSTRAINT "voc_ai_usage_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_brief" ADD CONSTRAINT "voc_brief_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_question" ADD CONSTRAINT "voc_question_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_question" ADD CONSTRAINT "voc_question_membership_id_membership_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "voc_brief_uq" ON "voc_brief" USING btree ("merchant_id","week","scope_key","team");--> statement-breakpoint
CREATE INDEX "voc_question_merchant_idx" ON "voc_question" USING btree ("merchant_id","created_at");--> statement-breakpoint
CREATE INDEX "voc_question_member_idx" ON "voc_question" USING btree ("membership_id","created_at");