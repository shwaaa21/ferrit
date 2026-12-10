CREATE TABLE "journey_runs" (
	"check_id" text PRIMARY KEY NOT NULL,
	"monitor_id" text NOT NULL,
	"result_json" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "journey_screenshots" (
	"check_id" text NOT NULL,
	"position" integer NOT NULL,
	"name" text NOT NULL,
	"line" integer NOT NULL,
	"png_base64" text NOT NULL,
	CONSTRAINT "journey_screenshots_check_id_position_pk" PRIMARY KEY("check_id","position")
);
--> statement-breakpoint
CREATE TABLE "team_secrets" (
	"team_id" text NOT NULL,
	"name" text NOT NULL,
	"ciphertext" text NOT NULL,
	"updated_at" text NOT NULL,
	"updated_by_user_id" text NOT NULL,
	CONSTRAINT "team_secrets_team_id_name_pk" PRIMARY KEY("team_id","name")
);
--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "kind" text DEFAULT 'http' NOT NULL;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "script" text;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "journey_settings_json" text;--> statement-breakpoint
ALTER TABLE "journey_runs" ADD CONSTRAINT "journey_runs_check_id_check_results_id_fk" FOREIGN KEY ("check_id") REFERENCES "public"."check_results"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_runs" ADD CONSTRAINT "journey_runs_monitor_id_monitors_id_fk" FOREIGN KEY ("monitor_id") REFERENCES "public"."monitors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journey_screenshots" ADD CONSTRAINT "journey_screenshots_check_id_check_results_id_fk" FOREIGN KEY ("check_id") REFERENCES "public"."check_results"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_secrets" ADD CONSTRAINT "team_secrets_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_secrets" ADD CONSTRAINT "team_secrets_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_journey_runs_monitor_id" ON "journey_runs" USING btree ("monitor_id");