# Decisions

One dated line per non-obvious choice, newest at the bottom. IDs refer to `docs/SPEC.md`
section 4.

- 2026-11-07: Where SPEC and TECH_STACK conflict, SPEC wins. TECH_STACK was copied from a
  single web app project.
- 2026-11-07: pnpm workspaces instead of npm, because the repo holds several packages
  (D7). Added TECH_STACK modules 8.5 and 8.6.
- 2026-11-07: Void native apps with Svelte pages for `auth-server` and `demo-app`; this
  settles the Hono question, since Void routes run on Hono (D6).
- 2026-11-07: Better Auth's OAuth provider plugin instead of `mcp()`, overriding
  TECH_STACK 8.2 (D10).
- 2026-11-07: CI runs demo-app smoke scripts against a local auth-server, overriding the
  TECH_STACK rule that smoke scripts never run in CI (D11).
- 2026-11-07: Publish to public npm as `@kiffcollective/bouncer-core` and
  `@kiffcollective/bouncer-kit`; `@kiff` was taken (D12).
- 2026-11-07: MIT license for the whole repo, so bundling `kit` places no obligations on
  apps (D13).
- 2026-11-07: CSRF protection is an Origin check inside `kit.verify()` for
  cookie-authenticated writes. `SameSite` does not separate sibling subdomains (D14).
- 2026-11-07: M0 deploys to `workers.dev`; a custom domain is required before M1 (D15).
- 2026-11-07: Operator confirmed D1 to D9.
- 2026-11-07: M0 pins the TECH_STACK versions (Void `1.4.0`, Vite+ `1.4.0`, Svelte
  `5.57.2`, TypeScript `7.0.2`) even though Void `1.6.2` and Vite+ `1.5.0` exist. Upgrades
  follow the upgrade policy, one at a time.
- 2026-11-07: pnpm pinned at `12.16.1` (the installed version). Checked: install with
  `allowBuilds`, `vp check` (type errors caught across the workspace link), `vp test`,
  `vp pack` plus `pnpm pack` (`publishConfig` and `workspace:*` applied), app `vp build`,
  and both apps serving pages under `vp dev`. Findings recorded in TECH_STACK 8.5, 8.6
  and traps 9.10 to 9.13.
- 2026-11-07: One `vite.config.ts` per workspace instead of a shared root one. Each
  workspace runs `vp` from its own folder, so a root config would not be picked up.
- 2026-11-07: Dev ports 5180 (auth-server) and 5181 (demo-app), inspector ports 9240 and
  9241, set through the undocumented `VOID_INSPECTOR_PORT` (docs/ISSUES.md).
- 2026-11-07: `core` exports a small `parsePermission()` so M0 has a real unit test and
  scope parsing has one home.
- 2026-11-07: CI actions pinned to exact tags: checkout `v7.0.1`, setup-node `v7.1.0`,
  pnpm/action-setup `v6.1.0` (`v6.1.1` was under two weeks old). Node 24 in CI.
- 2026-11-07: M0 deployed. Both apps answer `/api/health` and render their pages on
  `workers.dev`, deployed from their own folders with `pnpm run deploy`. The deploy
  writes the Cloudflare account ID and Worker name into each `void.lock.json`, which is
  committed per TECH_STACK.
- 2026-11-08: Invite-only sign-up proves the address with the invitation link, not by
  sending email. The administrator shares `/sign-up?invitation=<id>`; the user create
  hook accepts the sign-up only if that id is a pending, unexpired invitation for the same
  address, and then marks the email verified. Knowing that an address was invited is not
  enough. Email verification through a provider comes later; the operator will set it up.
- 2026-11-08: The bootstrap administrator is marked verified with no proof. Whoever signs
  up first with `AUTH_BOOTSTRAP_EMAIL` becomes the administrator, so the operator signs up
  right after the first deploy. A one-time setup secret would close this gap later.
- 2026-11-08: Users from open sign-up stay unverified, so the account page does not list
  invitations for them (Better Auth refuses it, TECH_STACK trap 15).
- 2026-11-08: Checked in M1: Void's `defineAuth` accepts the organization and JWT plugins,
  database rate limit storage and a per-request options function; `void db generate`
  emits all their tables (including `invitation`, `jwks`, `rateLimit`) for D1. API key and
  OAuth provider plugins are not yet checked. `scripts/smoke-m1.ts` passes against local
  dev. Cross-subdomain cookies are configured but untested until the custom domain exists.
- 2026-11-08: The bootstrap administrator signs up with a one-time setup token
  (`AUTH_SETUP_TOKEN`, at least 32 characters), replacing the "first to sign up wins" gap
  above. The bootstrap address is refused without it in every sign-up mode, because that
  address alone grants organization powers. The token is typed into `/sign-up?setup`,
  never put in a URL, and compared in constant time on SHA-256 hashes. It is one-time
  because emails are unique; the account page tells the administrator to remove it.
- 2026-11-08: M0 done. The repo is on GitHub (`KIFFCollective/Bouncer`) and CI is green
  on `main` after the clean-checkout fix for `void prepare` (docs/ISSUES.md).
- 2026-11-08: M1 code deployed to `workers.dev`. The bootstrap administrator signed up
  with the setup token. The operator keeps `AUTH_SETUP_TOKEN` set for now; removing it is
  a later cleanup item in `docs/TODO.md`.
