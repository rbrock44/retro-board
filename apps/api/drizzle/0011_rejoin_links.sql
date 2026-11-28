ALTER TABLE "users" ADD COLUMN "rejoin_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX "users_rejoin_idx" ON "users" USING btree ("rejoin_hash");