import { index, pgTable, primaryKey, text, boolean, integer, timestamp, uniqueIndex } from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"

/**
 * Drizzle schema (Postgres 18, RDS).
 * BetterAuth owns user/session/account/verification (its default camelCase
 * shape, so no model/field mapping config is needed). Domain tables keep
 * snake_case and reference user(id).
 */

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("emailVerified").notNull().default(false),
  image: text("image"),
  createdAt: timestamp("createdAt").notNull(),
  updatedAt: timestamp("updatedAt").notNull(),
})

export const sessions = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expiresAt").notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("createdAt").notNull(),
  updatedAt: timestamp("updatedAt").notNull(),
  ipAddress: text("ipAddress"),
  userAgent: text("userAgent"),
  userId: text("userId")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
})

export const accounts = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("accountId").notNull(),
  providerId: text("providerId").notNull(),
  userId: text("userId")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  accessToken: text("accessToken"),
  refreshToken: text("refreshToken"),
  idToken: text("idToken"),
  accessTokenExpiresAt: timestamp("accessTokenExpiresAt"),
  refreshTokenExpiresAt: timestamp("refreshTokenExpiresAt"),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("createdAt").notNull(),
  updatedAt: timestamp("updatedAt").notNull(),
})

export const verifications = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  createdAt: timestamp("createdAt"),
  updatedAt: timestamp("updatedAt"),
})

export const teams = pgTable("teams", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  ownerId: text("owner_id")
    .notNull()
    .references(() => users.id),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
})

export const teamMembers = pgTable(
  "team_members",
  {
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.teamId, t.userId] }),
    index("idx_team_members_user_id").on(t.userId),
  ],
)

export const monitors = pgTable(
  "monitors",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => users.id),
    /** `http` or `auto_test`. */
    kind: text("kind").notNull().default("http"),
    name: text("name").notNull(),
    url: text("url").notNull(),
    intervalMinutes: integer("interval_minutes").notNull(),
    timeoutMs: integer("timeout_ms").notNull(),
    expectedStatus: text("expected_status"),
    headersJson: text("headers_json"),
    /** Auto tests: the script source. */
    script: text("script"),
    /** Auto tests: browser, device and blocked requests, as JSON. */
    autoTestSettingsJson: text("auto_test_settings_json"),
    paused: boolean("paused").notNull().default(false),
    lastCheckAt: text("last_check_at"),
    lastStatus: text("last_status"),
    nextCheckAt: text("next_check_at").notNull(),
    deletedAt: text("deleted_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    index("idx_monitors_team_id").on(t.teamId).where(sql`${t.deletedAt} IS NULL`),
    index("idx_monitors_next_check_at").on(t.nextCheckAt).where(
      sql`${t.paused} = false AND ${t.deletedAt} IS NULL`,
    ),
  ],
)

export const checkResults = pgTable(
  "check_results",
  {
    id: text("id").primaryKey(),
    monitorId: text("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    checkedAt: text("checked_at").notNull(),
    success: boolean("success").notNull(),
    statusCode: integer("status_code"),
    latencyMs: integer("latency_ms").notNull(),
    errorTag: text("error_tag"),
    errorMessage: text("error_message"),
  },
  (t) => [index("idx_check_results_monitor_id").on(t.monitorId, t.checkedAt)],
)

// Delivery groups: a team's named lists of where alerts go (ADR-022). A
// monitor alerts every group it uses. Destinations are typed; only "email" today.
export const deliveryGroups = pgTable(
  "delivery_groups",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    addToNewMonitors: boolean("add_to_new_monitors").notNull().default(false),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [uniqueIndex("uq_delivery_groups_team_name").on(t.teamId, t.name)],
)

export const deliveryGroupDestinations = pgTable(
  "delivery_group_destinations",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => deliveryGroups.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    address: text("address").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("uq_delivery_group_destinations").on(t.groupId, t.kind, t.address)],
)

export const monitorDeliveryGroups = pgTable(
  "monitor_delivery_groups",
  {
    monitorId: text("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    groupId: text("group_id")
      .notNull()
      .references(() => deliveryGroups.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.monitorId, t.groupId] }), index("idx_monitor_delivery_groups_group").on(t.groupId)],
)

