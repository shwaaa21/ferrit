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
| M1 Auth + personal team | ✅ | BetterAuth sign-up/in/out, session guard on `/api/teams*` + `/api/monitors*`, personal team named after the user | Rate limits (UQ-3) |
| M2 Monitor CRUD + headers | 🟡 | API: list/create/get/patch/delete, quota 50, header validation, ≤1 redirect; UI: create form, monitor page with Run now, Pause/Resume, Edit, Delete | Headers stored **plaintext** (UQ-5); headers can't be seen or edited in the UI |
| M2b Teams & ACL | 🟡 | `PolicyService` roles, `GET /api/teams`, team switcher | Create team, invite, remove, transfer endpoints + UI (blocked on UQ-6); Teams page is a placeholder |
| M3 Checker | ✅ | `CheckerService.tick`, `HttpChecker` (timeout, retry, SSRF guard), Drizzle check results, dev ticker, Run now; hourly retention (30-day checks) | Production scheduler (the tick runs in the API process) |
| M4 Email alerts | 🟡 | `AlertPolicy` (2 failures, 30-min cooldown), `AlertService` evaluated after every check, Drizzle alert repositories, `GET/PUT /api/monitors/:id/alerts` + history API, recipients editor on the monitor's Settings tab; auto test alerts carry the AI triage verdict and fix | No email provider: alerts go to the log (`EmailService.layerConsole`); alert history not shown in the UI (`AlertHistoryRow` unused) |
| M5 Dashboard polish | 🟡 | Admin-style shell, URL routing, list search/filters/paging, uptime %, p50/p95, sparkline; monitor page with Overview / Runs / Script / Settings tabs; empty and loading states; modern-web review (contrast, forced colours, reduced motion, focus) | Uptime over 7/30 days and a latency chart on the monitor page; a full accessibility audit |
| Demo trial | 🟡 | `/demo` playground (script editor, plain-English read-back, fixture shop); guest runs on the real runner behind a visitor cookie; single-use 30-minute claim token; signing up or logging in claims the run into the first team (ADR-021) | Guest runs still happen in the API process (on their own runner); per-IP counts are per API server |
| M6 Deployment | ⬜ | `Db.ts` TLS handling for managed Postgres; worker image (`docker/worker.Dockerfile`) and setup guide (`docs/browser-worker.md`) | Alchemy stacks (provider-neutral, see M6), CI, email provider, header encryption, rate limits, logs/metrics, e2e |

### Next steps, in order

Done so far: pinned dependencies, repo tidy-up and routing (2026-12-10); the
monitor page and alert wiring (with J4 and J9); every auto test slice, J1–J9
(2026-12-11). In progress: the demo trial (playground plus a real guest run kept
on sign-up, ADR-021). What's next:

1. **Try the AI on a real model.** Run `pnpm ai:eval` with an Anthropic key, record the result in `MODEL_RATINGS`, then write and fix an auto test against a real staging site. Nothing AI-related has met a real model yet: all tests use a scripted one.
2. **AI work onto the workers (J5b).** Describe it, Suggest a fix, tidy-up and recordings still run in the API process, on its own browser, with jobs kept in memory (lost on restart, one server only). Move them onto the job queue with their events in Postgres, and relay recording frames through the API, so they get the worker guards and survive restarts.
3. **Monitor page (M5).** Uptime over 7 and 30 days, a latency chart, an HTTP monitor's headers (masked) with editing, and alert history (`AlertHistoryRow`).
4. **Email delivery (M4).** An `EmailService` adapter behind the existing port: SES, Resend or plain SMTP, chosen by configuration so it isn't tied to one provider. Until then alerts only reach the log.
5. **CI (M6 part 1).** GitHub Actions: `tsc -b`, `oxlint`, unit tests, `vite build`, integration tests against a Postgres service, browser tests with Chromium; `pnpm install --frozen-lockfile` (ADR-017).
6. **Teams (M2b).** Decide UQ-6, then create team / invite / remove / transfer, and replace the Teams placeholder.
7. **Demo trial guards (D3).** Done: guest runs have a runner of their own (separate browser and slots), a per-IP hourly limit, a concurrency cap and tight time limits, and expired `guest_runs` are swept hourly. Still to do: share the per-IP counts across API servers (Postgres or Redis) once there is more than one, and decide whether guest runs should move from the API process to the workers; then walk the playground → real run → sign-up → keep flow in a deployed preview.
8. **Hardening (M6 part 2).** Header encryption at rest (UQ-5, reusing the secrets cipher), rate limits on sign-in, sign-up and creation (UQ-3), structured logs and metrics (queue depth, run durations, worker health).
9. **Deployment with Alchemy (M6 part 3).** See M6 below: read the Alchemy 2.0 documentation first, then a preview stack on one provider and a second to prove the app isn't tied to it.

