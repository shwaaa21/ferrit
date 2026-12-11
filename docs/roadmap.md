# Ferrit — Roadmap & Milestones

> Each milestone is a vertical slice: behavior → tests-first → minimal impl → refactor.
> No milestone is “done” until all **TDD completion criteria** from `docs/spec.md:20` are met.
> Stack: Effect `4.1.7` · Effect UI (`@effect/ui`, pinned by commit — ADR-017) · StyleX · BetterAuth · Drizzle/Postgres. Run `pnpm build` (`tsc -b && vite build`), `pnpm lint`, `pnpm test`.
> Milestone text below predates the move to Effect UI: read "TanStack Query" as `Query.Service`/`Command.Service`, "Tailwind/shadcn" as StyleX tokens, and "RTL" as Effect UI `Story`/`Scene`/`HtmlServer` tests.

---

## Status (updated 2026-12-11)

| Milestone | State | Built | Gaps |
| --- | --- | --- | --- |
| M0 Setup | ✅ | Vite + StyleX tokens, Effect services/Layers, vitest, import-boundary lint rules, pinned deps (ADR-017) | — |
| M1 Auth + personal team | ✅ | BetterAuth sign-up/in/out, session guard on `/api/teams*` + `/api/monitors*`, personal team named after the user | Rate-limit interface |
| M2 Monitor CRUD + headers | 🟡 | API: list/create/get/patch/delete, quota 50, header validation, ≤1 redirect; UI: create form | Headers stored **plaintext** (UQ-5); no edit / pause / delete UI |
| M2b Teams & ACL | 🟡 | `PolicyService` roles, `GET /api/teams`, team switcher | Create team, invite, remove, transfer endpoints + UI (blocked on UQ-6); Teams page is a placeholder |
| M3 Checker | ✅ | `CheckerService.tick`, `HttpChecker` (timeout, retry, SSRF guard), Drizzle check results, dev ticker, `POST /api/monitors/:id/check` | 30-day purge job; prod scheduler (EventBridge) |
| M4 Email alerts | 🟡 | `AlertPolicy` (2 failures, 30-min cooldown), `AlertService` wired into the server (each check is evaluated), Drizzle alert repositories, `GET/PUT /api/monitors/:id/alerts` + history, recipients editor on the monitor's Settings tab; auto test alerts carry the AI triage verdict | Emails go to the log (`EmailService.layerConsole`): no SES layer; `AlertHistoryRow` still unused |
| M5 Dashboard polish | 🟡 | Admin-style shell with sliding sidebar, page headers, URL routing (`src/ui/routes.ts`) with search/status/page in the URL, uptime %, p50/p95, sparkline | Monitor detail page is a stub; no skeleton/empty CTA pass, no a11y audit |
| M6 AWS preview | ⬜ | `Db.ts` RDS TLS handling | Alchemy stacks, CI, header encryption, rate limiting, CloudWatch logs, e2e |

### Next steps, in order

1. ~~**Pin dependencies (ADR-017)**~~ — done 2026-12-10 (`@effect/ui*@6679263`, exact versions; `pnpm build` and `--frozen-lockfile` green).
2. ~~**Repo tidy-up**~~ — done 2026-12-10: SQLite stack and orphan `domain/User.ts` removed, package renamed `ferrit`, React lint rules replaced by import-boundary rules, fakes moved to `test/test-layers/`.
3. ~~**Routing**~~ — done 2026-12-10: Effect UI `Route`/`BrowserRouter` (no nuqs: it is React-only). Routes `/`, `/monitors`, `/monitors/:id`, `/teams`, `/settings`, catch-all; list search/status/page live in the URL via `Router.patchSearch`; sidebar items are links; per-page titles. Current team is still Model state.
4. **Monitor detail page (M5)**: uptime 7d/30d, latency, checks table, masked headers, plus edit / pause / delete (closes the M2 UI gap).
5. ~~**Wire alerts end to end (M4)**~~ — mostly done 2026-12-11 with J9: repositories, routes, evaluation after each check, recipients editor. Left: an email provider (SES, with M6) and alert history on the monitor page.
6. **Teams (M2b)**: decide UQ-6, then create team / invite / remove / transfer, and replace the Teams placeholder with `TeamMembers`.
7. **Hardening (M6 part 1)**: headers encryption at rest (decide UQ-5), auth + create rate limits, 30-day check purge.
8. **AWS preview (M6 part 2)**: Alchemy stack, CI (`tsc`, `oxlint`, `vitest`, `vite build`, deploy preview), SES layer, Playwright e2e of J-1..J-4.

