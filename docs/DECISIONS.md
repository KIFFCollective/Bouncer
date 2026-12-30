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
- 2026-11-12: Custom domain is `kiff.website` (D15). `auth.kiff.website` and
  `demo.kiff.website` are Cloudflare Custom Domains on the two Workers, added with
  `void domain add`. Custom Domains, unlike routes, can be fetched by another Worker on the
  same zone (Cloudflare docs, "Custom Domains", "Worker to Worker communication"), so the
  kit reaches auth with plain `fetch` and needs no service binding yet.
- 2026-11-12: `void domain add` updates `void.lock.json` but not `void.config.ts`, which
  states `routes` explicitly (TECH_STACK trap 17). The domains are listed in both apps'
  `void.config.ts` so the next deploy keeps them (docs/ISSUES.md).
- 2026-11-12: Checked: Void page actions already reject cross-origin browser posts with
  403, but allow requests with no `Origin` (Void 1.4.0 docs, "Authentication and origin
  checks"; confirmed by `smoke-m2.ts`). The kit's Origin check is a second layer for page
  actions and the only layer for routes.
- 2026-11-12: Checked: Void route files accept plain Hono middleware before the handler
  (Void 1.4.0 docs, `guide/server-routing.md`). `requirePermission` is typed by shape, so
  `kit` still has no Hono dependency, not even an optional peer (narrower than D9).
- 2026-11-12: Sessions become principals on the auth server, at `GET /api/principal`
  (`PRINCIPAL_PATH` in `core`). The kit forwards only the session cookie, never the app's
  other cookies. Auth owns the role to permission mapping, so apps never compute it (D4).
- 2026-11-12: A session acts for the active organization, or for the user's only
  organization when none is active. With several organizations and none active, the
  principal has no roles. Users switch with Better Auth's `organization/set-active`.
- 2026-11-12: The kit exposes `authenticate()` (principal or error code) beside `verify()`
  (principal or null), so apps and middleware can tell 401, 403 and 503 apart. Results are
  memoized per `Request` object, so middleware and handler share one auth call.
- 2026-11-12: Until M3 and M4, an `x-api-key` or Bearer credential always fails with
  `invalid_credential` and never falls through to the cookie (SPEC 9, rule 2).
- 2026-11-12: The role map in `core` covers app permissions only (`demo:read`,
  `demo:write`). Organization management still uses Better Auth's default organization
  roles. Wiring `core`'s statements into the organization plugin's access control is left
  for M3, when API key permissions need it (docs/TODO.md).
- 2026-11-12: `demo-app` takes `zod` `4.6.7` for its page action validator, as SPEC 6
  lists for both Void apps. Its auth server URL and own origin are required env values
  (`BOUNCER_AUTH_URL`, `BOUNCER_APP_URL`), set with `void secret put`, with no defaults.
- 2026-11-12: Checked locally on Windows: both apps run under `vp dev` and share the
  session cookie on `localhost` (cookies ignore ports). `smoke-m1.ts` and `smoke-m2.ts`
  pass. The CI `smoke` job runs both on each push; first CI run not yet seen.
- 2026-11-12: The principal carries the user's display `name` (null for org-owned keys
  and machine tokens), but no email or other personal details: apps that need more ask
  the auth server. `id` stays the only key for app data. The kit reads a missing `name` as
  null, so an older auth server does not break apps; a `name` of the wrong type still
  fails the whole principal.
- 2026-11-12: Operator confirmed on kiff.website: signing in on auth.kiff.website shows
  the principal on demo.kiff.website, so the parent-domain cookie works.
- 2026-11-12: M2 done. The CI `smoke` job is green: both apps start under `vp dev` on
  Linux and share the session cookie on `localhost` (D11). The operator redeployed both
  apps and the display name shows on demo.kiff.website.
- 2026-11-12: D16. API keys move from `x-api-key` to `Authorization: Bearer`, telling
  them apart from access tokens by the `bnc_` prefix. Asked for by the operator: `Bearer`
  is the standard scheme and `x-api-key` is only a convention. Docs changed now; the kit
  still has the old `x-api-key` branch (it fails closed) until M3 replaces it.
- 2026-11-13: Dependency rule relaxed at the operator's request: the lockfile fixes exact
  versions and `package.json` may use ranges, because these libraries move quickly.
  Better Auth and its plugins stay on one exact version (TECH_STACK 8.1). Updated in
  TECH_STACK, AGENTS.md and SPEC 6.
- 2026-11-13: API keys use `@better-auth/api-key` `1.7.18` (operator approved), pinned
  to match `better-auth`. Since Better Auth 1.7 the plugin is a separate package. Checked
  in its source: `verifyApiKey` is server-only, the key header setting only matters for
  session mocking (left off), and keys are stored as a SHA-256 hash plus the first six
  characters.
- 2026-11-13: Two key configurations: `default` for user-owned keys and `org` for
  organization-owned keys, both with the `bnc_` prefix. A user key records the
  organization it acts for in its metadata, and at verify time its permissions are
  intersected with the owner's current role there (SPEC 10). Org roles do not feed key
  permissions on their own; the plugin keeps them separate.
- 2026-11-13: The plugin's default per-key rate limit is 10 requests a day. Set to 1000
  a minute. Every verify writes the key row (request count), so each key-authenticated
  request costs one D1 write. Accepted for v1; `deferUpdates` needs a background task
  handler.
- 2026-11-13: Better Auth's HTTP endpoints for keys (`/api-key/*`) are in `disabledPaths`.
  Keys are only created, listed and revoked through the auth server's keys page and its
  services, which check permissions and write the audit trail. `auth.api` calls still
  work.
- 2026-11-13: Keys are created through `POST /api/keys`, not a page action, because the
  full key must reach the browser once and Void ignores data returned from page actions
  (Void 1.4.0 `handlePageMutation`). The route checks the exact origin itself, because
  Better Auth trusts every `*.kiff.website` origin.
- 2026-11-13: Organization roles are built from `core`'s catalog and role map plus Better
  Auth's default organization statements and an `apiKey` statement (owners and admins
  manage organization keys). This settles D3 for the auth server.
