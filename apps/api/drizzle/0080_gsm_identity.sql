ALTER TABLE "refresh_tokens" ADD COLUMN "gsm_refresh_token" text;--> statement-breakpoint
ALTER TABLE "refresh_tokens" ADD COLUMN "gsm_device_id" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "gsm_user_id" integer;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "gsm_permissions" text[];--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "users_gsm_user_id_unique" ON "users" USING btree ("gsm_user_id");