ALTER TABLE "issue_reextract_run" ADD COLUMN "input_tokens" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "issue_reextract_run" ADD COLUMN "cache_hit_tokens" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "issue_reextract_run" ADD COLUMN "output_tokens" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "issue_reextract_run" ADD COLUMN "stop_after" integer;--> statement-breakpoint
ALTER TABLE "issue_reextract_run" ADD COLUMN "budget" jsonb;--> statement-breakpoint
ALTER TABLE "issue_reextract_run" ADD COLUMN "include_new" boolean DEFAULT false NOT NULL;