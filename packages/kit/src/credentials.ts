import { API_KEY_PREFIX, SESSION_COOKIE } from "@kiffcollective/bouncer-core";

/** The credential `verify()` acts on. Values are secrets: never log them. */
export type Credential =
  | { readonly kind: "bearer"; readonly token: string }
  | { readonly kind: "apiKey"; readonly key: string }
  /** `cookie` holds only the session cookie pairs, ready for a `Cookie` header. */
  | { readonly kind: "session"; readonly cookie: string };

const SESSION_COOKIE_NAMES = new Set([SESSION_COOKIE, `__Secure-${SESSION_COOKIE}`]);

/**
 * Picks the credential, in the order `Authorization: Bearer`, then session cookie (SPEC 9,
 * rules 1 and 2). An explicit credential beats an ambient cookie, and the caller must not
 * fall through to the cookie when the Bearer value fails. A Bearer value starting with
 * `bnc_` is an API key; anything else is an access token (D16). `x-api-key` is not read.
 *
 * An `Authorization` header with another scheme (for example `Basic`) is not a Bouncer
 * credential and is ignored. An empty Bearer value still counts as present, so it fails
 * instead of falling through to the cookie.
 */
export function findCredential(request: Request): Credential | null {
  const authorization = request.headers.get("authorization");
  if (authorization !== null) {
    const match = /^bearer(?:\s+(.*))?$/i.exec(authorization.trim());
    if (match !== null) {
      const value = (match[1] ?? "").trim();
      return value.startsWith(API_KEY_PREFIX)
        ? { kind: "apiKey", key: value }
        : { kind: "bearer", token: value };
    }
  }

  const cookie = sessionCookie(request.headers.get("cookie"));
  if (cookie !== null) return { kind: "session", cookie };

  return null;
}

/**
 * Only the session cookie is passed to the auth server. The app's own cookies stay with
 * the app.
 */
function sessionCookie(header: string | null): string | null {
  if (header === null) return null;
  const pairs: string[] = [];
  for (const part of header.split(";")) {
    const pair = part.trim();
    const separator = pair.indexOf("=");
    if (separator <= 0) continue;
    const name = pair.slice(0, separator);
    const value = pair.slice(separator + 1);
    if (SESSION_COOKIE_NAMES.has(name) && value !== "") pairs.push(`${name}=${value}`);
  }
  return pairs.length === 0 ? null : pairs.join("; ");
}
