# TODO

Open work. **[Agent]** items a coding agent can do. **[Operator]** items need the owner.

## Operator

- [x] **[Operator]** Confirm or change drafts D1 to D9 in `docs/SPEC.md` section 4.
- [x] **[Operator]** Confirm the copyright holder name for `LICENSE.md` ("KIFF
      Collective").
- [x] **[Operator]** Approve `AGENTS.md`.
- [x] **[Operator]** M0 deploy of both apps to `workers.dev`.
- [x] **[Operator]** Push the repo to GitHub so CI runs (branch `main` or `master`).
- [ ] **[Operator]** Provide a custom domain (or test subdomain) on Cloudflare before M1
      (D15).
- [ ] **[Operator]** Later: remove the `AUTH_SETUP_TOKEN` secret from `auth-server`. The
      bootstrap administrator exists, so it unlocks nothing.
- [ ] **[Operator]** Later: choose an email provider (for example Cloudflare Email or
      Resend) so invitations and email verification can be sent (DECISIONS 2026-11-08).
- [ ] **[Operator]** Later: add an npm automation token for `@kiffcollective` to CI
      secrets before the first release (D12).

## Agent

VERIFY items. Each one gets a `docs/DECISIONS.md` line when checked.

- [x] **[Agent]** Void and Vite+ run inside a pnpm workspace (TECH_STACK 8.5).
- [x] **[Agent]** `void deploy` works from an app subfolder.
- [ ] **[Agent]** Before others use `auth-server` as a template: `void.lock.json` now
      holds the operator's Cloudflare account ID. Decide how a new deployer replaces it.
- [x] **[Agent]** pnpm version to pin, how to install it without Corepack, and the
      setting name for allowed build scripts (TECH_STACK 8.5, 9.10).
- [x] **[Agent]** `vp pack` builds the libraries and removes `.ts` import extensions
      (TECH_STACK 8.6).
- [ ] **[Agent]** Void's `defineAuth` accepts the API key, organization, JWT and OAuth
      provider plugins and `advanced.crossSubDomainCookies`.
- [ ] **[Agent]** Void builds the Better Auth instance per request and uses Drizzle on D1
      (SPEC 11).
- [ ] **[Agent]** Void route files accept plain Hono middleware (for
      `requirePermission`).
- [ ] **[Agent]** Void page actions already check `Origin`, or not (SPEC 11).
- [ ] **[Agent]** Better Auth access tokens and RFC 9068: `typ: at+jwt`, claim hooks for
      roles and the machine token marker.
- [ ] **[Agent]** Whether org roles feed API key permissions automatically.
- [ ] **[Agent]** Better Auth's access control statements object is light enough for
      Worker bundles, or `core` must stay independent of it.
- [ ] **[Agent]** Whether the OAuth provider fetches its own URL, needing
      `global_fetch_strictly_public`.
- [ ] **[Agent]** Both apps start under `vp dev` in CI and share cookies on `localhost`
      (D11). Locally on Windows both start side by side.
- [ ] **[Agent]** Read the Worker service binding docs for the kit's custom fetcher.
- [ ] **[Agent]** Evaluate the community audit log plugin for Better Auth.
- [ ] **[Agent]** Evaluate npm provenance for releases from CI.
- [ ] **[Agent]** Root files (`docs/`, `*.md`, `.github/`, root `package.json`) are not
      covered by any workspace's `vp check`. Decide whether to add a root format check.
