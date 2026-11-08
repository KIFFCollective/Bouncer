/** Header that carries an API key. */
export const API_KEY_HEADER = "x-api-key";

/** JWT `typ` header required on access tokens (RFC 9068). */
export const ACCESS_TOKEN_TYPE = "at+jwt";

/** Access token claim names (RFC 9068 section 2.2.3.1, plus the Bouncer machine marker). */
export const Claim = {
  roles: "roles",
  groups: "groups",
  entitlements: "entitlements",
  /** Set by the auth server on client credentials tokens. Trusted only after verification. */
  machine: "bouncer_machine",
} as const;