- 2026-11-13: The audit trail is our own `audit_event` table (Drizzle via `void/db`), not
  the community audit log plugin: one table, no new dependency. It covers key create and
  revoke; role changes are a TODO.
- 2026-11-13: `ErrorCode.RateLimited` (`rate_limited`, HTTP 429) added for keys that hit
  their rate limit.
- 2026-11-13: M3 done. CI `smoke` job green with `smoke-m3.ts`. The operator deployed
  both apps, created a key on auth.kiff.website, called demo.kiff.website with it, and
  saw it refused after revoking.
- 2026-11-13: The OAuth provider is `@better-auth/oauth-provider` `1.7.18` (operator
  approved), pinned to match `better-auth`. The kit takes `jose` `6.2.15` (D9). Checked in
  the provider's source: access tokens are JWTs with `typ: at+jwt` when the request names
  a `resource`, opaque otherwise; a machine token's `sub` is its client id; the only
  outbound fetch is back-channel logout (not configured), so no
  `global_fetch_strictly_public`.
- 2026-11-13: The issuer is the auth server's origin (`https://auth.kiff.website`), not
  `<origin>/api/auth`. With the default, OpenID discovery would live at
  `/api/auth/.well-known/openid-configuration`, which Void forwards to Better Auth, where
  that endpoint is server-only. With the origin as issuer, both discovery documents are
  root paths that `routes/.well-known/[...path].ts` serves. Kits set `issuer` to the auth
  origin. Changes SPEC 11.
- 2026-11-13: Token audiences come from `AUTH_OAUTH_RESOURCES` (a list of app origins).
  The provider requires clients to be linked to each resource they request.
- 2026-11-13: Access tokens live 15 minutes (D5). User tokens carry `name`, `org_id`,
  `roles` and `entitlements` (the role's permissions), added through the provider's
  `extensions` access-token claims hook, which also receives the session id; the kit
  intersects scopes with `entitlements`. Machine tokens carry `bouncer_machine: true` and
  get only their admin-assigned `client_credentials_scopes`; the kit requires
  `sub === client_id` for them.
- 2026-11-13: Clients and resources are managed only by the bootstrap administrator
  (`clientPrivileges`, `resourcePrivileges`); the provider's default lets any signed-in
  user create clients. Dynamic client registration stays off. Clients are created through
  `POST /api/clients` so the secret is shown once.
- 2026-11-13: The OAuth sign-in and consent steps post native HTML forms, because the last
  redirect goes to another origin and Void's client uses `fetch`, which cannot follow it.
  Void's `withValidator` only reads JSON, so those actions read the form with Hono's
  `parseBody()` and check it with zod.
- 2026-11-13: The provider's authorize step needs a `Request` on the context. Server
  calls that continue an authorization (sign-in, consent) pass a JSON `Request` that
  matches the body, because Better Auth reads the body from it. With a request attached,
  refusals come back as error responses, not thrown errors; the service handles both.
- 2026-11-13: Consent is asked again when a client requests a different resource. Web
  clients need `https` redirect URIs on a real host; `localhost` and `127.0.0.1` are
  refused for them.
- 2026-11-21: Outside identity linking added to SPEC as proposed D17 to D25 and section
  17, with milestone M6 (proposed). The operator confirmed the concept; the decisions,
  provider details and milestone are not confirmed. Its VERIFY items are listed in SPEC
  16 and not yet checked.
- 2026-11-21: Operator confirmed D17 to D25 and put M6 (outside identity linking) in v1.
  Answers to SPEC 17's open questions became D25 (audit log only, no session field), D26
  (some roles, starting with organization owner, need two or more sign-in methods), D27
  (an invited person with an existing account can accept and link) and D28 (allowlist
  for Mastodon instances and IndieAuth domains, empty by default).
- 2026-11-21: D8 changed by the operator: Better Auth and its plugins track the latest
  stable release instead of Void's bundled version, so Bouncer does not fall behind
  Better Auth features. Possible because Void 1.4.0 declares `better-auth: ^1.7.11` and
  pnpm installs one copy, which Void uses too.
- 2026-11-21: Better Auth and its plugins raised from `1.7.18` to `1.7.27`, the latest
  stable release (D8). pnpm keeps one `better-auth` copy, used by Void too. `check` and
  `test` pass; the CI smoke job covers the rest.
- 2026-11-21: Checked in Better Auth `1.7.27` source (D19): outside identities fit the
  `account` table, `providerId` as issuer and `accountId` as subject, so no custom table.
  The table has no unique index on the pair; Better Auth checks it in code. M6 adds the
  index.
- 2026-11-21: Checked (D20): implicit linking by email is on by default. M6 sets
  `account.accountLinking.disableImplicitLinking: true`. Explicit `linkSocial` refuses a
  different email by default, so M6 sets `allowDifferentEmails: true`; that is safe only
  with implicit linking off and a live session required (D22). It also requires the
  provider to be trusted or to report a verified email, so enabled providers go in
  `trustedProviders`.
- 2026-11-21: Checked (D22): unlinking needs a fresh session and refuses the last account
  unless `allowUnlinkingAll` is set (default false). Email/password is an account row
  (`credential`), so it counts as a method.
- 2026-11-21: Checked (D21): OAuth sign-up passes `databaseHooks.user.create.before`.
  `signIn.social` takes `additionalData`, kept in the OAuth state and read with
  `getOAuthState()`, which carries the invitation id.
- 2026-11-21: Checked (D24): Better Auth stores upstream tokens in plain text by default
  and has no option to skip them. M6 clears them in `databaseHooks.account.create.before`
  and `update.before`; every account write in `internal-adapter` goes through those hooks.
- 2026-11-21: Checked: Better Auth has no atproto, IndieAuth or Mastodon provider, and
  `generic-oauth` has no DPoP or pushed authorization requests, both required by the
  atproto OAuth spec. Its DPoP module is for checking incoming tokens only. Atmosphere
  (S3) waits for an operator decision: atproto's client library or defer.
- 2026-11-21: Checked the IndieAuth spec: `indieauth-metadata` discovery, PKCE required,
  `me` and `iss` checks, strict profile URL rules. The issuer is the metadata `issuer`.
- 2026-11-21: Checked the Mastodon docs: per-instance apps through the public
  `POST /api/v1/apps`; PKCE and OAuth server metadata from 4.3.0, so Bouncer supports
  4.3.0 and later; the account from `verify_credentials`, whose `id` is an opaque string
  keyed with the instance host.
- 2026-11-21: Atmosphere (M6 S3) uses `@atcute/oauth-node-client` (operator approved),
  not `@atproto/oauth-client-node`, which is Node-only. A spike outside the repo ran it
  under `workerd`, with and without `nodejs_compat`: handle to DID to PDS, the pushed
  authorization request with DPoP and PKCE against bsky.social, and confidential client
  key generation all worked. The callback is still unproven. Upstream PR
  better-auth/better-auth#9565 adds an atproto plugin but is open since May 2026 and says
  it does not support Workers.
- 2026-11-21: Bouncer writes its own login-only atproto plugin instead of using a
  community one. It keeps no atproto session after the callback (D24), so it needs no
  session store or refresh lock, and it follows D18, D21 and D22. The DID is the
  `accountId`.
- 2026-11-22: CI green on Better Auth `1.7.27` (operator checked), including the
  `smoke-m4.ts` run. This completes the D8 checks for the raise and the M4 CI step.
- 2026-11-26: Dropped `Temporal` from the stack; we do not need it.
- 2026-12-01: Better Auth and its plugins raised from `1.7.27` to `1.7.29`, the latest
  stable (D8; Void `1.4.0` declares `^1.7.11`). `check`, `test` and all four smoke
  scripts pass against local dev. The `1.7.29` "action required" notes
  (`createVerificationValue` and `updateVerificationByIdentifier` may return `null`) do
  not touch current code; the M6 S3 atproto plugin must handle `null` if it uses them.
- 2026-12-01: M4 deployed by the operator. Both discovery documents and the JWKS answer
  on auth.kiff.website, with `demo:read` and `demo:write` in `scopes_supported`.
- 2026-12-01: M6 S1 built. Outside providers are explicit config (D23):
  `AUTH_OUTSIDE_PROVIDERS` lists `google`, `github` or `mock`, each optionally `:signin`,
  `:link` or `:both`; a listed provider without credentials stops the server (fail
  closed). `mock` is Better Auth's `generic-oauth` plugin (part of `better-auth`, no new
  dependency) and only accepts a localhost URL; the smoke test serves it.
