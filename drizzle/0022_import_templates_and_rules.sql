ALTER TABLE "transaction" ADD COLUMN IF NOT EXISTS "import_hash" text;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "transaction_account_import_hash_unique"
  ON "transaction" USING btree ("account_id", "import_hash")
  WHERE "import_hash" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "import_template" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"format" text DEFAULT 'csv' NOT NULL,
	"config" jsonb NOT NULL,
	"created_by_id" uuid NOT NULL REFERENCES "app_user"("id") ON DELETE cascade,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "import_template_name_unique" ON "import_template" USING btree (lower("name"));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "categorization_rule" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pattern" text NOT NULL,
	"match_field" text DEFAULT 'any' NOT NULL,
	"transaction_type" text DEFAULT 'any' NOT NULL,
	"category_id" uuid NOT NULL REFERENCES "category"("id") ON DELETE cascade,
	"priority" integer DEFAULT 0 NOT NULL,
	"created_by_id" uuid NOT NULL REFERENCES "app_user"("id") ON DELETE cascade,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "categorization_rule_match_field_valid" CHECK ("match_field" IN ('any', 'merchant', 'description')),
	CONSTRAINT "categorization_rule_tx_type_valid" CHECK ("transaction_type" IN ('any', 'expense', 'income'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "categorization_rule_category_id_idx" ON "categorization_rule" USING btree ("category_id");
