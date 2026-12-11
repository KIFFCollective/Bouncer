# Pluggable permissions and the first npm release

Status: research for the operator, 2026-12-10. Planning only: no code changes. Answers the
operator's two comments on PR 17 (Paparazzi P0):

1. "Is there any way we can separate the permissions for the various items? Enhancements
   and permission stuff should be easily pluggable into Bouncer. [...] Maybe a separate
   file or structure for the Paparazzi perms, `@kiffcollective/bouncer-paparazzi`? We'll
   have more products and services that need to use Bouncer."
2. On the packed tarball guide: "We can npm release as soon as you need [...] if we need
   npm let's do that."

Sources are marked [BNC] for this repo (origin/main at `6e30ec6` and PR 17's branch
`prime/paparazzi-p0`), [PAP] for Paparazzi PR 8 (`docs/research/auth-with-bouncer.md`),
[NPM] for docs.npmjs.com, [PNPM] for pnpm.io, [BA] for better-auth.com, all read on
2026-12-10. Anything not confirmed in a source is marked VERIFY.

## 1. Summary

- **Permissions.** Recommend **app manifests as data** (option C in section 3). Each
  product keeps a small JSON file in its own repo that lists its resources, actions and
  suggested role grants. The auth server deployment loads the manifests it has been given
  and builds the catalog, role map, OAuth scopes and key permissions from them at start
  up. `core` keeps only the manifest format, the merge and validation functions, and
  Bouncer's own resources (`billing`, `usage`). Adding a product means adding one data
  file to the auth server's config and redeploying it. No `core` or `kit` release, no new
  npm package, no Bouncer code change.
- **No `@kiffcollective/bouncer-paparazzi` package.** A package per product gives the
  best types but costs one npm package, one auth server dependency and one cross-repo
  release per product. The manifest gives the same result with a file.
- **PR 17.** Do not ship `textures` inside `core`. Land the manifest loader first, then
  Paparazzi's permissions arrive as `paparazzi.json`. Keep PR 17's `prepack` scripts.
  Drop the packed tarball guide (`docs/guides/install-packed-packages.md`) and the
  "vendor the tarballs" decision.
- **npm.** Publish `0.1.0` of `core` and `kit` from GitHub Actions with npm trusted
  publishing (OIDC), no long-lived token. The `@kiffcollective` org already exists on npm
  (it holds two other packages); neither Bouncer package exists yet. Brand-new packages
  cannot be bound to a trusted publisher until they exist, so the very first version goes
  through npm's staged publishing and an operator approval with 2FA. After that, every
  release is a tag push. Token-based direct publishing ends in January 2027 [NPM], so the
  TODO to "add an npm automation token to CI" should be replaced, not done.
- **Provenance needs a public repo.** KIFFCollective/Bouncer is private today. npm
  generates provenance only for public packages published from public repositories [NPM].
  Making the repo public is the operator's call (section 7).

## 2. How permissions work today

[BNC] `packages/core/src/roles.ts` holds one `permissionCatalog` object and one
`rolePermissions` map. Everything else reads those two module globals.

```mermaid
flowchart LR
  subgraph core["@kiffcollective/bouncer-core"]
    CAT["permissionCatalog<br/>demo, billing, usage (+ textures in PR 17)"]
    ROLES["rolePermissions<br/>owner, admin, member"]
  end
  subgraph auth["apps/auth-server"]
    AC["access-control.ts<br/>Better Auth createAccessControl"]
    SC["oauth-config.ts<br/>APP_SCOPES"]
    KR["key-rules.ts, services/api-keys.ts<br/>fromStatements, permissionsForRoles"]
    PR["services/principal.ts, token-claims.ts<br/>permissionsForRoles"]
  end
  subgraph apps["apps using kit"]
    KIT["kit.can(principal, 'textures', 'convert')<br/>reads principal.permissions only"]
  end
  CAT --> AC & SC & KR
  ROLES --> AC & KR & PR
  PR -- "Principal / entitlements claim" --> KIT
```

Two facts shape the design:

