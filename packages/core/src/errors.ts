/**
 * Error codes shared by the kit and the auth server. Values are stable strings so apps
 * can log and compare them. Never put credential values in an error.
 */
export const ErrorCode = {
  /** No credential was presented. */
  Unauthenticated: "unauthenticated",
  /** A credential was present but is malformed, unknown, revoked or expired. */
  InvalidCredential: "invalid_credential",
  /** A Bearer token was issued for a different app. */
  WrongAudience: "wrong_audience",
  /** A cookie-authenticated write came from an origin that is not allowed. */
  OriginNotAllowed: "origin_not_allowed",
  /** The auth server could not be reached or answered unexpectedly. */
  AuthUnavailable: "auth_unavailable",
  /** The credential is valid but has been used too often. Try again later. */
  RateLimited: "rate_limited",
  /** The principal lacks the permission. */
  Forbidden: "forbidden",
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];
