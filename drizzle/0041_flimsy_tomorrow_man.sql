CREATE TABLE "voc_scene_say" (
	"id" uuid PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"scene" text NOT NULL,
	"title" text NOT NULL,
	"image" text NOT NULL,
	"video" text NOT NULL,
	"source" text NOT NULL,
	"model" text,
	"confirmed_by" uuid,
	"confirmed_at" timestamp with time zone,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "voc_scene_say" ADD CONSTRAINT "voc_scene_say_merchant_id_merchant_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_scene_say" ADD CONSTRAINT "voc_scene_say_confirmed_by_membership_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voc_scene_say" ADD CONSTRAINT "voc_scene_say_updated_by_membership_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."membership"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "voc_scene_say_uq" ON "voc_scene_say" USING btree ("merchant_id","scene");