- **Only the auth server needs the catalog.** `kit.can()` checks
  `principal.permissions.includes("resource:action")` and never reads the catalog
  [BNC `packages/core/src/roles.ts`]. Apps already call `can()` with plain strings
  (`can(principal, "billing", "read")` in `apps/billing-server/server/access.ts`). So a
  product's vocabulary is an auth server concern, not a library concern. Releasing `core`
  for every new product is a cost with no benefit to the apps.
- **Better Auth wants the vocabulary at start up, not per request.** The organization
  plugin's access control is built from a statements object passed to
  `createAccessControl` [BNC `server/access-control.ts`]. Its dynamic access control
  stores extra roles per organization in an `organizationRole` table, but those roles can
  only use resources and actions already declared in the `ac` instance [BA organization
  docs, "Dynamic Access Control"]. The OAuth provider's `scopes` is a static list in the
  plugin options; per client lists must be a subset of it [BA oauth-provider tokens and
  clients docs]. So whatever the source, the vocabulary must be known when the auth
  instance is built.

PR 17 shows the cost of the current shape: adding Paparazzi touched `core`'s source, three
role lists, the `core` tests and three auth server tests, and it would need a `core`
release before any outside app could see it [BNC PR 17 files].

## 3. Options

### A. A file per app inside `core`

`packages/core/src/apps/paparazzi.ts` exports `{ textures: ["read", "convert"] }` and its
role grants; `roles.ts` merges every file in that folder.

- Tidier than today, and keeps full literal types (`Resource` stays a union).
- Still a Bouncer code change, a `core` release and an auth server redeploy for every
  product, and a change to every product's permissions is a Bouncer PR.
- Every self-hosted Bouncer ships KIFF's product vocabulary, whether or not it runs those
  products. A third party cannot add their own product without forking `core`.

### B. One npm package per app (`@kiffcollective/bouncer-paparazzi`)

Each product publishes a tiny package exporting its resources and role grants. The auth
server depends on the packages for the products it serves; the product imports its own
package for typed constants.

- Best type safety on both sides, and the product owns its vocabulary.
- One more npm package per product, each needing its own trusted publisher setup
  (section 6). The auth server gains one dependency per product, and AGENTS.md requires
  approval for every new dependency. A permission change is a release in the product
  repo, then a dependency bump and redeploy in Bouncer: three steps in two repos.
- Where does the package live? In Bouncer, it is option A with extra packaging. In the
  product repo, an AGPL product (Paparazzi) publishes an MIT side package, and Bouncer's
  build depends on another private repo's release.

### C. Apps declare permissions as data (recommended)

Each product keeps a manifest, `bouncer.permissions.json`, in its own repo. The auth
server deployment holds copies of the manifests it accepts, in
`apps/auth-server/permissions/*.json`, and builds the vocabulary from them at start up.

```json
{
  "$schema": "https://unpkg.com/@kiffcollective/bouncer-core/manifest.schema.json",
  "app": "paparazzi",
  "name": "Paparazzi",
  "resources": {
    "textures": {
      "description": "Texture conversion",
      "actions": {
        "read": "See formats, your jobs and their results",
        "convert": "Upload textures and start conversion jobs"
      }
    }
  },
  "roles": {
    "owner": ["textures:read", "textures:convert"],
    "admin": ["textures:read", "textures:convert"],
    "member": ["textures:read", "textures:convert"]
  }
}
```

- Adding or changing a product is a data change in the auth server's config plus a
  redeploy. No `core` or `kit` release, no new package, no new dependency.
- The deployer decides which products their auth server knows. A self-hoster running only
  their own apps loads only their own manifests.
- The descriptions give the consent page and the keys page human text for each scope,
  which they lack today.
- Types are weaker inside the auth server (resources are strings read from data), and
  the product gets types only if it keeps its manifest as a typed module (section 4.2).

### D. Rejected variants of C

- **The auth server fetches manifests from each app at run time** (for example
  `https://paparazzi.kiff.website/.well-known/bouncer-permissions.json`). Rejected: an
  app could declare itself any resource and any role grant, the auth server would depend
  on every app being up at start, and Better Auth needs the list before the first request.
- **Manifests stored in D1 and edited on an admin page.** Possible later. It needs the
  auth instance built after an async D1 read, which Void's `defineAuth` may not allow
  (VERIFY), and it moves a security review from a pull request to a web form. Not worth
  it for a handful of products.

