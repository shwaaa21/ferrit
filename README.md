# Ferrit — Effect UI + TypeScript + Vite

Uptime monitoring app. Frontend is **Effect UI** (`@effect/ui`, Elm-architecture
`Html.component`s on Effect), not React. Backend is Effect `HttpApi`. See
`AGENTS.md` and `docs/`.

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
- `pnpm build` — `tsc -b && vite build`.
- `pnpm test` — unit tests in `src/` (vitest + Effect UI `Story`/`HtmlServer`); no database needed.
- `pnpm test:integration` — Postgres repositories and the HTTP API with BetterAuth, against `TEST_DATABASE_URL` (needs `pnpm db:up` + `pnpm db:migrate`).
- `pnpm lint` — Oxlint.
- `pnpm db:up` / `db:down` / `db:reset` / `db:psql` — manage the local Postgres container.
- `pnpm db:migrate` — apply migrations (`--dev` or `--test` for one database). After changing `src/adapters/persistence/drizzle/schema.ts`, create a migration with `pnpm exec drizzle-kit generate`.

## Expanding the Oxlint configuration

Type-aware lint rules are enabled (`oxlint-tsgolint`); edit `.oxlintrc.json`.
Its `overrides` enforce the folder boundaries from `AGENTS.md` with
`no-restricted-imports`.
See https://oxc.rs/docs/guide/usage/linter/rules.
