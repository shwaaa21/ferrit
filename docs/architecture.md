# Ferrit — Architecture

> Status: Proposed — awaiting approval.
> Effect version: `4.1.7` · TypeScript 7.0.2 · `@effect/ui` (Effect UI, pinned by commit — ADR-017) · Vite 8.4.2

## 1. Goals

- Keep domain pure and cloud-agnostic; push I/O to adapters.
- Use Effect idiomatically: small services, `Context.Tag`/`Layer`, `Effect.gen`, `Schema.TaggedError`, `Config`, explicit resource lifecycles.
- Ship MVP quickly without painting into a corner for billing, status pages, additional channels.
- Stay provider-agnostic via Alchemy + ports/adapters; measure lock-in explicitly (see §14).

## 2. Repository structure

See `docs/spec.md:7`. Rationale in `docs/decisions.md:ADR-001`.

Boundary rules (enforced by `AGENTS.md` and oxlint import restrictions in future):
- `domain/` — no imports from `effect` beyond `Schema`/`Data`; no `adapters/`, `infrastructure/`, `ui/`.
- `application/` — depends on `domain/` and `effect`; defines service `Tag`s and use-case `Effect`s; no direct DB/HTTP imports.
- `adapters/` — implements `application/` ports; may import `effect`, `better-auth`, DB client, `fetch`.
- `infrastructure/` — Alchemy stacks only; not imported by `application/` or `domain/`.
- `ui/` — Effect UI components (`@effect/ui`, Elm architecture; `Html.component`, `Query.Service`, `Command`, `Component.provide`); call `application/` only via HTTP API (fetch `Query`/`Command`s), never direct service import.

```
Effect idiom note: Prefer `Effect.fn("Service.method")` for traced use-cases and
`Effect.fnUntraced` for hot pure helpers. Layers use `Layer.effect` + `Context.Service`
per `repos/effect/LLMS.md` and `ai-docs/src/01_effect/03_services`.
```

## 3. Technology choices

| Choice | Version | Reason |
|---|---|---|
| TypeScript strict | 7.0.2 (tsgo) | `verbatimModuleSyntax`, `erasableSyntaxOnly` already enabled; strict *is* required. |
| Effect | 4.1.7 (exact) | Config, Layer, typed errors, Scope, Schedule, Telemetry all needed. Exact pin, bumped deliberately. |
| BetterAuth | latest (to be pinned on install) | Session + email/password with minimal own crypto; integrates with Postgres. Alternative: Auth.js — see ADR-003. |
| Alchemy | latest (to be pinned) | IaC that abstracts Cloudflare/AWS; `alchemy.run.ts` entry. |
| StyleX | 0.19 | Compiled atomic CSS; tokens via `defineVars`, variants via `stylex.create` + `stylex.props`. |
| `@effect/ui` + Vite | pkg.pr.new snapshot pinned to one commit SHA for ui, ui-kit and ui-devtools (ADR-017) / 8.4.2 | Effect UI, replaces React + TanStack Query (ADR-005 superseded). |
| DB | Postgres via Drizzle (local Docker, RDS in prod); the early SQLite adapters were removed 2026-12-10 | BetterAuth supports Postgres; effect/sql-pg exists. Alternatives in ADR-004. |
| ORM/Migration | Drizzle OR effect/sql — decision deferred to M0.2 | Both play with Effect; Drizzle has BetterAuth adapter maturity. |
| Email | Resend (primary) / AWS SES (alt) behind `EmailService` port |  |

## 4. Domain model

### 4.1 Aggregates and entities

**User** (owned by BetterAuth; mirrored thinly)
```ts
// domain/User.ts
export class User extends Schema.Class<User>("User")({
  id: Schema.String, // BetterAuth id (cuid/uuid)
  email: Schema.String.pipe(Schema.pattern(emailRegex)),
  name: Schema.optional(Schema.String),
  createdAt: Schema.DateTimeUtc,
}) {}
```