### Comparison

| Concern | A. File in core | B. Package per app | C. Manifest as data |
| --- | --- | --- | --- |
| Steps to add a product | Bouncer PR, `core` release, auth redeploy | product release, Bouncer dependency PR, auth redeploy | data file in auth config, auth redeploy |
| `core` / `kit` release per product | yes / no | no / no | no / no |
| New npm package per product | no | yes | no |
| New auth server dependency per product | no | yes (needs approval) | no |
| Type safety in the app | full | full | full if the manifest is a typed module (4.2), otherwise strings |
| Type safety in the auth server | full | full | strings, checked by a validator at start up and in tests |
| OAuth scopes and key permissions | automatic | automatic | automatic, plus per audience scopes (4.4) |
| Self-hosters | get every KIFF product's vocabulary | install packages for the products they run | load only the manifests they want |
| Who decides what a product may declare | Bouncer reviewers | product owner, then Bouncer reviewers on the bump | product owner proposes, auth deployer accepts by copying the file |
| Third party products | fork `core` | publish a package, then Bouncer must depend on it | add a file to their own deployment |

## 4. The recommended design in detail

```mermaid
flowchart TB
  subgraph product["Product repo (for example Paparazzi)"]
    MAN["bouncer.permissions.ts<br/>(as const, typed)"]
    JSON1["bouncer.permissions.json<br/>(written by a test)"]
    MAN --> JSON1
  end
  subgraph deploy["Auth server deployment (apps/auth-server)"]
    DIR["permissions/<br/>bouncer.json (built in)<br/>demo.json<br/>paparazzi.json"]
    CFG["AUTH_OAUTH_RESOURCES<br/>app id to audience URL"]
    LOAD["server/permissions.ts<br/>loadVocabulary()"]
    DIR --> LOAD
    CFG --> LOAD
    LOAD --> AC2["Better Auth roles"]
    LOAD --> SC2["OAuth scopes,<br/>per resource allowedScopes"]
    LOAD --> KR2["key permissions,<br/>principal permissions"]
  end
  JSON1 -- "copied by a reviewed PR" --> DIR
  subgraph corepkg["@kiffcollective/bouncer-core"]
    FMT["PermissionManifest type, JSON schema,<br/>parseManifest, buildVocabulary"]
  end
  FMT -.-> MAN
  FMT -.-> LOAD
```

### 4.1 What `core` holds

- `PermissionManifest` type and a JSON schema for it.
- `parseManifest(value): PermissionManifest | error` and
  `buildVocabulary(manifests): Vocabulary`, where `Vocabulary` has the merged catalog, the
  role map and the list of `resource:action` strings.
- The existing helpers (`isCatalogPermission`, `permissionsForRoles`, `fromStatements`)
  take a `Vocabulary` argument instead of reading module globals. This is a breaking
  change to `core`'s API, which is fine before `1.0.0` (SPEC 2) and best done before the
  first release.
- Bouncer's own manifest: `billing` and `usage`. These belong to Bouncer's billing server
  and stay built in. `demo` moves to the demo app's manifest.
- Still no runtime dependencies. Validation is plain code, as in `kit` (D9).

### 4.2 Type safety

- **In the auth server**, resources become strings read from data. The validator rejects
  a bad manifest at start up, and a unit test loads every file in `permissions/` so a bad
  file fails `pnpm check` before it can be deployed.
- **In the product**, the manifest is written as
  `export const permissions = { ... } as const satisfies PermissionManifest` in
  `bouncer.permissions.ts`. `core` exports a type helper, `PermissionOf<typeof
  permissions>`, giving the union `"textures:read" | "textures:convert"`. A typed wrapper
  around `kit.can()` takes that union, so a typo is a compile error. A unit test in the
  product writes or compares `bouncer.permissions.json`, the file the auth server copies.
  No CLI, no new dependency. (JSON imports in TypeScript widen strings, so the typed
  module must be the source and the JSON the output.)
- `kit.can(principal, resource, action)` keeps its string signature, so nothing breaks.

### 4.3 Trust: who may declare what

