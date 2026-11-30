ALTER TABLE "action_items" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "action_items" ADD COLUMN "progress" jsonb DEFAULT '[]'::jsonb NOT NULL;