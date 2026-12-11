ALTER TABLE "guest_runs" DROP CONSTRAINT "guest_runs_claimed_by_user_id_users_id_fk";
--> statement-breakpoint
ALTER TABLE "guest_runs" ADD CONSTRAINT "guest_runs_claimed_by_user_id_users_id_fk" FOREIGN KEY ("claimed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;