### Open decisions

| Question | Why it matters | Where |
| --- | --- | --- |
| UQ-3 Rate limits: 50 monitors/team, 10 auth attempts/min/IP? | Abuse protection before anyone outside can sign up | `docs/spec.md` |
| UQ-4 Branding and design direction | Logo, name, colours beyond the current tokens | `docs/spec.md` |
| UQ-5 Custom headers: allowlist, size limits, encryption | Headers can carry credentials and are stored in plain text today | `docs/spec.md` |
| UQ-6 Team sharing: roles, invite flow, teams per user | Blocks M2b | `docs/spec.md` |
| Hosting providers for M6 | AWS only, or AWS plus an alternative (e.g. Cloudflare R2 for artefacts, Hetzner for workers, Neon for Postgres)? Decides the Alchemy stacks | M6 |
| Alchemy 2.0 is in beta (`2.0.0-beta.88`) | Adopt the beta, or an earlier stable line, for production infrastructure | M6 |
| Prices | `docs/pricing.md` sets band sizes but no prices; they wait for measured run costs from the workers | `docs/pricing.md` |
| Next AI providers | OpenAI, Google and OpenAI-compatible adapters exist only as names; each needs an adapter and an eval run | `docs/auto-tests.md` §6.5 |
| Failure videos and privacy | Videos show customer-facing pages, possibly with personal data typed by the script; do teams need to turn them off, or a shorter retention? | `docs/browser-worker.md` |

### Known gaps and tech debt

