ALTER TABLE "feishu_integration" ADD COLUMN "notify_voc_weekly" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "order" ADD COLUMN "shipped_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "order" ADD COLUMN "ship_checked_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "order_merchant_shipped_idx" ON "order" USING btree ("merchant_id","shipped_at");