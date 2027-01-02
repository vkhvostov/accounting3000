DROP TABLE IF EXISTS "user_connection";
--> statement-breakpoint
DROP TABLE IF EXISTS "user_identity";
--> statement-breakpoint
DROP TABLE IF EXISTS "recovery_code";
--> statement-breakpoint
ALTER TABLE "session" DROP COLUMN IF EXISTS "twofa_verified_at";
--> statement-breakpoint
ALTER TABLE "app_user" DROP COLUMN IF EXISTS "avatar_url";
--> statement-breakpoint
ALTER TABLE "app_user" DROP COLUMN IF EXISTS "email_verified_at";
--> statement-breakpoint
ALTER TABLE "app_user" DROP COLUMN IF EXISTS "last_active_at";
--> statement-breakpoint
ALTER TABLE "app_user" DROP COLUMN IF EXISTS "totp_secret_encrypted";
--> statement-breakpoint
ALTER TABLE "app_user" DROP COLUMN IF EXISTS "totp_enabled_at";
--> statement-breakpoint
ALTER TABLE "app_user" DROP COLUMN IF EXISTS "totp_last_used_step";
