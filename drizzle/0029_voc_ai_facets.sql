CREATE TABLE "issue_reextract_run" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"from_at" timestamp with time zone NOT NULL,
	"to_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"cursor_started_at" timestamp with time zone,
	"cursor_id" uuid,
	"done" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"no_buyer" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "issue_subcategory" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"name" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "voc_competitor" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"key" text NOT NULL,
	"aliases" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "voc_feature" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"category" text NOT NULL,
	"name" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "voc_need" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "segment" ADD COLUMN "issue_subcategory_id" uuid;--> statement-breakpoint
ALTER TABLE "segment" ADD COLUMN "issue_appeal" text;--> statement-breakpoint
ALTER TABLE "segment" ADD COLUMN "issue_facets" jsonb;--> statement-breakpoint
ALTER TABLE "segment" ADD COLUMN "issue_extract_version" integer;--> statement-breakpoint
ALTER TABLE "voc_correction" ADD COLUMN "subcategory_id" uuid;--> statement-breakpoint
ALTER TABLE "issue_reextract_run" ADD CONSTRAINT "issue_reextract_run_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_subcategory" ADD CONSTRAINT "issue_subcategory_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_subcategory" ADD CONSTRAINT "issue_subcategory_category_id_issue_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."issue_category"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_competitor" ADD CONSTRAINT "voc_competitor_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_feature" ADD CONSTRAINT "voc_feature_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_need" ADD CONSTRAINT "voc_need_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "issue_reextract_run_merchant_idx" ON "issue_reextract_run" USING btree ("merchant_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "issue_subcategory_name_uq" ON "issue_subcategory" USING btree ("category_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "voc_competitor_key_uq" ON "voc_competitor" USING btree ("merchant_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "voc_feature_name_uq" ON "voc_feature" USING btree ("merchant_id","category","name");--> statement-breakpoint
CREATE UNIQUE INDEX "voc_need_key_uq" ON "voc_need" USING btree ("merchant_id","key");--> statement-breakpoint
ALTER TABLE "segment" ADD CONSTRAINT "segment_issue_subcategory_id_issue_subcategory_id_fk" FOREIGN KEY ("issue_subcategory_id") REFERENCES "public"."issue_subcategory"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_correction" ADD CONSTRAINT "voc_correction_subcategory_id_issue_subcategory_id_fk" FOREIGN KEY ("subcategory_id") REFERENCES "public"."issue_subcategory"("id") ON DELETE set null ON UPDATE no action;