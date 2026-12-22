ALTER TABLE "member_guide" ADD COLUMN "lead_view" text DEFAULT 'open' NOT NULL;--> statement-breakpoint
ALTER TABLE "member_guide" ADD COLUMN "lead_completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "member_guide" ADD COLUMN "admin_view" text DEFAULT 'open' NOT NULL;--> statement-breakpoint
ALTER TABLE "member_guide" ADD COLUMN "admin_completed_at" timestamp with time zone;--> statement-breakpoint
-- 上线时已有的组长、管理员按当时角色记为已关闭，不自动弹出，可从帮助里打开；迁移 0035 之后加入的人没有行，在这里一并补上。之后加入或改成这个角色的人默认展开
INSERT INTO "member_guide" ("membership_id", "merchant_id", "lead_view") SELECT "id", "merchant_id", 'closed' FROM "membership" WHERE "role" = 'lead' ON CONFLICT ("membership_id") DO UPDATE SET "lead_view" = 'closed';--> statement-breakpoint
INSERT INTO "member_guide" ("membership_id", "merchant_id", "admin_view") SELECT "id", "merchant_id", 'closed' FROM "membership" WHERE "role" = 'admin' ON CONFLICT ("membership_id") DO UPDATE SET "admin_view" = 'closed';
