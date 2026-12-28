CREATE TABLE "knowledge_change" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"submitted_by" uuid,
	"title" text NOT NULL,
	"note" text,
	"change" jsonb NOT NULL,
	"base" jsonb NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"reason" text,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "knowledge_op" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"member_id" uuid,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"undo" jsonb NOT NULL,
	"change_id" uuid,
	"undone_at" timestamp with time zone,
	"undone_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_pair" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"a_id" uuid NOT NULL,
	"b_id" uuid NOT NULL,
	"similarity" numeric(5, 4) NOT NULL,
	"a_hash" text NOT NULL,
	"b_hash" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"advice" jsonb,
	"advice_error" text,
	"claimed_at" timestamp with time zone,
	"advised_at" timestamp with time zone,
	"marked_by" uuid,
	"marked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "knowledge_scan" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"trigger" text NOT NULL,
	"requested_by" uuid,
	"status" text DEFAULT 'running' NOT NULL,
	"stats" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "knowledge_variant_job" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"qa_id" uuid NOT NULL,
	"lang" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"error" text,
	"op_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "experience_card" ADD COLUMN "forked_from" uuid;--> statement-breakpoint
ALTER TABLE "knowledge_change" ADD CONSTRAINT "knowledge_change_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_change" ADD CONSTRAINT "knowledge_change_submitted_by_membership_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_change" ADD CONSTRAINT "knowledge_change_reviewed_by_membership_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_op" ADD CONSTRAINT "knowledge_op_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_op" ADD CONSTRAINT "knowledge_op_member_id_membership_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_op" ADD CONSTRAINT "knowledge_op_change_id_knowledge_change_id_fk" FOREIGN KEY ("change_id") REFERENCES "public"."knowledge_change"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_op" ADD CONSTRAINT "knowledge_op_undone_by_membership_id_fk" FOREIGN KEY ("undone_by") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_pair" ADD CONSTRAINT "knowledge_pair_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_pair" ADD CONSTRAINT "knowledge_pair_marked_by_membership_id_fk" FOREIGN KEY ("marked_by") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_scan" ADD CONSTRAINT "knowledge_scan_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_scan" ADD CONSTRAINT "knowledge_scan_requested_by_membership_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_variant_job" ADD CONSTRAINT "knowledge_variant_job_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_variant_job" ADD CONSTRAINT "knowledge_variant_job_qa_id_knowledge_qa_id_fk" FOREIGN KEY ("qa_id") REFERENCES "public"."knowledge_qa"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_variant_job" ADD CONSTRAINT "knowledge_variant_job_op_id_knowledge_op_id_fk" FOREIGN KEY ("op_id") REFERENCES "public"."knowledge_op"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "knowledge_change_merchant_idx" ON "knowledge_change" USING btree ("merchant_id","status");--> statement-breakpoint
CREATE INDEX "knowledge_change_submitter_idx" ON "knowledge_change" USING btree ("submitted_by","created_at");--> statement-breakpoint
CREATE INDEX "knowledge_op_merchant_idx" ON "knowledge_op" USING btree ("merchant_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_pair_uq" ON "knowledge_pair" USING btree ("merchant_id","kind","a_id","b_id");--> statement-breakpoint
CREATE INDEX "knowledge_pair_status_idx" ON "knowledge_pair" USING btree ("merchant_id","status");--> statement-breakpoint
CREATE INDEX "knowledge_scan_merchant_idx" ON "knowledge_scan" USING btree ("merchant_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_scan_running_uq" ON "knowledge_scan" USING btree ("merchant_id") WHERE "knowledge_scan"."status" = 'running';--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_variant_job_uq" ON "knowledge_variant_job" USING btree ("qa_id","lang");--> statement-breakpoint
CREATE INDEX "knowledge_variant_job_merchant_idx" ON "knowledge_variant_job" USING btree ("merchant_id","status");--> statement-breakpoint
ALTER TABLE "experience_card" ADD CONSTRAINT "experience_card_forked_from_experience_card_id_fk" FOREIGN KEY ("forked_from") REFERENCES "public"."experience_card"("id") ON DELETE set null ON UPDATE no action;