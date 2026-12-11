# Ferrit — Effect UI + TypeScript + Vite

Uptime monitoring app. Frontend is **Effect UI** (`@effect/ui`, Elm-architecture
`Html.component`s on Effect), not React. Backend is Effect services behind a small
`node:http` router (`src/adapters/http/server.ts`), with Drizzle on Postgres and
BetterAuth. See `AGENTS.md` and `docs/`.

- **UI**: `@effect/ui`, `@effect/ui-kit`, `@effect/ui-devtools`, StyleX,
  BetterAuth (vanilla client). Data via `Query.Service`, mutations via
  `Command.Service`.
- **Styling reference**: https://www.effectcn.com/ (`@effect/ui-kit`'s Tailwind
  reference; this project uses StyleX).
- **Framework docs**: `node_modules/@effect/ui/AGENTS.md` (+ Effect-TS/ui
  `LLMS.md`), https://ui.effect.website/

**Package manager: [pnpm](https://pnpm.io)** (`pnpm install`). Only pnpm is used; no npm/bun/deno lockfiles.

**Pinned dependencies:** every package is an exact version, and the Effect UI
snapshots (`@effect/ui`, `@effect/ui-kit`, `@effect/ui-devtools`) are pinned to
one commit SHA. Upgrade them together on purpose; see `AGENTS.md` and ADR-017.

## What works today

- **Accounts and teams:** sign up / log in (BetterAuth cookie sessions); each user
  gets a personal team; a team switcher in the sidebar.
- **HTTP monitors:** create, list, edit, pause and delete through the API (UI: create
  only so far), up to 50 per team, with optional custom request headers.
- **Real checks:** while `pnpm dev:api` runs, a background ticker checks every due
  monitor each minute (or `TICKER_INTERVAL_MS`). Each check is a `GET` with a
  timeout, one retry on network errors, at most one redirect, your headers, and a
  block on private/metadata addresses. Results are stored, the monitor's status
  updates, and the next check is scheduled from its interval.
  `POST /api/monitors/:id/check` runs one immediately.
- **Auto tests (API):** a monitor can be `kind: "auto_test"` with a
  plain-English script (`docs/auto-tests.md`) and settings (browser, device,
  blocked requests). Scheduled auto tests run in the background in Chromium,
  Firefox or WebKit, `AUTO_TEST_MAX_CONCURRENT_RUNS` at a time, without holding up
  HTTP checks. Each run stores its step-by-step result and screenshots
  (`GET /api/checks/:id/auto-test`, `…/screenshots/:n`). Team secrets for
  `{{secret.NAME}}` are encrypted at rest and write-only
  (`PUT /api/teams/:id/secrets/:NAME`). Auto tests can't reach private or
  loopback addresses unless `AUTO_TESTS_ALLOW_PRIVATE_NETWORK=1` (local dev).
- **Screens, in tabs:** every page that has more than one section uses horizontal
  tabs kept in the URL (`?tab=…`), so a tab can be linked to and Back works.
  - **Monitors:** All · Auto tests · HTTP, with **New auto test** and **New HTTP monitor**.
  - **Monitor page:** Overview · Runs (Checks for HTTP) · Script (auto tests) · Settings,
    with Run now in the header; a chosen run is in the URL too (`?tab=runs&check=…`).
    HTTP monitors can be renamed and have their URL and schedule changed.
  - **New auto test:** Script · Settings, with the script checked as you type.
  - **Settings:** Secrets · Test runner.
- **Dashboard:** status badges, search, status filter and paging (all kept in the
  URL), 7-day uptime %, p50/p95 latency and a recent-checks sparkline. Auto test
  monitors are marked in the list.

**Not yet:** AI authoring, recording and fix suggestions (J6–J9), alert emails (the rules exist and are tested, but nothing triggers or
sends them), a monitor detail page with check history, a "check now" button in the
UI, the 30-day cleanup of old results, and any deployed scheduler: checks run only
while the local API is running. See the Status table in `docs/roadmap.md`.

To watch a check happen: `pnpm db:up && pnpm db:migrate`, start `pnpm dev:api` and
`pnpm dev`, sign up, and add a monitor with a 1-minute interval. Its badge turns Up
or Down within a minute or two.

## Local setup

Needs Node 22.18+ (TypeScript runs on Node directly), pnpm, and Docker for Postgres.

```sh
pnpm install
cp .env.example .env   # local defaults that match docker-compose.yml
pnpm db:up             # Postgres 16 on localhost:5433 (dev db `ferrit`, test db `ferrit_test`)
pnpm db:migrate        # apply Drizzle migrations to both databases
pnpm dev:api           # API on :3000, with the background checker
pnpm dev               # UI on http://localhost:5173 (proxies /api to :3000)
```

Sign up in the UI with any email: accounts live only in the local database.
`pnpm db:reset` wipes the data volume; run `pnpm db:migrate` again afterwards.

### Using LazyDocker

[LazyDocker](https://github.com/jesseduffield/lazydocker) is a terminal UI for
the same Compose project (`brew install lazydocker`). Run it from the repo
root so it picks up `docker-compose.yml`:

```sh
lazydocker
```

The `db` service appears in the **Services** panel (press `2` to focus it).
With it selected:

| Key | Action |
| --- | --- |
| `m` | Follow the Postgres logs (connections, migration errors) |
| `[` / `]` | Switch the main panel's tabs (logs, stats, env, config, top) |
| `E` | Shell into the container; then `psql -U ferrit ferrit` (or `ferrit_test`) |
| `r` / `s` | Restart / stop the database |
| `U` / `D` | Bring the whole project up / down (same as `pnpm db:up` / `pnpm db:down`; data is kept) |

The bottom bar lists the keys for whichever panel is focused. LazyDocker's
up/down don't run migrations or wipe data: after a fresh volume, still run
`pnpm db:migrate`, and use `pnpm db:reset` to start from an empty database.

## Scripts

- `pnpm dev` — Vite dev server (`/api` proxied to `pnpm dev:api`).
- `pnpm dev:api` — API dev server (reads `.env`).
- `pnpm worker` — a browser worker that runs queued auto tests, for use with `AUTO_TEST_WORKER=external` on the API. Setup, Docker, systemd and sizing: [`docs/browser-worker.md`](docs/browser-worker.md).
- `pnpm ai:eval` — the AI authoring evaluation set against the fixture shop, on a real model (needs `ANTHROPIC_API_KEY`; spends tokens).
- `pnpm build` — `tsc -b && vite build`.
- `pnpm test` — unit tests in `src/` (vitest + Effect UI `Story`/`HtmlServer`); no database needed.
- `pnpm test:integration` — Postgres repositories and the HTTP API with BetterAuth, against `TEST_DATABASE_URL` (needs `pnpm db:up` + `pnpm db:migrate`).
- `pnpm test:browser` — the test runner in real browsers against a local fixture shop (`test/browser/`); Firefox/WebKit tests run only if those engines are installed (`pnpm exec playwright install firefox webkit`).
- `pnpm lint` — Oxlint.
- `pnpm autotest:run <file>` — run an auto test script in a browser and print each step (`--browser`, `--device`, `--headed`, `--timeout`, `--out`). Secrets come from `FERRIT_SECRET_<NAME>` env vars; screenshots and `result.json` go to `autotest-results/`. Try `pnpm autotest:fixture` (serves the fixture shop on :4599) with `examples/auto-tests/shop.autotest`.
- `pnpm db:up` / `db:down` / `db:reset` / `db:psql` — manage the local Postgres container.
- `pnpm db:migrate` — apply migrations (`--dev` or `--test` for one database). After changing `src/adapters/persistence/drizzle/schema.ts`, create a migration with `pnpm exec drizzle-kit generate`.

## Expanding the Oxlint configuration

Type-aware lint rules are enabled (`oxlint-tsgolint`); edit `.oxlintrc.json`.
Its `overrides` enforce the folder boundaries from `AGENTS.md` with
`no-restricted-imports`.
See https://oxc.rs/docs/guide/usage/linter/rules.
