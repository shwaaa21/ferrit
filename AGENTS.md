# AGENTS.md — Ferrit (Uptime Monitoring)

This file is the canonical AI-context for agents working in `app/`. Keep it short; details live in `docs/`.

## Stack (pinned)

- Effect `4.1.7` · TypeScript 7.0.2 (tsgo) · `@effect/ui` (Effect UI, Elm-architecture; snapshot pinned by commit) · Vite 8.4.2 · StyleX · BetterAuth · Drizzle/Postgres · Alchemy (planned, M6)
- Frontend framework is **Effect UI** (`@effect/ui`, `@effect/ui-kit`), not React. Read `node_modules/@effect/ui/AGENTS.md` (+ `LLMS.md` in the Effect-TS/ui repo) before writing UI. Components are `Html.component` (`Schema` props/model/message), pure `init`/`update`/`view`, side effects as `Command`s, data via `Query.Service`, `Component.provide` Layers. `@effect/ui-kit` styled reference: https://www.effectcn.com/
- Use installed `effect` package for APIs. Use `repos/effect/` as reference only — do not import from it. Read `repos/effect/LLMS.md` before writing Effect code.
- **Install from fixed versions only (ADR-017).** Every dependency resolves to one exact build:
  - `@effect/ui`, `@effect/ui-kit` and `@effect/ui-devtools` come from pkg.pr.new pinned to a **commit SHA** (`…/@effect/ui@<sha>`), never `@main` or a branch. All three use the **same SHA**: mixed snapshots break the build (e.g. ui-kit importing an `@effect/ui` module that doesn't exist yet).
  - `effect`, `@effect/*` (non-UI), `typescript` and other core tooling use exact versions, no `^`/`~`.
  - Upgrade deliberately: bump the SHA/version in `package.json`, run `pnpm install`, then `pnpm build`, `pnpm test` and `pnpm lint`, and commit `package.json` + `pnpm-lock.yaml` together in one commit that says what moved.
  - `pnpm install --frozen-lockfile` must succeed from a clean checkout. If it fails with `ERR_PNPM_TARBALL_INTEGRITY`, something is pinned to a moving target: pin it, don't regenerate the lockfile around it.

## Architectural boundaries (enforced by `no-restricted-imports` in `.oxlintrc.json`)

- `domain/` — business concepts & rules only. May import `effect/Schema`/`Data`. **Must not** import Alchemy, StyleX, DB, HTTP framework, or cloud provider.
- `application/` — use-cases & Effect services (ports). Depends on `domain/` + `effect`. Defines `Context.Tag`/`Layer`, `Schema.TaggedError`s, `Config`, retry/timeout policies. **Must not** import `adapters/`, `infrastructure/`, `ui/`.
- `adapters/` — implements `application/` ports: HTTP (hand-rolled `node:http` router in `adapters/http/server.ts`), persistence (Drizzle/Postgres), auth (BetterAuth), email, checker (fetch). Maps infra types to domain errors.
- `infrastructure/` — Alchemy stacks only. Not imported by `domain/`/`application/`/`adapters/`. Cloud-specific code lives here.
- `ui/` — Effect UI + Vite presentation. Calls application only via HTTP `fetch` (`Query.Service`/`Command`s); never imports `application/` services or DB directly.
- `test/test-layers/` — reusable test Layers/fixtures (InMemory repos, Fake Email/Checker, Fixed Clock).

Route handlers translate transport input → application commands and typed errors → HTTP responses. No business logic in handlers or UI components.

## Effect idioms (required)

- Small services with explicit interfaces; `Context.Service`/`Layer.effect`; `Effect.gen` or `Effect.fn("name")`.
- Typed errors via `Schema.TaggedError`; exhaustive `catchTag`; never `any` or unchecked `as`.
- DI through Layers; flat composition (`Layer.provide`/`provideMerge`); no deeply nested layers.
- `Config` + `ConfigProvider` for env/secrets (`Config.redacted`); never `process.env` in `application/`/`domain/`.
- Explicit resource lifecycles (`Scope`, `acquireRelease` where needed); `Schedule` for retry/jitter; `Effect.timeout`.
- Deterministic tests: test Layers, fake clocks/ids, no real network/DB/clock in unit tests.

## TDD & testing

- Strict red-green-refactor. Define behavior (inputs/outputs/effects/errors) → write failing test → minimal impl → refactor. Show the test and explain behavior before implementing production code unless explicitly told to proceed autonomously.
- Tests focus on behavior, not internals.
- UI tests use `@effect/ui` testing (`HtmlScene`, `HtmlPlay`, `Story`, `HtmlServer.renderToHtml`) + `@effect/vitest`, not React Testing Library.
- Layout: `src/**/*.test.ts` (unit beside code), `test/integration/` (adapter/DB), `test/browser/` (journey runner in real browsers against `test/browser/fixtureSite.ts`), `test/e2e/` (critical journeys), `test/test-layers/` (fixtures).
- Every feature needs happy path + validation failures + typed domain/app errors + authorization cases + regression tests.
- Keep domain tests independent of infra; integration tests own adapter boundaries; e2e only for critical user journeys.

## Docs

- `docs/spec.md` — product spec (20 sections, PA-*/UQ-*, updated 2026-09-09: team sharing + custom headers + AWS). See `docs/spec.md:2` for decision log.
- `docs/architecture.md` — repo structure, domain model (Team/TeamMember/Monitor.headers), services (PolicyService, TeamService), error/persistence/API/UI, infra/local-dev (AWS), security/observability/deployment.
- `docs/decisions.md` — ADRs incl. ADR-005 (superseded: React+TanStack → Effect UI on this branch), ADR-015 Team ACL, ADR-016 Headers.
- `docs/roadmap.md` — milestones M0→M6 with M2b Team ACL inserted, headers and AWS reflected.

## Current project phase

- M0–M3 are largely built (auth, personal teams, monitor CRUD API, checker + dev ticker, dashboard). M4 alerts exist in domain/application only. See **Status** at the top of `docs/roadmap.md` for what's done, the gaps, and the next steps in order.
- **No prod infra yet**: the AWS/Alchemy preview stack (M6) is not started.
- Open follow-ups: UQ-3 (quotas), UQ-4 (branding), UQ-5 (headers allowlist/encryption), UQ-6 (invite flow) — see `docs/spec.md:2`.
- Keep `docs/roadmap.md` **Status** current when a slice lands.

## Package manager

**pnpm** only. `pnpm install`; `pnpm build`/`test`/`lint`/`dev`. Local Postgres via Docker: `pnpm db:up` + `pnpm db:migrate`; DB tests via `pnpm test:integration` (uses `TEST_DATABASE_URL`, never the dev database). See README → Local setup. `pnpm-lock.yaml` + `pnpm-workspace.yaml` (`allowBuilds`). No npm/bun/deno lockfiles.

## References

- Effect: `repos/effect/LLMS.md` and `repos/effect/ai-docs/src/01_effect/**`
- Installed package versions are authoritative for APIs — do not invent them from memory.
