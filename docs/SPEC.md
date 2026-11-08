\# Bouncer (CompanyAuth) Spec



Working title. Status: draft v0.1, 2026-11-06.



\## 1. Purpose



Give every new tool at company.com one consistent identity and one consistent way to accept API credentials, so no app re-implements auth. One auth server (auth.company.com) owns identity and mints credentials. Every app uses a small kit that turns whatever credential arrives into the same `Principal`, then asks `can()`.



Stack: TypeScript, Cloudflare Workers, Better Auth.



\## 2. Goals and non-goals



Goals:

\- A person has one login across all apps.

\- Scripts and CLIs authenticate with user-owned or org-owned API keys, like a developer console.

\- Third parties can be given delegated access through OAuth when needed.

\- Adding app N takes under an hour and needs no auth design thinking.

\- Roles are assigned centrally. All apps share one permission vocabulary.



Non-goals for v1:

\- SAML, in either direction.

\- Per-object permissions (ownership, sharing).

\- A public SDK release.

\- Replacing or forking Better Auth.



\## 3. Decisions to confirm



| ID | Decision | Why | Cost or revisit when |

|---|---|---|---|

| D1 | First-party apps share one session cookie on `.company.com` | Simplest, fewest moving parts | Every subdomain can read the cookie. Untrusted or outsider-run tools must use another domain or OAuth. Revisit if any app hosts user content |

| D2 | The provider ships as a template app, not a published package | Better Auth's OAuth provider is changing quickly, and a template lets users upgrade on their own schedule | Revisit once two deployments share identical config |

| D3 | Permission catalog and role map live in `core` | Better Auth builds roles from one statements object, so one definition avoids mismatches | Auth owns the vocabulary. Apps add object-level checks in their own code |

| D4 | Apps ask auth to validate sessions and keys. They never read its database | Auth stays the single owner of identity data | One network call per check unless cached |

| D5 | v1 accepts JWT access tokens only, no opaque tokens | Verify locally against the JWKS | Claims are frozen until expiry, so keep lifetimes short |

| D6 | No React. Login, consent and key pages are server-rendered HTML | Author preference | Framework assumed: Hono (confirm) |



\## 4. Architecture



```

&#x20;browser (session cookie) ----+

&#x20;script or CLI (x-api-key) ---+--> appN.company.com --verify()--> auth.company.com

&#x20;external client (Bearer) ----+          |                       (Better Auth + D1)

&#x20;                                        v

&#x20;                      can(principal, resource, action)

```



Auth mints three credential types. Apps never mint credentials and never store passwords. Bearer tokens are verified locally against auth's JWKS. Sessions and API keys are validated by calling auth.



\## 5. Repo layout



```

CompanyAuth/

&#x20; packages/

&#x20;   core/          types, permission catalog, role map, claim names

&#x20;   kit/           verify(), can(), middleware helpers

&#x20; apps/

&#x20;   auth-server/   provider template: Better Auth config, pages, migrations

&#x20;   demo-app/      example app using the kit

&#x20; package.json     workspaces

```



Dependency rule: `kit` imports `core`. `auth-server` imports `core`. `core` imports nothing. `kit` never imports from `auth-server`.



\## 6. Packages



core:

\- Types: `Principal`, `CredentialKind`, error codes.

\- Permission catalog: resources mapped to allowed actions.

\- Role map: role name to permissions.

\- Constants: header names, claim names (`roles`, `groups`, `entitlements` per RFC 9068).

\- No runtime dependencies.



kit:

\- `createKit(config)`: auth URL, issuer, this app's audience, optional JWKS URL, optional custom fetcher (so a service binding can replace the public network).

\- `verify(request)`: returns a `Principal` or null.

\- `can(principal, resource, action)`: boolean.

\- `requirePermission(resource, action)`: middleware for Hono.

\- Avoid importing all of Better Auth. Prefer `jose` plus fetch, subject to the bundle check in section 14.



auth-server (template):

\- Better Auth with: JWT, OAuth provider, API key, organization (access control from `core`).

\- Login, consent, and an account page to create, list and revoke API keys.

\- Cross-subdomain cookie config, trusted first-party clients, migrations.

\- Sign-up closed by default (invite only). Configurable.

\- `client\_credentials` disabled until an admin assigns scopes.



\## 7. Credentials and verify()



| Credential | Carried in | Minted by | Verified by | Principal kind |

|---|---|---|---|---|

| Session | Cookie | Login | Call to auth's session endpoint | `user` |

| API key | `x-api-key` | Account page | Call to auth's key verify endpoint | `apiKey` |

| Access token | `Authorization: Bearer` | OAuth flow | JWKS signature plus claim checks | `user` or `client` |



