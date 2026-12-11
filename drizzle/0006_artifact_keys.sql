ALTER TABLE "auto_test_screenshots" ALTER COLUMN "png_base64" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "auto_test_screenshots" ADD COLUMN "artifact_key" text;