- **A product proposes; the auth deployer accepts.** Nothing reaches the auth server
  except files a reviewer merged into the deployment's `permissions/` folder. KIFF's
  deployment is this repo, so for KIFF that is a data-only PR to Bouncer reviewed like any
  other. A third party's deployment is their own copy of the template (D2).
- **Reserved names.** A manifest may not declare Bouncer's own resources (`billing`,
  `usage`) or Better Auth's organization statements (`organization`, `member`,
  `invitation`, `team`, `ac`, and `apiKey`, which the auth server adds) [BNC
  `server/access-control.ts`]. Two manifests may not declare the same resource. Either
  case fails start up and the test.
- **Roles stay Bouncer's.** Manifests grant permissions to Bouncer's existing
  organization roles (`owner`, `admin`, `member`); they cannot invent roles. Unknown role
  names are an error. Whether a product may grant to `owner` and `admin` without the
  deployer's say is a decision (section 8, P3).
- **Machine only permissions** (like `usage:write`) are written by granting the
  permission to no role. Only an admin assigned machine client can then hold it, exactly
  as today (SPEC 10).
- **A manifest never widens what a principal already holds**: key permissions are still
  intersected with role permissions (SPEC 10), and OAuth user tokens are still scopes
  intersected with `entitlements`.

### 4.4 Keys and OAuth scopes

- Every `resource:action` in the merged vocabulary is an OAuth scope and a permission a
  key may be given, as today [BNC `oauth-config.ts`, `services/api-keys.ts`].
- New, and only possible because each manifest names its app: Better Auth lets each OAuth
  resource (audience) carry `allowedScopes`; requested scopes are narrowed to that list,
  and a request left with none fails with `invalid_scope` [BA oauth-provider tokens
  docs]. The loader sets Paparazzi's audience to Paparazzi's scopes plus the OIDC scopes,
  so a token minted for Paparazzi cannot carry `billing:manage`. Note: when a client
  requests several resources at once, Better Auth issues one scope set narrowed to the
  intersection [BA], so a multi-audience token gets fewer scopes. That is the safe
  direction.
- The mapping from app id to audience URL stays deployment config, because the URL
  differs per deployment. Today `AUTH_OAUTH_RESOURCES` is a plain list of URLs [BNC CI
  workflow]; it becomes `paparazzi=https://paparazzi.kiff.website,demo=...`, keeping the
  plain form working for one release.
- The consent page and keys page show each scope's description from the manifest.

### 4.5 Role mapping

- The role map is the union of every manifest's `roles` grants, plus Bouncer's own.
- A deployer can override a product's suggested grants without editing the product's
  file, with an optional `permissions/overrides.json` (for example "members get
  `textures:read` only", Paparazzi's option 10.4 B [PAP]). Keep this out of the first cut
  unless the operator wants it (section 8, P4).
- Better Auth's static roles are rebuilt from the merged map exactly as
  `access-control.ts` does now. Dynamic access control is not needed.

### 4.6 Self-hosting

- A self-hoster deploying their own Bouncer copies the manifests of the products they run
  into `permissions/`. Paparazzi's self-host path in its plan (token mode, or deploying
  Bouncer [PAP section 7]) is unchanged; deploying Bouncer gains one step: copy
  `bouncer.permissions.json`.
- Nothing in `core` names KIFF products, so the published packages stay neutral.

### 4.7 Migration

```mermaid
flowchart LR
  S1["Step 1<br/>core: manifest type, schema,<br/>buildVocabulary; helpers take<br/>a Vocabulary"] --> S2["Step 2<br/>auth server: loader,<br/>permissions/ folder with<br/>bouncer.json and demo.json"]
  S2 --> S3["Step 3<br/>paparazzi.json (replaces PR 17 B1);<br/>per audience scopes"]
  S3 --> S4["Step 4<br/>publish core and kit 0.1.0"]
  S4 --> S5["Step 5<br/>Paparazzi installs from npm,<br/>keeps its typed manifest"]
```

1. **`core`:** add the format, schema and `buildVocabulary`; change the helpers to take a
   `Vocabulary`; move `demo` out. Same output for today's roles, checked by the existing
   role tests.
