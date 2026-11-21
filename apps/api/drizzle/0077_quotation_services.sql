CREATE TABLE IF NOT EXISTS "quotation_services" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"mode" text DEFAULT 'ALL' NOT NULL,
	"direction" text DEFAULT 'ALL' NOT NULL,
	"remark" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "quotation_services_name_unique" ON "quotation_services" USING btree (lower("name")) WHERE "quotation_services"."deleted_at" IS NULL;