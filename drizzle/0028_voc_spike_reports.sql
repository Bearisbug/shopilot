CREATE TABLE "voc_category_team" (
	"category_id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"team" text NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "voc_push" (
	"merchant_id" uuid NOT NULL,
	"week" date NOT NULL,
	"spikes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"pushed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "voc_push_merchant_id_week_pk" PRIMARY KEY("merchant_id","week")
);
--> statement-breakpoint
CREATE TABLE "voc_spike_report" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"spike_key" text NOT NULL,
	"week" date NOT NULL,
	"category_id" uuid,
	"product_id" uuid,
	"team" text NOT NULL,
	"title" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"advice" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"snapshot" jsonb NOT NULL,
	"shop_ids" uuid[],
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone,
	"finalized_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "voc_share" ADD COLUMN "report_id" uuid;--> statement-breakpoint
ALTER TABLE "voc_share" ADD COLUMN "recipients" text[];--> statement-breakpoint
ALTER TABLE "voc_category_team" ADD CONSTRAINT "voc_category_team_category_id_issue_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."issue_category"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_category_team" ADD CONSTRAINT "voc_category_team_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_category_team" ADD CONSTRAINT "voc_category_team_updated_by_membership_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_push" ADD CONSTRAINT "voc_push_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_spike_report" ADD CONSTRAINT "voc_spike_report_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_spike_report" ADD CONSTRAINT "voc_spike_report_category_id_issue_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."issue_category"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_spike_report" ADD CONSTRAINT "voc_spike_report_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_spike_report" ADD CONSTRAINT "voc_spike_report_created_by_membership_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "voc_spike_report_uq" ON "voc_spike_report" USING btree ("merchant_id","week","spike_key");--> statement-breakpoint
CREATE INDEX "voc_spike_report_merchant_idx" ON "voc_spike_report" USING btree ("merchant_id","created_at");--> statement-breakpoint
ALTER TABLE "voc_share" ADD CONSTRAINT "voc_share_report_id_voc_spike_report_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."voc_spike_report"("id") ON DELETE cascade ON UPDATE no action;