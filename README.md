# Ferrit — Effect UI + TypeScript + Vite

Uptime monitoring app. Frontend is **Effect UI** (`@effect/ui`, Elm-architecture
`Html.component`s on Effect), not React. Backend is Effect `HttpApi`. See
`AGENTS.md` and `docs/`.

- **UI**: `@effect/ui`, `@effect/ui-kit`, `@effect/ui-devtools`, StyleX,
  BetterAuth (vanilla client). Data via `Query.Service`, mutations via
  `Command.Service`.
- **Styling reference**: https://www.effectcn.com/ (`@effect/ui-kit`, Tailwind
  reference; this project uses StyleX).
- **Framework docs**: `node_modules/@effect/ui/AGENTS.md` (+ Effect-TS/ui
  `LLMS.md`), https://ui.effect.website/

**Package manager: [pnpm](https://pnpm.io)** (`pnpm install`). Only pnpm is used; no npm/bun/deno lockfiles.

## Scripts

- `pnpm dev` — Vite dev server (`/api` proxied to `pnpm dev:api`).
- `pnpm dev:api` — API dev server.
- `pnpm build` — `tsc -b && vite build`.
- `pnpm test` / `pnpm vitest run src` — unit tests (`@effect/vitest`).
- `pnpm lint` — Oxlint.

## Expanding the Oxlint configuration

Type-aware lint rules are enabled (`oxlint-tsgolint`); edit `.oxlintrc.json`.
See https://oxc.rs/docs/guide/usage/linter/rules.
