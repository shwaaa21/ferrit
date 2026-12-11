# Ferrit — Architecture Decision Records

> Format: per ADR — Decision / Reason / Alternatives considered / Consequences.
> Status: Proposed.

## ADR-001 — Repository layout: `domain / application / adapters / infrastructure / ui`

- **Decision**: Use five top-level folders under `src/` with strict import boundaries (see `AGENTS.md`). Domain owns schemas/rules; application owns ports/use-cases; adapters implement ports; infrastructure owns Alchemy only; UI is presentational.
- **Reason**: Keeps domain testable without I/O, allows swapping persistence/email/provider without touching business logic, and makes TDD Layers obvious. Matches existing `AGENTS.md` already in repo.
- **Alternatives**: Flat `src/features/` (vertical slices), or `clean architecture` with `core/` + `infra/`. Flat would mix concerns and leak DB types earlier; classic clean adds extra indirection (`entities/use-cases/interface-adapters`) without Effect benefit.
- **Consequences**: Import restrictions must be enforced (oxlint `no-restricted-imports` in M0). Slightly more files for small features, but pays off at M3–M4 when checker/email are swapped for fakes.

## ADR-002 — Effect as application framework (not just Promise wrapper)

- **Decision**: All non-trivial app logic in `Effect` with `Context.Tag`/`Layer`, `Schema.TaggedError`, `Config`, `Schedule`/`Retry`, `Scope`. Prefer small services and `Effect.fn`/`Effect.gen` per `repos/effect/LLMS.md`.
- **Reason**: Typed errors and DI make authZ, validation, retry, and deterministic testing first-class. Better than manual `try/catch` + globals.
- **Alternatives**: Plain async/await + `zod` + `pino`. Less ceremony, but error types would be stringly, retry/timeout ad-hoc, test fakes harder.
- **Consequences**: Team must learn Effect idioms; the original `4.0.0-rc.112` pin is now Effect `4.1.7` stable, so API churn comes mainly from the Effect UI snapshots (see ADR-017) (mitigated via `repos/effect` as source of truth). Lint rule: no `any`, no unchecked `as`.

## ADR-003 — Authentication: BetterAuth

- **Decision**: Use BetterAuth for email+password, sessions, cookies, and password reset. Integrate via an `AuthService` adapter that exposes `CurrentUser`.
- **Reason**: Better than building session/crypto ourselves; supports Postgres, works with Effect adapters; required by prompt. Auth.js is provider-heavy but less focused on our email+password MVP.
- **Alternatives**: Auth.js/NextAuth, Lucia, Clerk. Clerk would add provider lock-in and billing. Auth.js Fro would need Next.js.
- **Consequences**: BetterAuth schema owns `users`/`sessions` tables — our `monitors.user_id` FK must match its id type. Need adapter that maps BetterAuth session → `CurrentUser` Effect service. OAuth deferred but BetterAuth supports adding providers later.

## ADR-004 — Persistence: Postgres on AWS RDS (preferred) with local Docker; Cloudflare fallback noted

- **Decision**: Primary store **AWS RDS Postgres 16** via `effect/sql-pg` or Drizzle (chosen at M0.2 spike). Local dev uses Docker `postgres:16`. On AWS, no Hyperdrive needed. Cloudflare fallback (Neon + Hyperdrive or D1) documented but not primary.
- **Reason**: Confirmed 2026-09-09: AWS preferred (PA-9). BetterAuth has first-class Postgres adapter; RDS gives managed backups/retention for 30-day `check_results`. `effect/sql` with `Config.redacted("DATABASE_URL")` is idiomatic. Keep SQL Postgres subset for portability.
- **Alternatives**: D1/SQLite everywhere (simpler on Cloudflare but weaker BetterAuth support). DynamoDB (poor joins). Prisma (heavier).
- **Consequences**: Spike at M0.2 to choose Drizzle vs `effect/sql`. Repository port hides choice; add `HEADERS_ENCRYPTION_KEY` for `headers_json` encryption. Migration tool must handle RDS + local Postgres.

