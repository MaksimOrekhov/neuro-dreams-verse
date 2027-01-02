ALTER TABLE "works" ALTER COLUMN "hair" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "works" ADD CONSTRAINT "scenery_no_character" CHECK (hair is not null or character_id is null);