### AutoTests (current focus)

Browser auto tests with plain-English scripts, authored by describing or recording them, on the team's own AI key — design in `docs/auto-tests.md`, pricing in `docs/pricing.md`, decisions ADR-018 to ADR-020.

| Slice | State | Scope |
| --- | --- | --- |
| J1 Script language | ✅ | AST, parser with line-numbered issues and suggestions, describe-back (`src/domain/autotest/`); auto test settings schema lands with J3 |
| J2 Runner | ✅ | `BrowserRunner` port + Playwright adapter: target resolution, plain-English failures, page-load waits, timeouts, secrets masking, screenshots, console/network evidence, devices, Chromium/Firefox/WebKit, `maxConcurrentRuns`; fixture-site browser tests; `pnpm autotest:run`. Not yet: automatic marketing pop-up closing, network throttling |
| J3 Auto tests | ✅ | `kind: "auto_test"` monitors in DB and API, background runs claimed per tick, per-step results and screenshots, encrypted write-only team secrets, private-network blocking, `/api/auto-tests/options`; HTTP and auto tests share status, uptime and the alert hook. Also: one bad monitor no longer stops a tick |
| J4 UI | ✅ | `/auto tests/new` with a live-checked script editor and settings; monitor page for HTTP and auto tests (Run now, Pause/Resume, Edit, Delete with confirm, latest/selected run step by step with screenshots and evidence, check history); Settings → Secrets; Auto test badge in the list |
| J5 Production runner | ✅ | Postgres job queue (`browser_jobs`, claimed with `FOR UPDATE SKIP LOCKED`, renewable leases, one active job per monitor, Run now ahead of schedule, per-team limit); `BrowserWorker` (embedded in the API by default, or `pnpm worker` processes with `AUTO_TEST_WORKER=external`; graceful drain on SIGTERM); `docker/worker.Dockerfile` + compose profile; artefact store (disk / S3) for screenshots and videos of failed runs; hourly retention (30-day checks and artefacts, 7-day jobs). Alerting was done with J9. Not yet: AI jobs and recordings still run in the API process; S3 bucket and ECS service themselves (M6) |
| J6 Describe it | ✅ | Settings → AI (provider, model, key tested then stored encrypted, shown as ••••1234, model ratings); Anthropic adapter on the official SDK (caching, effort, refusal fallbacks, reasoning blocks passed back); the agent (`look` / `run_line` / `submit_script` / `give_up`) driving a live browser session, replayed from a fresh browser before it's offered; background jobs with live progress and Stop; "Describe it" tab; `pnpm ai:eval`. Not yet: other providers, a model rating from a real eval run |
| J7 Record it | ✅ | Live browser streamed as frames into the "Record it" tab; clicks, typing, checkboxes, dropdowns and keys become lines by accessible name (verified to find the same element, then run through the engine); passwords become `{{secret.NAME}}` with a one-click save; optional AI tidy-up job. Not yet: Pick on page, scrolling/hover in the stream |
| J8 Fix it | ✅ | "Suggest a fix" on a failed run: the AI re-runs the lines before the failure, then proposes a minimal edit (expectations can't be dropped or weakened) that passed a replay, shown as a diff with Apply, or says the site is broken |
| J9 Triage | ✅ | On the first down alert of an auto test, the AI triages once per incident (2-minute wait, then the plain alert and the verdict as an update); drift → fix and diff in the email, site broken → marked as such; Apply from the monitor page; opt-in auto-apply after a second clean replay; every script version kept, with Undo |

Feature ideas after MVP (unchanged, see **Future**): status pages and webhook/Slack alerts are the cheapest wins because `AlertChannel` is already a discriminated union.

---

## M0 — Project setup & foundations

**Behavior:**
- Repo builds with `tsc -b`, `vite build` passes; `pnpm lint` (oxlint) clean.
- Tailwind v4 + shadcn/ui primitives installed; design tokens file exists; dark-mode toggle works.
- `effect` baseline: example `Context.Service` + `Layer` compiles; `vitest` configured for Effect tests.
- `Config` wiring stub, `Logger` layer stub.

**Acceptance:**
- `pnpm dev` serves empty Vite app with Ferrit tokens; no runtime errors.
- `pnpm test` runs at least one sample Effect test with `Layer` injection.
- `AGENTS.md` updated; import-boundary lint rule added.

**Tests first:**
- `src/example.test.ts`: `succeeds with test Layer without contacting network` (sample service).
- Config test: `loads Config redacted without leaking secret in logs`.

**Test Layers/fixtures:** none yet beyond sample.

**Production Layers/adapters:** `ConfigLayer`, `Logger.layer`.

**Typed errors:** none (setup only).

**Definition of done:** `tsc -b` + `oxlint` + `vitest` green; tokens documented; no domain logic yet.

---

## M1 — Authentication + personal team bootstrap (BetterAuth)

**Behavior:**
- User can sign up (`POST /api/auth/sign-up`), log in (`POST /api/auth/sign-in`), log out, and refresh session via BetterAuth.
- On signup, `TeamService.createPersonalTeam` creates `"<email>'s team"` with role `owner`; returned as `currentTeamId` in session. Single-team users land directly on that team's dashboard without extra picker.
- Protected routes (`/dashboard`, `/api/teams/*`, `/api/monitors/*`) redirect to `/login` or return `401 NotAuthenticated` if unauthenticated. Team routes also check `PolicyService`.
- UI: `/signup`, `/login` forms with validation messages, loading/empty/error states, accessible labels. Header shows current team name (prepares for M2b switcher).

**Acceptance:**
- New users can create account and see dashboard; personal team exists in `teams` + `team_members` (owner).
- Invalid credentials return generic `401` without revealing if email exists.
- Session cookie is httpOnly/secure/sameSite; logout invalidates it.
- Rate limit interface exists (even if local no-op).

**Tests first:**
- `src/application/AuthService.test.ts`:
  - `creates user on valid email+password`
  - `returns ValidationError when password too weak`
  - `returns Conflict when email already registered`
  - `returns NotAuthenticated on wrong password`
  - `creates personal team on signup` — new
- `src/application/TeamService.test.ts`:
  - `creates personal team with owner role`
  - `lists teams for user`
- `src/adapters/http/auth.test.ts`:
  - `guards /api/monitors with 401 when no session`
  - `guards /api/teams with 401 when no session`
  - `sets cookie on successful sign-in`

**Test Layers/fixtures:**
- `test/test-layers/AuthTestLayer.ts`: in-memory BetterAuth adapter or mocked `BetterAuthService`; `TeamRepository.layerInMemory` + `TeamMemberRepository.layerInMemory`; deterministic `Clock`/`IdGenerator`; ephemeral DB via `SqlClient` memory or Docker test DB.

**Production Layers/adapters:**
- `adapters/auth/BetterAuthService.layer` (wraps `better-auth` with `Config` for `BETTER_AUTH_SECRET`/`URL`).
- `TeamRepository.layer`, `TeamMemberRepository.layer`, `PolicyService.layer`, `TeamService.layer`
- DB migration for BetterAuth tables (`users`, `sessions`) + `teams`/`team_members`.

**Typed errors:** `ValidationError`, `NotAuthenticated`, `Conflict`, `RepositoryError`.

**DoD:** All auth+team-bootstrap tests green; integration passes for auth+team adapter against test DB; no passwords in logs; session guard covers `/api/teams/*` + `/api/monitors/*`.

---

## M2 — Monitor CRUD with custom headers (team-scoped)

**Behavior:**
- Authenticated users can CRUD monitors **within their current team** (name, url, intervalMinutes, timeoutMs, expectedStatus, paused, **headers**). `POST /api/teams/:teamId/monitors`.
- Headers: optional map ≤10 entries, ≤4KB total, key regex `^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$`, forbid hop-by-hop (`host`, `content-length`, `connection`, `transfer-encoding`); sensitive keys encrypted at rest, redacted in list.
- Checker follows **≤1 redirect** (UQ-1 confirmed), else failure.
- List shows status chip (up/down/paused/pending) and last check; detail shows recent checks placeholder (until M3) + headers (masked).
- Authorization via `PolicyService`: `viewer→read`, `member→write`, `admin→delete`. User B (not in team) → `NotAuthorized`/`NotFound` (enumeration-safe). Quota **50 per team**.

**Acceptance:**
- Create with valid input incl. headers `{ "Authorization": "Bearer x" }` → 201 + appears in team list; invalid url/headers → 400 `ValidationError` with field issues.
- List returns only current team's monitors; 51st on same team → `QuotaExceeded`; other team's monitors invisible.
- Viewer cannot create → `NotAuthorized`; member can create/edit; admin can delete.
- Delete soft-deletes (`deletedAt`); paused excluded from future checks.

**Tests first (unit — beside code):**
- `src/domain/Monitor.test.ts`:
  - `rejects url without scheme`
  - `rejects name longer than 80 chars`
  - `derives nextCheckAt as now + interval when never checked`
  - `returns ValidationError for intervalMinutes not in enum`
  - `accepts valid headers map`
  - `rejects headers with forbidden key 'host'`
  - `rejects headers exceeding 10 entries or 4KB`
  - `redacts sensitive headers in toJSON`
- `src/application/MonitorService.test.ts`:
  - `creates monitor with valid input in team` (happy, checks PolicyService can=write)
  - `returns ValidationError when url invalid`
  - `returns ValidationError when headers invalid`
  - `returns QuotaExceeded when team at 50`
  - `returns NotAuthorized when actor not in team`
  - `returns NotAuthorized when viewer tries to write`
  - `returns NotFound when monitor does not exist`
  - `soft-deletes and hides from list (requires admin)`
  - `uses InMemoryMonitorRepository + PolicyService fake without contacting DB`
- Adapter integration:
  - `test/integration/MonitorRepository.test.ts`: `persists and finds by teamId with headers_json encrypted` with real `SqlClient`.

**Test Layers/fixtures:**
- `test/test-layers/MonitorTestLayer.ts`: `InMemoryMonitorRepository`, `InMemoryTeamRepository/Member`, `PolicyService.layerFake`, `FakeClock`, `DeterministicId`, `CurrentUser` stub.

**Production Layers/adapters:**
- `MonitorRepository.layer` (SqlClient-backed, handles `headers_json` encryption via `HEADERS_ENCRYPTION_KEY`), `TeamRepository/Member` layers, `PolicyService.layer`, `MonitorService.layer`, `AuthGuard + TeamContext` middleware.

**Typed errors:** `ValidationError`, `NotFound`, `NotAuthorized`, `QuotaExceeded`, `RepositoryError`, `NotAuthenticated`.

**DoD:** CRUD + headers validation + team authZ tests green; `oxlint` + `tsc -b` green; UI forms include headers editor with TanStack mutation + invalidation; integration tests pass.

## M2b — Team & ACL (create / invite / member management)

**Behavior:**
- Teams: `POST /api/teams` (admin+), `GET /api/teams` (own), `GET /api/teams/:id/members`, `POST /api/teams/:id/members` (invite by email+role), `DELETE /api/teams/:id/members/:userId` (remove/leave), `POST /api/teams/:id/transfer` (owner only). Personal team already exists from M1.
- Roles matrix enforced: `owner: all`, `admin: manage monitors/members`, `member: manage monitors`, `viewer: read`. Invite flow: if email exists → direct add; if not → create pending invite (or direct add stub for MVP — decision pending UQ-6, default: direct add if user exists else `NotFound` with guidance).
- UI: team switcher in header, `/teams/new`, `/teams/:id/members` table with role badges, invite dialog.

**Acceptance:**
- Non-member cannot list team's monitors → `NotAuthorized`. Viewer can read but not invite. Admin can invite `member`. Owner can transfer.
- Last owner cannot leave without transfer → `ValidationError`.
- Team switch persists in `currentTeamId` (cookie/localStorage + `X-Team-Id` header).

**Tests first:**
- `src/domain/Team.test.ts`: `rejects name longer than 60`, `requires single owner`, `role hierarchy`
- `src/application/TeamService.test.ts`:
  - `owner can invite member`
  - `member cannot invite`
  - `viewer cannot create monitor in team`
  - `returns NotAuthorized when inviting as non-admin`
  - `prevents last owner leaving`
  - `lists only teams where user is member`
- Integration: `test/integration/TeamRepository.test.ts` persists team + members.

**Test Layers/fixtures:** `InMemoryTeam*`, `FakeClock`, `PolicyService.layerFake`

**Production Layers/adapters:** `TeamRepository.layer`, `TeamMemberRepository.layer`, `TeamService.layer`, `PolicyService.layer`, Alchemy migration for `teams`/`team_members`.

**Typed errors:** `ValidationError`, `NotAuthorized`, `NotFound`, `Conflict`, `RepositoryError`.

**DoD:** Team/ACL tests green; RBAC enforced on all monitor/alert routes; UI switcher works with TanStack Query `queryKey: ["teams"]`.

---

## M3 — Background checker (scheduler + HttpChecker with headers + CheckResult persistence)

**Behavior:**
- Every minute, `CheckerService.tick()` selects due monitors across teams (`nextCheckAt <= now && !paused && !deleted`), performs `GET url` with `timeoutMs` **and validated `headers`**, follow ≤1 redirect, records `CheckResult`, updates `monitor.lastCheckAt/lastStatus/nextCheckAt`.
- Retry: 1 retry on network error with jitter; timeout not retried. Sensitive headers never logged.
- Checker respects `expectedStatus` (2xx default); non-2xx → failure. SSRF guard blocks `localhost`/`169.254.169.254`/`metadata.google.internal`.
- Check history retained 30 days (purge job stub).

**Acceptance:**
- Monitor with `nextCheckAt` past → tick checks it **with headers** and writes result; header `Authorization` forwarded; not-due not checked.
- Failed fetch due to timeout → `CheckError(Timeout)` and `success=false` persisted; no retry on timeout.
- Network error → one retry then persisted failure.
- `lastStatus`/`nextCheckAt` updated atomically.

**Tests first:**
- `src/application/CheckerService.test.ts`:
  - `checks due monitors and skips not-due`
  - `persists CheckResult with latencyMs on success (FakeHttpChecker → 200) with headers forwarded`
  - `persists failure on 500 when expected 2xx`
  - `retries once on NetworkError then fails`
  - `does not retry on Timeout`
  - `updates monitor nextCheckAt after check`
  - `applies timeout via Effect Timeout`
  - `uses FakeClock without real timers`
  - `does not log sensitive headers`
  - `is idempotent when tick run twice concurrently (semaphore)` — optional but desired
- `src/application/HttpChecker.test.ts`:
  - `returns CheckError Timeout when fetch exceeds timeoutMs`
  - `returns statusCode and latency on success with headers`
  - `rejects forbidden header`

**Test Layers/fixtures:**
- `FakeHttpChecker` (programmable: `succeed(200, latency)` / `fail(NetworkError)`, captures headers), `FakeClock`, `InMemory CheckRepository`, `InMemoryMonitorRepository`.

**Production Layers/adapters:**
- `HttpChecker.layerLive` (fetch + headers allowlist + `Effect.timeout` + `Schedule`), `CheckRepository.layer`, `CheckerService.layer`.
- Cron wiring: `src/cron/ticker.ts` (Node) or `alchemy/aws.EventBridgeScheduler` → Lambda (prod).

**Typed errors:** `CheckError` (`Timeout`/`NetworkError`/`DnsError`/`StatusMismatch`), `ValidationError` (SSRF/header), `RepositoryError`.

**DoD:** All checker behavior incl. headers forwarding tests green with fake time/network; integration uses real HTTP stub asserting headers received; dashboard shows last check status.

---

## M4 — Email alerts (team-scoped channels, evaluation, delivery, history)

**Behavior:**
- Per-monitor (team-scoped) alert recipients (1–5 emails) via `PUT /api/monitors/:id/alerts` — requires `member`+ on monitor's team.
- Evaluation: after each `CheckResult`, `AlertService.evaluate` decides `down` (2 consecutive failures) or `recovery` (success after down); dedup while down (≤1 down email per 30 min).
- Delivery: `EmailService.send` via **AWS SES** (or Resend alt) with retry (exp backoff, max 3, via `Schedule.exponential`).
- History: `alert_notifications` visible on monitor detail; paused monitors suppress alerts. Team role `viewer` cannot modify alerts.

**Acceptance:**
- Adding 2 emails → both persisted; duplicate email deduped; 6th email → `ValidationError`.
- 1st failure → no email; 2nd consecutive failure → down email to all recipients.
- Recovery on next success → recovery email.
- While still down, 3rd consecutive failure within 30 min → throttled, no second down email.
- Paused monitor never sends even if failures accumulate.
- Cross-team attempt to modify alerts → `NotAuthorized`.

**Tests first:**
- `src/domain/AlertPolicy.test.ts` (pure):
  - `does not alert on first failure`
  - `alerts down on two consecutive failures`
  - `alerts recovery on success after down`
  - `throttles down alert within cooldown window`
  - `does not alert when paused`
- `src/application/AlertService.test.ts` (with Layers):
  - `sends down email via EmailService on 2nd failure`
  - `retries EmailService 3 times on transient EmailError then succeeds`
  - `returns EmailError after 3 failed retries`
  - `records AlertNotification with status sent/failed/throttled`
  - `returns ValidationError when emails exceeds 5`
- UI: `renders alert history row with sentAt and kind`.

**Test Layers/fixtures:**
- `FakeEmailService` (records `sent[]`, can be set to `failNTimes(2)`), `FakeClock`, `FixedId`, test `AlertChannelRepository`.

**Production Layers/adapters:**
- `AlertChannelRepository.layer`, `AlertNotificationRepository.layer`, `AlertService.layer`, `EmailService.layerSES` (preferred, Resend alt), `EmailService.layerConsole` for dev.
- `PolicyService.layer` for team check.

**Typed errors:** `ValidationError`, `NotFound`, `NotAuthorized`, `EmailError` (`retryable` bool), `RepositoryError`.

**DoD:** Policy + service + adapter tests green; email retries covered; UI shows alert history; integration test sends via fake SMTP/console.

---

## M5 — Dashboard polish, aggregates, UX states + team switcher

**Behavior:**
- Dashboard: team switcher + search/filter (by name/url/status), sort, pagination (for >10 monitors). Empty state per team.
- Monitor detail: 7d/30d uptime %, p50/p95 latency, sparkline (last 50 checks), checks table, headers (masked), alerts history.
- Team page: members list, invite form, role badges.
- Aggregates derived from `check_results` or `daily_rollups` (MVP: compute on read).
- Full loading/empty/error/success states via TanStack Query (`isPending`/`isError`); responsive; a11y AA; dark mode.

**Acceptance:**
- Empty state per team shows “Create your first monitor” CTA; loading shows skeletons; error shows retry with typed message.
- Uptime % correct for known fixture (9/10 = 90%).
- Mobile: table collapses, no horizontal overflow; keyboard nav works. Team switcher updates `queryKey` scope.

**Tests first:**
- `src/domain/UptimeStats.test.ts`: `computes 90% uptime over 7d`, `computes p50/p95 latency`.
- UI (RTL + Playwright component):
  - `shows empty state when no monitors`
  - `shows skeleton while loading monitors`
  - `shows error alert when list fails with RepositoryError`
  - `filters monitors by status`

**Test Layers/fixtures:** `DeterministicClock`, fixtures of `CheckResult`s for known ratios.

**Production Layers/adapters:** `DailyRollup` read service (if added), chart component (pure).

**Typed errors:** `RepositoryError` surfaces as error state.

**DoD:** All existing tests still green; a11y audit (axe) passes; Lighthouse performance >85; tokens finalized.

---

## M6 — Hardening & preview deployment on AWS

**Behavior:**
- Alchemy **AWS** preview stack (`preview` stage) provisions **RDS Postgres + S3/CloudFront + Lambda/ECS + EventBridge Scheduler** (no prod secrets).
- CI: `tsc -b`, `oxlint`, `vitest`, `vite build`, `alchemy deploy --stage preview` on PR.
- Security hardening: SSRF blocklist (`localhost`, `169.254.169.254`, `metadata.google.internal`), **headers encryption** (`HEADERS_ENCRYPTION_KEY`), rate limiting on auth/monitor/team creation, secrets redacted in logs (incl. headers).
- Observability: CloudWatch JSON logs, requestId, tracing spans for checks/alerts.
- E2E: Playwright covers J-1..J-4 + team invite flow against preview (real RDS + SES console stub).

**Acceptance:**
- PR deploys to `https://ferrit-preview-pr123.cloudfront.net` with working auth + team + monitor (with headers) + check + alert (SES console).
- `pnpm alchemy deploy --stage preview` from clean checkout succeeds on AWS.
- Security tests: SSRF blocked with `ValidationError`; sensitive headers not in logs (snapshot); ACL bypass attempts return `NotAuthorized`.
- E2E: `signup → create team → invite member → create monitor with headers → see pending → after tick shows up → add alert → simulate 2 failures → alert throttled`

**Tests first:**
- `test/integration/SsrfGuard.test.ts`: `rejects url pointing to 169.254.169.254`, `rejects forbidden headers`
- `test/integration/HeadersEncryption.test.ts`: `does not leak Authorization header in logs`
- `test/e2e/auto tests.spec.ts`: critical auto tests incl. team ACL — written first, expected to fail until implemented.

**Test Layers/fixtures:** real preview RDS (or ephemeral branch), `EmailService.layerConsole`, live `HttpChecker` against local stub.

**Production Layers/adapters:** Alchemy AWS stacks (`alchemy.run.ts`, `stacks/preview.ts` using `aws.*`), `Logger` + `Tracer` CloudWatch OT layers.

**Typed errors:** all previous + `RateLimited`.

**DoD:** All unit + integration + e2e green; `tsc -b` + `oxlint` green; preview URL smoke-tested; no prod infra yet.

---

## Future (out of MVP) — stated for context, not committed

- M7 Billing (Stripe via Alchemy, plan limits per team)
- M8 Status pages (public slug, incident timeline, team-scoped)
- M9 Multi-channel alerts (webhook, Slack) — extend `AlertChannel` discriminant
- M10 Multi-region checks + status-page regions
- M11 Advanced header features (templated vars, per-environment secrets vault)

---

## Milestone tracking

- Each milestone is a GitHub issue (or `docs/roadmap.md` checkbox) with `TDD:` label.
- Milestone starts only after previous milestone's DoD checklist is signed off in PR description.
- No milestone may be marked complete unless reviewer confirms tests were written *before* implementation (check commit order or pair-record).