**Team** — aggregate for sharing
```ts
export class Team extends Schema.Class<Team>("Team")({
  id: Schema.String,
  name: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(60)),
  ownerId: Schema.String, // User id of owner
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
}) {}

export class TeamMember extends Schema.Class<TeamMember>("TeamMember")({
  teamId: Schema.String,
  userId: Schema.String,
  role: Schema.Literal("owner","admin","member","viewer"),
  createdAt: Schema.DateTimeUtc,
}) {}
// Invariants: exactly one owner per team; owner cannot be removed without transfer.

**Monitor** — aggregate root (team-scoped)
```ts
export class Monitor extends Schema.Class<Monitor>("Monitor")({
  id: Schema.String,          // branded MonitorId
  teamId: Schema.String,      // FK → Team.id (was userId pre-2026-09-09)
  createdByUserId: Schema.String,
  name: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(80)),
  url: Schema.String.pipe(Schema.pattern(/^https?:\/\//)),
  intervalMinutes: Schema.Literal(1, 5, 15, 30, 60),
  timeoutMs: Schema.Int.pipe(Schema.between(3000, 30000)),
  expectedStatus: Schema.optional(Schema.String), // e.g. "2xx", default "2xx"
  headers: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.String })), // ≤10 entries, ≤4KB total, allowlist filtered
  paused: Schema.Boolean,
  lastCheckAt: Schema.optional(Schema.DateTimeUtc),
  lastStatus: Schema.optional(Schema.Literal("up","down")),
  nextCheckAt: Schema.DateTimeUtc,
  deletedAt: Schema.optional(Schema.DateTimeUtc),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
}) {}
```
Invariants (enforced via `Schema` + `Effect` constructors):
- `url` must be absolute, http(s), no credentials, max 2048 chars; follows ≤1 redirect (UQ-1 confirmed).
- `name` trimmed, non-empty.
- `headers`: keys `^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$`, values ≤1KB, total ≤4KB; forbid hop-by-hop (`host`, `content-length`, `connection`, `transfer-encoding`); `authorization`/`cookie`/`x-api-key` stored encrypted/redacted, never logged.
- `nextCheckAt` derived as `lastCheckAt + interval` or `createdAt` if never checked.
- `teamId` must reference existing Team; authorization via `PolicyService`.

**CheckResult**
```ts
export class CheckResult extends Schema.Class<CheckResult>("CheckResult")({
  id: Schema.String,
  monitorId: Schema.String,
  checkedAt: Schema.DateTimeUtc,
  success: Schema.Boolean,
  statusCode: Schema.optional(Schema.Int),
  latencyMs: Schema.Int,
  errorTag: Schema.optional(Schema.Literal("Timeout","DnsError","NetworkError","StatusMismatch")),
  errorMessage: Schema.optional(Schema.String),
}) {}
```

**AlertChannel** (email recipient)
```ts
export class AlertChannel extends Schema.Class<AlertChannel>("AlertChannel")({
  id: Schema.String,
  monitorId: Schema.String,
  email: Schema.String.pipe(Schema.pattern(emailRegex)),
  createdAt: Schema.DateTimeUtc,
}) {}
```
Constraint: 1–5 per monitor, deduped case-insensitively.

**AlertNotification** (send history)
```ts
export class AlertNotification extends Schema.Class<AlertNotification>("AlertNotification")({
  id: Schema.String,
  monitorId: Schema.String,
  recipientEmail: Schema.String,
  kind: Schema.Literal("down","recovery"),
  status: Schema.Literal("sent","failed","throttled"),
  sentAt: Schema.DateTimeUtc,
  providerMessageId: Schema.optional(Schema.String),
}) {}
```

**DailyRollup** (aggregation)
```ts
export class DailyRollup extends Schema.Class<DailyRollup>("DailyRollup")({
  monitorId: Schema.String,
  date: Schema.String, // YYYY-MM-DD
  totalChecks: Schema.Int,
  successChecks: Schema.Int,
  p50LatencyMs: Schema.optional(Schema.Int),
  p95LatencyMs: Schema.optional(Schema.Int),
}) {}
```

### 4.2 Derived behavior (pure functions in `domain/`)

- `Monitor.deriveStatus(lastTwoChecks): "up"|"down"|"pending"|"paused"`
- `Monitor.shouldNotify(history): { shouldSend: boolean, kind }` — implements 2-failure + 30-min cooldown.
- `uptimePercent(rollups, days): number`

No Effect dependencies inside these.

## 5. Service and dependency boundaries

### 5.1 Ports (interfaces in `application/`)

Each port is a `Context.Tag`:

```ts
// application/MonitorRepository.ts
export class MonitorRepository extends Context.Service<MonitorRepository, {
  create(m: Monitor): Effect.Effect<Monitor, RepositoryError>
  findById(id: string): Effect.Effect<Option.Option<Monitor>, RepositoryError>
  listByTeamId(teamId: string): Effect.Effect<ReadonlyArray<Monitor>, RepositoryError>
  listByUserId(userId: string): Effect.Effect<ReadonlyArray<Monitor>, RepositoryError> // convenience for personal scope; deprecated after team migration
  update(m: Monitor): Effect.Effect<Monitor, RepositoryError>
  softDelete(id: string): Effect.Effect<void, RepositoryError | NotFound>
}>()("ferrit/MonitorRepository") {}

export class TeamRepository extends Context.Service<TeamRepository, {
  create(t: Team): Effect.Effect<Team, RepositoryError>
  findById(id: string): Effect.Effect<Option.Option<Team>, RepositoryError>
  listByUserId(userId: string): Effect.Effect<ReadonlyArray<Team>, RepositoryError>
}>()("ferrit/TeamRepository") {}

