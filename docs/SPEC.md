# Bouncer Spec

Status: v0.11, 2026-12-10. Decisions confirmed, including D17 to D28 (outside identity
linking, section 17) and D54 to D56 (Paparazzi sign-in, P3). M0 to M4 done, M6 S1 to S3
and S5 done, P3 done (see `docs/roadmap/v1.md`).
Usage and billing (section 18, D29 to D39) is accepted as planning only, outside v1
(`docs/roadmap/usage.md`).
Metrics (section 19, D40 to D48) is outside v1; its package is built and unused
(`docs/roadmap/metrics.md`).

## 1. Purpose

Give every new tool at company.com one consistent identity and one consistent way to
accept API credentials, so no app re-implements auth. One auth server
(auth.company.com) owns identity and mints credentials. Every app uses a small kit that
turns whatever credential arrives into the same `Principal`, then asks `can()`.

This repo builds the auth helpers for apps that run on KIFF's Full Stack Cloudflare
setup (`docs/TECH_STACK.md`). It is mainly a set of utilities, not a product app. It
holds two library packages published to npm (`core`, `kit`), one template app that a
company deploys as its auth server, and one demo app that proves the kit works. The
target consumer of `kit` is a Void native app on that stack.

`company.com` throughout this spec is a placeholder for the deploying company's domain.

Stack: TypeScript, Cloudflare Workers, Better Auth, on the same Full Stack Cloudflare
setup. Section 6 says which parts apply to which workspace.

Where this spec and TECH_STACK conflict, this spec wins. TECH_STACK was written for a
single web app; this project is a multi-package repo whose output other apps consume.
Each override is noted where it applies.

## 2. Goals and non-goals

Goals:

- A person has one login across all apps.
- Scripts and CLIs authenticate with user-owned or org-owned API keys, like a developer
  console.
- Third parties can be given delegated access through OAuth when needed.
- Adding app N takes under an hour and needs no auth design thinking.
- Roles are assigned centrally. All apps share one permission format and one role set;
  each deployment loads the vocabularies of the apps it serves (D49).

Non-goals for v1:

- SAML, in either direction.
- Per-object permissions (ownership, sharing).
- A stable public API. The packages are public on npm, but until `1.0.0` minor
  versions may break things.
- Supporting apps that are not on the Full Stack Cloudflare setup. They may work, but
  nothing is tested or documented for them.
- Replacing or forking Better Auth.

Outside identity linking (section 17, D17 to D28, milestone M6):

Goals:

- A user can sign in with any enabled outside provider they have linked.
- A user can link several outside identities to one Bouncer user.
- Outside identity never grants roles, permissions, org membership or entitlements.

Non-goals:

- Bouncer acting as an identity provider for outside networks (publishing a DID, acting
  as a fediverse server).
- Trusting any outside provider's claims about roles, groups or admin status.
- Changing `verify()`, `can()`, `Principal`, or the credential formats.

## 3. Principles

The principles in `docs/TECH_STACK.md` section 2 apply in full. Two are worth repeating
here because they shape this project most:

- Lego blocks: use what Void and Better Auth already provide. The auth server is mostly
  configuration, not custom code.
- Never trust written-down external API facts blindly. Anything marked VERIFY is checked
  against current official docs before it is relied on. Better Auth's OAuth provider is
  moving quickly, so this matters here.

Project-specific principles:

- Libraries stay small. `core` has no runtime dependencies. `kit` adds as few as
  possible, because it is bundled into every app's Worker.
- Fail closed. When in doubt, `verify()` returns an error or null, never a principal.

## 4. Decisions

All decisions below were confirmed by the operator on 2026-11-07. Each has a line in
`docs/DECISIONS.md`.

| ID  | Decision                                                                                                 | Why                                                                                                                   | Cost or revisit when                                                                                                                                                  |
| --- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | First-party apps share one session cookie on `.company.com`                                              | Simplest, fewest moving parts                                                                                         | Every subdomain can read the cookie. Untrusted or outsider-run tools must use another domain or OAuth. Revisit if any app hosts user content                           |
| D2  | The auth server ships as a template app, not a published package                                         | Better Auth's OAuth provider is changing quickly, and a template lets users upgrade on their own schedule             | Revisit once two deployments share identical config                                                                                                                   |
| D3  | Permission catalog and role map live in `core`                                                           | Better Auth builds roles from one statements object, so one definition avoids mismatches                              | Auth owns the vocabulary. Apps add object-level checks in their own code. Amended 2026-12-10: the format and merge live in `core`; the vocabularies are manifests each deployment loads (D49) |
| D4  | Apps ask auth to validate sessions and keys. They never read its database                                | Auth stays the single owner of identity data                                                                          | One network call per check unless cached                                                                                                                              |
| D5  | v1 accepts JWT access tokens only, no opaque tokens                                                      | Verify locally against the JWKS                                                                                       | Claims are frozen until expiry, so keep lifetimes short                                                                                                               |
| D6  | Apps are Void native apps. Login, consent and key pages are server-rendered Svelte 5 Void pages          | No React (author preference). Matches the standard stack. Void routes run on Hono, which answers the old Hono question | Svelte files are not type-checked under TypeScript 7 (TECH_STACK trap 9.4), so page logic lives in `.ts` files                                                         |
| D7  | One pnpm workspace holds every package and app                                                           | pnpm workspaces make cross-package links and per-package scripts simple                                               | Differs from the npm default in TECH_STACK. Covered by TECH_STACK module 8.5                                                                                          |
| D8  | Better Auth and its plugins track the latest stable Better Auth release, all on one version. Raise it whenever a newer stable release exists | Bouncer must not fall behind Better Auth features. Void declares a range (`^1.7.11` at Void `1.4.0`), so pnpm gives Void the same copy | A release outside Void's range needs a Void upgrade first. Each raise is checked with `check`, `test` and the smoke scripts. Changed by the operator 2026-11-21 |
| D9  | `kit` depends only on `jose`. Hono is an optional peer dependency used by `requirePermission`            | Small Worker bundles. Apps that only use page loaders do not need the middleware                                      | No `zod` in `kit`: config is checked with plain code so `kit` does not force a `zod` version on apps. This is a simplicity versus consistency tradeoff with TECH_STACK |
| D10 | `auth-server` uses Better Auth's OAuth provider plugin, not the `mcp()` plugin                           | This server is a general OAuth provider for many apps. Overrides TECH_STACK 8.2, which is for one app serving MCP      | VERIFY the plugin works through Void's `defineAuth`. The OIDC provider plugin is deprecated and not used                                                               |
| D11 | CI runs `demo-app` against a locally started `auth-server` on each change                                | The examples are the integration tests. Overrides the TECH_STACK rule that smoke scripts never run in CI               | Slower CI. VERIFY that both apps start under `vp dev` in CI and share cookies on `localhost`                                                                          |
| D12 | `core` and `kit` are published to public npm as `@kiffcollective/bouncer-core` and `@kiffcollective/bouncer-kit` | Apps in other repos need an install path. The scope ties the packages to KIFF (`@kiff` is taken)                      | Every release is public and permanent. Publishing needs the `@kiffcollective` npm org credentials in CI                                                               |
| D13 | The whole repo is MIT licensed                                                                           | `core` and `kit` are bundled into every consuming app, so a copyleft license would bind those apps. Matches Better Auth, Hono and `jose` | None expected                                                                                                                                                         |
| D14 | CSRF protection for cookie-authenticated writes is an Origin check inside `kit.verify()`                 | `SameSite` does not help, because every `*.company.com` subdomain is the same site. No tokens to render, so apps stay auth-free | Relies on browsers sending `Origin` or `Sec-Fetch-Site`. All current browsers do. Revisit if a supported client does not                                               |
| D15 | M0 deploys to `workers.dev`. A custom domain is in place before M1                                       | M0 has no cookies, so it needs no domain. Shared cookies cannot use `workers.dev` (it is on the Public Suffix List)    | M1 is blocked until the operator provides the domain                                                                                                                  |
| D16 | API keys are sent as `Authorization: Bearer <key>`, like access tokens. Keys start with `bnc_`            | `Bearer` is the standard scheme (RFC 6750); `x-api-key` is only a convention. One header for every explicit credential | The prefix is part of the contract: changing it breaks issued keys. A request cannot carry a key and an access token at once. Confirmed by the operator 2026-11-12     |

