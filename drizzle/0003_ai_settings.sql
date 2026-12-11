CREATE TABLE "team_ai_settings" (
	"team_id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"base_url" text,
	"key_ciphertext" text NOT NULL,
	"key_last4" text NOT NULL,
	"updated_at" text NOT NULL,
	"updated_by_user_id" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "team_ai_settings" ADD CONSTRAINT "team_ai_settings_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_ai_settings" ADD CONSTRAINT "team_ai_settings_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;