/** Methods that must not change state, so they skip the origin check (SPEC 9, rule 5). */
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function isSafeMethod(method: string): boolean {
  return SAFE_METHODS.has(method.toUpperCase());
}

/**
 * CSRF check for cookie-authenticated writes (SPEC D14, section 9 rule 5).
 *
 * `SameSite` cannot help, because every subdomain of the cookie domain is the same site.
 * So a write passes only when `Origin` is the request's own origin or a configured one,
 * or, when a browser sent no `Origin`, when `Sec-Fetch-Site` says `same-origin`. A missing
 * pair of headers fails: scripts should use API keys, not cookies. `Origin: null` (from
 * sandboxed frames and some redirects) never matches.
 */
export function originAllowed(request: Request, allowedOrigins: ReadonlySet<string>): boolean {
  const origin = request.headers.get("origin");
  if (origin !== null) {
    return origin === new URL(request.url).origin || allowedOrigins.has(origin);
  }
  return request.headers.get("sec-fetch-site") === "same-origin";
}