Rules for `verify()`:

1\. Explicit credentials beat ambient cookies. Order: Bearer, then `x-api-key`, then session cookie.

2\. First credential present wins. If it fails, fail closed. Never fall through to the next.

3\. Bearer tokens must pass signature, `iss`, `aud` (this app), `exp`, and the `at+jwt` type check. Reject anything that looks like a session JWT.

4\. The provider adds a custom claim marking machine tokens, because a machine token's `sub` can be the client id. The kit trusts that claim only from a verified token.

5\. No credential returns null (anonymous).



\## 8. Principal and authorization



| Field | Meaning |

|---|---|

| `id` | Who is acting: user id, or client id for machine tokens |

| `kind` | `user`, `apiKey`, or `client` |

| `ownerUserId` | Owning user for user-owned keys |

| `orgId` | Organization, if any |

| `roles` | Role names from membership |

| `permissions` | Effective permissions, already intersected (see below) |

| `credentialId` | Session, key, or client id, for audit |



Effective permissions:

\- Session: permissions derived from the user's roles.

\- User-owned API key: key permissions intersected with the owner's current role permissions, so demoting a user narrows their keys.

\- Org-owned API key: key permissions only.

\- OAuth user token: scopes intersected with the user's role permissions.

\- Machine token: scopes assigned by an admin.



Scopes are written as `resource:action` (for example `files:read`), so mapping to permissions is trivial.



Staleness policy: sessions and keys are validated live. The kit may cache per isolate, default off. Access tokens are short-lived. Session cookie caching is disabled in auth so a logged-out user cannot pass.



\## 9. Cloudflare notes



\- Better Auth is reported to need Drizzle or Kysely for D1. Verify.

\- D1 bindings exist only inside the request handler, so initialize auth per request through a factory. Verify.

\- Cookie domain `.company.com`. Secrets and signing keys stay in auth only.

\- The kit's custom fetcher lets apps call auth over a Worker service binding. Evaluate.



\## 10. Security requirements



\- `iss` and `aud` are always checked explicitly. No defaults that accept.

\- API keys hashed at rest, prefix stored for display, full key shown once.

\- Keys and tokens never logged. Redact headers in errors.

\- CSRF protection for state-changing requests that use cookies. Mechanism to decide.

\- Cookies: httpOnly, secure. Untrusted subdomains go on a different registrable domain.

\- Rate limits on sign-in and key verification.

\- Audit trail for key create and revoke, and role changes. Evaluate the community audit log plugin.

\- Secret rotation using Better Auth's versioned secrets.



\## 11. Versioning and CI



\- `core` and `kit` release in lockstep with the auth-server template tag.

\- `better-auth` pinned to a tested range.

\- CI runs the demo app against the demo auth server on each change. Examples are the integration tests.

\- Release tooling: Changesets (preference, not a requirement).



\## 12. Milestones



| # | Deliverable | Done when |

|---|---|---|

| M0 | Repo skeleton, workspaces, CI, `core` types | Builds and tests pass in CI |

| M1 | auth-server deployed: password login, org, JWT, cookie on `.company.com` | A user can log in and see the account page |

| M2 | `kit.verify()` for sessions, `demo-app` behind it | Logging in once works on auth and demo-app |

| M3 | API keys: create in account page, verify in kit with permissions | A script calls demo-app with a key, and a revoked key fails |

| M4 | OAuth provider: first-party trusted client, then optional machine tokens | A Bearer token is accepted and a wrong-audience token is rejected |

| M5 | Second app wired from docs alone | Under one hour, no auth code written |



\## 13. Later, not v1



\- Per-object permissions: policy engine behind an AuthZEN-style interface.

\- Continuous access evaluation (CAEP) for faster revocation.

\- Rich Authorization Requests, DPoP.

\- Public release of `core` and `kit`.

\- Backup identity paths (outage handling for auth).



\## 14. Open questions and unverified claims



Not verified in research so far:

\- Whether the statements object from Better Auth's access control imports lightly enough for Worker bundles.

\- D1 adapter requirement and per-request initialization (section 9).

\- Whether Better Auth access tokens follow RFC 9068 fully, and exactly which custom claim hooks exist.

\- Whether org roles feed API key default permissions automatically, or must be wired.

\- Worker service bindings for auth calls: docs not read.

\- The OAuth provider is moving quickly (issues seen on 1.7.2, docs for 1.6 and a 1.8 beta). Pick the version to pin.

\- The OIDC provider plugin is being deprecated. Use the OAuth provider plugin.



To decide:

\- Final name and npm scope (availability unchecked).

\- License.

\- Whether Hono is the framework.

\- CSRF mechanism for cookie-authenticated writes.

