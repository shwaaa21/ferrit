CREATE TABLE "delivery_group_destinations" (
	"id" text PRIMARY KEY NOT NULL,
	"group_id" text NOT NULL,
	"kind" text NOT NULL,
	"address" text NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "delivery_groups" (
	"id" text PRIMARY KEY NOT NULL,
	"team_id" text NOT NULL,
	"name" text NOT NULL,
	"add_to_new_monitors" boolean DEFAULT false NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "monitor_delivery_groups" (
	"monitor_id" text NOT NULL,
	"group_id" text NOT NULL,
	CONSTRAINT "monitor_delivery_groups_monitor_id_group_id_pk" PRIMARY KEY("monitor_id","group_id")
);
--> statement-breakpoint
ALTER TABLE "delivery_group_destinations" ADD CONSTRAINT "delivery_group_destinations_group_id_delivery_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."delivery_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_groups" ADD CONSTRAINT "delivery_groups_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monitor_delivery_groups" ADD CONSTRAINT "monitor_delivery_groups_monitor_id_monitors_id_fk" FOREIGN KEY ("monitor_id") REFERENCES "public"."monitors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monitor_delivery_groups" ADD CONSTRAINT "monitor_delivery_groups_group_id_delivery_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."delivery_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_delivery_group_destinations" ON "delivery_group_destinations" USING btree ("group_id","kind","address");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_delivery_groups_team_name" ON "delivery_groups" USING btree ("team_id","name");--> statement-breakpoint
CREATE INDEX "idx_monitor_delivery_groups_group" ON "monitor_delivery_groups" USING btree ("group_id");--> statement-breakpoint
-- Data (ADR-022). Every team gets a "Default" group holding its owner's email,
-- used by all of its monitors and by every new one.
INSERT INTO "delivery_groups" ("id", "team_id", "name", "add_to_new_monitors", "created_at", "updated_at")
SELECT gen_random_uuid()::text, t."id", 'Default', true,
       to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
       to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
FROM "teams" t;
--> statement-breakpoint
INSERT INTO "delivery_group_destinations" ("id", "group_id", "kind", "address", "created_at")
SELECT gen_random_uuid()::text, g."id", 'email', lower(u."email"), g."created_at"
FROM "delivery_groups" g
JOIN "teams" t ON t."id" = g."team_id"
JOIN "users" u ON u."id" = t."owner_id"
WHERE g."name" = 'Default';
--> statement-breakpoint
INSERT INTO "monitor_delivery_groups" ("monitor_id", "group_id")
SELECT m."id", g."id"
FROM "monitors" m
JOIN "delivery_groups" g ON g."team_id" = m."team_id" AND g."name" = 'Default';
--> statement-breakpoint
-- Each monitor's own recipients become a group used by that monitor alone, so
-- nobody gains or loses an alert. Monitors in a team with the same recipients
-- share one group, named after the first of them.
CREATE TEMP TABLE "migrated_recipient_sets" ON COMMIT DROP AS
SELECT m."team_id", m."id" AS "monitor_id", m."name" AS "monitor_name", m."created_at",
       string_agg(DISTINCT lower(c."email"), ',' ORDER BY lower(c."email")) AS "emails"
FROM "alert_channels" c
JOIN "monitors" m ON m."id" = c."monitor_id"
GROUP BY m."team_id", m."id", m."name", m."created_at";
--> statement-breakpoint
CREATE TEMP TABLE "migrated_groups" ON COMMIT DROP AS
WITH per_set AS (
  SELECT "team_id", "emails", min("created_at") AS "first_at",
         (array_agg("monitor_name" ORDER BY "created_at", "monitor_id"))[1] AS "first_name"
  FROM "migrated_recipient_sets"
  GROUP BY "team_id", "emails"
), named AS (
  SELECT "team_id", "emails", "first_at", left("first_name", 50) || ' alerts' AS "base_name"
  FROM per_set
)
SELECT gen_random_uuid()::text AS "group_id", "team_id", "emails", "base_name",
       row_number() OVER (PARTITION BY "team_id", lower("base_name") ORDER BY "first_at", "emails") AS "dup"
FROM named;
--> statement-breakpoint
INSERT INTO "delivery_groups" ("id", "team_id", "name", "add_to_new_monitors", "created_at", "updated_at")
SELECT "group_id", "team_id",
       CASE WHEN "dup" = 1 THEN "base_name" ELSE "base_name" || ' ' || "dup" END,
       false,
       to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
       to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
FROM "migrated_groups";
--> statement-breakpoint
INSERT INTO "delivery_group_destinations" ("id", "group_id", "kind", "address", "created_at")
SELECT gen_random_uuid()::text, g."group_id", 'email', e.address,
       to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
FROM "migrated_groups" g, unnest(string_to_array(g."emails", ',')) AS e(address);
--> statement-breakpoint
INSERT INTO "monitor_delivery_groups" ("monitor_id", "group_id")
SELECT s."monitor_id", g."group_id"
FROM "migrated_recipient_sets" s
JOIN "migrated_groups" g ON g."team_id" = s."team_id" AND g."emails" = s."emails"
ON CONFLICT DO NOTHING;