- 2026-12-01: Every provider maps the email Better Auth sees to one placeholder
  (`outside-identity@bouncer.invalid`) and `emailVerified: false`. Better Auth looks up an
  unknown outside identity by email before creating a user; with the placeholder that
  lookup never matches, so a provider's email can never select, link or reveal an
  account (D18, D20). `disableImplicitLinking` is also set. Smoke-tested: identities whose
  provider email equals an existing user's get no session.
- 2026-12-01: An outside identity creates a user only when the flow started from the
  sign-up page with an invitation (`requestSignUp` plus `disableImplicitSignUp` on every
  provider), and the `user.create.before` hook accepts a pending invitation whose address
  has no account yet. This holds in `open` sign-up mode too: D21 says an unknown outside
  identity never creates a user by itself. The user takes the invitation's address,
  unverified (D21).
- 2026-12-01: Checked: `getOAuthState()` returned null inside `databaseHooks.user.create.before`
  on the OAuth callback under Void's dev server, though the path was `/callback/:id`.
  Most likely a second copy of Better Auth's request-state module (its state keys are
  per module instance). So the invitation id goes from the sign-up page to the callback
  in an HttpOnly, SameSite=Lax cookie on `/api/auth/` that lasts ten minutes, not in
  `additionalData`. Holding the id is the proof, as on the email form.
- 2026-12-01: Tradeoff, simplicity over D21's "consume the invitation in one step": after
  an outside sign-up the person lands on `/account?invitation=<id>`, which shows the
  invitation (Better Auth only returns it to its recipient), and they press Accept. The
  user is created with no membership until then. A signed-in person opening an
  invitation link lands on the same page (groundwork for D27). Auto-accepting would need
  Better Auth's organization internals or a side effect on a GET.
- 2026-12-01: Better Auth's HTTP endpoints that start an outside flow (`/sign-in/social`,
  `/link-social`, `/sign-in/oauth2`, `/oauth2/link`) are disabled; the pages call
  `auth.api.signInSocial`, which applies the provider modes. The callbacks stay on.
  Outside buttons are not shown during an OAuth authorization (the signed query would
  have to survive the provider round trip); email and password still work there.
- 2026-12-01: Upstream tokens are cleared in `databaseHooks.account.create.before` and
  `update.before` (D24); checked in the local database after the smoke run: no access,
  refresh or ID tokens stored. Creating a non-credential account writes an
  `identity.link` audit entry (D22).
- 2026-12-01: Checked (D18): the unique index on `account (providerId, accountId)` is a
  hand-written migration. Void's generated schema cannot state a two-column unique index
  on a Better Auth table, so the new snapshot leaves it out; `void db generate` afterwards
  reports no changes, so it neither repeats nor drops the index.
- 2026-12-08: M6 S1 deployed (Worker version `6f54f3ed`). Production secrets now live in
  Infisical `prod:/bouncer` and reach the Worker through `apps/auth-server/scripts/secrets.mjs`
  (`pnpm run secrets status` / `push`), copied from Postarella. `AUTH_OUTSIDE_PROVIDERS` is
  set directly (`google,github`), as it is not secret. Void 1.12.2 adds a unique index on
  `oauthClientResource (clientId, resourceId)`, so the deploy needed one generated
  migration; production had no duplicate pairs, and Void saved a D1 restore point first.
  The operator accepted an invitation with Google and with GitHub and signed in again with
  each.
