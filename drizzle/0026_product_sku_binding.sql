CREATE TABLE "product_sku_binding" (
	"merchant_id" uuid NOT NULL,
	"shop_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"product_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_sku_binding_merchant_id_shop_id_sku_pk" PRIMARY KEY("merchant_id","shop_id","sku")
);
--> statement-breakpoint
ALTER TABLE "product_sku_binding" ADD CONSTRAINT "product_sku_binding_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_sku_binding" ADD CONSTRAINT "product_sku_binding_shop_id_shop_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shop"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_sku_binding" ADD CONSTRAINT "product_sku_binding_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE cascade ON UPDATE no action;