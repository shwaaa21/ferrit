CREATE TABLE "auto_test_script_versions" (
	"monitor_id" text NOT NULL,
	"version" integer NOT NULL,
	"script" text NOT NULL,
	"created_at" text NOT NULL,
	"author_kind" text NOT NULL,
	"author_user_id" text,
	"note" text,
	CONSTRAINT "auto_test_script_versions_monitor_id_version_pk" PRIMARY KEY("monitor_id","version")
);
--> statement-breakpoint
CREATE TABLE "auto_test_triages" (
	"id" text PRIMARY KEY NOT NULL,
	"monitor_id" text NOT NULL,
	"check_id" text NOT NULL,
	"created_at" text NOT NULL,
	"result_json" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "alert_notifications" ADD COLUMN "error" text;--> statement-breakpoint
ALTER TABLE "auto_test_script_versions" ADD CONSTRAINT "auto_test_script_versions_monitor_id_monitors_id_fk" FOREIGN KEY ("monitor_id") REFERENCES "public"."monitors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_test_script_versions" ADD CONSTRAINT "auto_test_script_versions_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_test_triages" ADD CONSTRAINT "auto_test_triages_monitor_id_monitors_id_fk" FOREIGN KEY ("monitor_id") REFERENCES "public"."monitors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_auto_test_triages_monitor" ON "auto_test_triages" USING btree ("monitor_id","created_at");--> statement-breakpoint
-- Existing auto tests start their history at version 1, so the next change can be undone.
INSERT INTO "auto_test_script_versions" ("monitor_id", "version", "script", "created_at", "author_kind", "author_user_id", "note")
SELECT "id", 1, "script", "updated_at", 'user', "created_by_user_id", NULL FROM "monitors" WHERE "kind" = 'auto_test' AND "script" IS NOT NULL;
