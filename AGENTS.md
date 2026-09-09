## Effect development

When writing or reviewing Effect code:

- Read `repos/effect/LLMS.md` first.
- Use `repos/effect` as the primary source for current Effect APIs and idioms.
- Prefer patterns found in the Effect source and tests over guesses based on memory.
- Do not import code from `repos/effect`; use the installed `effect` package instead.
- Keep application code under `src/` and vendored reference code under `repos/`.