## ADR-005 — Frontend data fetching + framework: Effect UI (`@effect/ui`) `Query`/`Command` + typed fetch client

- **Status**: **Superseded** on branch `effect-ui`. Originally "TanStack Query + typed fetch client". React + `@tanstack/react-query` replaced by **Effect UI** (`@effect/ui`, Elm-architecture `Html.component`, snapshot build via pkg.pr.new), which has a built-in query cache + `Command`s. `staleTime: 30s`, single retry semantics preserved. Typed `fetch` client kept (`src/ui/api/client.ts`, `ApiError` now `Schema.TaggedError`).
- **Decision**: Data via `Query.Service` (`Teams`, `Monitors`, `TeamChecks`, `Session`); mutations via `Command.Service` (`CreateMonitor`, `SignIn`, `SignUp`, `SignOut`, `RetryMonitors`, `RetryTeams`) with `invalidates`/`Query.invalidate`. Components provide their Layers with `Component.provide`. Test with test Layers + `HtmlScene`/`HtmlPlay`/`Story`.
- **Alternatives (original)**: Plain `fetch`, SWR, tRPC.
- **Consequences (original)**: `@tanstack/react-query` removed; no `QueryClientProvider`. (Original reason: caching/dedup/invalidation out of the box.)

## ADR-006 — HTTP framework: Effect HttpApi (preferred), fallback Hono

- **Status (2026-12-10)**: Neither was adopted yet. The API is a small hand-rolled `node:http` router (`src/adapters/http/server.ts`) that calls Effect services through a `ManagedRuntime` and maps typed errors in `errorMap.ts`. Moving to `HttpApi` (now stable in Effect 4.1.7) is still preferred once the route count grows.
- **Decision**: Use `effect` HttpApi/HttpApiBuilder if stable in rc.112 for typed endpoints + error mapping; otherwise thin Hono server that calls Effect services.
- **Reason**: HttpApi gives typed `HttpApiEndpoint` and integrates with Effect errors/Layers naturally. Hono is proven on Workers but would require manual mapping.
- **Alternatives**: Hono only, Elysia, Express.
- **Consequences**: Spike at M0.2 to verify rc.112 HttpApi exports. If unstable, choose Hono and keep port interface identical so future swap is trivial.

## ADR-007 — Alchemy for IaC, provider-agnostic by port/adapter — AWS preferred

- **Decision**: All infra in `src/infrastructure/alchemy/` using Alchemy constructs; **primary stacks target AWS** (`S3+CloudFront`, `Lambda/ECS`, `RDS`, `EventBridge Scheduler`, `Secrets Manager`, `CloudWatch`, SES). Cloudflare alt stacks kept as second reference. App code never imports Alchemy or provider SDK.
- **Reason**: Confirmed 2026-09-09: AWS preferred (PA-9). Prompt requires Alchemy; ports/adapters keep business logic cloud-agnostic. Genuinely agnostic: domain, application, checking, email interface, UI. Provider-specific: cron trigger (EventBridge vs `triggers.crons`), static (S3+CF vs Pages), secrets (Secrets Manager vs Wrangler), observability, SES vs Resend.
- **Alternatives**: Terraform/CDK per provider (more lock-in), manual setup (not reproducible).
- **Consequences**: Team must learn Alchemy AWS constructs; no prod infra until spec approval. Lock-in analysis in `docs/architecture.md:10.9` now lists AWS as primary.

## ADR-008 — Design system: Tailwind + shadcn/ui as primitives, not theme

- **Status**: **Superseded** (2026-09-14, "migrate to styleX"). Styling is StyleX: tokens in `src/ui/tokens.stylex.ts` (light/dark via `prefers-color-scheme`), styles colocated with `stylex.create`, small primitives in `src/ui/components/ui/`. The original text is kept below for history.
- **Decision**: Tailwind v4 with custom tokens (`--ferrit-*`) + shadcn components restyled to Ferrit's visual language. Define tokens, typography, color, spacing, dark-mode, a11y in `architecture.md:9.2`.
- **Reason**: shadcn gives accessible primitives without locking into a look; Tailwind tokens make theming trivial and keep UI focused on presentation.
- **Alternatives**: Unmodified shadcn theme (off-brand), Chakra/MUI (heavy, opinionated).
- **Consequences**: Need to vendor shadcn components and override `className`; dark mode via `class` strategy. No business logic in components.