- 2026-12-08: `AUTH_OAUTH_RESOURCES` was missing from the `auth-server` Worker, though M4
  set it. Set again to `https://demo.kiff.website` (operator approved). Not yet checked
  with a real token: that needs a person to sign in through OAuth.
- 2026-12-08: M6 S2 built. Linking (SPEC 17 flow 3) calls Better Auth's
  `linkSocialAccount` from the account page, so a live session and a fresh provider proof
  are both needed (D22); the `account.create.after` hook writes `identity.link`. Removing
  (flow 4) checks D22 and D26 in `server/sign-in-methods.ts`, calls `unlinkAccount` (which
  also needs a session from the last day) and writes `identity.unlink`. Better Auth's
  `/unlink-account` HTTP endpoint is disabled, because its own guard only refuses the last
  account and writes no audit entry. Two removals racing could each pass the check; the
  window is one person's own requests and Better Auth still refuses the last account, so
  the check is not made atomic (simplicity over strictness).
- 2026-12-08: D26 settled (SPEC 4 left it to S2): the role is organization owner, in any
  organization; a method is an `account` row, so a password counts. The rule stops an
  owner removing a method below two and shows owners with fewer a warning on the account
  page. It does not block creating an organization or lock out existing single-method
  owners, because every owner today (including the bootstrap administrator) signed up
  with a password only. Tradeoff: an owner can stay on one method by ignoring the warning.
  Revisit as a hard rule once existing owners have a second method.
- 2026-12-08: D27 built for invitations to the account's own address: the invitation link
  offers "Sign in to accept", and `/login?invitation=<id>` carries the id through
  password and outside sign-in to the account page, where Better Auth's
  `acceptInvitation` applies. Better Auth only lets the invited address see or accept an
  invitation, so an account under another address cannot accept it. Supporting that
  needs Bouncer's own accept outside Better Auth's organization code; left as a TODO
  (simplicity over reach). An outside identity's provider email still never matches an
  invitation (D18, D21).
- 2026-12-09: The operator accepted both M6 S2 choices: D26 warns owners with fewer than
  two sign-in methods and stops them going below two, but does not block them; D27
  covers invitations sent to the account's own address only.
- 2026-12-09: M6 S3 built. `@atcute/oauth-node-client` `3.0.0` (the current major,
  released 2026-12-05; the spike used `2.1.0`) runs the atproto protocol, with
  `@atcute/identity-resolver` `3.0.0` as a direct dependency, because the client takes
  its resolvers from the caller. Both are part of the approved library (2026-11-21). The
  plugin (`server/atproto-plugin.ts`) passes the proven DID to Better Auth's own
  `handleOAuthUserInfo` and `linkOAuthAccount`, so S1 and S2's rules apply unchanged.
  Upstream candidate (the operator files upstream by hand).
- 2026-12-09: Checked (SPEC 17): the library re-resolves the `sub` DID after the token
  exchange, uncached, and refuses it unless it maps back to the authorization server
  that issued the token; it then revokes the tokens. Unit tests and `smoke-m6.ts` prove
  this against a mock Atmosphere network (`scripts/mock-atproto.ts`, which checks DPoP
  proofs, nonces, PKCE and client assertions). Against real Bluesky, production's pushed
  authorization request to bsky.social is accepted; the callback waits on the operator's
  sign-in.
- 2026-12-09: Tradeoff, simplicity over D18's literal key: an Atmosphere identity is
  `providerId: "atproto"`, `accountId: <DID>`, not (authorization server, DID). A DID is
  globally unique and its authorization server changes when the account moves server, so
  storing the server would orphan the link; the server is instead checked at every
  sign-in by the `sub` re-resolution.
- 2026-12-09: Tradeoff, simplicity over SPEC 17's "handle stored for display": the handle
  is not stored. The account page shows the DID; the handle is only typed to start a
  flow and used as a new user's display name.
- 2026-12-09: Production is a confidential client (`private_key_jwt`); its client id is
  `https://auth.kiff.website/api/auth/atproto/client-metadata.json` and the public keys
  are at `.../atproto/jwks.json`. The ES256 key `AUTH_ATPROTO_PRIVATE_KEY` is made by
  `pnpm run secrets gen-jwk` and kept in Infisical `prod:/bouncer` like the other
  provider secrets. Scope is `atproto` only. Local development is a loopback client,
  whose redirect must be `127.0.0.1`; the callback bounces to `localhost`, where the
  cookies are. Where Vite only listens on `::1` (Windows), the smoke test goes to
  `localhost` directly, so CI (Linux) is where the bounce runs.
- 2026-12-09: The library's authorization state (including the DPoP private key) is kept
  for ten minutes in Better Auth's `verification` table as plain JSON, as Better Auth
  keeps its own OAuth state, and consumed atomically on the callback. A signed cookie
  ties the state to the browser that started it. No atproto session is kept (D24).
- 2026-12-09: M6 S3 deployed (Worker version `5cf12d4e`; no migration).
  `AUTH_OUTSIDE_PROVIDERS` is now `google,github,atproto`.
- 2026-12-09: The operator checked M6 S3 on auth.kiff.website with real Bluesky accounts,
  and all five steps passed: sign-up through an invitation, signing in again, linking
  Bluesky to another account, refusing a Bluesky account already linked to another user,
  and removing a link. This proves the atproto callback (the token exchange and the `sub`
  re-resolved to the same authorization server) on Workers, the part the 2026-11-21 spike
  could not run.
- 2026-12-09: D28 allowlist for Mastodon (operator): `mastodon.social` only, for now.
  It is the Worker setting `AUTH_MASTODON_INSTANCES`, empty by default; listing `mastodon`
  in `AUTH_OUTSIDE_PROVIDERS` without it is a startup error. Adding a server is a setting
  change, not code. IndieAuth domains (S4) are still undecided.
