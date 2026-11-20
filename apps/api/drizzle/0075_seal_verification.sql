ALTER TABLE "container_seal_plans" ADD COLUMN "seal_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "container_seal_plans" ADD COLUMN "seal_verified_by_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "container_seal_plans" ADD CONSTRAINT "container_seal_plans_seal_verified_by_id_users_id_fk" FOREIGN KEY ("seal_verified_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
-- Verifying seals is the customs broker's job (and Admin's, who has every permission). The
-- broker also gets to see Seal Plans so they can check them.
UPDATE "roles" SET "permissions" = array_append("permissions", 'sealplans:verify')
WHERE "code"::text IN ('ADMIN', 'CUSTOMS_BROKER') AND NOT ('sealplans:verify' = ANY("permissions"));--> statement-breakpoint
UPDATE "roles" SET "permissions" = array_append("permissions", 'sealplans:read')
WHERE "code"::text = 'CUSTOMS_BROKER' AND NOT ('sealplans:read' = ANY("permissions"));
