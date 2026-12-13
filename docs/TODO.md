# TODO

Open work. **[Agent]** items a coding agent can do. **[Operator]** items need the owner.

## Operator

- [x] **[Operator]** Confirm or change drafts D1 to D9 in `docs/SPEC.md` section 4.
- [x] **[Operator]** Confirm the copyright holder name for `LICENSE.md` ("KIFF
      Collective").
- [x] **[Operator]** Approve `AGENTS.md`.
- [x] **[Operator]** M0 deploy of both apps to `workers.dev`.
- [x] **[Operator]** Push the repo to GitHub so CI runs (branch `main` or `master`).
- [x] **[Operator]** Provide a custom domain (or test subdomain) on Cloudflare before M1
      (D15). `kiff.website`.
- [x] **[Operator]** Set the production values and deploy (the agent is not allowed to
      write secrets or deploy):
      `void secret put AUTH_COOKIE_DOMAIN=kiff.website` and `pnpm run deploy` in
      `apps/auth-server`; `void secret put BOUNCER_AUTH_URL=https://auth.kiff.website`,
      `void secret put BOUNCER_APP_URL=https://demo.kiff.website` and `pnpm run deploy` in
      `apps/demo-app`. Then sign in on auth.kiff.website and open demo.kiff.website.
- [x] **[Operator]** Push to GitHub and check the new CI `smoke` job.
- [x] **[Operator]** Deploy M3: `pnpm run deploy` in `apps/auth-server` (applies the
      `apikey` and `audit_event` migration), then in `apps/demo-app`. No new secrets.
- [x] **[Operator]** Deploy M4: `void secret put AUTH_OAUTH_RESOURCES=https://demo.kiff.website`
      and `pnpm run deploy` in `apps/auth-server` (applies the OAuth migration), then
      `pnpm run deploy` in `apps/demo-app`.
- [ ] **[Operator]** Later: remove the `AUTH_SETUP_TOKEN` secret from `auth-server`. The
      bootstrap administrator exists, so it unlocks nothing.
- [ ] **[Operator]** Later (usage and billing, SPEC 18, before U3): choose the payment
      provider, and whether it must be a merchant of record. Candidates are in
      `docs/research/quotas-and-billing.md`; none is selected.
- [ ] **[Operator]** Later (before any provider takes money): with an accountant or
      adviser, settle VAT registration abroad and whether a merchant of record removes
      it, who is the seller on the invoice, refund and consumer rights terms, and the
      provider's acceptable use rules for each product (SPEC 18 open items).
- [ ] **[Operator]** Later (metrics, SPEC 19, before a browser tracker or per-account
      sharing goes live): with an adviser, confirm whether identifier-free server counts
      need consent; whether cookieless trackers that hash IP and user agent daily need a
      banner or count as personal data in the UK and EU, and whether `Sec-GPC` and `DNT`
      are enough; what privacy notices KIFF-run services need; Cloudflare's data
      processing terms; and browser store rules if an extension ever collected data.
      None of these is settled (D45).
- [ ] **[Operator]** Later (metrics S5, optional): decide whether to trial Traks, and
      provide a separate Cloudflare account for it (D42, D43).
- [ ] **[Operator]** Later: choose an email provider (for example Cloudflare Email or
      Resend) so invitations and email verification can be sent (DECISIONS 2026-11-08).
- [x] **[Operator]** Outside identity linking (SPEC 17): confirm or change proposed
      decisions D17 to D25, answer the open questions in SPEC 17, and say whether M6 is
      part of v1. All confirmed; M6 is in v1 (D26 to D28 from the answers).
- [x] **[Operator]** Before M6 S3: Better Auth cannot do atproto OAuth (DPoP, pushed
      authorization requests). Approve atproto's own OAuth client library as a new
      dependency, or defer Atmosphere past v1. Approved `@atcute/oauth-node-client`
      (2026-11-21), which runs on Workers.
- [x] **[Operator]** M6 S1 in production: create a Google OAuth client and a GitHub OAuth
      app with the redirect URIs `https://auth.kiff.website/api/auth/callback/google` and
      `.../callback/github`, put their values in Infisical `prod:/bouncer`, then accept an
      invitation with each and sign in again with it. Done 2026-12-08; an agent loaded the
      secrets (`pnpm run secrets push`) and deployed.
- [x] **[Operator]** Set `AUTH_OAUTH_RESOURCES=https://demo.kiff.website` again on
      `auth-server` (2026-12-08). It was missing from the Worker.
- [ ] **[Operator]** Check that a demo.kiff.website access token carries the
      `https://demo.kiff.website` audience: sign in to demo.kiff.website through OAuth and
      call its API with the Bearer token. An agent cannot get a production token alone.
      Steps: `docs/guides/m4-token-check.md`.
- [x] **[Operator]** M6 S3 on auth.kiff.website: sign in with a Bluesky account through an
      invitation, sign in again, link Bluesky to another account and remove it. All five
      steps passed with real Bluesky accounts (2026-12-09).
- [x] **[Operator]** Mastodon allowlist (D28): `mastodon.social` only (2026-12-09).
- [ ] **[Operator]** Before M6 S4: the allowlist of IndieAuth domains (D28).
      For an IndieAuth test identity, see `docs/guides/indieauth-testing.md`.
- [x] **[Operator]** M6 S5 on auth.kiff.website: sign in with a mastodon.social account
      through an invitation, sign in again, link it to another account, be refused a
      second link of an account already used, and remove it. The owner tested the feature
      in production and every step passed (2026-12-10).
- [ ] **[Operator]** First release (D12), steps in `docs/guides/releasing.md`: create the
      `npm` GitHub environment, stage publish and approve `0.1.0`, set the npm package
      settings.
- [ ] **[Operator]** After the first release: set the trusted publisher on both packages,
      then release `0.1.1` within 2 days and check that npm shows provenance.
- [ ] **[Operator]** When the next app joins the auth server (Paparazzi): set
      `AUTH_OAUTH_RESOURCES` to the `appid=origin` form, for example
      `demo=https://demo.kiff.website,paparazzi=https://paparazzi.kiff.website`, so each
      audience carries its app's scopes as its allowlist (D49). Rows are seeded with the
      plugin's merge mode, so the existing demo resource row picks up its allowlist on the
      next deploy; nothing needs re-creating.
- [ ] **[Operator]** Paparazzi P3 in production: set `AUTH_OAUTH_DCR=public` on
      `auth-server` (the Cloudflare secrets API or `pnpm run secrets push`) and deploy.
      Local dev and CI already run with it; production stays closed until this is done.
      No migration: the plugin's tables are unchanged.

- [ ] **[Operator]** Billing server (U1), when wanted: deploy it by
      `docs/guides/billing-server.md`.
- [ ] **[Operator]** Billing server, before it faces untrusted load: add a rate limit
      rule for its `/v1` routes in Cloudflare. The app has none.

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
- [x] **[Agent]** Void's `defineAuth` accepts the API key, organization, JWT and OAuth
      provider plugins and `advanced.crossSubDomainCookies`. All checked (M1, M3, M4);
      cross-subdomain cookies work on kiff.website.
- [ ] **[Agent]** Void builds the Better Auth instance per request and uses Drizzle on D1
      (SPEC 11).
- [x] **[Agent]** Void route files accept plain Hono middleware (for
      `requirePermission`).
- [x] **[Agent]** Void page actions already check `Origin`, or not (SPEC 11). They do,
      for browser posts; requests with no `Origin` pass.
- [x] **[Agent]** M3: build the organization plugin's access control from `core`'s
      catalog and role map (D3), so Better Auth and the kit share one definition.
- [ ] **[Agent]** Audit role changes too (SPEC 12). M3 covers key create and revoke only.
- [x] **[Agent]** Better Auth access tokens and RFC 9068: `typ: at+jwt`, claim hooks for
      roles and the machine token marker. JWTs carry `typ: at+jwt` when the request names
      a `resource`; claims are added through the provider's `extensions` hook.
- [x] **[Agent]** Whether org roles feed API key permissions automatically. They do not;
      the auth server intersects them at verify time.
- [x] **[Agent]** Better Auth's API key plugin can issue keys with the `bnc_` prefix
      (D16). Its header setting only matters for session mocking, which is off; keys are
      verified server-side through `auth.api.verifyApiKey`.
- [x] **[Agent]** Better Auth's access control statements object is light enough for
      Worker bundles, or `core` must stay independent of it. `core` stays independent;
      only `auth-server` imports Better Auth's access control (M3).
- [x] **[Agent]** Whether the OAuth provider fetches its own URL, needing
      `global_fetch_strictly_public`. It does not: its only outbound fetch is back-channel
      logout, which is not configured.
- [ ] **[Agent]** Organization choice during OAuth sign-in (the provider's `postLogin`
      page). Today a token acts for the active organization, or the only one; a person in
      several organizations with none active gets a token with no role permissions.
      Done in P3 (D56): the consent page bounces such a person to `/choose-organization`,
      which sets the active organization and continues.
- [x] **[Agent]** Both apps start under `vp dev` in CI and share cookies on `localhost`
      (D11). Verified on Windows and in CI (Linux).
- [x] **[Agent]** Outside identity linking (SPEC 16, 17): check each VERIFY item against
      current Better Auth, atproto, IndieAuth and Mastodon docs before M6 starts: account
      linking coverage (D19), the email auto-link default (D20), upstream token storage
      (D24), atproto OAuth support, IndieAuth discovery, Mastodon app registration, and
      whether the latest Better Auth covers it (D8). Results in SPEC 17 "Checked facts".
- [x] **[Agent]** Raise Better Auth and its plugins to the latest stable release (D8):
      `1.7.18` to `1.7.27`, then `1.7.29` (2026-12-01). `check`, `test` and the smoke
      scripts pass.
- [x] **[Agent]** M6: add a unique index on `account (providerId, accountId)`. Better
      Auth checks the pair in code only (D18). Check that Void's schema generation keeps
      it. Hand-written migration; `void db generate` keeps it (DECISIONS 2026-12-01).
- [ ] **[Agent]** D27 for a different address: accept an invitation with an account whose
      email is not the invited one. Better Auth's `acceptInvitation` and `getInvitation`
      refuse that, so it needs Bouncer's own accept (DECISIONS 2026-12-08). Only if the
      operator wants it.
- [x] **[Agent]** Offer outside sign-in during an OAuth authorization (the login page
      with a signed query). S1 shows email and password only there. Done in P3 (B4): the
      signed query travels in the `bouncer_oauth_resume` cookie and the callback lands on
      `/login?resume=1`; no user is created on that path (D21).
- [ ] **[Agent]** Find out why `getOAuthState()` reads null in Better Auth's database
      hooks under Void (DECISIONS 2026-12-01), and report it upstream if it is a Better
      Auth or Void bug. S1 uses a cookie instead, so nothing waits on it.
- [x] **[Agent]** M6 S3: prove the atproto callback (token exchange, `sub` re-resolved
      to the same authorization server) on Workers. Proven against the mock network, then
      against real Bluesky by the operator's sign-in (2026-12-09).
- [ ] **[Operator]** Upstream candidate: the atproto plugin (`server/atproto-plugin.ts`)
      for the Better Auth ecosystem (PR better-auth/better-auth#9565 is Node-only). The
      operator files anything upstream by hand.
- [ ] **[Agent]** Open registration refusals from `middleware/01-oauth-gate.ts` answer
      before the plugin's rate limit, so they are not counted (PR 22 review, low). They
      write nothing. A Cloudflare rate limit rule on `/api/auth/oauth2/register` would
      cover them.
- [ ] **[Agent]** An `offline_access` refresh after the session is deleted (sign-out,
      expiry) finds no active organization, so a person in several organizations gets a
      token with no role claims (PR 22 review, low). A fix has to store the chosen
      organization with the refresh token.
- [x] **[Agent]** A public client's authorization with no `resource` is refused with
      `invalid_target` (D57, owner's decision 2026-12-10), so the code exchange and refresh
      cannot name an audience the person never saw.
- [ ] **[Agent]** On each session: check npm for a newer stable `better-auth` and raise
      it with its plugins (D8).
- [ ] **[Agent]** File the two Void issues in `docs/ISSUES.md` upstream, with the
      operator's go-ahead.
- [ ] **[Agent]** Read the Worker service binding docs for the kit's custom fetcher.
- [x] **[Agent]** Evaluate the community audit log plugin for Better Auth. Not used: one
      small `audit_event` table written by the key service needs no new dependency, and
      Better Auth's key endpoints are disabled so the service sees every change.
- [x] **[Agent]** Evaluate npm provenance for releases from CI. Used: trusted publishing
      generates it for a public package from a public repository (DECISIONS 2026-12-10).
- [ ] **[Agent]** Root files (`docs/`, `*.md`, `.github/`, root `package.json`) are not
      covered by any workspace's `vp check`. Decide whether to add a root format check.
- [x] **[Agent]** Usage and billing U0 (SPEC 18, D39): VERIFY in the Void docs whether an
      app can define its own Durable Object class. It can (DECISIONS).
- [x] **[Agent]** Usage and billing U1: the billing server with the manual adapter.
- [ ] **[Agent]** Metrics S1 (SPEC 19, `docs/roadmap/metrics.md`): `packages/metrics` is
      built under the proposed name. Open: the "Done when" needs an app with no outbound
      call and a write to real Analytics Engine (S2).
- [ ] Metrics: the operator confirms the package name (D44). It is `private` until then,
      and publishing it also needs adding to the release workflow.
- [x] **[Agent]** Metrics: VERIFY before S1 whether Analytics Engine samples data at high
      volume. It does (DECISIONS 2026-12-13).
- [ ] **[Agent]** Metrics: VERIFY before S3 whether Cloudflare Web Analytics supports custom
      events and how long it keeps data (research report, marked unverified).
