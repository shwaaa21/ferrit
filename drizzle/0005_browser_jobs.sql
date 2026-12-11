CREATE TABLE "browser_jobs" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"team_id" text NOT NULL,
	"monitor_id" text NOT NULL,
	"priority" integer NOT NULL,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" text NOT NULL,
	"started_at" text,
	"finished_at" text,
	"worker_id" text,
	"lease_until" text,
	"check_id" text,
	"error" text
);
--> statement-breakpoint
ALTER TABLE "browser_jobs" ADD CONSTRAINT "browser_jobs_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "browser_jobs" ADD CONSTRAINT "browser_jobs_monitor_id_monitors_id_fk" FOREIGN KEY ("monitor_id") REFERENCES "public"."monitors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_browser_jobs_active_monitor" ON "browser_jobs" USING btree ("monitor_id") WHERE "browser_jobs"."status" IN ('queued', 'running');--> statement-breakpoint
CREATE INDEX "idx_browser_jobs_queued" ON "browser_jobs" USING btree ("priority","created_at") WHERE "browser_jobs"."status" = 'queued';--> statement-breakpoint
CREATE INDEX "idx_browser_jobs_running" ON "browser_jobs" USING btree ("team_id") WHERE "browser_jobs"."status" = 'running';