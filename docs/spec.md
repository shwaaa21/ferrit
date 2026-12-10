# Ferrit — Uptime Monitoring — Product Specification

> Status: Approved and in build. M0–M3 largely implemented; see the Status table in `docs/roadmap.md`.
> Version: 0.1.0 · 2026-09-09

## 1. Product summary

Ferrit (`ferrit` / `app`) is an uptime monitoring SaaS for website owners, developers, and online-business teams. Users register, create HTTP(S) monitors for their sites, and configure email alerts when a monitor fails.

The product's value propositions are:
- **Confidence**: know within minutes when a site is down.
- **Evidence**: retain check history to compute uptime % and support incident reporting.
- **Actionability**: get email notifications with enough context to triage quickly.

MVP positioning: a simpler, opinionated alternative to StatusCake / UptimeRobot, focused only on HTTP uptime + email alerts. Billing, status pages, domain/SSL expiry, and multi-channel alerting are *explicitly* deferred (see §3).

*Provisional assumption [PA-1]* — MVP targets English-speaking small teams (1–20 users) who need 1–50 monitors per account. If enterprise multi-tenant or SSO is required, scope expands.

## 2. Assumptions and unresolved decisions

| ID | Assumption / Decision | Status | Impact if wrong |
|---|---|---|---|
| PA-1 | Primary user is small team, 1–50 monitors/account. Team sharing with ACL is **in scope for MVP** (see PA-6). | **Confirmed 2026-09-09** — add Team/Organization aggregate. | — |
| PA-2 | Monitor = HTTP(S) GET to a single URL; success = 2xx within timeout. **Custom request headers ARE in scope for MVP** (map of header name → value, validated). No keyword/body checks in MVP. | **Confirmed 2026-09-09** — revise Monitor schema. | Add `expectedBody`/keyword later as field addition. |
| PA-3 | Check interval choices: 1, 5, 15, 30, 60 minutes. Default 5 min. Enforced per-monitor. | **Confirmed 2026-09-09** (no objection). | Increase granularity / cost; may need per-plan throttling. |
| PA-4 | Email is the *only* alert channel in MVP. Delivered via transactional provider (Resend/SES/Postmark). | **Confirmed 2026-09-09** | Adding channels (Slack, webhook, SMS) is a new `AlertChannel` subtype. |
| PA-5 | BetterAuth provides email+password + session cookies; OAuth deferred. | **Confirmed 2026-09-09** | Add OAuth providers via BetterAuth config, no domain change. |
| PA-6 | **Revised 2026-09-09 — team sharing required in MVP.** Monitors belong to a **Team** (or user-private team). Teams have members with roles `owner | admin | member | viewer`. Authorization = `TeamMember` check, not `monitor.userId`. Provide user-private default team on signup. | **Confirmed** — supersedes 1:1 ownership. | Requires `teams`, `team_members`, `monitors.teamId` — see architecture.md:4 & 7. |
| PA-7 | Data residency: single region (EU or US, configurable). No per-user region pinning. | **Confirmed 2026-09-09** (AWS region configurable via Alchemy stage, default `eu-west-1` — see PA-9). | Requires multi-region DB/replication layer. |
| PA-8 | Retention: raw checks kept 30 days (MVP), daily aggregates kept 1 year. | **Confirmed 2026-09-09** | Longer retention → larger storage, different table partitioning. |
| PA-9 | Cloud choice abstracted via Alchemy; **preferred provider is AWS** (Lambda/ECS + RDS Postgres + S3/CloudFront + EventBridge Scheduler + Secrets Manager) with Cloudflare as second reference. See `docs/architecture.md:14`. | **Confirmed 2026-09-09 — AWS preferred** | Provider swap is behind ports/adapters; see lock-in analysis. |
| PA-10 | No public status pages in MVP (but URLs remain stable for future). | **Confirmed 2026-09-09** | No schema impact. |