## ADR-009 — Error handling: `Schema.TaggedError` + transport mapping

- **Decision**: Every failure is a `Schema.TaggedError` subclass with `_tag`; never throw strings. Adapters map typed errors to HTTP codes; unknown → 500 with logging.
- **Reason**: Exhaustive matching, testable (`Effect.catchTag`), and keeps domain independent of HTTP. Avoids “generic string” anti-pattern from prompt.
- **Alternatives**: `Data.TaggedError`, plain `Error`, `neverthrow` Results.
- **Consequences**: All use-cases declare error union in `Effect` signature; route error-to-status map must stay in sync (covered by integration tests).

## ADR-010 — Background checks: 1-minute cron that selects due monitors

- **Decision**: Single ticker (Effect `Schedule`/`Cron` or Alchemy `triggers.crons`) that queries `nextCheckAt <= now` and checks concurrently (limit 10 via `Effect.forEach`/`Semaphore`).
- **Reason**: Simpler than per-monitor scheduler; scales to 10k monitors via index; retry policy is explicit (`Schedule.exponential` + jitter).
- **Alternatives**: Per-monitor queue messages (needs real queue like BullMQ/Cloudflare Queues), or external uptime checker SAAS.
- **Consequences**: Need index on `next_check_at`; time source via `Clock` for deterministic tests. Horizontal sharding deferred — ticker would need leader election or shard key later.

## ADR-011 — Alert semantics: 2 consecutive failures + 30-min cooldown