export const alertNotifications = pgTable(
  "alert_notifications",
  {
    id: text("id").primaryKey(),
    monitorId: text("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    recipientEmail: text("recipient_email").notNull(),
    kind: text("kind").notNull(),
    status: text("status").notNull(),
    sentAt: text("sent_at").notNull(),
    providerMessageId: text("provider_message_id"),
    /** Why delivery failed, when `status` is failed. */
    error: text("error"),
  },
  (t) => [index("idx_alert_notifications_monitor_id").on(t.monitorId, t.sentAt)],
)

/** An auto test check's step-by-step result (screenshots without their images), keyed by its check. */
export const autoTestRuns = pgTable(
  "auto_test_runs",
  {
    checkId: text("check_id")
      .primaryKey()
      .references(() => checkResults.id, { onDelete: "cascade" }),
    monitorId: text("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    resultJson: text("result_json").notNull(),
  },
  (t) => [index("idx_auto_test_runs_monitor_id").on(t.monitorId)],
)

/** Screenshot images for an auto test check, by position: in the artefact store (J5), or inline for older runs. */
export const autoTestScreenshots = pgTable(
  "auto_test_screenshots",
  {
    checkId: text("check_id")
      .notNull()
      .references(() => checkResults.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    name: text("name").notNull(),
    line: integer("line").notNull(),
    /** Base64 PNG, for runs saved before artefact storage (and without a store). */
    pngBase64: text("png_base64"),
    /** Where the image is in the artefact store. */
    artifactKey: text("artifact_key"),
  },
  (t) => [primaryKey({ columns: [t.checkId, t.position] })],
)

/** Team secrets for {{secret.NAME}}: AES-256-GCM ciphertext bound to the team and name. */
export const teamSecrets = pgTable(
  "team_secrets",
  {
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    ciphertext: text("ciphertext").notNull(),
    updatedAt: text("updated_at").notNull(),
    updatedByUserId: text("updated_by_user_id")
      .notNull()
      .references(() => users.id),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.name] })],
)

/** A team's AI provider settings (docs/auto-tests.md §6.5). The key is encrypted like team secrets. */
export const teamAiSettings = pgTable("team_ai_settings", {
  teamId: text("team_id")
    .primaryKey()
    .references(() => teams.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  baseUrl: text("base_url"),
  keyCiphertext: text("key_ciphertext").notNull(),
  keyLast4: text("key_last4").notNull(),
  updatedAt: text("updated_at").notNull(),
  updatedByUserId: text("updated_by_user_id")
    .notNull()
    .references(() => users.id),
})

/** Every version of an auto test's script, newest last, so any change (by a person or an AI fix) can be undone. */
export const autoTestScriptVersions = pgTable(
  "auto_test_script_versions",
  {
    monitorId: text("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    script: text("script").notNull(),
    createdAt: text("created_at").notNull(),
    /** `user` or `ai`. */
    authorKind: text("author_kind").notNull(),
    /** The user who made (or approved) it. Null for a fix applied automatically. */
    authorUserId: text("author_user_id").references(() => users.id, { onDelete: "set null" }),
    note: text("note"),
  },
  (t) => [primaryKey({ columns: [t.monitorId, t.version] })],
)

/** The AI's verdict on an auto test that started failing (docs/auto-tests.md §6.4a), once per incident. */
export const autoTestTriages = pgTable(
  "auto_test_triages",
  {
    id: text("id").primaryKey(),
    monitorId: text("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    checkId: text("check_id").notNull(),
    createdAt: text("created_at").notNull(),
    resultJson: text("result_json").notNull(),
  },
  (t) => [index("idx_auto_test_triages_monitor").on(t.monitorId, t.createdAt)],
)

/** Work for the browser workers (J5): claimed with FOR UPDATE SKIP LOCKED, held by a renewable lease. */
export const browserJobs = pgTable(
  "browser_jobs",
  {
    id: text("id").primaryKey(),
    kind: text("kind").notNull(),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    monitorId: text("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    priority: integer("priority").notNull(),
    /** queued | running | done | failed */
    status: text("status").notNull(),
    attempts: integer("attempts").notNull().default(0),
    createdAt: text("created_at").notNull(),
    startedAt: text("started_at"),
    finishedAt: text("finished_at"),
    workerId: text("worker_id"),
    leaseUntil: text("lease_until"),
    checkId: text("check_id"),
    error: text("error"),
  },
  (t) => [
    // A monitor never has two jobs waiting or running.
    uniqueIndex("uq_browser_jobs_active_monitor").on(t.monitorId).where(sql`${t.status} IN ('queued', 'running')`),
    index("idx_browser_jobs_queued").on(t.priority, t.createdAt).where(sql`${t.status} = 'queued'`),
    index("idx_browser_jobs_running").on(t.teamId).where(sql`${t.status} = 'running'`),
  ],
)