export class TeamMemberRepository extends Context.Service<TeamMemberRepository, {
  listByTeamId(teamId: string): Effect.Effect<ReadonlyArray<TeamMember>, RepositoryError>
  findRole(teamId: string, userId: string): Effect.Effect<Option.Option<TeamMember>, RepositoryError>
  upsert(m: TeamMember): Effect.Effect<TeamMember, RepositoryError | ValidationError>
  remove(teamId: string, userId: string): Effect.Effect<void, RepositoryError | NotFound>
}>()("ferrit/TeamMemberRepository") {}

export class PolicyService extends Context.Service<PolicyService, {
  can(teamId: string, userId: string, action: "read"|"write"|"admin"|"owner"): Effect.Effect<boolean, RepositoryError>
  require(teamId: string, userId: string, action: "read"|"write"|"admin"|"owner"): Effect.Effect<void, NotAuthorized | RepositoryError>
}>()("ferrit/PolicyService") {}

export class CheckRepository extends Context.Service<CheckRepository, {
  insert(r: CheckResult): Effect.Effect<void, RepositoryError>
  listRecent(monitorId: string, limit: number): Effect.Effect<ReadonlyArray<CheckResult>, RepositoryError>
  purgeBefore(cutoff: DateTime.Utc): Effect.Effect<number, RepositoryError>
}>()("ferrit/CheckRepository") {}

export class AlertChannelRepository extends Context.Service<AlertChannelRepository, {
  listByMonitorId(monitorId: string): Effect.Effect<ReadonlyArray<AlertChannel>, RepositoryError>
  replaceAll(monitorId: string, emails: ReadonlyArray<string>): Effect.Effect<ReadonlyArray<AlertChannel>, RepositoryError | ValidationError>
}>()("ferrit/AlertChannelRepository") {}

export class EmailService extends Context.Service<EmailService, {
  send(p: { to: string; subject: string; html: string; text: string }): Effect.Effect<{ messageId: string }, EmailError>
}>()("ferrit/EmailService") {}

export class HttpChecker extends Context.Service<HttpChecker, {
  check(url: string, timeoutMs: number, headers?: Readonly<Record<string,string>>): Effect.Effect<{ statusCode: number; latencyMs: number }, CheckError>
}>()("ferrit/HttpChecker") {}

export class Clock extends Context.Service<Clock, { now: Effect.Effect<DateTime.Utc> }>()("ferrit/Clock") {}
// Note: Effect already provides `Clock` — wrap or reuse Effect's Clock for determinism.
```

### 5.2 Application services (orchestration)

```ts
export class TeamService extends Context.Service<TeamService, {
  createPersonalTeam(userId: string, email: string): Effect.Effect<Team, RepositoryError>
  createTeam(name: string, userId: string): Effect.Effect<Team, ValidationError | RepositoryError>
  listForUser(userId: string): Effect.Effect<ReadonlyArray<Team>, RepositoryError>
  invite(teamId: string, email: string, role: "admin"|"member"|"viewer", actorUserId: string): Effect.Effect<TeamMember, NotAuthorized | ValidationError | NotFound | RepositoryError>
  removeMember(teamId: string, targetUserId: string, actorUserId: string): Effect.Effect<void, NotAuthorized | NotFound | RepositoryError>
}>("ferrit/TeamService") { static readonly layer = Layer.effect(/* ... */) }

export class MonitorService extends Context.Service<MonitorService, {
  create(input: CreateMonitorInput & { teamId: string; headers?: Readonly<Record<string,string>> }, actorUserId: string): Effect.Effect<Monitor, ValidationError | QuotaExceeded | NotAuthorized | RepositoryError>
  list(teamId: string, actorUserId: string): Effect.Effect<ReadonlyArray<Monitor>, NotAuthorized | RepositoryError>
  getById(id: string, actorUserId: string): Effect.Effect<Monitor, NotFound | NotAuthorized | RepositoryError>
  update(id: string, patch: UpdateMonitorPatch & { headers?: Readonly<Record<string,string>> }, actorUserId: string): Effect.Effect<Monitor, ValidationError | NotFound | NotAuthorized | RepositoryError>
  remove(id: string, actorUserId: string): Effect.Effect<void, NotFound | NotAuthorized | RepositoryError>
}>("ferrit/MonitorService") {
  static readonly layer = Layer.effect(/* ... depends on PolicyService, MonitorRepository */)
}

export class CheckerService extends Context.Service<CheckerService, {
  tick(): Effect.Effect<{ checked: number; alerted: number }, RepositoryError | CheckError>
  checkOne(monitor: Monitor): Effect.Effect<CheckResult, CheckError | RepositoryError> // forwards monitor.headers
}>("ferrit/CheckerService") { /* schedule + retry policy */ }

