ALTER TABLE "knowledge_chunk" ADD COLUMN "embedding" vector(1024);--> statement-breakpoint
ALTER TABLE "knowledge_chunk" ADD COLUMN "embedding_model" text;--> statement-breakpoint
ALTER TABLE "dev_knowledge_stub" DROP COLUMN "last_query";