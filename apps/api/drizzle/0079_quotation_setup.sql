ALTER TYPE "public"."quotation_status" ADD VALUE 'PENDING_APPROVAL' BEFORE 'SENT';--> statement-breakpoint
ALTER TYPE "public"."quotation_status" ADD VALUE 'REJECTED' BEFORE 'SUPERSEDED';--> statement-breakpoint
ALTER TYPE "public"."quotation_status" ADD VALUE 'EXPIRED' BEFORE 'SUPERSEDED';--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "quotation_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"template_key" text NOT NULL,
	"charge_id" uuid NOT NULL,
	"client_id" uuid,
	"label" text NOT NULL,
	"unit" text,
	"remark" text,
	"optional" boolean DEFAULT false NOT NULL,
	"values" jsonb NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "quotation_status_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quotation_id" uuid NOT NULL,
	"status" "quotation_status" NOT NULL,
	"by_id" uuid,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "quotation_lines" ADD COLUMN "template_key" text;--> statement-breakpoint
ALTER TABLE "quotation_lines" ADD COLUMN "meta" jsonb;--> statement-breakpoint
ALTER TABLE "quotation_services" ADD COLUMN "code" text;--> statement-breakpoint
ALTER TABLE "quotation_services" ADD COLUMN "name_zh" text;--> statement-breakpoint
ALTER TABLE "quotation_services" ADD COLUMN "category" text DEFAULT 'Other' NOT NULL;--> statement-breakpoint
ALTER TABLE "quotation_services" ADD COLUMN "pass_through" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "quotation_services" ADD COLUMN "taxable" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "quotation_services" ADD COLUMN "active" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "quotation_templates" ADD COLUMN "code" text;--> statement-breakpoint
ALTER TABLE "quotation_templates" ADD COLUMN "direction" text;--> statement-breakpoint
ALTER TABLE "quotation_templates" ADD COLUMN "mode" text;--> statement-breakpoint
ALTER TABLE "quotation_templates" ADD COLUMN "port" text;--> statement-breakpoint
ALTER TABLE "quotation_templates" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "quotation_templates" ADD COLUMN "title_zh" text;--> statement-breakpoint
ALTER TABLE "quotation_templates" ADD COLUMN "active" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "quotation_templates" ADD COLUMN "terms" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "quotations" ADD COLUMN "until_further_notice" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "quotations" ADD COLUMN "valid_to" date;--> statement-breakpoint
ALTER TABLE "quotations" ADD COLUMN "subject" text;--> statement-breakpoint
ALTER TABLE "quotations" ADD COLUMN "kind" text DEFAULT 'RATE_SHEET' NOT NULL;--> statement-breakpoint
ALTER TABLE "quotations" ADD COLUMN "sections" jsonb;--> statement-breakpoint
ALTER TABLE "quotations" ADD COLUMN "terms" jsonb;--> statement-breakpoint
ALTER TABLE "quotations" ADD COLUMN "shipment" jsonb;--> statement-breakpoint
ALTER TABLE "quotations" ADD COLUMN "discount_type" text DEFAULT 'NONE' NOT NULL;--> statement-breakpoint
ALTER TABLE "quotations" ADD COLUMN "discount_value" numeric(12, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "quotations" ADD COLUMN "vat_rate" numeric(5, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "quotations" ADD COLUMN "totals" jsonb;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "quotation_rates" ADD CONSTRAINT "quotation_rates_template_key_quotation_templates_key_fk" FOREIGN KEY ("template_key") REFERENCES "public"."quotation_templates"("key") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "quotation_rates" ADD CONSTRAINT "quotation_rates_charge_id_quotation_services_id_fk" FOREIGN KEY ("charge_id") REFERENCES "public"."quotation_services"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "quotation_rates" ADD CONSTRAINT "quotation_rates_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "quotation_status_history" ADD CONSTRAINT "quotation_status_history_quotation_id_quotations_id_fk" FOREIGN KEY ("quotation_id") REFERENCES "public"."quotations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "quotation_status_history" ADD CONSTRAINT "quotation_status_history_by_id_users_id_fk" FOREIGN KEY ("by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "quotation_rates_template_idx" ON "quotation_rates" USING btree ("template_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "quotation_status_history_quotation_idx" ON "quotation_status_history" USING btree ("quotation_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "quotation_services_code_unique" ON "quotation_services" USING btree ("code") WHERE "quotation_services"."deleted_at" IS NULL AND "quotation_services"."code" IS NOT NULL;