export class AlertService extends Context.Service<AlertService, {
  evaluate(monitor: Monitor, history: ReadonlyArray<CheckResult>): Effect.Effect<Option.Option<"down"|"recovery">, RepositoryError>
  notify(monitor: Monitor, kind: "down"|"recovery"): Effect.Effect<ReadonlyArray<AlertNotification>, EmailError | RepositoryError>
}>("ferrit/AlertService") {}
```

### 5.3 Layer composition

```
Production app Layer:
  ConfigLayer
  |> SqlClient.layerConfig({ url: Config.redacted("DATABASE_URL") })
  |> TeamRepository.layer          // depends on SqlClient
  |> TeamMemberRepository.layer
  |> PolicyService.layer
  |> MonitorRepository.layer       // depends on SqlClient
  |> CheckRepository.layer
  |> AlertChannelRepository.layer
  |> HttpChecker.layerLive         // fetch + headers + Schedule.retry + Timeout
  |> EmailService.layerSES         // AWS SES preferred per PA-9 (Resend alt)
  |> TeamService.layer
  |> MonitorService.layer
  |> CheckerService.layer
  |> AlertService.layer

Test Layer:
  TeamRepository.layerInMemory
  TeamMemberRepository.layerInMemory
  MonitorRepository.layerInMemory
  CheckRepository.layerInMemory
  AlertChannelRepository.layerInMemory
  EmailService.layerFake
  HttpChecker.layerFake
  Clock.layerFake
  IdGenerator.layerDeterministic
