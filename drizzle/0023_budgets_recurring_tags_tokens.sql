ALTER TABLE "transaction" ADD COLUMN IF NOT EXISTS "tags" text[] DEFAULT '{}'::text[] NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "transaction_tags_gin_idx" ON "transaction" USING gin ("tags");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "category_budget" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"category_id" uuid NOT NULL REFERENCES "category"("id") ON DELETE cascade,
	"monthly_limit_minor" bigint NOT NULL,
	"created_by_id" uuid NOT NULL REFERENCES "app_user"("id") ON DELETE cascade,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "category_budget_limit_positive" CHECK ("monthly_limit_minor" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "category_budget_category_id_unique" ON "category_budget" USING btree ("category_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "recurring_transaction" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL REFERENCES "account"("id") ON DELETE cascade,
	"to_account_id" uuid REFERENCES "account"("id") ON DELETE set null,
	"category_id" uuid REFERENCES "category"("id") ON DELETE set null,
	"created_by_id" uuid NOT NULL REFERENCES "app_user"("id") ON DELETE cascade,
	"type" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"description" text NOT NULL,
	"merchant_name" text,
	"notes" text,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"cadence" text NOT NULL,
	"next_run_on" date NOT NULL,
	"auto_post" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_run_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recurring_type_valid" CHECK ("type" IN ('expense', 'income', 'transfer')),
	CONSTRAINT "recurring_amount_positive" CHECK ("amount_minor" > 0),
	CONSTRAINT "recurring_cadence_valid" CHECK ("cadence" IN ('weekly', 'biweekly', 'monthly', 'quarterly', 'yearly')),
	CONSTRAINT "recurring_transfer_target" CHECK (("type" = 'transfer' AND "to_account_id" IS NOT NULL AND "to_account_id" <> "account_id") OR ("type" <> 'transfer' AND "to_account_id" IS NULL))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "recurring_transaction_next_run_idx" ON "recurring_transaction" USING btree ("is_active", "next_run_on");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "api_token" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL REFERENCES "app_user"("id") ON DELETE cascade,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"default_account_id" uuid REFERENCES "account"("id") ON DELETE set null,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "api_token_hash_unique" ON "api_token" USING btree ("token_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "api_token_user_id_idx" ON "api_token" USING btree ("user_id");