### Outside identity linking decisions

From the operator's research on outside identity linking (section 17). D17 to D25
confirmed by the operator 2026-11-21; D26 to D28 are the operator's answers to the open
questions, the same day.

| ID  | Decision | Why | Cost or revisit when |
| --- | -------- | --- | -------------------- |
| D17 | Bouncer is the sole issuer. Outside providers authenticate only. No upstream claim feeds `roles`, `permissions`, `orgId`, `entitlements` or `groups` | Keeps one authority over membership and RBAC (D3, D4) | None expected |
| D18 | Link on the provider's stable subject plus issuer, never on email. The unique key is (issuer, subject) | Email matching is the classic account takeover path. Open providers (IndieAuth, Mastodon) let anyone run an issuer, so the subject alone is not unique | Needs a per-provider definition of issuer and subject (section 17) |
| D19 | Use Better Auth's own account and account linking support before adding any custom table | Lego blocks (section 3). VERIFY what its `account` table and `account.accountLinking` options cover | Add a custom linked identity table only if Better Auth cannot express D18 to D21 |
| D20 | Automatic linking by email is disabled for every provider, set explicitly | See D18. VERIFY the Better Auth default | None |
| D21 | An unknown outside identity never creates a user by itself. Sign-up stays closed (the `databaseHooks.user.create.before` rule). A first login is accepted only with a valid invitation id, which creates the user and links the identity in one step. Otherwise it is rejected | Keeps invite-only intact. The invitation id, not any upstream email, is the proof | Outside identities do not prove the invited email, so they never mark it verified |
| D22 | Adding a link needs a live Bouncer session plus a fresh proof from the outside provider in the same flow. Removing the user's last way to sign in is refused. Both write audit entries | Stops a stray session or a hijacked upstream account from quietly adding or removing methods | None |
| D23 | Providers are explicit config, none enabled by default. Each has an id, type, enabled flag and mode (sign-in, link, or both). Secrets go through `env.ts` and `void secret put` | Fail closed (section 3) | None |
| D24 | Upstream access and refresh tokens are not stored unless a concrete feature needs them | Smaller breach impact. Bouncer only needs the identity proof. VERIFY whether Better Auth stores them by default and turn that off | Revisit if an app must call an upstream API for the user |
| D25 | The login method is recorded in the audit log only, not in `Principal` or the session | `Principal` stays minimal (section 10). The operator judged the audit log enough | Revisit if an app needs method-based decisions |
| D26 | Some roles need two or more sign-in methods on the account. Organization owner is the first | An owner account with one method is one lost or hijacked method away from losing or leaking the organization | Which roles, what counts as a method, and what happens to existing single-method owners are settled in M6 S2 |
| D27 | An invitation can be accepted by a person who already has an account: signed in, they redeem it, and may link a new outside identity in the same flow under D22 | Otherwise an invited person with an account would need a second account | The invitation still never matches on email from an outside provider (D18, D21) |
| D28 | Mastodon instances and IndieAuth domains are allowlisted. The list is empty by default | Anyone can run these issuers (section 17 threat note), so fail closed | The operator maintains the list. Revisit if open sign-in is wanted |

### Usage and billing decisions

From the operator's answer to `docs/research/quotas-and-billing.md` on 2026-12-09.
Planning only: nothing is built. No payment provider is selected (section 18).

| ID  | Decision | Why | Cost or revisit when |
| --- | -------- | --- | -------------------- |
| D29 | Limits come in three kinds: hard quotas (on a level, such as stored bytes, or on a count per period, such as posts a month), prepaid credits, and metered usage billed later. One ledger holds all of them | Each needs a different check: compare a level, reserve from a balance, or only record | None expected |
| D30 | Bouncer owns plans, allowances and the usage ledger, and decides "allowed or not" without calling a provider. A provider only handles money, through a provider-neutral adapter. The first adapter is `manual` (the operator assigns plans, no money moves). The real provider is a later, open decision | Apps keep working when a provider is down, no provider enforces limits at the moment of use anyway, and providers can be swapped | Two ledgers to reconcile once money moves: ours for access, the provider's for invoices |
| D31 | Billing lives in a new template app, `apps/billing-server` (name open), not in `auth-server`. It is a kit consumer: apps call it with Bouncer machine tokens | Keeps auth's D1 and secrets apart, proves the kit, optional to deploy (D2 style) | One more Worker and D1 per deployment that meters |
| D32 | The billing subject is the organization. A principal without an `orgId` is refused metered features | Principals already act in one organization (section 10) | A solo user needs a personal organization. A per-member cap can be a meter dimension later |
| D33 | No provider's Better Auth plugin goes into `auth-server`. Provider code lives only in billing server adapters | Those plugins are user-first, tie Bouncer to one provider, and would not follow D8's exact version | Any provider SDK in the billing server is a dependency to approve |
| D34 | Vocabulary: plan, allowance, meter, ledger. `entitlements` keeps meaning role permissions in tokens | Avoids two meanings for one word | None |
| D35 | `Principal` and token claims do not change. Allowances are read from the billing server, not carried in tokens | `Principal` stays minimal; claims are frozen for 15 minutes (D5) and allowances change faster | One call per expensive action |
| D36 | Plan limits are refused with HTTP 402 and `quota_exceeded` or `insufficient_credits`. 429 stays for rate limits (`rate_limited`) | Lets clients tell "buy more" from "slow down" | An app whose clients cannot show 402 well (git-lfs in Hoard) may use another status; checked in that app |
| D37 | A past-due subject keeps access for 7 days. If the billing server is unreachable, expensive meters fail closed; an app may choose to fail open for cheap meters and backfill with the same idempotency keys | Fail closed (section 3) where it costs money; no outage for trivial counts | Grace length revisited when a real provider is chosen |
| D38 | Apps call it through a new kit entry point, `@kiffcollective/bouncer-kit/usage`, with no new dependency | D9: small bundles; apps that do not meter do not load it | Revisit a separate package if it grows |
| D39 | Exact counters use D1 with conditional updates. A Durable Object per organization only if D1 contention shows | Simplest, and the claim pattern KIFF apps already use | Whether Void supports app-defined Durable Objects is VERIFY |