**Unresolved questions to confirm before M3:**
- UQ-1: Redirects — **Confirmed 2026-09-09: follow ≤1 redirect, else treat as failure.** (user: "follow <1 redirect")
- UQ-2: Alert threshold — **Confirmed 2026-09-09: alert after 2 consecutive failures**; recovery on success; 30-min cooldown. (user: "current")
- UQ-3: Rate limit — Default remains: 50 monitors/team, 10 auth attempts/min/IP. Confirm or adjust.
- UQ-4: Branding/design direction — see design tokens in `docs/architecture.md:13`. Awaiting input.
- UQ-5 (new): Custom headers — allowed header allowlist, size limits, secret handling (e.g. `Authorization`)? See §5.2 FR-MON-8. **Needs follow-up.**
- UQ-6 (new): Team sharing — roles/permissions matrix, invite flow (email invite vs direct add), max teams per user? **Needs follow-up before M2.**

## 3. MVP scope

### In scope

1. **Account management** (via BetterAuth)
   - Sign up (email + password, email verification optional — deferred until email infra ready, but schema supports it)
   - Log in / log out
   - Session refresh / persistence
   - Password reset via email (BetterAuth built-in)
   - Authenticated guard for all monitor/alert routes
2. **Uptime monitor management**
   - Create monitor: `name`, `url` (https required in MVP? provisional: allow http but warn), `intervalMinutes` (enum), `timeoutMs` (default 10000), `expectedStatus` (default 200–299), **`headers` (optional map `Record<string,string>`, max 10 entries, max 4KB total, validated — no hop-by-hop headers)**
   - List monitors in **current team context** with current status (up/down/paused/pending), uptime %, last checked at
   - View monitor detail: recent checks (last 50), uptime sparkline, latency p50/p95
   - Edit monitor (name, url, interval, timeout, paused, headers)
   - Delete monitor (soft delete with `deletedAt` for audit)
   - Pause/resume monitor
   - **Team management (new, per PA-6):** create team, invite member by email (role `member` default, `owner`/`admin` can manage), list/leave team, switch current team. Monitors are scoped to `teamId`; user's default personal team created on signup.
3. **Email alerts for failures**
   - Per-monitor email recipients (1–5 emails per monitor in MVP)
   - Validation of email format, deduplication
   - Alert on 2 consecutive failures; recovery notification on success after failure
   - Cooldown / dedup: don't re-email every check interval; re-notify at most every 30 min while down (configurable)
   - Alert history visible on monitor detail
4. **Background checking**
   - Cron/worker that ticks every minute, selects due monitors, performs HTTP check, writes `CheckResult`, evaluates alert rules
   - Timeout, retry (1 retry with jitter for transient network errors), and logging

### Explicitly out of scope (deferred)

- Billing / subscriptions / plans
- Status pages (public or private)
- Domain expiry, SSL expiry, keyword, port, DNS, cron-job monitors
- Webhook / Slack / SMS / PagerDuty channels
- Team/org invites, RBAC, SSO, audit log beyond check history
- Uptime SLA calculations beyond simple % (no SLO burn-rate)
- Multi-region check locations (single location in MVP)
- Mobile apps

### Scope guardrails

If a request would add a non-HTTP monitor type or a non-email channel, it must be filed as a roadmap item, not slipped into MVP.

## 4. User journeys

### J-1: Sign up and first monitor (happy path)

1. Visitor lands on `/` (marketing placeholder) → clicks "Get started".
2. Fills email + password on `/signup` → submits → sees "Check your email" or is auto-logged-in (depending on verification flag).
3. Redirected to `/dashboard` (empty state: "No monitors yet").
4. Clicks "Create monitor" → form: name "My Shop", URL `https://example.com`, interval 5 min.
5. Submits → monitor appears in list with status "Pending — first check scheduled".
6. Within 1–5 min checker runs, shows "Up" with green indicator.

**Error branches**: invalid email, weak password, duplicate account, invalid URL.

### J-2: Log in (returning user)

1. Visits `/login` → enters credentials → redirected to `/dashboard` with existing monitors.
2. If invalid credentials → inline error "Invalid email or password" (generic to avoid enumeration).

### J-3: Create email alert