```

Flat layers; no deep nesting. Forbidden to leak `PgClient`/`SqlError` beyond adapters — they map to `RepositoryError`.

## 6. Error model

All errors are `Schema.TaggedError` for exhaustive matching:

```ts
// domain/errors.ts
export class NotAuthenticated extends Schema.TaggedError<NotAuthenticated>()("NotAuthenticated", { message: Schema.String }) {}
export class NotAuthorized extends Schema.TaggedError<NotAuthorized>()("NotAuthorized", { resource: Schema.String, resourceId: Schema.String }) {}
export class ValidationError extends Schema.TaggedError<ValidationError>()("ValidationError", { field: Schema.optional(Schema.String), message: Schema.String, issues: Schema.optional(Schema.Array(Schema.Unknown)) }) {}
export class NotFound extends Schema.TaggedError<NotFound>()("NotFound", { resource: Schema.String, id: Schema.String }) {}
export class QuotaExceeded extends Schema.TaggedError<QuotaExceeded>()("QuotaExceeded", { limit: Schema.Int, current: Schema.Int }) {}
export class Conflict extends Schema.TaggedError<Conflict>()("Conflict", { message: Schema.String }) {}
export class RepositoryError extends Schema.TaggedError<RepositoryError>()("RepositoryError", { cause: Schema.Defect, operation: Schema.String }) {}
export class CheckError extends Schema.TaggedError<CheckError>()("CheckError", { tag: Schema.Literal("Timeout","DnsError","NetworkError","StatusMismatch"), message: Schema.String }) {}
export class EmailError extends Schema.TaggedError<EmailError>()("EmailError", { provider: Schema.String, message: Schema.String, retryable: Schema.Boolean }) {}
```

Http mapping in `adapters/http/errorMap.ts`:
- `NotAuthenticated → 401`, `NotAuthorized → 403`, `ValidationError → 400` (with `issues`), `NotFound → 404`, `QuotaExceeded → 429`, `Conflict → 409`, `EmailError(retryable=false) → 502`, `RepositoryError/unknown → 500` (log full cause, return generic).

No `any`, no stringly-typed catches.

## 7. Persistence model

### 7.1 Tables (Postgres; SQLite-compatible types for local)

```sql
-- BetterAuth manages: users, sessions, accounts, verifications
-- Ferrit owns:
create table teams (
  id text primary key,
  name text not null,
  owner_id text not null references users(id),
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create table team_members (
  team_id text not null references teams(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  role text not null check (role in ('owner','admin','member','viewer')),
  created_at timestamptz not null,
  primary key (team_id, user_id)
);
create index on team_members(user_id);

create table monitors (
  id text primary key,
  team_id text not null references teams(id) on delete cascade,
  created_by_user_id text not null references users(id),
  name text not null,
  url text not null,
  interval_minutes int not null check (interval_minutes in (1,5,15,30,60)),
  timeout_ms int not null,
  expected_status text not null default '2xx',
  headers_json text, -- JSON map of headers, encrypted for sensitive keys; ≤4KB validated before write
  paused boolean not null default false,
  last_check_at timestamptz,
  last_status text check (last_status in ('up','down')),
  next_check_at timestamptz not null,
  deleted_at timestamptz,
  created_at timestamptz not null,
  updated_at timestamptz not null
);
create index on monitors(team_id) where deleted_at is null;
create index on monitors(next_check_at) where paused = false and deleted_at is null;
-- Backfill: existing monitors get a personal team; user_id → team_id migration.

create table check_results (
  id text primary key,
  monitor_id text not null references monitors(id) on delete cascade,
  checked_at timestamptz not null,
  success boolean not null,
  status_code int,
  latency_ms int not null,
  error_tag text,
  error_message text
);
create index on check_results(monitor_id, checked_at desc);
-- retention: cron purges checked_at < now - 30 days

create table alert_channels (
  id text primary key,
  monitor_id text not null references monitors(id) on delete cascade,
  email text not null,
  created_at timestamptz not null,
  unique(monitor_id, lower(email))
);

create table alert_notifications (
  id text primary key,
  monitor_id text not null references monitors(id) on delete cascade,
  recipient_email text not null,
  kind text not null check (kind in ('down','recovery')),
  status text not null check (status in ('sent','failed','throttled')),
  sent_at timestamptz not null,
  provider_message_id text
);
create index on alert_notifications(monitor_id, sent_at desc);

create table daily_rollups (
  monitor_id text not null references monitors(id) on delete cascade,
  date text not null, -- YYYY-MM-DD
  total_checks int not null,
  success_checks int not null,
  p50_latency_ms int,
  p95_latency_ms int,
  primary key (monitor_id, date)
);
```

### 7.2 Migration strategy

- Versioned `migrations/*.sql` + `migrations/meta.json`.
- Tool: Drizzle Kit *or* `effect/sql` migrator (decision at M0.2 — both support `Config` + `Scope`).
- Alchemy runs migrations as a `run` step before deploying new worker version; never auto-migrate on request path.
- Rollback: down-migrations stored; forward-only preferred in MVP.

### 7.3 Data access

- Repositories use `SqlClient` (effect/sql) or Drizzle `db` injected via Layer; no direct `pg` import in `application/`.
- All queries parametrized; no string interpolation (the `SqlClient` tagged template is safe but still reviewed).

## 8. API / application-command design

Use Effect `HttpApi` + `HttpApiBuilder` (or Hono + Effect adapters if HttpApi is still unstable in rc.112 — verify against installed `effect` at M0.2).

```ts
// adapters/http/Api.ts
export const FerritApi = HttpApi.make("ferrit")
  .addGroup("teams", (g) => g
    .addEndpoint(HttpApiEndpoint.post("create", "/api/teams").setPayload(Schema.Struct({ name: Schema.String })).addSuccess(Team))
    .addEndpoint(HttpApiEndpoint.get("list", "/api/teams").addSuccess(Schema.Array(Team)))
    .addEndpoint(HttpApiEndpoint.post("invite", "/api/teams/:id/members").setPayload(Schema.Struct({ email: Schema.String, role: Schema.Literal("admin","member","viewer") })).addSuccess(TeamMember))
  )
  .addGroup("monitors", (g) => g
    .addEndpoint(HttpApiEndpoint.post("create", "/api/monitors")
      .setPayload(Schema.Struct({ teamId: Schema.String, name: Schema.String, url: Schema.String, intervalMinutes: IntervalSchema, timeoutMs: Schema.optional(Schema.Int), headers: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.String })) }))
      .addSuccess(Monitor).addError(ValidationError).addError(NotAuthenticated).addError(NotAuthorized).addError(QuotaExceeded))
    .addEndpoint(HttpApiEndpoint.get("list", "/api/teams/:teamId/monitors").addSuccess(Schema.Array(Monitor)))
    .addEndpoint(HttpApiEndpoint.get("getById", "/api/monitors/:id").addSuccess(Monitor).addError(NotFound))
    // ...
  )
  .addGroup("alerts", (g) => g
    .addEndpoint(HttpApiEndpoint.put("replaceChannels", "/api/monitors/:id/alerts")
      .setPayload(Schema.Struct({ emails: Schema.Array(Schema.String) }))
      .addSuccess(Schema.Array(AlertChannel)))
  )
```

- Route handlers: parse + validate via `Schema`, call `MonitorService`/`AlertService`, map typed errors to HTTP (see §6). No business logic in handler.
- Auth: middleware reads BetterAuth session cookie, injects `CurrentUser` service via `Layer`; unauthenticated → `NotAuthenticated`.

## 9. UI screen and component plan

### 9.1 Routes (React Router — to be added in M0)

| Route | Screen | Auth |
|---|---|---|
| `/` | Marketing placeholder (hero + CTA) | public |
| `/signup` | Signup form (email, password, confirm) | public (redirect if authed) |
| `/login` | Login form | public |
| `/dashboard` | Monitor list + global uptime summary (**team-scoped**, switcher in header) | authed |
| `/teams/new` | Create team | authed |
| `/teams/:id/members` | Team members & invites (owner/admin only) | authed |
| `/monitors/new` | Create monitor form (includes headers editor, team selector) | authed |
| `/monitors/:id` | Detail: status header, latency chart (sparkline), checks table, alerts tab, headers (redacted) | authed |
| `/monitors/:id/edit` | Edit form (same as new, prefilled) | authed |
| `/settings` | Account / password reset link | authed |

### 9.2 Design system

Tokens (in `src/ui/tokens.stylex.ts` — StyleX `defineVars`, simplified 2026-09-14):

- **Color**: `--bg`, `--accent` (brand flame orange, `hsl(19 100% 50%)`), semantic `--status-up/down/paused/pending`. Unused gradient stops and duplicate generic status colors were dropped in the StyleX migration.
- **Typography**: `Instrument Sans` or `Inter` for UI (figure at M0.1), `JetBrains Mono` for URLs/latency. Scale: 12/14/16/20/24/32 with 1.25 ratio. Weight 400/500/600.
- **Spacing**: 4pt base (4,8,12,16,24,32,48). Layout max-width 1200, card radius 12, border zinc-200.
- **Shadows**: subtle `shadow-sm` for cards, `shadow-md` for dialogs.
- **Motion**: 150ms ease for interactions; no heavy animation.

Component customization strategy:
- StyleX `Button`, `Badge`, `Card` primitives in `src/ui/components/ui/` with `variant`/`size` props; style overrides via the `style` prop (`StyleXStyles`), never `className` strings.
- Dark mode: tokens flip via `prefers-color-scheme` in `defineVars` (no manual toggle wired yet; add a `createTheme` theme if one is needed).

### 9.3 States

Every data view must handle:
- **Loading**: skeleton (table rows, chart shimmer); `aria-busy`.
- **Empty**: illustration + CTA ("No monitors yet — create one").
- **Success**: normal render.
- **Error**: inline `Alert` with retry button; typed error message from API (validation issues shown per field).

### 9.4 Accessibility

- WCAG 2.1 AA: focus rings, keyboard nav, `aria-live` for status changes, color not sole indicator (icon + text for up/down).
- Forms: `label` association, `aria-describedby` for errors.

### 9.5 Data fetching

- `src/ui/api/client.ts` typed `fetch` wrapper + `@effect/ui` `Query.Service`s (`Teams`, `Monitors`, `TeamChecks`, `Session`) and `Command.Service`s (`CreateMonitor`, `SignIn`, `SignUp`, `SignOut`, `RetryMonitors`, `RetryTeams`) with query invalidation. See `docs/decisions.md:ADR-005`.
- No business logic in components; mutations invalidate via QueryClient.

## 10. Alchemy infrastructure plan

> No production resources created until spec approval. This section is a *proposal*.

### 10.1 Required resources — AWS preferred (PA-9)

| Resource | Alchemy construct (proposed) | Purpose | Owner |
|---|---|---|---|
| Static site | `alchemy/aws.S3` + `alchemy/aws.CloudFront` (alt: `alchemy/cloudflare.StaticSite`) | Vite build hosting | infra/static |
| API compute | `alchemy/aws.Lambda` (Node 22) or `alchemy/aws.ECS` Fargate (alt: `alchemy/cloudflare.Worker`) | Effect HttpApi server | infra/api |
| Cron | `alchemy/aws.EventBridgeScheduler` (`rate(1 minute)` → Lambda) (alt: `alchemy/cloudflare.Worker` crons) | Scheduler tick | infra/cron |
| Browser workers | `alchemy/aws.ECS` Fargate service from `docker/worker.Dockerfile`, `AUTO_TEST_WORKER=external` on the API; scale on queue depth (`browser_jobs` queued) | Run queued auto tests (J5) | infra/workers |
| Artefacts | `alchemy/aws.S3` bucket, private, with a lifecycle rule expiring `runs/` after 30 days; workers write, API reads (task roles) | Screenshots and failure videos (J5) | infra/artifacts |
| Database | `alchemy/aws.RDS` Postgres 16 (alt: Neon + Hyperdrive; fallback D1) | Relational store | infra/db |
| Secrets | `alchemy/aws.SecretsManager` (alt: `alchemy/cloudflare.Secret`) | `DATABASE_URL`, `BETTER_AUTH_SECRET`, `SES_SMTP_KEY`/`RESEND_API_KEY`, `HEADERS_ENCRYPTION_KEY` | infra/secrets |
| Email | AWS SES (preferred on AWS) — secret + adapter; Resend alt behind same port |  |  |
| Observability | `alchemy/aws.CloudWatch` Logs + Metrics (alt: `alchemy/cloudflare.Tail`) | Logs/metrics | infra/obs |
| DNS/TLS | Route53 + ACM (alt: Cloudflare Zone) |  |  |

### 10.2 Resource ownership and dependencies

```
secrets ─┐
         ├─► db ──► api (needs DATABASE_URL, BETTER_AUTH_SECRET)
         ├─► email adapter (needs RESEND_API_KEY)
         └─► cron (needs DATABASE_URL, RESEND_API_KEY)

static ──► CDN / zone (independent)
api ◄──► cron (share DB, no direct call; cron invokes check logic via shared CheckerService)
migrations job depends on db, runs before api rollout
```

### 10.3 Local-development equivalents

| Prod (AWS) | Local |
|---|---|
| RDS Postgres | Docker `postgres:16-alpine` on `5432`, or `pglite`/`sqlite` if needed |
| EventBridge cron | `node src/cron/ticker.ts` loop or `vitest` clock tick |
| SES / Resend | `EmailService.layerConsole` (logs) or `layerInMemory` |
| S3+CloudFront | `vite dev` |
| ECS browser workers | the API's embedded worker (`AUTO_TEST_WORKER=embedded`), or `pnpm worker` / `docker compose --profile worker up worker` |
| S3 artefact bucket | `.artifacts/` on disk (`ARTIFACT_STORE=disk`) |
| Secrets Manager | `.env` + `ConfigProvider.fromEnv` (never committed) |
| Cloudflare alternatives | direct `DATABASE_URL`; Hyperdrive not used on AWS |

### 10.4 Environment variables and secrets

| Name | Required | Secret? | Used by |
|---|---|---|---|
| `DATABASE_URL` | yes | yes (redacted) | api, cron, migrations |
| `BETTER_AUTH_SECRET` | yes | yes | api |
| `BETTER_AUTH_URL` | yes | no | api, ui |
| `RESEND_API_KEY` / `SES_SMTP_KEY` | yes (prod) | yes | email adapter (SES preferred on AWS) |
| `HEADERS_ENCRYPTION_KEY` | yes (prod if headers with secrets) | yes | CheckerService / MonitorRepository (encrypt headers_json) |
| `CHECK_INTERVAL_MS` | no (default 60000) | no | cron |
| `ALERT_COOLDOWN_MS` | no (default 1800000) | no | AlertService |
| `LOG_LEVEL` | no | no | all |
| `VITE_API_URL` | yes | no | ui (build-time) |

All secrets via `Config.redacted` + `Effect.Config`; never `process.env` directly in `application/`.

### 10.5 Deployment environments

| Env | Branch | Alchemy stage | DB |
|---|---|---|---|
| dev | local | `dev` (local) | local Docker |
| preview | PR `*` | `preview-${pr}` | ephemeral Neon branch or shared `preview` |
| staging | `main` | `staging` | staging DB |
| production | `main` (tag) | `production` | prod DB (protected) |

Alchemy `stage` selects secrets and resource names (`ferrit-${stage}-api`).

### 10.6 Data persistence strategy

- Relational, ACID transactions for monitor + channel updates.
- `check_results` hot table + daily `rollups` for long retention; purge job daily.
- Soft delete preserves history; hard purge only via manual retention job.

### 10.7 Migration strategy

See §7.2. Alchemy `alchemy.run.ts` exports a `migrate` command: `pnpm alchemy run -- migrate --stage preview`.

### 10.8 Observability strategy

See §12. Provider-specific tailing is behind `Logger` abstraction.

### 10.9 Expected cloud-provider lock-in

| Area | Agnostic? | Lock-in | Mitigation |
|---|---|---|---|
| Domain + app logic | ✅ yes | none | no cloud imports |
| `EmailService` | ✅ | none | port/adapter |
| `HttpChecker` (fetch) | ✅ | none | standard fetch, not provider |
| Persistence (`SqlClient`) | ⚠️ partial | `effect/sql-pg` vs D1 dialect | Repository port hides dialect; SQL is plain Postgres subset |
| Cron trigger | ❌ | Cloudflare `triggers.crons` vs AWS EventBridge | `CheckerService.tick()` is agnostic; only trigger wiring differs (small `infrastructure/` file) |
| Static hosting | ❌ | Pages vs S3+CF | Vite build is agnostic; only Alchemy resource differs |
| Secrets | ❌ | Wrangler secrets vs Secrets Manager | `ConfigProvider` abstracts; Alchemy maps |
| Observability | ❌ | Tail vs CloudWatch | `Logger` abstraction; provider config only in infra |

Overall lock-in: **low**. App code runs on any Node/Worker that provides `fetch`, `DATABASE_URL`, and a 1-min ticker.

## 11. Local-development plan

```bash
pnpm install
cp .env.example .env        # local defaults matching docker-compose.yml
pnpm db:up                  # postgres:16-alpine on :5433, dev db + ferrit_test
pnpm db:migrate             # Drizzle migrations (./drizzle) on both databases
pnpm dev:api                # api on :3000; runs the checker ticker (TICKER_ENABLED)
pnpm dev                    # ui on :5173, proxies /api to :3000
pnpm test                   # unit tests (no Docker needed)
pnpm test:integration       # Postgres + HTTP/BetterAuth tests on TEST_DATABASE_URL
```

To watch or manage the container interactively, run `lazydocker` from the repo
root (README → Using LazyDocker).

Local Postgres has no TLS, so local URLs carry `sslmode=disable`; any other
URL connects with TLS (RDS), see `poolConfig` in `adapters/persistence/drizzle/Db.ts`.

`ConfigProvider` layers: `Layer.unwrapEffect(Effect.gen { isDev: process.env.NODE_ENV })`.

No cloud credentials required for `pnpm dev` or unit tests.

## 12. Testing strategy

See `docs/spec.md:16` and detail here. Enforcement: TDD §13 + “Definition of done” per milestone in `docs/roadmap.md`.

- **Unit** (`src/**/*.test.ts`): domain rules, service use-cases with test Layers; deterministic clocks/ids; assert typed errors via `Effect.catchTag` / `Exit`.
- **Integration** (`test/integration/`): real `SqlClient` against Docker Postgres; BetterAuth against test DB; email via fake provider; checker via local http server.
- **E2E** (`test/e2e/`): Playwright — critical user flows J-1..J-4 against `preview` build.
- **Test Layers / fixtures** (`test/test-layers/`): `InMemoryMonitorRepository`, `FakeEmailService`, `FakeHttpChecker`, `FixedClock`, `DeterministicId`.
- **Coverage**: branch coverage for domain; service happy + validation + authZ paths required (see roadmap per milestone).

## 13. Security considerations

- **Auth**: BetterAuth httpOnly secure cookies, `sameSite=lax`, CSRF via double-submit or BetterAuth built-in. Passwords never logged.
- **Authorization**: every monitor/alert/team mutation checks `PolicyService.can(teamId, userId, action)` (role matrix `owner>admin>member>viewer`); tested via `NotAuthorized` cases. Team-scoped quota 50/team.
- **Validation**: all external input through `Schema.decodeUnknown`; URL allowlist blocks `localhost`/`169.254.169.254`/`metadata.google.internal` in prod to prevent SSRF (alert at M3). Headers validated (allowlist, size ≤4KB, no hop-by-hop); sensitive headers (`authorization`/`cookie`/`x-api-key`) encrypted at rest via `HEADERS_ENCRYPTION_KEY`, never logged, redacted in traces.
- **Rate limiting**: Auth 10/min/IP (WAF or middleware); monitor creation 50/team cap; team creation 10/user.
- **Secrets**: `Config.redacted`, Alchemy Secrets Manager on AWS; `.env` gitignored; no secrets in logs (Effect `redacted`).
- **XSS/CSRF**: Effect UI escapes text by default; no raw HTML injection of user content.
- **Email enumeration**: login error generic; signup returns same shape whether user exists.

## 14. Observability plan

- **Logging**: `Effect.logInfo`/`logError` with JSON logger; fields: `requestId`, `userId`, `monitorId`, `latencyMs`. No PII beyond email hash.
- **Tracing**: `Effect.withSpan("CheckerService.tick")` + per-check spans; propagate via `Logger`/`Tracer` Layer (OTel provider configurable).
- **Metrics**: counters `ferrit_checks_total{result}`, `ferrit_alerts_sent_total{kind}`, histograms `ferrit_check_latency_ms`, gauges `ferrit_monitors_total`. Implemented via `Effect Metric` or provider metric layer.
- **Dashboards**: Alchemy-provisioned dashboard (CloudWatch/Cloudflare) for error rate, check latency p95, email failure rate.
- **Alerting**: on cron failure (no tick 5 min) or error-rate spike → email to operator (future PagerDuty).

## 15. Deployment plan

1. Merge to `main` → CI: `tsc -b`, `oxlint`, `vitest`, `vite build`.
2. `pnpm alchemy deploy --stage staging` → provisions/updates resources (idempotent), runs `db:migrate`.
3. Smoke test: `/api/health` + one synthetic monitor check.
4. Promote to `production` via tag `v*` → `alchemy deploy --stage production` (requires approval).
5. Rollback: redeploy previous tag; DB down-migrations are manual and risky — prefer forward fixes.

Zero-downtime: Workers are versioned; DB migrations are additive in MVP.

## 16. Incremental implementation milestones

See `docs/roadmap.md` for the full milestone contracts with tests-first, Layers, errors, and DoD.

---

## Appendix: Open decisions to resolve at M0.2

- Drizzle vs `effect/sql` for persistence (spike: test BetterAuth adapter compatibility).
- `effect/HttpApi` vs Hono adapter (check rc.112 stability of `HttpApi`).
- ~~tanstack-query for UI fetching~~ — **decided: yes** (`docs/decisions.md:ADR-005`, confirmed 2026-09-09).
- Email provider choice — **AWS SES preferred** per PA-9; Resend as alt behind same `EmailService` port.
- Region selection — **AWS default `eu-west-1`** (PA-7/PA-9), configurable per Alchemy stage.
- Custom headers encryption: AES-GCM with `HEADERS_ENCRYPTION_KEY` vs Postgres `pgcrypto` — decide at M2 spike.
- Team invite flow: email invite with token vs direct add if user exists — decide before M2b (needs follow-up UQ-6).
