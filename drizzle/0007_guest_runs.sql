CREATE TABLE "guest_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"visitor_id" text NOT NULL,
	"claim_token" text NOT NULL,
	"name" text NOT NULL,
	"script" text NOT NULL,
	"result_json" text NOT NULL,
	"created_at" text NOT NULL,
	"expires_at" text NOT NULL,
	"claimed_at" text,
	"claimed_by_user_id" text,
	"monitor_id" text,
	CONSTRAINT "guest_runs_claim_token_unique" UNIQUE("claim_token")
);
--> statement-breakpoint
ALTER TABLE "guest_runs" ADD CONSTRAINT "guest_runs_claimed_by_user_id_users_id_fk" FOREIGN KEY ("claimed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_runs" ADD CONSTRAINT "guest_runs_monitor_id_monitors_id_fk" FOREIGN KEY ("monitor_id") REFERENCES "public"."monitors"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_guest_runs_expires_at" ON "guest_runs" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idx_guest_runs_visitor_id" ON "guest_runs" USING btree ("visitor_id");