### Metrics decisions

From the operator's answer to `docs/research/analytics-and-metrics.md` on 2026-12-09.
Planning only: nothing is built (section 19).

| ID  | Decision | Why | Cost or revisit when |
| --- | -------- | --- | -------------------- |
| D40 | Only deployments KIFF runs are measured. Self-hosted copies of KIFF products send nothing to KIFF, and the code has no switch for it | Opt-in is real only if doing nothing means no metrics path at all | Revisit only with a separate explicit opt-in and a published list of fields |
| D41 | Server-side events and operational counts on KIFF-run deployments go to Cloudflare Analytics Engine, behind a provider-neutral package. Logs and traces use Workers Logs | Already on Cloudflare, one dataset per app, no new product | Analytics Engine billing is not live yet, so prices may change |
| D42 | Web page analytics on KIFF-run pages use Cloudflare Web Analytics first. Traks is an optional later trial if custom events, funnels or MCP access are needed | Free, cookieless, nothing to deploy | Revisit when a question needs custom events |
| D43 | Sundo is not used in KIFF products. If Traks is adopted, it is deployed from a pinned commit with wrangler into a separate Cloudflare account | Sundo's licence forbids publishing its code. The Traks wizard asks for broad account access | Sundo may still be looked at for the marketing website only |
| D44 | The metrics package lives here as `packages/metrics`, `@kiffcollective/bouncer-metrics` (name open), MIT, with no dependencies. It imports neither `core` nor `kit` | Reuses this repo's npm publishing. AGPL apps can use an MIT package | Revisit a separate repo if it grows or gains non-Worker users |
| D45 | Off by default: no `KIFF_METRICS` means a no-op sink, no network call, no binding and no resource. Turning it on needs the variable and its resource (binding or endpoint). End-user consent is a separate layer: identifier-free server counts on; per-account browser and dashboard sharing off until an adviser confirms; `Sec-GPC` and `DNT` respected | Self-hosters get the good path by doing nothing. A deployer's choice does not replace a person's | Consent defaults revisited after legal advice (TODO) |
| D46 | Product events are kept 90 days and logs 7 days. Anything kept longer is aggregated first | Matches Analytics Engine's 3 months and the Workers Logs default | None expected |
| D47 | Product analytics, operational metrics and billing usage stay apart. Metrics events never carry `orgId`, principal ids or ledger keys. The billing server never reads analytics data. Product and ops events use separate datasets | Analytics is approximate and short-lived; the ledger must be exact and audited (D29, D30) | An app that needs both makes two calls |
| D48 | Better Watch Later gets no telemetry | Its manifest declares no data collection, which is part of why people install it | None |

### Permission manifest decisions

From the operator's approval of `docs/research/pluggable-permissions-and-release.md`
(PR 18), 2026-12-10. The release half of that research (npm publishing) is separate and
still open; only the permissions decisions are confirmed.

| ID  | Decision | Why | Cost or revisit when |
| --- | -------- | --- | -------------------- |
| D49 | Products declare permissions as data: a `bouncer.permissions.json` manifest kept in each product's repo, copied into the auth deployment's `permissions/` folder by a reviewed PR. No per-product npm package | Adding a product is a data change plus a redeploy: no `core` or `kit` release, no new dependency. A self-hoster loads only the products they run | Type safety in the auth server becomes strings checked by a validator at start up and by tests. A product change still needs an auth redeploy |
| D50 | Resource names are free, not prefixed by the app id. Two manifests declaring the same resource, an app redeclaring Bouncer's own (`billing`, `usage`), or any declaring a Better Auth organization statement (`ac`, `organization`, `member`, `invitation`, `team`, `apiKey`) fail start up | Keeps scopes short (`textures:read`, not `paparazzi-textures:read`). A clash is a deployment error, never a silent override | Two products wanting `files` must pick distinct names |
| D51 | Manifests may grant to `owner`, `admin` and `member` only, including owner and admin without a separate deployer sign-off | The deployer accepts a manifest by copying it; the copy is the acceptance | A careless copy grants broadly. Unknown role names are an error |
| D52 | No deployer overrides of a product's suggested grants yet | Nothing needs them; overrides add a second file to keep consistent | Revisit when a deployment must narrow a product's grants without editing its file |
| D53 | The manifest loader lands before Paparazzi's permissions and before the first release. PR 17's `textures` in `core` is dropped in favour of `paparazzi.json`; of PR 17 only the `prepack` scripts stay, and its tarball guide is dropped | `core` 0.1.0 should ship the format, not product names | Paparazzi's own repo switches its plan to "add `paparazzi.json` to Bouncer's auth config" |

### Paparazzi sign-in decisions

From the operator's acceptance of the Paparazzi sign-in plan (stage P3, 2026-12-10; the
plan is `docs/research/auth-with-bouncer.md` in the Paparazzi repo). Sign-up stays
invite-only; only client registration opens.