1. On monitor detail `/monitors/:id`, user opens "Alerts" tab.
2. Adds `ops@example.com` and `oncall@example.com` → saves.
3. System validates emails, deduplicates, persists `AlertChannel` rows.
4. When monitor fails twice → both recipients receive email: subject `[Ferrit] example.com is down`, body includes monitor name, URL, failure reason, time, link to dashboard.

### J-4: Incident awareness

1. Site goes down → checker records 2 failures → alert email sent.
2. User opens dashboard → monitor shows red "Down" + timeline of red dots.
3. Site recovers → checker success → recovery email sent → timeline shows green.

### J-5: Manage monitors

- Edit monitor name/url/interval → re-validated, next check rescheduled.
- Pause to suppress alerts/checks.
- Delete → confirm dialog → monitor hidden from list but retained softly.

## 5. Functional requirements

### 5.1 Authentication (FR-AUTH)

| ID | Requirement |
|---|---|
| FR-AUTH-1 | The system SHALL allow registration with email + password via BetterAuth. |
| FR-AUTH-2 | The system SHALL authenticate via session cookie (httpOnly, secure, sameSite=lax). |
| FR-AUTH-3 | The system SHALL reject unauthenticated requests to `/api/monitors/*` with `401 Unauthorized` (typed `NotAuthenticated`). |
| FR-AUTH-4 | The system SHALL hash passwords using BetterAuth's default (scrypt/bcrypt) — no custom crypto. |
| FR-AUTH-5 | The system SHALL support logout invalidating the session. |
| FR-AUTH-6 | The system SHALL enforce rate limiting on auth endpoints (deferred to infra, but interface exists). |

### 5.2 Monitors (FR-MON)