2. **Auth server:** `server/permissions.ts` loads `permissions/*.json` (bundled at build
   time, so no file reads on Workers) and passes the vocabulary to access control, OAuth
   config, key rules and token claims. Existing keys keep working: they store
   `resource:action` statements, and the names do not change. A permission removed from
   every manifest is dropped by `fromStatements` (fail closed), as today.
3. **Paparazzi:** add `permissions/paparazzi.json` with PR 17's `textures` vocabulary and
   grants. Set per audience scopes. Close or rework PR 17's B1.
4. **Release** (section 6). `core` 0.1.0 then ships the manifest API, not product names.
5. Later, when a second product arrives, it adds one file. Measure it against M5's "under
   one hour" goal.

The ordering tradeoff: Paparazzi P1 can start now with PR 17's B1 merged and migrate later,
or wait a few days for steps 1 to 3. Shipping `textures` in `core` 0.1.0 would put a
product name into the first public API and need a breaking change to take it out.
Recommendation: do steps 1 to 3 first; they are small and they unblock the release too.

## 5. What else must change

| Where | Change |
| --- | --- |
| SPEC 2 | Goal "All apps share one permission vocabulary" becomes "All apps share one permission format and one role set; each deployment loads the vocabularies of the apps it serves". |
| SPEC 4, D3 | Amend: `core` holds the manifest format and Bouncer's own resources; product vocabularies are manifests loaded by the auth server. New decisions D49 onward (section 8). |
| SPEC 8 | `core` bullets: manifest type, schema, `buildVocabulary`. Auth server bullets: `permissions/` folder, loader, per audience scopes. |
| SPEC 10 | Scopes are per audience; descriptions come from manifests. |
| SPEC 14 | Release by trusted publishing (section 6), not "an npm token for `@kiffcollective`". `repository` field required. Changesets stays a preference. |
| `docs/DECISIONS.md` | Replace PR 17's B1 entry with the manifest decision; drop the B7 tarball entry, keep the `prepack` part. Record the VERIFY results from section 6. |
| `docs/roadmap/v1.md` M5 | Add: manifest loader (steps 1 to 3) before the release; "publish from CI by trusted publishing"; first version through staged publishing. |
| `docs/TODO.md` | Replace "[Operator] add an npm automation token to CI" with the operator steps in 6.3. Close "[Agent] Evaluate npm provenance" with this document's finding. |
| `packages/core`, `packages/kit` `package.json` | Add `repository` (`git+https://github.com/KIFFCollective/Bouncer.git`, with `directory`), required to match for trusted publishing and provenance [NPM]. Keep `prepack`. |
| `.github/workflows/release.yml` | New, section 6.2. |
| README | "Add Bouncer to an app" (M5) gains "add your manifest to the auth server". Remove the link to the tarball guide. |
| `docs/TECH_STACK.md` 8.6 and 8.7 | 8.6: "Publish from CI only" plus trusted publishing steps. 8.7: an app adopting Bouncer writes `bouncer.permissions.ts` and its JSON, and asks the auth deployer to add it; install from npm, no tarballs. TECH_STACK is shared with the Pancakes template, so the same text goes there. |
| Paparazzi PR 8 | B1 becomes "add `paparazzi.json` to Bouncer's auth config"; B7 and decision 10.5 become "install from npm"; risk "Shared catalog coupling" is resolved (a permission change needs an auth redeploy, not a `core` release). Paparazzi P1 adds `bouncer.permissions.ts`. |
| Pancakes template | If it ships Bouncer wiring, add an empty `bouncer.permissions.ts` and the JSON test. Otherwise only the TECH_STACK text. |
| Other KIFF apps | Each that adopts Bouncer does the same as Paparazzi: one manifest, one data PR to the auth deployment. Today only this repo's demo-app and billing-server use the kit; Paparazzi is the first outside app [PAP]. |

## 6. Publishing `core` and `kit` (M5)

### 6.1 Facts checked

