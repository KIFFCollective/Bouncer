# Contributing to Bouncer

Thanks for helping. Bouncer is a small volunteer project, so please open an issue before
starting anything larger than a bug fix. We cannot promise to review or merge a change, or
when.

Security problems do not go in issues. See [SECURITY.md](SECURITY.md).

## Setup

You need Node.js 24.22+ or 26.12+ and pnpm. No cloud account or secret store is needed to
develop or to run the tests.

```sh
pnpm install
pnpm check   # types, lint, format and tests
pnpm build
```

`pnpm fix` fixes formatting. To run the apps, see "Run it locally" in the
[README](README.md).

## Before you open a pull request

- `pnpm check` and `pnpm build` pass.
- New behaviour has a test. Tests mock `fetch` and never call a real service.
- A database change comes with its migration, committed.

## Rules

These are the rules from [AGENTS.md](AGENTS.md) in plain words. They apply to people and
to coding agents.

- Use `pnpm`, not `npm` or `yarn`, and commit `pnpm-lock.yaml`. Versions use caret ranges
  unless `docs/DECISIONS.md` records a reason for an exact pin.
- Ask before adding a dependency. `packages/core` has none and `packages/kit` has only
  `jose`.
- `core` imports nothing, `kit` imports only `core`, and nothing imports the auth server.
- Business logic in the auth server lives in `server/services/`.
- `docs/SPEC.md` is the contract. Choices in `docs/DECISIONS.md` are settled; ask before
  reopening one.
- If something is marked VERIFY, check it against current official documentation before
  relying on it, and record the result in `docs/DECISIONS.md`.
- If the simple way is less correct, say so in a comment and in the pull request.
- Never log keys, tokens or cookies.

## License of contributions

By contributing you agree that your contribution is licensed under the MIT license, like
the rest of the project. See [LICENSE.md](LICENSE.md).
