ALTER TABLE "account" ADD COLUMN IF NOT EXISTS "is_shared" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "account" ADD COLUMN IF NOT EXISTS "include_in_balance" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "app_setting" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"base_currency_code" text DEFAULT 'EUR' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_setting_singleton" CHECK ("app_setting"."id" = 1)
);
--> statement-breakpoint
INSERT INTO "app_setting" ("id", "base_currency_code") VALUES (1, 'EUR') ON CONFLICT DO NOTHING;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "exchange_rate" (
	"base_code" text NOT NULL,
	"quote_code" text NOT NULL,
	"rate_date" date NOT NULL,
	"rate" text NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exchange_rate_base_code_quote_code_pk" PRIMARY KEY("base_code","quote_code")
);
--> statement-breakpoint
DROP INDEX IF EXISTS "category_user_name_unique";
--> statement-breakpoint
WITH ranked AS (
  SELECT id, name, row_number() OVER (PARTITION BY lower(name) ORDER BY created_at, id) AS rn
  FROM "category"
)
UPDATE "category" c
SET name = left(c.name, 72) || ' (' || r.rn || ')'
FROM ranked r
WHERE c.id = r.id AND r.rn > 1;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "category_name_unique" ON "category" USING btree (lower("name"));