| Fact | Source |
| --- | --- |
| The `@kiffcollective` org exists and already holds two packages; neither Bouncer package exists yet | registry API, 2026-12-10 |
| Free orgs get unlimited public packages; owners, admins and members can all publish in the scope | [NPM] creating-an-organization, organization-roles-and-permissions |
| Trusted publishing needs npm CLI 11.5.1 or later, Node 22.14.0 or later, `id-token: write`, and a GitHub hosted runner | [NPM] trusted-publishers |
| The trusted publisher names org, repo, workflow file name (exact, case sensitive) and an optional GitHub environment | [NPM] trusted-publishers |
| `npm trust` needs npm 11.15.0 or later, and the package must already exist | [NPM] cli/v12/commands/npm-trust |
| A new trusted publisher config must publish successfully within 2 days or it expires | [NPM] trusted-publishers |
| Staged publishing can create a new package; it publishes a public placeholder `0.0.0-stage`, and the real version stays hidden until a maintainer approves it with 2FA | [NPM] staged-publishing, cli/v12/commands/npm-stage |
| Trusted publishing generates provenance automatically, but only for a public package from a public repository, and `repository.url` must match | [NPM] trusted-publishers, generating-provenance-statements |
| Legacy tokens were removed in November 2025; direct publishing with granular tokens ends in January 2027, replaced by stage only tokens or trusted publishing | [NPM] about-access-tokens |
| After trusted publishing works, npm recommends "Require two-factor authentication and disallow tokens"; trusted publishers keep working | [NPM] trusted-publishers |
| `pnpm -r publish` publishes only versions not yet on the registry; pnpm mentions trusted publishing and provenance, but the docs give no minimum version | [PNPM] cli/publish |
| `pnpm pack` applies `publishConfig` and rewrites `workspace:*` | [BNC] DECISIONS 2026-11-07, PR 17's B7 proof |

VERIFY before relying on it: whether the pinned pnpm (`12.16.1`) does OIDC publishing;
whether `npm publish <tarball>` from OIDC adds provenance the same way as publishing a
folder; whether a mismatched GitHub environment is refused (the docs list the field but
do not say so).

### 6.2 The release pipeline

