ALTER TYPE "public"."role_code" ADD VALUE 'CEO';--> statement-breakpoint
ALTER TYPE "public"."role_code" ADD VALUE 'CUSTOMER_SERVICE_MANAGER';--> statement-breakpoint
ALTER TYPE "public"."role_code" ADD VALUE 'OPERATION_MANAGER';--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "driver_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"driver_id" uuid NOT NULL,
	"paid_on" date NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"method" text DEFAULT 'CASH' NOT NULL,
	"reference" text,
	"note" text,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "driver_payments_positive" CHECK (amount > 0)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "drivers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"full_name" text NOT NULL,
	"phone" text,
	"phone2" text,
	"id_card_no" text,
	"licence_no" text,
	"licence_class" text,
	"licence_expiry" date,
	"company" text,
	"default_vehicle_id" uuid,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fleet_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"driver_id" uuid,
	"vehicle_id" uuid,
	"doc_type" text DEFAULT 'OTHER' NOT NULL,
	"title" text NOT NULL,
	"original_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"storage_key" text NOT NULL,
	"sha256" text NOT NULL,
	"expiry_date" date,
	"uploaded_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "fleet_documents_storage_key_unique" UNIQUE("storage_key"),
	CONSTRAINT "fleet_documents_owner" CHECK ((driver_id IS NULL) <> (vehicle_id IS NULL))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "vehicles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plate_no" text NOT NULL,
	"kind" text DEFAULT 'TRUCK' NOT NULL,
	"make_model" text,
	"owner" text,
	"capacity" text,
	"registration_expiry" date,
	"insurance_expiry" date,
	"inspection_expiry" date,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "container_seal_plans" ADD COLUMN "driver_id" uuid;--> statement-breakpoint
ALTER TABLE "container_seal_plans" ADD COLUMN "vehicle_id" uuid;--> statement-breakpoint
ALTER TABLE "container_seal_plans" ADD COLUMN "trip_cost" numeric(14, 2);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "driver_payments" ADD CONSTRAINT "driver_payments_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "driver_payments" ADD CONSTRAINT "driver_payments_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "drivers" ADD CONSTRAINT "drivers_default_vehicle_id_vehicles_id_fk" FOREIGN KEY ("default_vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "fleet_documents" ADD CONSTRAINT "fleet_documents_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "fleet_documents" ADD CONSTRAINT "fleet_documents_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "fleet_documents" ADD CONSTRAINT "fleet_documents_uploaded_by_id_users_id_fk" FOREIGN KEY ("uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "driver_payments_driver_idx" ON "driver_payments" USING btree ("driver_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "drivers_name_idx" ON "drivers" USING btree ("full_name");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fleet_documents_driver_idx" ON "fleet_documents" USING btree ("driver_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fleet_documents_vehicle_idx" ON "fleet_documents" USING btree ("vehicle_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "vehicles_plate_unique" ON "vehicles" USING btree (upper("plate_no")) WHERE "vehicles"."deleted_at" IS NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "container_seal_plans" ADD CONSTRAINT "container_seal_plans_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "container_seal_plans" ADD CONSTRAINT "container_seal_plans_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "container_seal_plans_driver_idx" ON "container_seal_plans" USING btree ("driver_id");--> statement-breakpoint
-- Drivers & trucks are the customs broker's (and Admin's). The new roles' rows (CEO, Customer
-- Service Manager, Operation Manager) are added after migrating (db/migrate.ts): a new enum
-- value can't be used in the transaction that adds it, hence the ::text comparisons here.
UPDATE "roles" SET "permissions" = array_append("permissions", 'drivers:read')
WHERE "code"::text IN ('ADMIN', 'CUSTOMS_BROKER') AND NOT ('drivers:read' = ANY("permissions"));--> statement-breakpoint
UPDATE "roles" SET "permissions" = array_append("permissions", 'drivers:write')
WHERE "code"::text IN ('ADMIN', 'CUSTOMS_BROKER') AND NOT ('drivers:write' = ANY("permissions"));