- AI jobs (Describe it, fix, tidy) and recordings live in the API's memory: a restart loses them, and they don't work across several API servers (J5b).
- Run now waits by polling the queue every half second, up to 6 minutes; fine at this scale, but a notification (Postgres `LISTEN/NOTIFY`) would be quicker and lighter.
- The scheduler tick runs in the API process; with more than one API server, ticks overlap (monitors are claimed, so nothing runs twice, but it's wasted work). A single scheduler (a cron service, or a leader lock) is needed before scaling out.
- Integration tests share one test database and run one file at a time, because all test servers' workers share one queue.
- One WebKit browser test is occasionally slow under parallel load.
- Recording streams screenshots about once a second; no scrolling or hover in the stream yet.
- Demo guest runs run on a browser runner of their own in the API process (its own Chromium and slots, `DEMO_MAX_CONCURRENT_RUNS`, default 1), so they don't hold up saved monitors, but they do use the API machine's memory and CPU. Each client address may start `DEMO_RUNS_PER_IP_PER_HOUR` (default 10) an hour, counted in memory per API server, so N servers allow N times that. Behind a proxy, `TRUSTED_PROXY_HOPS` must be set or every visitor shares the proxy's address.
- Milestone text below predates Effect UI and the auto test work; the status tables above are current.

### Auto tests

Browser auto tests with plain-English scripts, authored by describing or recording them, on the team's own AI key — design in `docs/auto-tests.md`, workers in `docs/browser-worker.md`, pricing in `docs/pricing.md`, decisions ADR-018 to ADR-020.

| Slice | State | Scope |
| --- | --- | --- |
| J1 Script language | ✅ | AST, parser with line-numbered issues and suggestions, describe-back (`src/domain/autotest/`) |
| J2 Runner | ✅ | `BrowserRunner` port + Playwright adapter: target resolution, plain-English failures, page-load waits, timeouts, secrets masking, screenshots, console/network evidence, devices, Chromium/Firefox/WebKit, `maxConcurrentRuns`; fixture-site browser tests; `pnpm autotest:run` |
| J3 Auto tests | ✅ | `kind: "auto_test"` monitors in DB and API, per-step results and screenshots, encrypted write-only team secrets, private-network blocking, `/api/auto-tests/options`; HTTP and auto tests share status, uptime and alerts |
| J4 UI | ✅ | `/auto-tests/new` with a live-checked script editor and settings; monitor page (Run now, Pause/Resume, Edit, Delete, runs step by step with screenshots and evidence, history); Settings → Secrets |
| J5 Production runner | ✅ | Postgres job queue (`browser_jobs`: `FOR UPDATE SKIP LOCKED`, renewable leases, one active job per monitor, Run now first, per-team limit); `BrowserWorker` embedded in the API or as `pnpm worker` processes; guards (job deadline, hung-browser backstop, lost-claim cancel, crashed and long-lived browsers replaced, memory back-pressure, graceful hand-back on shutdown, `/healthz`); worker image and compose profile; artefact store (disk / S3-compatible) with videos of failed runs; hourly retention |
| J6 Describe it | ✅ | Settings → AI (bring your own key, tested then stored encrypted); Anthropic adapter on the official SDK; the agent driving a live browser one line at a time, replayed before it's offered; live progress and Stop; `pnpm ai:eval` |
| J7 Record it | ✅ | Live browser streamed into the "Record it" tab; clicks, typing, checkboxes, dropdowns and keys become lines by accessible name, verified and run as they're recorded; passwords become `{{secret.NAME}}`; optional AI tidy-up |
| J8 Fix it | ✅ | "Suggest a fix" on a failed run: a minimal edit that keeps every expectation and passed a replay, shown as a diff with Apply, or "the site is broken" |
| J9 Triage | ✅ | Before an auto test's first down alert: the AI's verdict once per incident, the fix and diff in the email, Apply, opt-in auto-apply after two clean replays, script versions with Undo |
| J5b AI work on workers | ⬜ | Next step 2 above |
| J10 More AI providers | ⬜ | OpenAI, Google (Gemini) and OpenAI-compatible adapters (the last with the private-network guard on its endpoint), each rated by `pnpm ai:eval` before it's listed |
| J11 Runner extras | ⬜ | From the design but not built: closing known marketing pop-ups automatically, network throttling ("4G", "Slow 3G"), basic auth for staging sites, Pick on page (rewrite one line's target by clicking it), scrolling and hover in the recorder |
| J12 Eval in CI | ⬜ | Run the evaluation set on a schedule (not every PR: it costs tokens) and fail a prompt change that lowers the pass rate |

### Demo trial

A public playground that shows the real runner, then keeps the result on sign-up — decision ADR-021.

| Slice | State | Scope |
| --- | --- | --- |
| D1 Playground | ✅ | Public `/demo`: live script editor, parser read-back step by step, fixture shop served same-origin; signed-in visitors get a way back into the app |
| D2 Guest run + claim | 🟡 | `guest_runs` table; `DemoRunService` runs the script once on the real `BrowserRunner` and binds it to a `ferrit_demo` visitor cookie; single-use 30-minute claim token; `/api/demo/runs` (public) and `/api/demo/claim` (authenticated, atomic, releases on failure); signing up **or logging in** claims the run and lands on the new monitor; if it can't be kept the visitor returns to `/demo?kept=…` with the reason; walked end to end in a real browser on 2026-12-11 | — |
| D3 Abuse guards | ✅ | Guest runs on a runner of their own (separate browser and slots), per-IP hourly limit (`DEMO_RUNS_PER_IP_PER_HOUR`, IPv6 per /64, `X-Forwarded-For` only through `TRUSTED_PROXY_HOPS`), concurrency cap with DemoBusy, tight time limits, Secure visitor cookie, expired rows swept hourly. Follow-ups: shared per-IP counts across API servers; possibly guest runs on the workers |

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

## M6 — Hardening & preview deployment (provider-neutral, with Alchemy)

**Not tied to one cloud.** Ferrit's code needs only Postgres, an
S3-compatible object store, a place to run two containers (the API and the
browser worker), an email sender and a scheduler tick. Each is behind a port or
a standard protocol, so the app doesn't change between providers; only the
Alchemy stack does. Planned stacks:

| Piece | AWS stack | An alternative stack (example) |
| --- | --- | --- |
| Postgres | RDS Postgres 16 | Neon, Supabase, or Postgres on a VM |
| Artefacts | S3 with a lifecycle rule on `runs/` | Cloudflare R2 or Backblaze B2 (`S3_ENDPOINT`) |
| API | ECS Fargate (or Lambda for the HTTP API only) | A container host (Fly.io, Hetzner VM, Railway) |
| Browser workers | ECS Fargate service, scaled on queue depth | Hetzner / any VM with Docker (`docs/browser-worker.md`) |
| Scheduler | EventBridge Scheduler → tick | The API's built-in ticker on one instance, or a cron container |
| Email | SES | Resend or SMTP behind `EmailService` |
| Static UI | S3 + CloudFront | Cloudflare Pages or any static host |

Before writing stacks: read the Alchemy 2.0 documentation (it's in beta and
rebuilt on Effect; its provider packages and resource names have to be
confirmed, not guessed), and decide the providers (see Open decisions).

**Behavior:**
- An Alchemy preview stack (`preview` stage) on the chosen provider provisions Postgres, the artefact bucket, the API and worker containers, the scheduler and the static UI (no prod secrets); a second stack on another provider deploys the same build.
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

Ideas worth keeping, roughly by value for effort. None is scheduled.

**Monitoring**
- **Status pages** (M8): a public page per team or per group of monitors, with incidents and history; custom domain.
- **More alert channels** (M9): webhook, Slack, Microsoft Teams, PagerDuty, SMS; `AlertChannel` is already a discriminated union. Per-monitor escalation (who after how long).
- **Maintenance windows**: pause alerts (or checks) on a schedule or for a deploy, with an API to start one from CI.
- **Incidents**: group the failures of one outage, with a timeline, notes and a root cause; alert on the incident, not every check.
- **More HTTP checks**: response body contains / JSON path equals, response-time thresholds, TLS certificate expiry, domain expiry, POST with a body.
- **Heartbeat (cron) monitors**: a URL a job calls when it runs; alert when it doesn't.
- **Multi-region checks** (M10): workers in several regions (a `region` label on jobs), confirm a failure from a second region before alerting.

**Auto tests**
- **Performance budgets**: Core Web Vitals and page timings recorded on every run, alerting when a page gets slower.
- **Visual checks**: compare a screenshot with the last good one and flag large changes.
- **API steps in scripts**: `Request GET /api/basket` and expect on the response, for flows that mix UI and API.
- **Data-driven runs**: run one script for a list of inputs (products, locales, devices) and report each.
- **Run on deploy**: an API or GitHub Action that runs a team's auto tests against a preview URL and reports back on the pull request.
- **Export to Playwright code**, for teams that want to take a script into their own test suite.

**AI**
- **Weekly summary**: what failed, what was fixed automatically, flaky tests, by email.
- **Flakiness detection**: spot auto tests that fail and pass without changes, and suggest the wait or target that would steady them.
- **Ask about a failure**: a question box on a failed run ("why did this fail?") answered from its evidence.
- **Suggested auto tests**: crawl a site and propose the journeys worth monitoring.

**Platform**
- **Billing** (M7): plans by auto test runs per month (`docs/pricing.md`), Stripe, limits per team.
- **SSO (SAML/OIDC)**, **audit log** of who changed what (script versions are a start), **API keys and a public API**, an **Alchemy/Terraform provider** for managing monitors as code.
- **Self-hosting guide**: one Docker Compose file with the API, a worker, Postgres and MinIO.
- **Mobile notifications** (push via a small app or web push).

---

## Milestone tracking

- Each milestone is a GitHub issue (or `docs/roadmap.md` checkbox) with `TDD:` label.
- Milestone starts only after previous milestone's DoD checklist is signed off in PR description.
- No milestone may be marked complete unless reviewer confirms tests were written *before* implementation (check commit order or pair-record).
