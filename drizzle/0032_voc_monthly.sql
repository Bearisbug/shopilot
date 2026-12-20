CREATE TABLE "voc_monthly" (
	"merchant_id" uuid NOT NULL,
	"month" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "voc_monthly_merchant_id_month_pk" PRIMARY KEY("merchant_id","month")
);
--> statement-breakpoint
ALTER TABLE "voc_share" ADD COLUMN "month" text;--> statement-breakpoint
ALTER TABLE "voc_monthly" ADD CONSTRAINT "voc_monthly_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;