# AGENTS.md

Session rules for coding agents working on Bouncer.

## Read first, in this order

1. `docs/SPEC.md`: the contract. It wins over `docs/TECH_STACK.md` where they conflict.
2. `docs/roadmap/v1.md`: the current milestone.
3. `docs/TODO.md`: open work. Pick **[Agent]** items only.
4. `docs/DECISIONS.md`: choices already made. Do not reopen them without asking.
5. `docs/TECH_STACK.md`: the shared stack, especially section 9 (known traps).
6. `docs/ISSUES.md` and `docs/REFERENCES.md` when touching the related area.

## Rules

- This is a pnpm workspace. Use `pnpm`, never `npm` or `yarn`. Commit `pnpm-lock.yaml`.
  Ranges in `package.json` are fine, except Better Auth and its plugins, which share one
  exact version.
- Ask before adding any dependency. `core` has none. `kit` has only `jose`.
- `core` imports nothing. `kit` imports `core` only. Nothing imports `auth-server`.
- Business logic in `auth-server` lives in `server/services/*`.
- Anything marked VERIFY is checked against current official docs before it is relied
  on. Record the result in `docs/DECISIONS.md` and tick it in `docs/TODO.md`.
- When simplicity and correctness conflict, flag the tradeoff in a comment and in the
  reply. Never pick silently.
- Never log keys, tokens or cookies. Tests never call real services; mock `fetch`.
- Before finishing: `pnpm -r run check` and `pnpm -r run test` pass.
- Run `pnpm check` to type-check, lint and test in one command, instead of running each tool separately.
- Commit only when asked. Never publish to npm from a local machine.