- **Decision**: Evaluate alert after each check; notify on 2 consecutive failures; recovery on first success after failure; dedup while down (max one down email per 30 min).
- **Reason**: Prevents flap spam (single blip shouldn't alert) while still fast (<10 min at 5-min interval). User configurable later.
- **Alternatives**: Alert on first failure (noisy), N=3 with 5-min interval (slower to notify).
- **Consequences**: Requires last-2 check history; `AlertService.evaluate` is pure and testable. Configurable via `ALERT_COOLDOWN_MS` env.

## ADR-012 — Testing: TDD red-green-refactor with test Layers

- **Decision**: Strict incremental TDD per prompt: spec behavior → write failing test → minimal impl → refactor. Unit tests beside code, integration under `test/integration`, e2e under `test/e2e`, reusable fake Layers in `test/test-layers`.
- **Reason**: Typed errors and port Layers make deterministic tests cheap; integration tests catch adapter boundaries without mocking too much.
- **Alternatives**: Test-after, or heavy e2e only.
- **Consequences**: Every feature PR must include `*.test.ts` *before* impl (review gate). CI fails if coverage of new use-case is <100% for typed errors.

## ADR-013 — Config via `effect/Config` and `ConfigProvider`, not `process.env`

- **Decision**: All config/secrets via `Config.string`/`Config.redacted`/`ConfigProvider.fromEnv`; injected through Layers. No direct `process.env` reads in `application/` or `domain/`.
- **Reason**: Type-safe, redacted logging, testable via `ConfigProvider.fromMap`.
- **Alternatives**: `process.env` + `zod` parsing.
- **Consequences**: M0 must provide `ConfigLayer` for each service.

## ADR-014 — Lock-in posture (explicit) — AWS primary

- **Decision**: Document which parts are agnostic vs provider-specific (see `architecture.md:10.9`). Primary is **AWS RDS Postgres + SES**; Cloudflare D1/Hyperdrive is alt. Prefer Postgres everywhere for BetterAuth DX.
- **Reason**: Transparency beats pretending everything is agnostic; PA-9 confirms AWS.
- **Alternatives**: Full Cloudflare-native (D1, Queues, R2) for max performance but higher CF lock-in.
- **Consequences**: Migration to Cloudflare is `infrastructure/alchemy` swap only; `EmailService` port hides SES vs Resend; `HttpChecker` with headers is agnostic.

## ADR-015 — Team sharing & ACL (new, 2026-09-09)

- **Decision**: Monitors are **team-scoped** (`monitor.teamId` FK). Add `Team` + `TeamMember(role)` aggregates; introduce `PolicyService` for RBAC. Roles: `owner` (all + delete team/transfer), `admin` (manage monitors/members), `member` (manage monitors/alerts), `viewer` (read-only). Personal team auto-created on signup. Quota 50 monitors per team.
- **Reason**: User required team sharing with ACL for online-business teams (PA-6 revised). 1:1 ownership would force org rework later.
- **Alternatives**: Stay 1:1 and add sharing post-MVP (rejected — would need data migration). Invite-by-email-token vs direct add — deferred to M2b spike (UQ-6).
- **Consequences**: Adds `TeamRepository`/`TeamMemberRepository`/`PolicyService`; all monitor/alert endpoints add team-membership check; new milestone M2b before checker; invite flow needs follow-up (UQ-6).

## ADR-016 — Custom request headers (new, 2026-09-09)

- **Decision**: `Monitor.headers` is `Record<string,string>` (≤10 entries, ≤1KB/value, ≤4KB total), validated via Schema; hop-by-hop headers forbidden; sensitive keys (`authorization`, `cookie`, `x-api-key`) encrypted at rest with `HEADERS_ENCRYPTION_KEY` and never logged. `HttpChecker.check(url, timeoutMs, headers?)` forwards them.
- **Reason**: User required custom headers (PA-2 revised) for auth-protected uptime checks.
- **Alternatives**: No headers (rejected), free-form headers without allowlist (unsafe — SSRF/hop-by-hop risk).
- **Consequences**: Adds `headers_json` column (encrypted), header validation in domain, redaction in logs/traces, new tests for SSRF/secret-leak. Needs follow-up on allowlist exact set and encryption scheme (UQ-5).

## ADR-017 — Install dependencies from fixed versions (pin Effect UI snapshots by commit)

- **Status**: Accepted, 2026-12-10.
- **Decision**: Every dependency resolves to one exact build. `@effect/ui`, `@effect/ui-kit` and `@effect/ui-devtools` are installed from pkg.pr.new pinned to the **same commit SHA** (`https://pkg.pr.new/Effect-TS/ui/@effect/ui@<sha>`), never `@main`. `effect`, other `@effect/*` packages and core tooling use exact versions. Upgrades are deliberate commits that change `package.json` and `pnpm-lock.yaml` together. Rule text lives in `AGENTS.md` → Stack.
- **Reason**: `@main` is a moving target. In December 2026 the snapshots on `main` were republished, so (1) the committed lockfile no longer installed (`ERR_PNPM_TARBALL_INTEGRITY`), and (2) a fresh install pulled an `@effect/ui-kit` that imports `@effect/ui/Virtualizer` from an `@effect/ui` build that doesn't have it, breaking `vite build` and the dev overlay. Pinning makes installs reproducible and keeps the three UI packages in step.
- **Alternatives**: Keep `@main` and regenerate the lockfile when it breaks (non-reproducible, breaks CI at random); wait for npm releases of `@effect/ui` (not published yet).
- **Consequences**: Picking up framework fixes needs a manual SHA bump; choose a SHA where all three packages are published together and `pnpm build` passes. The first pin is `@6679263`.

## ADR-018 — Auto tests: plain-English scripts run by Playwright

- **Status**: Proposed, 2026-12-10. Design in `docs/auto-tests.md`.
- **Decision**: Add a second monitor kind, `auto_test`, that runs a scripted user flow in Chromium through Playwright. Auto tests are written in a small plain-English language (one action per line, `#` step headings, targets named by what a person sees, `css`/`xpath` as an escape hatch). The parser lives in `domain/autotest/` so the UI, API and runner share it. The runner is an adapter behind a `BrowserRunner` port and follows the principles in `docs/auto-tests.md` §5.
- **Reason**: The people who know a site's critical paths are rarely the people who write selectors or JSON. A script that reads like a bug report can be written, reviewed and fixed by anyone on the team, and failures can be explained in the same words. Playwright's locator auto-waiting and accessible-name queries make text-based targets reliable without custom wait code.
- **Alternatives**: A JSON action list (precise but hostile to write and review; easy to drift into dozens of overlapping action types). Raw Playwright test code (powerful, but only for developers, and running user code needs sandboxing). An LLM interpreting free text at run time (non-deterministic: the same auto test could do different things on different runs, which is wrong for a monitor). AI is used at authoring time instead (ADR-019).
- **Consequences**: Ferrit owns a grammar: it must stay small, documented and backward-compatible once auto tests are saved. Text-based targets depend on accessible names, so sites with poor accessibility need the selector escape hatch. Browser runs are heavy, so they move to a separate worker before production (slice J5) and get their own quotas (JQ-3).

## ADR-019 — AI-first auto test authoring; deterministic runs

- **Status**: Accepted, 2026-12-11 (built as J6–J9). Design in `docs/auto-tests.md` §6.
- **Decision**: Users describe an auto test in plain English (or record it), and an AI agent (on the team's chosen model; ADR-020) authors the script by driving Ferrit's own runner one script line at a time, then submits a script that is parsed and replayed before a person sees it. The same model suggests fixes for failing auto tests, shown as diffs for approval, and triages an auto test that fails twice in a row before its alert goes out: stale script (with a fix that has passed a replay) or genuinely broken site. Fixes never remove or weaken expectations, and are applied only with approval unless an auto test opts in to auto-applying verified fixes (versioned, with undo). Scheduled runs never call a model: they run the saved script.
- **Reason**: Users shouldn't need to know selectors or even the script language to get a working auto test, but a monitor has to be repeatable, cheap per run and reviewable. Authoring with AI and running deterministically gets both. Restricting the agent to running script lines means its output is already proven in a real browser, and the parser's and runner's plain-English feedback is what the agent learns from.
- **Alternatives**: The model drives the browser on every scheduled run (flexible, but non-deterministic, slow, costly at every interval, and sends customer pages to a model continuously). The model writes raw Playwright code (hard to review, needs sandboxing). Recorder only (no help with expectations, secrets or step structure; brittle when written in selectors).
- **Consequences**: Authoring and fixes depend on a model provider (not monitoring). Which provider and model is the team's choice (ADR-020), so Ferrit owns a provider-neutral agent loop. Page snapshots of monitored sites go to that provider during authoring, so the feature is explained in settings and can be turned off. Prompt and model changes are gated by an evaluation set.

## ADR-020 — Bring your own AI key; charge for infrastructure in run bands

- **Status**: Accepted, 2026-12-11 (BYOK built, Anthropic first). Details in `docs/auto-tests.md` §6.5 and `docs/pricing.md`.
- **Decision**: Teams connect their own AI provider account and choose any model; Ferrit stores the key encrypted and calls the provider on the team's behalf. AI features depend on a provider-neutral `LanguageModel` port with one adapter per provider (Anthropic, OpenAI, Google, OpenAI-compatible), selected at run time through `ModelProviders`. Ferrit charges for what it runs itself — auto test runs (browser time), HTTP checks and artefact storage — in bands of auto test runs per month.
- **Reason**: Model prices, quality and preferences change fast, and many teams already pay for a provider or must use a specific one. Keeping model usage on the team's own bill avoids reselling tokens with a margin and the risk of unpredictable AI costs on Ferrit's side, while infrastructure (the browsers) is what Ferrit actually operates and can price predictably. Dependency injection keeps every AI feature testable with a fake model and lets a new provider be added without touching the features.
- **Alternatives**: Ferrit-paid AI built into plans (simple for users, but Ferrit carries volatile token costs and picks the model for everyone); a single provider (less code, but locks teams in). A Ferrit-hosted AI option for teams without a key may be added later as a metered extra.
- **Consequences**: Model quality varies, so models are rated from the evaluation set (Recommended / Works / Untested) rather than blocked. Ferrit must store third-party keys safely (envelope encryption, `Redacted` in memory, never returned to the browser) and guard custom endpoints against reaching private networks. Each new adapter needs its own contract tests and an evaluation run before it is listed.

## ADR-021 — The demo playground runs nothing on the server; real runs need an account

- **Status**: Accepted, 2026-12-11.
- **Decision**: `/demo` is a public playground: a live script editor, the parser's plain-English read-back step by step (the parser runs in the visitor's browser), and a small static shop served from Ferrit's own origin to click through. It makes no API calls and starts no browser. "Run it for real" sends visitors to sign up (or log in); signed-in visitors go to a new auto test, where runs are covered by their team's quotas.
- **Reason**: The playground shows Ferrit's main difference, tests written in plain English, at almost no cost: static files and client-side parsing. Running anonymous scripts on real browsers would make Ferrit a free, anonymous headless browser for anyone: scraping, scripted log-in attempts and click fraud against other sites, with abuse complaints landing on the IP addresses that customers' monitors also use. It would also put untrusted scripts in the API process next to its secrets, and let bots keep the demo busy for real prospects. Rate limits and a separate runner reduce these risks but don't remove them.
- **Alternatives**: Anonymous guest runs on a server-side runner, kept on sign-up through a single-use claim token, with a per-IP limit and a runner of their own. This was built (branch `feat/demo-trial-fixes`, PR #2) and rejected for the reasons above. Guest runs restricted to the demo shop's own pages would remove most of the abuse risk; it was not chosen, to keep the playground free of server-side cost entirely. Browser emulation in the tab (WebVM/BrowserPod or a WASM Chromium): it can't faithfully run a real browser and wouldn't show what Ferrit does on a real site.
- **Consequences**: A visitor can't see their script pass or fail before signing up, so the playground has to persuade through the read-back and the shop. Sign-up should keep the script the visitor wrote, so their first auto test starts from it (follow-up). Sign-up has no email verification yet, so real runs are only as protected from abuse as account creation is: the sign-up rate limits (UQ-3) matter more once this is public.

## ADR-022 — Alert recipients live in team-wide delivery groups

- **Status**: Accepted, 2026-12-11.
- **Decision**: A team has delivery groups: named lists of destinations (email addresses today), managed in Settings → Delivery groups by owners and admins. A monitor alerts every group it uses; anyone who can edit a monitor chooses its groups on the monitor's Settings tab, and a group's page can also choose its monitors. Both edit the same many-to-many link. Groups marked "Add to new monitors" are attached to every monitor created afterwards. Every team gets a "Default" group holding its owner, marked that way, at sign-up. Monitors have no recipients of their own.
- **Reason**: Most teams alert the same people about everything, and per-monitor lists meant retyping them for every monitor and left new monitors alerting no one until someone found the right card. Named groups also say why someone is alerted ("On-call", "Client: Acme") and change in one place.
- **Alternatives**: Per-monitor recipients plus a team-wide default list (simpler, but two places to look and no names). Groups plus per-monitor extra addresses (more flexible, but every alert's audience becomes two lists; rejected to keep one place to manage people). Recipients as team members only (would exclude shared inboxes and clients).
- **Consequences**: Migration 0007 creates each team's Default group (owner, all existing monitors, "Add to new monitors"), turns each monitor's existing recipients into a group used by that monitor alone (monitors with the same list share one), so nobody gained or lost an alert apart from the owner, who now also gets alerts for every existing monitor; 0008 drops `alert_channels`. Destinations are typed (`kind`) so Slack or webhooks can be added as new kinds without reshaping groups. Alert history still records each recipient address.

