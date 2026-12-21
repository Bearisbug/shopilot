CREATE TABLE "voc_annotation" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"day" date NOT NULL,
	"label" text NOT NULL,
	"product_id" uuid,
	"market" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "voc_item" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"key" text NOT NULL,
	"kind" text NOT NULL,
	"category_id" uuid,
	"product_id" uuid,
	"title" text NOT NULL,
	"team" text NOT NULL,
	"contact" text,
	"assignee_id" uuid,
	"status" text DEFAULT 'new' NOT NULL,
	"state" text,
	"first_week" date NOT NULL,
	"last_week" date NOT NULL,
	"hit_weeks" integer DEFAULT 1 NOT NULL,
	"found" jsonb NOT NULL,
	"latest" jsonb NOT NULL,
	"snapshot" jsonb,
	"shop_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"report_id" uuid,
	"previous_id" uuid,
	"relapsed" boolean DEFAULT false NOT NULL,
	"resolution" text,
	"resolved_at" timestamp with time zone,
	"review" jsonb,
	"dismiss" jsonb,
	"stale_notified_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "voc_item_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"type" text NOT NULL,
	"by" uuid,
	"data" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "voc_team_contact" (
	"merchant_id" uuid NOT NULL,
	"team" text NOT NULL,
	"name" text,
	"note" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "voc_team_contact_merchant_id_team_pk" PRIMARY KEY("merchant_id","team")
);
--> statement-breakpoint
ALTER TABLE "voc_annotation" ADD CONSTRAINT "voc_annotation_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_annotation" ADD CONSTRAINT "voc_annotation_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_annotation" ADD CONSTRAINT "voc_annotation_created_by_membership_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_item" ADD CONSTRAINT "voc_item_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_item" ADD CONSTRAINT "voc_item_category_id_issue_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."issue_category"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_item" ADD CONSTRAINT "voc_item_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_item" ADD CONSTRAINT "voc_item_assignee_id_membership_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_item" ADD CONSTRAINT "voc_item_report_id_voc_spike_report_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."voc_spike_report"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_item" ADD CONSTRAINT "voc_item_previous_id_voc_item_id_fk" FOREIGN KEY ("previous_id") REFERENCES "public"."voc_item"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_item" ADD CONSTRAINT "voc_item_created_by_membership_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_item_event" ADD CONSTRAINT "voc_item_event_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_item_event" ADD CONSTRAINT "voc_item_event_item_id_voc_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."voc_item"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_item_event" ADD CONSTRAINT "voc_item_event_by_membership_id_fk" FOREIGN KEY ("by") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_team_contact" ADD CONSTRAINT "voc_team_contact_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_team_contact" ADD CONSTRAINT "voc_team_contact_updated_by_membership_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "voc_annotation_merchant_day_idx" ON "voc_annotation" USING btree ("merchant_id","day");--> statement-breakpoint
CREATE UNIQUE INDEX "voc_item_open_uq" ON "voc_item" USING btree ("merchant_id","key") WHERE status in ('new', 'doing');--> statement-breakpoint
CREATE INDEX "voc_item_merchant_status_idx" ON "voc_item" USING btree ("merchant_id","status","updated_at");--> statement-breakpoint
CREATE INDEX "voc_item_event_item_idx" ON "voc_item_event" USING btree ("item_id","created_at");