| ID | Requirement |
|---|---|
| FR-MON-1 | Create monitor SHALL validate: `name` 1–80 chars, `url` valid absolute https? url (allow http with warning), `intervalMinutes ∈ {1,5,15,30,60}`, `timeoutMs` 3s–30s, `headers` optional map (≤10 entries, keys `^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$`, values ≤1KB, total ≤4KB; forbid `host`, `content-length`, `connection`, `transfer-encoding`). |
| FR-MON-2 | **Revised for team sharing (PA-6):** Monitors belong to a `teamId`. Users SHALL only see and mutate monitors where they are an active `team_members` member with sufficient role. `viewer` can read; `member` can create/check; `admin`/`owner` can edit/delete/manage alerts and members. |
| FR-MON-3 | List monitors SHALL return current derived status: `up | down | paused | pending` **scoped to current team**. |
| FR-MON-4 | Detail view SHALL return recent checks (paginated, default 50) and aggregate stats (uptime % over 7d/30d, p50/p95 latency); additionally returns `headers` redacted in logs. |
| FR-MON-5 | Update monitor SHALL allow name/url/interval/timeout/paused/**headers**; url or headers change resets pending status. Requires `member`+ on team. |
| FR-MON-6 | Delete monitor SHALL soft-delete (set `deletedAt`) and hide from list; checks retained for audit. Requires `admin`+ on team. |
| FR-MON-7 | Monitor limit: **50 per team** in MVP; creation beyond limit fails with `QuotaExceeded`. |
| FR-MON-8 | Headers SHALL be stored encrypted/redacted at rest if they contain `authorization`/`cookie`/`x-api-key` (detected case-insensitively); never returned in list, only on detail to authorized roles; never logged. |
| FR-MON-9 | User switch team context SHALL be via `X-Team-Id` header or session `currentTeamId`; all monitor/alert endpoints require valid team membership or return `NotAuthorized`/`NotFound` (enumeration-safe). |

### 5.2b Teams and ACL (FR-TEAM) — new

| ID | Requirement |
|---|---|
| FR-TEAM-1 | On signup, system SHALL create a personal team `"<email>'s team"` with the user as `owner`. |
| FR-TEAM-2 | Team creation SHALL allow `name` 1–60 chars; creator is `owner`. |
| FR-TEAM-3 | Invite/add member SHALL accept `email` + `role ∈ {admin,member,viewer}` (owner cannot be granted via invite; transfer ownership is explicit). Requires `admin`+ on team. Duplicate invite is idempotent. |
| FR-TEAM-4 | Membership check SHALL gate every monitor/alert API via `PolicyService.can(teamId, userId, action)`. |
| FR-TEAM-5 | Roles: `owner` = all + delete team + transfer ownership; `admin` = manage monitors/members/alerts; `member` = manage monitors/alerts; `viewer` = read-only. |
| FR-TEAM-6 | Listing teams SHALL return only teams where user is active member. |
| FR-TEAM-7 | Removing/leaving team: `admin`+ can remove `member`/`viewer`; `owner` can remove anyone; last owner cannot leave without transferring ownership. |

### 5.3 Checks (FR-CHK)

| ID | Requirement |
|---|---|
| FR-CHK-1 | Scheduler SHALL tick each minute and select monitors where `nextCheckAt <= now && !paused && !deleted`. **Scoped across all teams** (no per-team throttling in MVP). |
| FR-CHK-2 | Checker SHALL `GET url` with `timeoutMs`, **with custom `headers` forwarded** (after allowlist filtering), follow ≤1 redirect, treat 2xx as success, else failure. Reason includes `statusCode`, `latencyMs`, `error` (timeout/dns/network). **Header `Authorization`/`Cookie` never logged.** |
| FR-CHK-3 | Each check SHALL produce a persisted `CheckResult` (success bool, statusCode?, latencyMs, error?, checkedAt). |
| FR-CHK-4 | Checker SHALL retry once on network error with 500ms jitter; timeout is not retried. |
| FR-CHK-5 | After each check, `monitor.nextCheckAt` and `monitor.lastCheckAt` / `monitor.lastStatus` SHALL be updated atomically. |
| FR-CHK-6 | History retention: raw checks 30 days (TTL or cron purge). Daily rollup kept 1 year. |

### 5.4 Alerts (FR-ALERT)

| ID | Requirement |
|---|---|
| FR-ALERT-1 | Per-monitor alert config SHALL manage 1–5 email recipients; email validation via `Schema`. |
| FR-ALERT-2 | Alert evaluation: after 2 consecutive failures → send "down" email; after success following down → send "recovery" email. |
| FR-ALERT-3 | Dedup: while monitor remains down, at most one "down" email per 30 min. |
| FR-ALERT-4 | Alert delivery SHALL be via `EmailService` port; failures retried with exponential backoff (max 3 attempts). |
| FR-ALERT-5 | Users SHALL see alert history (sentAt, recipient, kind, status) on monitor detail. |
| FR-ALERT-6 | Paused monitors SHALL not send alerts. |

## 6. Non-functional requirements

| Category | Requirement | Target |
|---|---|---|
| Performance | Check latency (p95) | <2s for successful check; timeout 10s default |
| Performance | Dashboard TTFB | <300ms p95 via CDN; API list <200ms p95 for 50 monitors |
| Availability | API uptime | 99.9% monthly (MVP); background checker 99.5% (best-effort, logged) |
| Scalability | Monitors | 10k total monitors on single scheduler shard; design for horizontal shard later |
| Scalability | Checks | ≤10k checks/min on one worker (estimate: 50ms avg → 1200/min/core) — provision accordingly |
| Security | Secrets | No secrets in code or logs; via `Config` + provider secrets manager |
| Security | Transport | TLS 1.2+ for all traffic; cookies secure/httpOnly |
| Privacy | Data | Emails hashed in logs; check bodies not stored, only status + latency |
| Observability | Logs/traces | Structured JSON logs; trace per check; alert delivery tracked |
| Accessibility | WCAG | AA for critical flows |
| I18n | Language | English only in MVP |
| Cost | Infra | <$50/mo for MVP at 1k monitors with current intervals |

## 7. Proposed repository structure

```
app/
├── docs/                     # spec, architecture, decisions, roadmap (this proposal)
├── src/
│   ├── domain/               # pure domain: schemas, errors, rules — no deps on Effect services / DB
│   │   ├── Monitor.ts        # Schema.Class, invariants, status derivation
│   │   ├── CheckResult.ts
│   │   ├── AlertChannel.ts
│   │   ├── User.ts           # thin wrapper around BetterAuth user shape
│   │   ├── errors.ts         # shared tagged errors re-export
│   │   └── policy.ts         # authorization helpers (pure functions)
│   ├── application/          # use-cases + service interfaces (ports)
│   │   ├── MonitorService.ts        # Context.Tag + operations
│   │   ├── CheckerService.ts
│   │   ├── AlertService.ts
│   │   ├── EmailService.ts          # port
│   │   ├── HttpClientService.ts     # port for checks
│   │   └── ConfigService.ts         # wraps Config
│   ├── adapters/             # implementations of ports
│   │   ├── http/             # Effect HttpApi / handlers, mapping to services
│   │   ├── persistence/      # SQL repositories (Drizzle / effect/sql if chosen)
│   │   ├── auth/             # BetterAuth adapter + session guard
│   │   ├── email/            # Resend / SES / console implementations
│   │   └── checker/          # fetch-based HttpClient + retry policy
│   ├── infrastructure/       # Alchemy stacks, not imported by domain/app
│   │   └── alchemy/          # alchemy.run.ts, stacks/{dev,prod}.ts
│   ├── ui/                   # React + Vite app (presentational)
│   │   ├── routes/           # /login, /signup, /dashboard, /monitors/:id
│   │   ├── components/       # shadcn-based, customized
│   │   ├── hooks/            # thin hooks that call application API via fetch
│   │   └── tokens/           # design tokens
│   └── cron/                 # scheduler worker entry (Cloudflare Worker cron / Node cron)
├── test/
│   ├── test-layers/          # reusable test Layers/fixtures (InMemory repos, Fake Email, Fake Clock)
│   ├── integration/          # DB + adapter tests (require Docker)
│   └── e2e/                  # Playwright critical journeys
├── alchemy.run.ts            # entry (if at root)
└── vite.config.ts, tsconfig.*
```

Decision, reason, alternatives documented in `docs/architecture.md:7` and `docs/decisions.md`.

## 8. Domain model (summary — see architecture.md:8 for details)

Entities: `User`, `Team`, `TeamMember`, `Monitor`, `CheckResult`, `AlertChannel`, `AlertNotification` (sent email record), `DailyRollup`.

Aggregates: `Team` is aggregate for membership; `Monitor` is aggregate root for checks/alerts **scoped to a Team** (`monitor.teamId`). Invariants enforced via `Schema`. `Monitor.headers` added per PA-2.

Relationships:
- User N—N Team via TeamMember
- Team 1—N Monitor
- Monitor 1—N CheckResult
- Monitor 1—N AlertChannel (email recipients)
- Monitor 1—N AlertNotification (history)

Derived values: `Monitor.status` (from last checks), `uptime%` (from rollups), `nextCheckAt` (from `lastCheckAt + interval`).

## 9. Service and dependency boundaries (summary)

Ports: `MonitorRepository`, `CheckRepository`, `AlertChannelRepository`, `TeamRepository`, `TeamMemberRepository`, `EmailService`, `HttpChecker`, `Clock`, `IdGenerator`.

Services: `TeamService` (create/switch/invite + Policy), `MonitorService` (CRUD + Policy-guarded), `CheckerService` (selectDue → check with headers → persist → evaluate), `AlertService` (evaluate + send via EmailService), `PolicyService` (pure ACL checks).

Layers: each service exposes `Layer` with tagged interface; composition in `src/adapters/*` and `src/infrastructure`.

See `docs/architecture.md:9`.

## 10. Error model (summary)

All domain/application errors are `Schema.TaggedError` subclasses with `_tag`:

- `NotAuthenticated`, `NotAuthorized`, `ValidationError`, `NotFound`, `QuotaExceeded`, `Conflict`, `RateLimited`
- `MonitorError`, `CheckError` (Timeout, DnsError, NetworkError)
- `EmailError` (ProviderError, RateLimited)
- `RepositoryError` (wraps SqlError)

Transport mapping: `NotAuthenticated→401`, `NotAuthorized→403`, `ValidationError→400`, `NotFound→404`, `QuotaExceeded→429`, `Conflict→409`, `RepositoryError→500` (logged, redacted).

See `docs/architecture.md:10`.

## 11. Persistence model (summary)

Relational store (Postgres preferred; D1/SQLite for local/Cloudflare). Tables: `users` (owned by BetterAuth), `sessions`, `monitors`, `check_results` (partition by time or TTL), `alert_channels`, `alert_notifications`, `daily_rollups`.

Migrations via `drizzle-kit` or `effect/sql` migrator, versioned in `migrations/`.

See `docs/architecture.md:11`.

## 12. API / application-command design (summary)

Effect `HttpApi` with groups `Auth`, `Monitors`, `Checks`, `Alerts`. Commands are HTTP endpoints but use-case signature is `Effect<Success, TypedError, Services>`.

Example: `POST /api/monitors` → `MonitorService.create({name, url, intervalMinutes, timeoutMs})`.

See `docs/architecture.md:12`.

## 13. UI screen and component plan (summary)

Screens: Marketing landing, Signup, Login, Dashboard (monitor grid/table), MonitorForm (create/edit), MonitorDetail (status, latency chart, alert config, history).

Component strategy: shadcn/ui as primitives, customized via design tokens (Ferrit palette). See `docs/architecture.md:13`.

## 14. Alchemy infrastructure plan (summary)

Resources (AWS preferred per PA-9): S3+CloudFront (static), Lambda or ECS Fargate (API), EventBridge Scheduler (cron 1-min), RDS Postgres, Secrets Manager, SES/Resend secret, CloudWatch observability. Cloudflare as alt.

No prod infra created until spec approval. See `docs/architecture.md:14`.

## 15. Local-development plan (summary)

`pnpm dev` → Vite + local API (Hono/Effect Http server) + Docker Postgres + console email + in-memory cron ticker. `alchemy dev` for infra emulation. See `docs/architecture.md:15`.

## 16. Testing strategy (summary)

TDD red-green-refactor; unit tests beside code, integration under `test/integration`, e2e under `test/e2e`, shared layers in `test/test-layers`.

See `docs/architecture.md:16` and milestones in `docs/roadmap.md`.

## 17. Security considerations (summary)

BetterAuth session cookies, CSRF, password hashing, rate limiting, email enumeration avoidance, secret management via `Config.redacted`.

See `docs/architecture.md:17`.

## 18. Observability plan (summary)

Structured logs, OpenTelemetry traces per check, metrics (checks_total, check_latency, alerts_sent). Dashboard + alerts on worker failures.

See `docs/architecture.md:18`.

## 19. Deployment plan (summary)

Environments: `dev` (local), `preview` (per-PR), `staging`, `production`. Alchemy stages map to branches. DB migrations run as job step. See `docs/architecture.md:19`.

## 20. Incremental implementation milestones

Full milestone breakdown in `docs/roadmap.md`. Summary:

- M0 — Project setup & design tokens (scaffold, Effect 4 baseline, Tailwind/shadcn, TanStack Query, CI)
- M1 — Auth + personal team bootstrap (BetterAuth + session guard + default team)
- M2 — Monitor CRUD with custom headers (team-scoped, headers validation, follow ≤1 redirect)
- M2b — Team & ACL (create/switch/invite, PolicyService, role matrix) — **new, required before M3**
- M3 — Background checker (scheduler + HttpChecker with headers + CheckResult persistence)
- M4 — Email alerts (channels per team-scoped monitor, evaluation, delivery, history)
- M5 — Dashboard polish, aggregates, empty/loading/error states, a11y, team switcher UI
- M6 — Hardening & preview deployment on AWS (Alchemy AWS stack, integration+e2e passing)

Each milestone lists behavior, acceptance criteria, tests-first, Layers/fixtures, errors, DoD. See `docs/roadmap.md` for the full contract. No milestone is “done” until TDD criteria from the prompt are met.
