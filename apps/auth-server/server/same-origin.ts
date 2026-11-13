/**
 * True when a browser request comes from this server's own origin. Better Auth trusts
 * every `*.kiff.website` origin for its own endpoints (shared cookie, D1), so routes that
 * change account data check for the exact origin themselves. A request with no `Origin`
 * passes only with `Sec-Fetch-Site: same-origin`.
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin !== null) return origin === new URL(request.url).origin;
  return request.headers.get("sec-fetch-site") === "same-origin";
}
