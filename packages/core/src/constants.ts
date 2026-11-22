/**
 * Every API key starts with this. Keys travel as `Authorization: Bearer <key>`, like
 * access tokens, and the prefix tells them apart: a JWT always starts with `eyJ` (D16).
 * Part of the contract: changing it breaks every issued key.
 */
export const API_KEY_PREFIX = "bnc_";

/** JWT `typ` header required on access tokens (RFC 9068). */
export const ACCESS_TOKEN_TYPE = "at+jwt";

/** Access token claim names (RFC 9068 section 2.2.3.1, plus the Bouncer machine marker). */
export const Claim = {
  roles: "roles",
  groups: "groups",
  entitlements: "entitlements",
  /** Set by the auth server on client credentials tokens. Trusted only after verification. */
  machine: "bouncer_machine",
  /** The user's display name (OIDC `name`), on user tokens only. */
  name: "name",
  /** The organization a user token acts for. */
  orgId: "org_id",
} as const;

/**
 * Better Auth's session cookie name with the auth server's default prefix. Over HTTPS the
 * browser holds it as `__Secure-better-auth.session_token`.
 */
export const SESSION_COOKIE = "better-auth.session_token";

/**
 * Auth server route that turns a session cookie into a `Principal` (SPEC 9). It sits
 * outside `/api/auth`, which belongs to Better Auth.
 */
export const PRINCIPAL_PATH = "/api/principal";

/**
 * Where the auth server publishes the keys that sign access tokens, relative to its
 * origin. Better Auth's JWT plugin serves it under `/api/auth`.
 */
export const JWKS_PATH = "/api/auth/jwks";
