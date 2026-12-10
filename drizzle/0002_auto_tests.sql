-- Rename "journey" to "auto test" in the schema and stored values (product naming).
ALTER TABLE "journey_runs" RENAME TO "auto_test_runs";--> statement-breakpoint
ALTER TABLE "journey_screenshots" RENAME TO "auto_test_screenshots";--> statement-breakpoint
ALTER TABLE "monitors" RENAME COLUMN "journey_settings_json" TO "auto_test_settings_json";--> statement-breakpoint
ALTER TABLE "auto_test_runs" RENAME CONSTRAINT "journey_runs_pkey" TO "auto_test_runs_pkey";--> statement-breakpoint
ALTER TABLE "auto_test_runs" RENAME CONSTRAINT "journey_runs_check_id_check_results_id_fk" TO "auto_test_runs_check_id_check_results_id_fk";--> statement-breakpoint
ALTER TABLE "auto_test_runs" RENAME CONSTRAINT "journey_runs_monitor_id_monitors_id_fk" TO "auto_test_runs_monitor_id_monitors_id_fk";--> statement-breakpoint
ALTER TABLE "auto_test_screenshots" RENAME CONSTRAINT "journey_screenshots_check_id_position_pk" TO "auto_test_screenshots_check_id_position_pk";--> statement-breakpoint
ALTER TABLE "auto_test_screenshots" RENAME CONSTRAINT "journey_screenshots_check_id_check_results_id_fk" TO "auto_test_screenshots_check_id_check_results_id_fk";--> statement-breakpoint
ALTER INDEX "idx_journey_runs_monitor_id" RENAME TO "idx_auto_test_runs_monitor_id";--> statement-breakpoint
UPDATE "monitors" SET "kind" = 'auto_test' WHERE "kind" = 'journey';--> statement-breakpoint
UPDATE "check_results" SET "error_tag" = 'AutoTestFailed' WHERE "error_tag" = 'JourneyFailed';