Use pnpm to build and pack (it applies `publishConfig` and rewrites `workspace:*`), then
npm to publish the tarballs (npm's OIDC path is the documented one). This avoids
depending on pnpm's undocumented OIDC version.

```mermaid
sequenceDiagram
  participant Op as Operator
  participant GH as GitHub (tag v0.1.0)
  participant CI as release.yml (GitHub hosted)
  participant NPM as npm registry
  Op->>GH: merge version PR, push tag v0.1.0
  GH->>CI: run in environment "npm"
  Note over CI: optional approval gate on the environment
  CI->>CI: pnpm install --frozen-lockfile, pnpm check, pnpm build
  CI->>CI: pnpm pack core and kit
  CI->>NPM: npm publish core.tgz (OIDC token, no secret)
  CI->>NPM: npm publish kit.tgz
  NPM-->>CI: published, with provenance if the repo is public
```

- Trigger: a pushed tag `v*`. `core`, `kit` and the template share one version and one
  tag (SPEC 14).
- Job permissions: `contents: read`, `id-token: write`, nothing else.
- Install npm `^11.15` in the job (`npm install -g npm@^11.15`), because the npm bundled
  with Node 24 may be older than 11.5.1.
- Publish `core` before `kit`, since `kit` depends on `core` at the same version.
- Versioning: SemVer from `0.1.0` (SPEC 14). For now a version bump is one small PR
  changing both `package.json` versions. Changesets with a fixed group (SPEC 14's
  preference) can come later; it adds a dependency that needs approval, and two packages
  in lockstep do not need it yet.
- Dist tags: `latest` only. Pre-releases, if ever, use `next`.

### 6.3 Step by step

Steps marked **Operator** need the npm account (with 2FA) or GitHub admin rights. Agents
cannot do them, and AGENTS.md forbids publishing from a local machine.

1. **Operator:** decide whether to make KIFFCollective/Bouncer public (section 8, R1).
   Before doing so, an agent runs a secret scan and checks `void.lock.json` files, which
   hold the Cloudflare account id (an open TODO).
2. **Agent:** steps 1 to 3 of the migration (4.7), so `core` 0.1.0 ships the manifest API.
3. **Agent:** add `repository` to both `package.json` files, add `release.yml`, set both
   versions to `0.1.0`, update SPEC 14, TODO and DECISIONS. PR, CI green, merge.
4. **Operator, GitHub:** create the environment `npm` in the repo settings. Optionally add
   yourself as a required reviewer, so every release waits for a click.
5. **Operator, first publish of each new package** (once, because trusted publishing
   cannot be set up for a package that does not exist):
   - From a clean checkout of the release commit, `pnpm --filter
     @kiffcollective/bouncer-core pack` and the same for `kit` (the `prepack` script
     builds first).
   - `npm stage publish <core tarball> --access public`, then the same for `kit`. This
     creates both package names with the `0.0.0-stage` placeholder; the real `0.1.0` stays
     hidden.
   - Review with `npm stage list` and `npm stage view`, then `npm stage approve <id>` for
     each, with 2FA.
   - This is the one exception to "never publish from a local machine". The alternative
     that keeps the rule is a `workflow_dispatch` job that runs `npm stage publish` with a
     short-lived granular token without 2FA bypass, then the operator approves; it needs a
     temporary secret. See R3.
6. **Operator, npm:** for each package, Settings, Trusted publishing, GitHub Actions:
   organization `KIFFCollective`, repository `Bouncer`, workflow `release.yml`,
   environment `npm`. Or `npm trust github` from npm 11.15 or later. The config must be
   used within 2 days.
7. **Operator, npm:** for each package, Settings, Publishing access, "Require two-factor
   authentication and disallow tokens".
8. **Agent:** bump to `0.1.1` (or the next real change), PR, merge. **Operator:** push the
   tag. Confirm the CI publish works and, if the repo is public, that the package page
   shows provenance.
9. **Agent:** README install guide (M5), Paparazzi switches from planned tarballs to
   `npm install @kiffcollective/bouncer-kit @kiffcollective/bouncer-core`.

### 6.4 PR 17's tarball guide

Drop it. With npm available, the guide is a workaround with manual repacking on every
change, and it would need maintaining until the release anyway. Keep the two `prepack`
lines: they make step 5 safe on a clean checkout and cost nothing. Paparazzi's decision
10.5 becomes "install from npm" [PAP].

## 7. Risks

- **Private repository, no provenance.** Trusted publishing still removes the token; only
  the provenance badge and attestation are lost. Making the repo public exposes history,
  including any committed account ids.
- **The first publish is manual.** Two packages, once. After step 7 no token can publish.
- **Auth server redeploy per product change.** Cheaper than a `core` release, but still
  a deploy. Acceptable at KIFF's scale; the D1 registry (option D) is the escape hatch.
- **Bad manifest takes auth down.** Mitigated by the test that loads every file, so a bad
  file fails CI before deploy. The loader could skip a bad manifest instead of failing,
  but a silently missing product is worse to debug. Tradeoff flagged; recommend failing.
- **Scope name clashes across products.** Two products wanting `files` must choose
  distinct names. Prefixing every resource with the app id would prevent clashes but
  makes scopes longer and changes PR 17's `textures:*`. Decision P2.

## 8. Decisions for the operator

Permissions:

- **P1.** Adopt manifests as data (option C), and drop the per product package idea.
  Recommended.
- **P2.** Resource names: free names checked for clashes (recommended, keeps
  `textures:read`), or always prefixed by app id (`paparazzi-textures:read`).
- **P3.** May a manifest grant to `owner` and `admin` without the deployer's say?
  Recommended yes: the deployer already reviews the file when copying it.
- **P4.** Deployer overrides of a product's role grants (`overrides.json`): now or later.
  Recommended later.
- **P5.** Order: manifest loader before Paparazzi's permissions and before 0.1.0
  (recommended), or merge PR 17's B1 now and migrate later.

Release:

- **R1.** Make KIFFCollective/Bouncer public to get provenance. Recommended yes, after a
  secret scan; the packages are already MIT and public by D12.
- **R2.** Require a reviewer on the `npm` GitHub environment, so each release waits for
  your click. Recommended yes.
- **R3.** First publish: from your machine with `npm stage publish` and 2FA approval
  (recommended, simplest, one time), or from CI with a short-lived token.
- **R4.** Changesets now or later. Recommended later.
- **R5.** Drop PR 17's tarball guide and keep `prepack`. Recommended yes.