| ID  | Decision | Why | Cost or revisit when |
| --- | -------- | --- | -------------------- |
| D54 | Dynamic client registration is open for public native clients only, behind `AUTH_OAUTH_DCR=public` (default `off`): PKCE required, no secret, loopback `http` or private-use redirect URIs, consent always shown, rate limited, never a user or a bypass of invitations | MCP clients cannot be pre-registered, and a registered client grants nothing by itself: a person still signs in and consents, and the audience's scope allowlist narrows the token | The registration gate is Bouncer code (`middleware/01-oauth-gate.ts`), so a plugin upgrade needs its rules re-read |
| D55 | A `resource` indicator that differs from a configured audience only by a trailing slash names that audience; both forms mint the same `aud`. Every other identifier keeps exact matching and fails closed | WHATWG URL normalization makes `https://host` and `https://host/` one origin, and MCP clients send both (the TypeScript SDK's `URL.href` appends the slash) | None expected. Paparazzi keeps its audience as the origin without a slash |
| D56 | During an authorization, a person in several organizations with none active picks one on a choice page before consent; the choice sets the session's active organization and continues the flow | A token acts for one organization, and without a choice it carries no role permissions | An authorization whose consent was already given skips the consent page, so a cleared active organization can persist into a repeat code (known edge, DECISIONS 2026-12-10) |
| D57 | A public client's authorization request that names no `resource` is refused with `invalid_target`; its code exchange and refresh stay within the audiences it named. Confidential clients are unchanged | The consent page must show the audience the token will have. Open registration links a client to every audience | A client that sends no `resource` cannot sign in; MCP clients send it |

## 5. Architecture

```
 browser (session cookie) ----+
 script or CLI (Bearer key) --+--> appN.company.com --verify()--> auth.company.com
 external client (Bearer JWT) +          |                       (Void + Better Auth + D1)
                                         v
                       can(principal, resource, action)
```

Planned (section 17, M6): an outside provider tier in front of auth, for login only.
Outside providers answer "who is this?"; only auth answers "are they ours, and what may
they do?". Apps and the kit never see which door was used.

```
 outside providers (planned, login only)
 OAuth sites | Atmosphere | IndieAuth | Mastodon
        |
        v
 auth.company.com: linked identities -> membership and RBAC -> credential minting
        |                       |                       |
   session cookie          API key (bnc_)          OAuth JWT
        v                       v                       v
 apps (kit verify, then can()); apps call back to auth for sessions and keys
```

Auth mints three credential types. Apps never mint credentials and never store
passwords. Bearer tokens are verified locally against auth's JWKS. Sessions and API keys
are validated by calling auth.

## 6. Stack per workspace

Versions are the ones listed in `docs/TECH_STACK.md` section 3. Version policy: caret
ranges plus the lockfile; exact pins only for a hold recorded in `docs/DECISIONS.md`
(TECH_STACK 8.1).

| Concern         | `core`, `kit` (libraries)                                   | `auth-server`, `demo-app` (Void apps)                         |
| --------------- | ----------------------------------------------------------- | ------------------------------------------------------------- |
| Package manager | pnpm workspace (TECH_STACK 8.5)                             | same                                                          |
| Language        | TypeScript 7, strict, explicit `.ts` imports                | same                                                          |
| Toolchain       | Vite+: `vp check`, `vp test`; build per TECH_STACK 8.6      | Vite+ with `voidPlugin()` and `voidSvelte()`                  |
| Framework       | none. Plain functions on the Fetch API `Request`            | Void native app mode, Svelte 5 pages, `routes/` on Hono       |
| Runtime deps    | `core`: none. `kit`: `jose`, optional peer `hono`           | `void`, `@void/svelte`, `svelte`, `zod`, the workspace `core` |
| Database        | none                                                        | `auth-server`: D1 + Drizzle via `void/db`. `demo-app`: none   |
| Auth            | n/a                                                         | `auth-server`: TECH_STACK 8.1. `demo-app`: TECH_STACK 8.7     |
| Deploy          | published to npm (D12, section 14)                          | `void deploy` from the app folder, each with `void.lock.json` |

Parts of TECH_STACK that do not apply: UUID v7 (Better Auth generates its
own IDs; `jose` checks token times), storage, crons, queues, sandboxes, and the MCP
server module (except the `.well-known` passthrough, see 11).

## 7. Repo layout

```
bouncer/
  pnpm-workspace.yaml    workspace list, overrides, allowed build scripts, peer rules
  package.json           private root: pinned pnpm, scripts that fan out
  tsconfig.base.json     strict settings shared by every workspace
  .npmrc .editorconfig .gitattributes .gitignore
  .github/workflows/     ci.yml
  packages/
    core/                @kiffcollective/bouncer-core
      src/  test/  package.json  tsconfig.json  vite.config.ts
    kit/                 @kiffcollective/bouncer-kit
      src/  test/  package.json  tsconfig.json  vite.config.ts
  apps/
    auth-server/         provider template, standard Void layout (TECH_STACK 4),
                         dev port 5180: void.config.ts vite.config.ts env.ts auth.ts
                         db/ routes/ pages/ permissions/ server/services/ test/ scripts/
    demo-app/            example app using the kit, standard Void layout, no db/,
                         dev port 5181
  docs/
  README.md  AGENTS.md  LICENSE.md
```

Dependency rule: `kit` imports `core`. `auth-server` imports `core`. `demo-app` imports
`kit` and `core`. `core` imports nothing. `kit` never imports from `auth-server`.
Workspace dependencies use `workspace:*`.

Vocabulary:

| Word in docs and UI | Name in code                                          |
| ------------------- | ----------------------------------------------------- |
| Bouncer             | the repo and the npm package prefix only              |
| core                | `packages/core`, `@kiffcollective/bouncer-core`       |
| kit                 | `packages/kit`, `@kiffcollective/bouncer-kit`         |
| auth server         | `apps/auth-server` (not published)                    |

## 8. Packages

core:

- Types: `Principal`, `CredentialKind`, error codes.
- Permission manifest format: the `PermissionManifest` type with a strict `parseManifest`
  (unknown fields, unknown roles, grants outside a manifest's own resources and reserved
  names are errors) and `buildVocabulary`, which merges Bouncer's own manifest with the
  accepted apps and rejects clashes. `manifest.schema.json` documents the file format.
  The catalog helpers (`isCatalogPermission`, `permissionsForRoles`, `fromStatements`)
  take the merged `Vocabulary`. `core` names no product: `billing` and `usage` live in the
  auth server's built-in `bouncer.json`, not here.
- Constants: header names, claim names (`roles`, `groups`, `entitlements` per RFC 9068).
- No runtime dependencies.

kit:

- `createKit(config)`: auth URL, issuer, this app's audience, allowed origins for the
  CSRF check (default: none besides the request's own origin), optional JWKS URL,
  optional custom fetcher (so a service binding can replace the public network).
- `verify(request)`: returns a `Principal` or null. Takes a plain Fetch API `Request`,
  so it works in Void page loaders and actions as well as routes. `authenticate(request)`
  returns the principal or the error code, so callers can tell 401, 403 and 503 apart.
- `can(principal, resource, action)`: boolean.
- `requirePermission(resource, action)`: Hono middleware for Void `routes/`, typed by
  shape so `kit` does not import Hono. Void route files accept it (checked 2026-11-12).
- Do not import Better Auth. Use `jose` plus `fetch`, subject to the bundle check in 16.

auth-server (template):

- A Void native app using the auth module (TECH_STACK 8.1): `auth.ts` with
  `defineAuth`, spreading `defaults` explicitly.
- Better Auth plugins: JWT, OAuth provider, API key, organization (access control built
  from the loaded vocabulary). Plugin tables must appear in `void db generate` output.
- A `permissions/` folder holding one JSON manifest per accepted product plus Bouncer's own
  (`bouncer.json`); `server/permissions.ts` imports them (bundled at build time) and fails
  closed on any problem. An `AUTH_OAUTH_RESOURCES` entry of the form `appid=origin` gives
  that audience the app's scopes as its allowlist. The consent and keys pages show each
  scope's description from the manifests.
- Login, consent, and an account page to create, list and revoke API keys, as Svelte
  pages with server loaders and actions.
- All business logic in `server/services/*`. Routes and pages are thin wrappers.
- Cross-subdomain cookie config, trusted first-party clients, `trustedOrigins` for
  Better Auth's own CSRF check, committed migrations.
- Sign-up closed by default (invite only), enforced with a
  `databaseHooks.user.create.before` hook that covers every sign-up path. Configurable.
  Tested. An invited person signs up from the invitation link, whose opaque id proves
  the address and marks the email verified. No email is sent in v1. The bootstrap
  administrator signs up once with a setup token (`AUTH_SETUP_TOKEN`) instead.
- `client_credentials` disabled until an admin assigns scopes.
- Client registration for public native clients (D54): open behind `AUTH_OAUTH_DCR=public`
  and off by default. The middleware before Better Auth refuses anything but a public
  native client; consent is always shown for a registered client. A public client must
  name a `resource` at authorize (D57).
- The organization choice during an authorization (D56), as a page the consent step sends
  people to, and outside sign-in offered on the login page mid-authorization, with the
  signed query carried through the provider round trip in a short-lived cookie.
- Secrets through `env.ts` and `void secret put`.
- Planned (section 17, M6): an outside provider registry (D23) with allowlists (D28),
  sign-in with a linked identity, invitation redemption with an outside identity (D21,
  D27), and an account page section to link and unlink identities, with audit entries
  (D22) and the two-method rule for some roles (D26).

demo-app:

- A Void native app with no auth module and no database (TECH_STACK 8.7).
- One page and one route behind `kit`, showing a session, an API key and a Bearer token
  each producing a `Principal`, and a cross-origin form post being rejected.

## 9. Credentials and verify()

| Credential   | Carried in              | Minted by    | Verified by                        | Principal kind     |
| ------------ | ----------------------- | ------------ | ---------------------------------- | ------------------ |
| Session      | Cookie                  | Login        | Call to auth's `/api/principal`    | `user`             |
| API key      | `Authorization: Bearer` | Keys page    | Call to auth's `/api/principal`    | `apiKey`           |
| Access token | `Authorization: Bearer` | OAuth flow   | JWKS signature plus claim checks   | `user` or `client` |

Rules for `verify()`:

1. Explicit credentials beat ambient cookies. Order: `Authorization: Bearer`, then
   session cookie. A Bearer value that starts with `bnc_` is an API key; anything else is
   an access token (D16). JWTs always start with `eyJ`, so the two cannot be confused.
   The `x-api-key` header is not read.
2. First credential present wins. If it fails, fail closed. Never fall through to the
   next.
3. Access tokens must pass signature, `iss`, `aud` (this app), `exp`, and the `at+jwt`
   type check. Reject anything that looks like a session JWT.
4. The provider adds a custom claim marking machine tokens, because a machine token's
   `sub` can be the client id. The kit trusts that claim only from a verified token.
5. CSRF (D14): when the credential is the session cookie and the method is not `GET`,
   `HEAD` or `OPTIONS`, the request must prove its origin before the session is checked.
   It passes if `Origin` matches the request's own origin or a configured allowed
   origin, or, when `Origin` is absent, if `Sec-Fetch-Site` is `same-origin`. Otherwise
   fail closed. Bearer and API key requests skip this check, because browsers do not
   attach those credentials on their own.
6. No credential returns null (anonymous).

## 10. Principal and authorization

| Field          | Meaning                                                 |
| -------------- | ------------------------------------------------------- |
| `id`           | Who is acting: user id, or client id for machine tokens |
| `name`         | User's display name, or null when no person is behind it |
| `kind`         | `user`, `apiKey`, or `client`                           |
| `ownerUserId`  | Owning user for user-owned keys                         |
| `orgId`        | Organization, if any                                    |
| `roles`        | Role names from membership                              |
| `permissions`  | Effective permissions, already intersected (see below)  |
| `credentialId` | Session, key, or client id, for audit                   |

`id` is the only field apps key data on. `name` is for display and can change. No other
personal details (such as email) are in the principal; an app that needs them asks the
auth server. Bearer tokens carry the name as the OIDC `name` claim (M4).

Effective permissions:

- Session: permissions derived from the user's roles.
- User-owned API key: key permissions intersected with the owner's current role
  permissions, so demoting a user narrows their keys.
- Org-owned API key: key permissions only. Its `id` and `credentialId` are the key id;
  `ownerUserId` and `name` are null.

A user-owned key acts in one organization, chosen when it is created. A key may only be
given permissions its creator holds in that organization. Organization keys are created
and revoked by the organization's owners and admins.
- OAuth user token: scopes intersected with the user's role permissions. The auth
  server puts the role permissions in the token's `entitlements` claim when it is
  issued, so they are frozen until it expires (15 minutes, D5).
- Machine token: scopes assigned by an admin.

Scopes are written as `resource:action` (for example `files:read`), so mapping to
permissions is trivial. Every `resource:action` in the deployment's merged vocabulary is a
scope and a key permission. An audience named as `appid=origin` in `AUTH_OAUTH_RESOURCES`
carries that app's scopes as its allowlist (Better Auth `allowedScopes`), so a token minted
for one app cannot carry another app's permissions; a request narrowed to nothing fails
with `invalid_scope`. The consent and keys pages show each scope's description, from the
manifests.

Staleness policy: sessions and keys are validated live. The kit may cache per isolate,
default off. Access tokens are short-lived. Session cookie caching is disabled in auth
so a logged-out user cannot pass.

## 11. Cloudflare and Void notes

- D1 access goes through Drizzle via `void/db`. Void builds the Better Auth instance
  from `auth.ts`, so we do not write a per-request factory. VERIFY both against
  `node_modules/void/docs/` once installed.
- Void only forwards `/api/auth/*` to Better Auth. The issuer is the auth server's
  origin (set through the JWT plugin's `issuer`), so both discovery documents sit at the
  root, served by `routes/.well-known/[...path].ts` (TECH_STACK 8.2). The JWKS stays at
  `/api/auth/jwks`.
- The OAuth provider never fetches its own URL (checked 2026-11-13), so `auth-server`
  needs no `global_fetch_strictly_public` (TECH_STACK trap 9.1).
- Apps that accept access tokens are listed in `AUTH_OAUTH_RESOURCES`. Each is an OAuth
  `resource` and the `aud` of its tokens, and must equal the app's kit `audience`. An
  entry may be `appid=origin` to give that audience the app's manifest scopes as its
  allowlist (D49); bare origins keep no allowlist. Clients must name a resource; tokens
  without one are opaque and the kit refuses them. A resource that differs from a
  configured audience only by a trailing slash names that audience (D55): the middleware
  before Better Auth rewrites it on the authorize and token endpoints, so MCP clients
  that send `https://host/` get the same `aud` as ones that send `https://host`.
- Routes that need the auth instance itself go through one wrapper around
  `c.get("__voidAuth")` (void#661).
- Domains (D15): M0 runs on `workers.dev`. From M1, both apps run on subdomains of the
  operator's custom domain, and the cookie domain is that domain.
- Void page actions already reject cross-origin browser posts (checked 2026-11-12), so
  the kit check is a second layer there and the only layer on routes.
- Secrets and signing keys stay in `auth-server` only.
- The kit's custom fetcher lets apps call auth over a Worker service binding. Evaluate.
- Rate limits: Better Auth defaults, with `rateLimit: { storage: "database" }`. Void
  only rate limits deployed requests, so local tests do not exercise them.
- Deploy problems: read `void project logs` first.

## 12. Security requirements

- `iss` and `aud` are always checked explicitly. No defaults that accept.
- API keys hashed at rest, the first few characters stored for display, full key shown
  once. Every key starts with `bnc_` (D16).
- Keys and tokens never logged. Redact headers in errors.
- CSRF: Origin check in `kit` for apps (section 9, rule 5), Better Auth's `trustedOrigins` on the
  auth server.
- Cookies: httpOnly, secure. Untrusted subdomains go on a different registrable domain.
- Rate limits on sign-in and key verification.
- Audit trail for key create and revoke, and role changes. Evaluate the community audit
  log plugin.
- Secret rotation using Better Auth's versioned secrets.
- Planned (section 17, M6): audit entries for identity link and unlink, rate limits on
  outside login endpoints, and outside provider tokens never logged.
- Published packages are part of every consuming app's attack surface. Releases come
  from CI only, never from a laptop.

## 13. Testing

- Unit tests in each workspace's `test/`, importing from `vite-plus/test`. They cover
  plain functions: `can()`, permission intersection, claim checks, the CSRF rule, config
  parsing.
- Tests never call real services. Mock `fetch`. For JWT tests, sign tokens with a local
  key from `jose` and serve a fake JWKS through the mocked fetcher.
- Anything that needs running apps (log in on auth, call demo-app) is a smoke script in
  `apps/*/scripts/`. CI runs them (D11).

## 14. Versioning, distribution and CI

- Semantic Versioning. First release `0.1.0`.
- `core`, `kit` and the `auth-server` template release in lockstep, with one git tag.
- `better-auth` tracks its latest stable release, within Void's range (D8).
- Inside this repo, packages are linked with `workspace:*`. Other apps install the
  published packages from npm (D12). `publishConfig` sets `access: "public"` and points
  `exports` at the built `dist/` (TECH_STACK 8.6).
- CI runs `pnpm install --frozen-lockfile`, then `vp check`, `vp test` and the build in
  every workspace.
- CI also starts `auth-server` and `demo-app` locally and runs the demo-app smoke
  scripts against them (D11). These scripts must not call real third-party services.
- Publishing runs in CI by npm trusted publishing, with provenance and no npm token. A
  pushed `v*` tag builds the packages, and a reviewer approves the `npm` GitHub
  environment before they are published. Versions are bumped by hand; no Changesets for
  now. Steps: `docs/guides/releasing.md`.

## 15. Milestones and later work

Milestones M0 to M5 live in `docs/roadmap/v1.md`. Later work, not v1:

- Per-object permissions: policy engine behind an AuthZEN-style interface.
- Continuous access evaluation (CAEP) for faster revocation.
- Rich Authorization Requests, DPoP.
- Backup identity paths (outage handling for auth). Related to section 17: two linked
  sign-in methods per user is the simplest recovery story for a lost method, though not
  for an auth server outage.
- A stable `1.0.0` API.
- Usage and billing (section 18), planned in `docs/roadmap/usage.md`.

## 16. Open questions and unverified claims

Open work is tracked in `docs/TODO.md`. The unverified claims are:

- Worker service bindings for auth calls: docs not read.
- (Settled in M0: install, dev, check, test, build and deploy all work in the pnpm
  workspace. See TECH_STACK 8.5.)
- (Settled 2026-11-21: the outside identity linking VERIFY items. Results in section 17
  "Checked facts" and `docs/DECISIONS.md`.)

## 17. Outside identity linking

Status: confirmed 2026-11-21 (D17 to D28), milestone M6 in v1. Nothing here changes
`verify()`, `can()`, `Principal` or the credential formats.

Bouncer stays the only issuer. A person may prove who they are with an outside identity
(an OAuth site, an Atmosphere account, an IndieAuth URL, a Mastodon account). Bouncer maps
that outside identity to an internal user, then mints the usual Bouncer credentials.

### Provider types

| Provider | Issuer | Subject | Notes |
| -------- | ------ | ------- | ----- |
| Google, GitHub (generic OAuth or OIDC) | The provider | The provider's user id | Any returned email is for display only, never a match key. Built first: it exercises the whole model with the least protocol risk |
| Atmosphere (atproto OAuth) | The authorization server the DID resolves to | The DID, never the handle | Handles can change hands, so the handle is only used to start a flow; the DID is stored (`providerId: atproto`, DECISIONS 2026-12-09). Better Auth does not support atproto OAuth, so S3 builds a small login-only Better Auth plugin on `@atcute/oauth-node-client` (checked facts below) |
| IndieAuth | The `issuer` from the discovered `indieauth-metadata` | The canonical profile URL (`me`) | A domain can change owner, so a URL is a weaker long-term key. Link only by explicit user action. Show the URL on the account page and allow revoking. Domains are allowlisted (D28) |
| Mastodon | The user's instance host | The account `id` from `verify_credentials` | Instances are arbitrary and each needs its own app registration. Lowest priority. Instances are allowlisted (D28). Stored as `providerId: mastodon`, `accountId: <host>/<id>` (DECISIONS 2026-12-09) |

Threat note: for IndieAuth and Mastodon anyone can run an issuer, so the identity string
is attacker-controllable. These providers only ever match an already linked identity or
redeem an invitation. They never create or merge accounts on their own (D18, D21).

### Checked facts

Checked 2026-11-21 against Better Auth `1.7.27` source and the official atproto, IndieAuth
and Mastodon docs. Details in `docs/DECISIONS.md`.

Better Auth (D19 to D21, D24):

- Linked identities are rows in Better Auth's `account` table, keyed by `providerId` and
  `accountId`. `providerId` holds the issuer and `accountId` the subject (D18). No custom
  table is needed. The pair is checked in code before a link, but the table has no
  unique index on it, so M6 adds one.
- Email/password sign-in is also an `account` row (`providerId: "credential"`), so
  "sign-in methods" (D22, D26) means `account` rows.
- Implicit linking by email is on by default (`account.accountLinking.enabled` defaults
  to true): an OAuth sign-in whose verified email matches a user links to that user.
  Bouncer sets `disableImplicitLinking: true` (D20).
- Explicit linking (`linkSocial`) needs a session that is still live when the provider
  returns, but by default refuses an outside identity whose email differs from the
  user's, and refuses providers that are neither in `trustedProviders` nor report a
  verified email. Bouncer sets `allowDifferentEmails: true`, which is safe only because
  implicit linking is off and linking needs a live session (D22), and lists the enabled
  providers in `trustedProviders`, which then only affects explicit linking.
- Unlinking needs a fresh session and refuses the last account by default
  (`allowUnlinkingAll: false`). That is the D22 last-method guard. D26 (two methods for
  some roles) and the audit entries are Bouncer code.
- A new user from an OAuth sign-in passes through `databaseHooks.user.create.before`, so
  the invite-only rule still applies (D21). `signIn.social` carries `additionalData`
  through the OAuth state, readable with `getOAuthState()`, but under Void that read
  null in the hook (2026-12-01), so the invitation id reaches the hook in a short-lived
  cookie instead. The hook must not take `emailVerified` from the provider (D21).
- Better Auth looks up an unknown outside identity by email before creating a user. S1
  maps every provider's email to a placeholder, so that lookup never matches (D18, D20).
- Upstream tokens are stored in plain text by default, with no option to skip storing
  them. Bouncer clears `accessToken`, `refreshToken` and `idToken` in
  `databaseHooks.account.create.before` and `update.before`, which every account write
  goes through (D24). `encryptOAuthTokens` is the fallback if a feature ever needs them.
- Google and GitHub are built-in providers. The `generic-oauth` plugin covers other
  OAuth 2 and OIDC providers, with PKCE and a custom `getUserInfo`, but has no DPoP and no
  pushed authorization requests.

Outside providers:

- atproto: clients must use DPoP with server nonces, pushed authorization requests and
  PKCE (S256), and the `client_id` is an https URL serving the client metadata. After the
  token response the client must re-resolve the `sub` DID and check that it maps back to
  the same authorization server. Better Auth cannot do this.
- atproto on Workers (spike 2026-11-21, outside this repo): `@atcute/oauth-node-client`
  `2.1.0` with `@atcute/identity-resolver` ran under `workerd` (`wrangler dev`), with and
  without `nodejs_compat`. Against bsky.social it resolved a handle to its DID and PDS
  (DNS over HTTPS plus PLC), and completed the pushed authorization request with DPoP
  and PKCE as a loopback public client. It also generated an ES256 key and
  `private_key_jwt` metadata for a confidential client. The callback (token exchange and
  `sub` check) was not run, because it needs a person to sign in. The Node-only official
  client (`@atproto/oauth-client-node`) is not used.
- atproto plugin shape: Bouncer only needs the identity proof, so the plugin keeps no
  atproto session after the callback: no refresh tokens, no session store and no refresh
  lock (D24). The OAuth state store (about ten minutes) lives in D1. Existing community
  plugins do not follow D21, D22 and D24, so Bouncer writes its own and may offer it
  upstream once it works.
- IndieAuth: discovery reads `rel="indieauth-metadata"` (Link header first, then HTML),
  falling back to the older `authorization_endpoint` rel. PKCE is required. The
  `client_id` is a URL. The returned `me` must declare the same authorization server, and
  `iss` must match the metadata issuer. Profile URLs have strict canonical rules (http or
  https, a path, no port, fragment, userinfo or IP address). `generic-oauth` with a custom
  discovery step and `getUserInfo` looks feasible, to be proven in S4.
- Mastodon: each instance needs its own app, created at runtime with the public
  `POST /api/v1/apps` (not RFC 7591). PKCE and `/.well-known/oauth-authorization-server`
  arrive in Mastodon 4.3.0, so Bouncer supports 4.3.0 and later only. The account comes
  from `GET /api/v1/accounts/verify_credentials` (scope `profile`). Its `id` is an opaque
  string with no stated global uniqueness, so the key is (instance host, id) (D18).

### Flows

1. Sign in with a linked identity: outside proof, look up (issuer, subject), open a
   normal Bouncer session. An unknown identity goes to flow 2 or is rejected.
2. First login with an invitation: outside proof plus a valid invitation id; create the
   user, link the identity, consume the invitation, open a session. Without an
   invitation, reject with a generic error that does not reveal whether the identity
   exists.
3. Link another identity: needs a live session and a fresh outside proof (D22). Audit
   entry.
4. Unlink: needs a live session and at least one remaining sign-in method (D22), or two
   for roles that require it (D26). Audit entry.
5. Accept an invitation with an existing account: signed in, redeem the invitation; an
   outside identity may be linked in the same flow under flow 3 (D27).

### Tests

- Unit: (issuer, subject) uniqueness, the last-method guard, invitation redemption,
  refusal to match on email, upstream claims never reaching `Principal`.
- Smoke: a mocked provider logs in, links and unlinks, and a second provider cannot take
  over the first user's account by sharing an email address.
- Tests never call real outside providers (section 13).

### Answered questions

Answered by the operator 2026-11-21:

1. The audit log is enough; the session does not record the login method (D25).
2. Yes, some roles need two or more sign-in methods, starting with organization owner
   (D26).
3. Yes, an invited person with an existing account can accept and link (D27).
4. Start with an allowlist of Mastodon instances and IndieAuth domains (D28).
5. D8 now tracks Better Auth's latest stable release, so Bouncer is no longer held to
   Void's copy.

## 18. Usage and billing (planned)

Status: accepted by the operator 2026-12-09 (D29 to D39). Not in v1. U1 is built
(`apps/billing-server` with the `manual` provider and `bouncer-kit/usage`), not deployed;
choices made while building are in `docs/DECISIONS.md`. Milestones in `docs/roadmap/usage.md`; research, provider comparison
and per-app examples in `docs/research/quotas-and-billing.md`. Nothing here changes
`verify()`, `can()`, `Principal` or the credential formats.

**No payment provider is selected.** The plan is provider agnostic. Polar, Stripe
Billing, Stripe Managed Payments, Paddle and others are candidates in the research, not
choices. Choosing one is an open operator decision, taken before milestone U3.

### Who owns what

```
 app (Hoard, Paparazzi, ...)                  provider adapter (manual first; real one open)
   | kit usage client: check, reserve,          ^  checkout, portal, usage export
   | commit, release, record                    |  signed webhooks
   v  (Bearer machine token, scope usage:write) |
 billing server (Void app, own D1) -------------+
   plans, allowances, balances, reservations,
   usage ledger, outbox, webhook inbox
   | verifies tokens with the kit like any app (D4)
   v
 auth server (unchanged)
```

- Bouncer owns plans, allowances per organization, the usage ledger, and the decision
  "allowed or not" (D30, D32). It never waits on a provider to decide.
- An adapter owns customers, checkout, the customer portal, invoices, refunds and tax (if
  the provider is a merchant of record), turns provider webhooks into a few normalized
  events, and accepts usage exports idempotently.
- A provider never grants roles or permissions, only plans and allowances. This carries
  D17's rule over to payment providers.

### Limit kinds (D29)

| Kind | Check | Example |
| ---- | ----- | ------- |
| Hard quota on a level (gauge) | current level + request <= cap; the level also goes down | Hoard stored bytes, repos |
| Hard quota on a count per period | count in period + request <= cap | posts a month |
| Prepaid credits | reserve before work, commit actual after, release on failure; never recorded after the fact | Paparazzi sandbox seconds |
| Metered usage (postpaid) | record only; an optional spending cap makes it a quota | hosted posts, billed in arrears |

### Interfaces (shapes, not final)

- `core`: types and constants only (`MeterKind`, `UsageDecision`, error codes
  `quota_exceeded` and `insufficient_credits`, D36). The permissions `billing:read` and
  `billing:manage` for organization owners and admins, and the machine scope `usage:write`
  the operator assigns to each app's client, are in the auth server's built-in
  `bouncer.json` (D49).
- Billing server HTTP: `GET /v1/subjects/:orgId/allowances`, `POST /v1/check`,
  `POST /v1/reservations` with `/commit` and `/release`, `POST /v1/events` (batch,
  `{ inserted, duplicates, rejected: [{ id, error }] }`), `PUT /v1/gauges/:orgId/:meter` (absolute level),
  `POST /v1/webhooks/:provider`.
- Kit entry point `@kiffcollective/bouncer-kit/usage` (D38): `check`, `reserve`,
  `commit`, `release`, `record`, plain `fetch` with an optional service binding.
- Adapter: `ensureCustomer`, `checkoutUrl`, `portalUrl`, `exportUsage` (idempotent),
  `parseWebhook` (verifies the signature), `fetchSubscription` (for reconciliation).

### Rules

- Least privilege for apps: a machine client reads and writes only its own app's meters,
  the ones named `<app>.<what>`. The operator registers each client id to an app on the
  billing server; an unregistered client gets nothing, and removing it cuts it off at
  once. A client sees an organization's plan only when it can see a meter there.
- Trust assumption: a registered client may act for any organization on its own app's
  meters. A machine token belongs to no organization, an app serves many, and nothing
  Bouncer holds says which organizations use which app. A leaked app secret therefore
  affects that app's meters for every organization, and nothing else.
- Every usage write carries an idempotency key the app already has (job id, delivery
  id, object id). The ledger has a unique index on (client, meter, key); repeating a write
  returns the first result, and a different write under a used key is reported as a
  conflict. Provider export keys include all three. Events are never edited; corrections
  are operator adjustments with a reason.
- `POST /v1/events` records at most what the app is allowed to record; some events may be
  refused (meter not allowed, unknown meter, gauge, credits). The response includes a
  `rejected` array with `{ id, error }` for each refused event. The overall HTTP status is
  200 and `ok: true` from the kit, even when some events are refused. An app that does not
  check `rejected` will under-count without noticing, so callers must check it.
- Reservations: one conditional write that succeeds only if enough balance is left, with a
  TTL. A cron releases expired reservations.
- Debt is bounded. A commit records at most the reservation plus 10%, so an
  under-estimate can leave a small overdraft (simplicity over strictness, flagged). A
  commit after expiry also records at most what is still available, so it never creates
  debt; work that outlived its TTL may go partly uncharged. Credits are only spent
  through reservations: `POST /v1/events` refuses credits meters.
- A gauge measurement more than 5 minutes ahead of the server's clock is refused, and a
  smaller lead counts as now.
- Webhooks: verify, store in an inbox keyed by the provider's event id, answer 2xx, then
  process. Each webhook is a nudge to fetch current state, so order and duplicates do not
  matter. A daily reconcile catches lost webhooks.
- Outages (D37): provider down means no checkout and usage waits in the D1 outbox
  (Void queues have no dead-letter queue, TECH_STACK trap 9); billing server down means
  the kit returns `billing_unavailable`, expensive meters fail closed.
- Allowances are never cached in tokens (D35). Apps' MCP tools return refusals as tool
  errors with a plain message and an upgrade link; spending actions stay out of MCP.

### Apps

- Paparazzi: credits for sandbox seconds, reserved at job submit with the job id as the
  key, committed by the queue consumer; a concurrency cap and retention per plan. Needs
  Paparazzi on the kit, or at least on machine tokens.
- Hoard: gauges for stored LFS bytes and repos per namespace, reserved in the LFS batch
  handler and corrected by a nightly R2 count. Needs Hoard on the kit and a namespace to
  organization mapping first. Whether forks and `.trash/` count is Hoard's decision.
- Postarella: out of scope. It is single-tenant and lists billing as a non-goal; usage
  billing would only apply to a hosted copy, which is Postarella's decision.

### Open items (later, not now)

- Choosing the real payment provider, and whether it must be a merchant of record.
- Tax and legal questions, to handle with an accountant or adviser before any money
  moves: VAT registration abroad and whether a merchant of record removes it; who is the
  seller on the invoice; refund and consumer rights terms; the provider's acceptable use
  rules for each product. None of these is settled here.
- (Settled in U1: Void 1.12.2 supports app-defined Durable Objects, so D39's upgrade
  path exists. See `docs/DECISIONS.md`.)

## 19. Metrics

Status: accepted by the operator 2026-12-09 (D40 to D48). Not in v1. The package
(`packages/metrics`, stage S1) is built; no app uses it and it is not published.
Milestones in `docs/roadmap/metrics.md`; research, candidate comparison
(Sundo, Traks, Cloudflare products), code shapes and per-app events in
`docs/research/analytics-and-metrics.md`. Nothing here changes `verify()`, `can()`,
`Principal`, the credential formats or the usage ledger.

### Three kinds of numbers

| | Product analytics | Operational metrics | Billing usage (section 18) |
| --- | --- | --- | --- |
| Question | How is it used? | Is it healthy? | What does this organization owe or have left? |
| Subject | Nobody (aggregate) | The deployment | The organization (D32) |
| Accuracy | Sampling and loss are fine | Approximate is fine | Exact, idempotent, never sampled |
| Store | Analytics Engine or a web tool | Workers Logs, Analytics Engine | Billing server D1 |
| Optional | Yes, deployer and user | Deployer's choice, own account | Required wherever billing is on |

### Package shape (not final)

- `MetricsSink { enabled; problem?; record(event); flush() }`. `record` never awaits and
  never throws; `flush` runs through `ctx.waitUntil`.
- `createMetrics(env, catalog, { consent, strict })` returns a sink that records nothing
  unless `KIFF_METRICS` names a provider, any resource that provider needs exists
  (`console` needs none), and consent is `granted`, `unknown` or not given. Any other
  consent value records nothing. A missing resource or unknown provider gives a disabled
  sink with `problem`, for the app's health route; it never crashes the app.
- An undeclared event, prop or value is dropped, as is a string over 96 bytes. An event is
  not recorded, and `problem` says so, if its definition does not match the types, breaks
  the size limits or has a refused name. In every name: id, email, IP, user, account,
  organization, session, principal, ledger and idempotency words, and four digits in a row.
  In prop and value names also: words for people (member, owner, personal and file names,
  phone, address) and for secrets (`sub`, `sid`, `jti`, token, password, secret, API key,
  cookie), unless the name ends in a describing word such as `count` or `type`. The rule
  reads names only: it cannot see values, and unlisted words pass (`name`, `key`, `jobid`).
  `strict` is for tests only: it throws instead, also while metrics are off.
- `defineCatalog` only types the catalog, so a bad one cannot stop a deployment that has
  metrics off.
- Analytics Engine keeps at most 250 data points per invocation. The package does not
  count them.
- Sinks: `console`, `analytics-engine` (binding `METRICS`), later `plausible` (endpoint
  `KIFF_METRICS_ENDPOINT`, covers Traks and Plausible).
- Each app declares a catalog of events with allowlisted props. No free text, user ids,
  emails, IPs, file names or content.

### Rules

- No KIFF default endpoint exists in the code. Every sink writes to the deployer's own
  account or to an endpoint the deployer typed in (D40).
- No Analytics Engine binding in any committed default config: a binding fails deploys on
  accounts without Analytics Engine enabled (code 10089). Apps check this in CI.
- Every app's test suite runs with metrics off and outbound fetch blocked.

### Open items (later, not now)

- Legal points to confirm with an adviser (TODO): consent for cookieless trackers and for
  a daily rotating IP and user agent hash; privacy notices for KIFF-run services; data
  processing terms with Cloudflare; browser store rules if an extension ever collected data.
- The package name.