- 2026-12-09: M6 S5 built, with no new dependency. `server/mastodon-config.ts` runs the
  protocol with plain `fetch`: read `/.well-known/oauth-authorization-server` (4.3.0 and
  later only; no document means the instance is refused), check the issuer and every
  endpoint are on the instance over https, PKCE S256 and the `profile` scope, register an
  app with `POST /api/v1/apps`, run the authorization code flow with PKCE, read
  `verify_credentials`, then revoke the token (D24). `server/mastodon-plugin.ts` hands the
  account to Better Auth's `handleOAuthUserInfo` and `linkOAuthAccount`, as S3 does, so
  S1 and S2 apply unchanged. State is kept ten minutes in the `verification` table and
  tied to the browser by a signed cookie.
- 2026-12-09: Identity key (D18): `providerId: "mastodon"`, `accountId: "<host>/<account
  id>"`. A Mastodon `id` is only unique on its own server (checked 2026-11-21), so the
  host is part of the key; the smoke test and unit tests give two instances the same id.
  Tradeoff, simplicity over reach: `providerId` is the single value `mastodon`, so one
  person can link one Mastodon account, as with Bluesky. The account page shows
  `<host>/<id>`; the username is only used as a new user's display name and is not stored.
- 2026-12-09: Email. Mastodon returns no verified email, and Bouncer does not ask for the
  `profile:email` scope or read any email. Like every outside identity it maps to
  `outside-identity@bouncer.invalid` (D18, D20), so a second provider, or a Mastodon
  profile, sharing the address of an existing user cannot sign in to or link to that
  account. The new user takes the invitation's address, unverified (D21). Proven in
  `smoke-m6.ts` (another provider with the Mastodon user's email is refused).
- 2026-12-09: Each instance's app (`client_id`, `client_secret`) is a row in the new
  `mastodon_app` table (primary key host and redirect URI; migration
  `20261209035219_strange_outlaw_kid.sql`), with the secret encrypted with Better Auth's
  `symmetricEncrypt` under the auth secret. Never logged or shown. Rotating the auth secret
  makes the stored secrets unreadable; the row is dropped and a new app registered.
  Known limit, simplicity over robustness: if an instance deletes the app, sign-in shows
  that instance's own error page until the row is removed (`DELETE FROM mastodon_app
  WHERE host = ...`). Mastodon has no job that removes unused apps (checked in its
  source), and checking the app on every sign-in would add a request to every login on a
  shared Worker IP. A token request that the instance rejects as `invalid_client` already
  drops the row, so the next attempt registers again.
- 2026-12-09: M6 S5 deployed (Worker version `20052d92`). One migration (`mastodon_app`);
  Void saved a D1 restore point first (bookmark
  `00000016-00000000-0000513c-0a5f9dc54ffb94331cff8c7fbc11ed0d`). `void secret put` was
  unavailable (no Void platform login on this machine), so `AUTH_MASTODON_INSTANCES=mastodon.social`
  and `AUTH_OUTSIDE_PROVIDERS=google,github,atproto,mastodon` were set through the Cloudflare
  secrets API, which is what `void secret put` calls. The value of `AUTH_OUTSIDE_PROVIDERS`
  before was assumed from 2026-12-09's entry, since the Worker does not reveal it.
- 2026-12-09: The operator ran the M4 live token check on auth.kiff.website and
  demo.kiff.website (`docs/guides/m4-token-check.md`), and it passed. M4 is done.
- 2026-12-09: Usage and billing accepted by the operator as planning only, outside v1
  (`docs/research/quotas-and-billing.md`, SPEC section 18, `docs/roadmap/usage.md`). The
  design and the limit kinds are accepted (D29, D30). No payment provider is selected:
  the plan is provider agnostic, the first adapter is `manual`, and the real provider is
  a later, open decision; Polar, Stripe and the others stay candidates in the research.
  The other recommendations that do not depend on a provider are accepted as D31 to D39.
  Postarella stays out unless it decides to host. Tax and legal points are open items
  for later (TODO), not settled.
- 2026-12-09: Metrics accepted by the operator as planning only, outside v1
  (`docs/research/analytics-and-metrics.md`, SPEC section 19, `docs/roadmap/metrics.md`).
  All nine recommendations in the report's section 9 are accepted as D40 to D48: only
  KIFF-run deployments are measured and self-hosted copies send nothing; Analytics Engine
  and Workers Logs behind a provider-neutral, off-by-default package in this repo;
  Cloudflare Web Analytics for pages, Traks only as a later trial from source in a
  separate account; no Sundo; 90 day retention; analytics, operations and billing kept
  apart; no telemetry in Better Watch Later. Legal points are open items for later
  (TODO), not settled.
- 2026-12-09: VERIFY (D39): Void supports app-defined Durable Objects
  (`defineDurableState` in `durable-objects/`, SQLite backed, native apps;
  `node_modules/void/docs/guide/durable-state.md` at Void 1.12.2). Not used.
- 2026-12-09: U1 billing server built as `apps/billing-server` (name still open, D31).
  Choices the spec left open, each the simpler one:
  - Meters and plans are code (`server/plans.ts`), not tables: changing a plan is a
    reviewed deploy and there is no plan editor to secure.
  - Raw D1 SQL, not Drizzle queries, so each exact rule is one conditional statement in a
    `batch()`, and the unit tests run the same SQL on `node:sqlite` with the real
    migrations. Column names are not type checked.
  - Periods are calendar months in UTC. Unused grants do not carry over; operator
    adjustments to credits do, and an overdraft stays owed.
  - Operators are auth user ids listed in `BILLING_OPERATOR_IDS`, signed in with a
    session. `billing:manage` cannot assign plans: every organization owner holds it.
  - A refused reservation stores nothing, so the same key is looked at again later. A
    repeat of a closed reservation answers 409 `reservation_closed`; a key reused for
    another request answers 409 `idempotency_conflict`.
  - Keys are unique per OAuth client and meter. Replacing an app's client starts a new
    key space.
  - A commit after the reservation expired is recorded, because the work was done.
- 2026-12-09: Changes from the security review of U1 (SPEC 18 rules):
  - Machine clients are least privilege: the operator registers each client id to an app,
    and a client reads and writes only that app's meters. Kept in a billing server table,
    not in a token claim or the auth server, so nothing about `Principal` changes.
  - Not restricted by organization: it cannot be derived safely, since a machine token has
    no organization and an app serves many. Recorded as a trust assumption in SPEC 18.
  - A commit records at most the reservation plus 10%, and after expiry at most what is
    still available. Capped, not refused, so an under-estimate is still charged. The kit's
    `commit` returns what was recorded.
  - `record` refuses credits meters. A used key with a different write is a conflict.
  - A gauge `asOf` more than 5 minutes ahead is refused; a smaller lead counts as now.
  - The kit sends the token over plain HTTP only to this machine or a custom `fetch`.
  - Not built: rate limits and a check that an organization exists (the billing server
    cannot ask auth about organizations). Charging a commit to the period of its
    reservation: a commit across a month end counts in the new month.
- 2026-12-10: Version policy: caret ranges plus the lockfile; exact pins only for holds
  recorded here. save-exact removed. This replaces the 2026-11-13 "one exact version"
  rule. Better Auth and its plugins still resolve to one version; they are not pinned.
- 2026-12-10: The operator approved the pluggable permissions research
  (`docs/research/pluggable-permissions-and-release.md`, PR 18) as D49 to D53: manifests
  as data with no per-product npm package; free resource names, checked for clashes;
  manifests may grant to owner, admin and member; no deployer overrides yet; the loader
  lands before Paparazzi's permissions and before the first release. PR 17 is reworked
  under D53: `textures` stays out of `core` and arrives as
  `apps/auth-server/permissions/paparazzi.json`; of PR 17 only the two `prepack` scripts
  are kept, and its tarball guide (`docs/guides/install-packed-packages.md`) is dropped.
  The research's release half (npm trusted publishing, staged first publish, release
  workflow) is separate and still open; nothing is published by this change.
- 2026-12-10: Manifests are JSON files in `apps/auth-server/permissions/`, statically
  imported by `server/permissions.ts` so they are bundled at build time and the Worker
  reads no file system. Node loads the same imports for `void db generate` through the
  `with { type: "json" }` import attribute (checked locally with Node 26; CI runs
  Node 24, which supports the attribute the same way). A copied file that is not listed in
  the loader is inert, and the loader's test compares the folder with the list. Tradeoff,
  simplicity over availability: a bad manifest stops the auth server (fail closed) rather
  than being skipped; the loader test fails CI first, so a bad file should never deploy.
- 2026-12-10: `demo` moved out of `core` into `demo.json`; `billing` and `usage` moved
  from `core`'s code into the built-in `bouncer.json`. `core` keeps the format, the
  schema and the merge only (D3 amended), so the merged role map is unchanged from main
  plus PR 17's `textures` (the loader test pins it). The kit's token filter now checks the
  `resource:action` format only (`isPermission`), not catalog membership, because each
  deployment's vocabulary differs; the auth server still narrows user tokens through
  `entitlements`, so nothing widens.
- 2026-12-10: VERIFY, per-resource scope allowlists: `@better-auth/oauth-provider` supports
  `allowedScopes` on seeded resources (object entries `{ identifier, allowedScopes }` in
  the `resources` option); a token request's scopes are intersected with each requested
  resource's list, and an empty intersection fails with `invalid_scope` (checked in the
  installed plugin's source). `resourceSeedMode` defaults to `insertOnly`, so an existing
  row (production's `https://demo.kiff.website`) keeps its null allowlist and unchanged
  behavior until the row is re-created; new audiences get their allowlist at first seed.
  `AUTH_OAUTH_RESOURCES` accepts `appid=origin` beside bare origins; the plain form keeps
  working (TODO notes the production switch).
- 2026-12-10: Fixes from the PR 20 security review of the permission manifests:
  - Audience rows are seeded with the plugin's `resourceSeedMode: "merge"` instead of its
    insertOnly default, so switching an existing `AUTH_OAUTH_RESOURCES` entry to
    `appid=origin` applies on the next boot and later manifest changes reach seeded rows.
    Merge updates only the fields an entry names (checked in the installed 1.7.29's
    `buildSeedUpdate`): bare-origin entries are plain strings that name no field, and rows
    changed elsewhere keep their edits; `appid=` entries name `allowedScopes` only. This
    replaces the insertOnly note above.
  - The same origin twice in different forms in `AUTH_OAUTH_RESOURCES` fails start up with
    an `AuthSettingsError` instead of silently keeping the first entry, which could drop an
    allowlist (fail closed). An exact duplicate entry still names one audience.
  - A resource named like a JavaScript prototype key (`constructor` passes the slug check)
    is a `ManifestError`, and `toStatements` groups with `Object.hasOwn`, so user input
    reaching it through key creation (`constructor:read`) is a form error, not a 500.
  - smoke-m4 pins the per-audience allowlist end to end: a mixed request loses the other
    app's scope, and a request with nothing left after the allowlist is refused with
    `invalid_scope`. A permissions test pins `RESERVED_RESOURCES` against Better Auth's
    organization `defaultStatements`, so an upgrade that adds a statement cannot let a
    manifest shadow it.
- 2026-12-10: npm release (the release half of PR 18, approved by the operator). Version
  `0.1.0`. `.github/workflows/release.yml` publishes on a `v*` tag by npm trusted
  publishing with provenance, behind the `npm` GitHub environment with a required
  reviewer; no npm token; no Changesets; `prepack` stays. `0.1.0` is stage published
  from the operator's machine, the one exception to "never publish from a local machine",
  and so has no provenance. Checked on docs.npmjs.com: trusted publishing needs npm
  11.5.1 and Node 22.14.0 or later, `id-token: write` and a GitHub hosted runner;
  staging needs npm 11.15.0 and can create a new package (public placeholder
  `0.0.0-stage`); `npm trust` needs the package to exist; `npm publish` must be
  allowed explicitly on the trusted publisher; a new publisher expires after 2 days
  unused. The workflow builds in a job without `id-token` and publishes the pnpm-built
  tarballs from a second job that runs no repository code. Actions are pinned by commit
  in all workflows. Not verified until the first CI release: provenance on
  `npm publish <tarball>`.
- 2026-12-10: `main` merged into `m6-s5-mastodon` for PR 11, as a merge commit. The three
  conflicts were append-only dated logs (`docs/DECISIONS.md`, `docs/TODO.md`) and the
  `AUTH_OAUTH_RESOURCES`/`AUTH_OUTSIDE_PROVIDERS` lines in the CI `.env` writer; both sides
  were kept, so main's `demo=<origin>` resource form (D49) and the Mastodon provider coexist.
  Decision numbers did not clash: D28 (allowlist) is the same decision on both sides and
  main's new ones are D29 to D53. No migration changed: `20261209035219_strange_outlaw_kid`
  (the Mastodon app table) is already applied in production, and the billing server keeps
  its own journal (`20261210062015_past_hex`, never applied to the auth database). The
  merged code needs a new auth-server Worker version to reach production; that deploy adds
  no auth-server migration, and `AUTH_OAUTH_RESOURCES` can stay in its bare-origin form
  until the operator switches demo to `demo=https://demo.kiff.website` (TODO).
- 2026-12-10: Paparazzi P3 built (the sign-in plan's B2 to B5,
  `docs/research/auth-with-bouncer.md` in the Paparazzi repo; decisions D54 to D56 in
  SPEC section 4). Dynamic client registration is open for public native clients only,
  behind `AUTH_OAUTH_DCR=public` (default `off`, fail closed for a template deployment):
  the request must state `token_endpoint_auth_method: "none"`, may only be `native`, and
  may only use loopback `http` or private-use redirect URIs. That gate lives in
  `middleware/01-oauth-gate.ts` because the plugin has no option for it: without the gate
  it would hand a `client_secret` to a confidential registration and accept `https`
  redirect URIs for a "native" client (checked in the 1.7.29 source). What the plugin
  itself enforces: PKCE for every registered client, `skip_consent` refused from a
  registration body, `client_credentials` refused for an unauthenticated one, requested
  scopes within the server's list, and its own register rate limit, stated explicitly as
  5 a minute. `clientRegistrationDefaultResources` links every registration to the
  configured audiences, because per-client resource enforcement is on by default and a
  client that never names its audience could not finish an authorization. The unused
  registrations sweep from the research's B2 is not built: nothing in Bouncer runs
  periodically today, a cron adds deploy moving parts, and a registered client that is
  swept just re-registers; revisit if the client table grows.
- 2026-12-10: Settled the trailing-slash resource question with a test and a smoke
  (`smoke-p3.ts`): `@better-auth/oauth-provider` 1.7.29 matches resource identifiers
  exactly — `resolveResourcePolicy` looks the request's strings up in `oauthResource` by
  equality, and the authorization-code exchange refuses a `resource` outside the code's
  stored list (`checkVerificationValue`) — so `https://host/` against a `https://host`
  audience failed with `invalid_target` at the authorize step, and would have failed at
  the exchange too. The MCP TypeScript SDK (read from `npm pack @modelcontextprotocol/sdk`
  1.32.2) sends the protected-resource metadata's `resource` verbatim — its own comment
  names this exact failure (#1968: `URL.href` appends `/` to a pathless indicator) — but
  providers implementing `validateResourceURL` and older SDK releases still send the
  `href` with the slash. Fix on the Bouncer side, so both forms work: the middleware
  rewrites a `resource` that differs from a configured audience only by a trailing slash
  to the audience, on the authorize URL and the token form body, before the plugin sees
  the request; the `aud` claim is then always the configured origin, so Paparazzi's kit
  needs no change and its PRM and kit audience stay the origin without a slash. Anything
  else keeps exact matching and fails closed (`smoke-p3.ts` pins `invalid_target` for an
  unconfigured resource). Bouncer's own middleware can do this because Void registers
  `middleware/` files ahead of its internal `/api/auth/*` route (checked in Void 1.12.2's
  route table generator), and the route is just `auth.handler(c.req.raw)`, which the
  middleware calls itself with the rewritten request.
- 2026-12-10: Organization choice during an authorization (TODO, B3): not the plugin's
  `postLogin.shouldRedirect` option — its callback receives no adapter or database
  context, so it cannot count memberships, and the plugin's own `consentReferenceId` tie
  would re-ask consent per organization. Instead the consent page (Bouncer's own page)
  bounces a person with several memberships and no active organization to
  `/choose-organization`, whose answer sets the session's active organization (the same
  switch the account page uses) and continues through the plugin's `/oauth2/continue`
  with `postLogin: true`. Tradeoff, simplicity over completeness: an authorization whose
  consent was already given skips the consent page, so a person who clears their active
  organization afterwards gets a repeat code with no role permissions until they consent
  for a new client. Known edge, noted here; revisit if it ever bites.
- 2026-12-10: Outside sign-in during an authorization (TODO, B4): the signed query travels
  in a `bouncer_oauth_resume` cookie (`Path=/login`, ten minutes, HttpOnly, Lax), the
  same answer as the invitation cookie, for the same reason: Better Auth's built-in route
  for this (`oauth_query` in the sign-in body, server context through the callback) reads
  request-scoped state that read null under Void once (2026-12-01). The provider's
  callback lands on `/login?resume=1`, and the loader sends the now-signed-in person back
  to the authorize endpoint with the stashed query; a refused sign-in lands on the login
  page with the query restored, so the person can try another method. No user is ever
  created on this path: `requestSignUp` is never set (D21), so an unknown outside
  identity is refused exactly as on a plain sign-in, which `smoke-p3.ts` pins.
- 2026-12-10: `offline_access` (B5) confirmed in the plugin's source: a refresh token is
  issued when the client allows the `refresh_token` grant and the request includes
  `offline_access`, and such a token outlives its session
  (`isSessionBoundRefreshToken` returns false for it), so a public client refreshes with
  just its `client_id`. Its lifetime is set explicitly: 30 days, the industry standard
  the plugin also defaults to. Access tokens stay at 15 minutes (D5), so a refresh
  re-derives the claims, including the active organization, without re-asking consent.
- 2026-12-10: The consent page shows the redirect URI. A client that registered itself
  chose its own name, so the name alone does not tell the person which app they are
  allowing.
- 2026-12-10: A public client must name a `resource` at authorize (D57, the owner's
  decision, closing the PR 22 review item). Without one the plugin stores no audience with
  the code, and the exchange could then name any audience the registration is linked to,
  which with open registration is all of them. `server/public-client-resource.ts`, a
  Better Auth before hook on `/oauth2/authorize`, gives such a request a `resource` no
  deployment can configure, so the plugin answers `invalid_target` on the client's
  redirect URI only after it has validated the client and that URI. Tradeoff: the error
  description carries a marker URN instead of a sentence of our own, against copying the
  plugin's redirect URI matching, where a mistake would be an open redirect. With the
  audience listed, the plugin's own subset checks on the code exchange and refresh refuse
  any other one (1.7.29, `checkVerificationValue` and `handleRefreshTokenGrant`; pinned by
  `smoke-p3.ts`), and a token request naming none gets the authorized one. "Public" means
  `token_endpoint_auth_method: "none"`. Checked in the repo: no existing client is
  affected. demo-app only verifies tokens, the admin UI creates confidential clients only,
  the machine client and billing guide use `client_credentials`, API keys are not OAuth,
  the device grant is not enabled, and `smoke-p3.ts` is the only public client and sends
  `resource`. Open registration is not deployed, so no older code or refresh token without
  an audience exists.

## 2026-12-12: the auth server template uses the KIFF UI kit (D58)

- `apps/auth-server` depends on `@kiffcollective/ui`, installed from GitHub at commit
  `42c724faa44a540b992fc6f5421efa6ade20d77d` because it is not on npm. This is an exact pin;
  move to a released version when there is one.
- Presentation only: forms, field names, actions and server code did not change. Choice
  controls and selects stay native, so the forms that work without JavaScript still do.
- No theme toggle. The pages follow the device's light or dark setting, so the kit's
  inline `<head>` script is not needed and a deployer can add a strict CSP.
- **Open: licence.** The kit is AGPL-3.0-or-later and this repository is MIT. A copy of the
  template that ships the kit takes on the AGPL's terms for it. The maintainer decides
  whether to accept that, or to license the kit for this use, before merging.
## 2026-12-13: metrics S1

- VERIFY (Cloudflare docs, Analytics Engine): it downsamples at very high volume, on write
  and on read, per index. Queries weight by `_sample_interval`. Limits per data point: 20
  blobs, 20 doubles, one index of at most 96 bytes, 16 KB of blobs; 250 points per
  invocation. `writeDataPoint` needs no `await` or `waitUntil`.
- Choices the spec left open:
  - "Never throws" and "undeclared ones throw in tests" are met by a `strict` option that
    only tests set. It also works while metrics are off.
  - `defineCatalog` checks nothing, because it runs at module load even with metrics off.
    `createMetrics` checks the catalog: live, it skips a bad event and sets `problem`;
    strict, it throws.
  - The name rule reads words in names, so it cannot see what a value holds, and it refuses
    some harmless names (`session_count`). Words for people and secrets are refused in prop
    and value names only, so that events such as `password_reset` stay usable, and not when
    the name ends in `count`, `type` and the like. A string prop over 96 bytes is dropped.
  - The 250 point limit is documented, not capped: a counter in the sink would stop for
    good in an app that keeps one sink across invocations.
  - The index is the event name, so sampling is per event name. Absent props are stored as
    empty strings to keep columns in place.

## 2026-12-16: metrics moved to kiff-metrics

- The maintainer decided to move `packages/metrics` to
  [KIFFCollective/kiff-metrics](https://github.com/KIFFCollective/kiff-metrics) as `@kiffcollective/metrics`. This
  replaces D44. The package, SPEC 19, D40 to D48, the roadmap and the research report
  moved with it. Earlier entries here that mention them refer to that repository now.


## 2026-12-16: fallow as a CI ratchet

- Fallow (3.58.0, run with `npx`, not a dependency) gates CI using committed baselines in
  `fallow-baselines/`: dead code, duplication and complexity fail only when new. Fallow has no
  Void plugin, so each app's Void entry points are listed in `.fallowrc.json`. `export` was
  dropped from symbols used only in their own file, and the unused `bouncer-core` dependency
  was removed from demo-app. See `docs/FALLOW.md`.

## 2026-12-17: landing page at bouncer.kiff.website

- `apps/landing` is a small Void app that serves the public home page at
  `bouncer.kiff.website` (its root route). It has no auth, no database, no analytics and sets no
  cookies, and uses the KIFF UI kit already pinned by `auth-server`. A separate app, because
  `auth-server` is a template that others copy, and its `/` already redirects to login or
  the account page, which the smoke scripts and users rely on.
- The auth server stays at `auth.kiff.website` and the demo at `demo.kiff.website`: the
  session cookie domain, the token issuer and every `BOUNCER_AUTH_URL` depend on the auth
  address, so moving it would break issued tokens. Sign-in is unchanged; the landing page
  does not link to it.
- The domain is a Custom Domain in `apps/landing/void.config.ts`, like the other apps
  (D15, 2026-11-12). It is not deployed yet.

## 2026-12-29: deploy files (Operator)

- `auth-server` and `demo-app` deploy from a fresh checkout with only environment variables:
  `void.lock.json` is committed, `void.config.ts` pins `cloudflare.account_id`, and the
  `deploy` scripts pass `--platform cloudflare`. Without the flag, Void 1.20.0 picks its
  platform from the ignored `.void/project.json` and otherwise asks for a Void login.
- `.void/`, `.void-wrangler.jsonc` and `.env` stay ignored.
- `billing-server` and `landing` are unchanged.

## 2026-12-29: CI deploys auth-server on merge to main (Operator)

- `deploy.yml` runs on pushes to `main` only, calls `ci.yml` and then deploys `auth-server`,
  with secrets from the GitHub Environment `production`. CI does not push Worker secrets.
- The run fails if the deploy changes `void.lock.json`, because CI cannot commit it.
- Only `auth-server` for now. `demo-app`, `billing-server` and `landing` are a follow-up.
