// Request shaping for the OAuth provider's protocol endpoints, which Void forwards to
// Better Auth before this server's routes run. `middleware/01-oauth-gate.ts` calls these
// rules and hands the request to the Better Auth handler when it changed one; anything
// unchanged passes through untouched.
//
// Two rules, both things `@better-auth/oauth-provider` cannot express as options:
//
// 1. Resource indicators are matched exactly (checked in the plugin's 1.7.29 source:
//    `resolveResourcePolicy` looks the request's `resource` strings up in `oauthResource`
//    by equality, and the authorization-code exchange refuses a request resource outside
//    the code's stored list). WHATWG URL normalization makes the pathless forms
//    `https://host` and `https://host/` one origin, and MCP clients send both: the
//    TypeScript SDK sends the protected-resource metadata's `resource` verbatim today,
//    but its own `resourceUrlFromServerUrl` and any provider implementing
//    `validateResourceURL` hand back a parsed `URL`, whose `href` appends `/` (SDK issue
//    #1968 names this exact failure). So both forms name one audience here, normalized
//    before the plugin sees them. Only a value that is a configured audience plus a
//    trailing slash is rewritten; every other identifier keeps its exact bytes, so an
//    unconfigured one fails closed.
//
// 2. Open registration (RFC 7591) is public native clients only. Without this the
//    plugin would also create confidential clients (it hands out a `client_secret` for
//    `client_secret_basic`) and native clients with `https` redirect URIs on any host.
//    Loopback `http` and private-use schemes are what MCP and other native clients use.

/** At most this many redirect URIs on one open registration; the plugin's schema has no cap. */
export const MAX_OPEN_REGISTRATION_REDIRECT_URIS = 10;

/**
 * A resource indicator as the plugin stores it. `https://host/` names the same audience
 * as `https://host`; anything else keeps its exact value.
 */
export function canonicalResource(value: string, audiences: readonly string[]): string {
  if (audiences.includes(value)) return value;
  const stripped = value.endsWith("/") ? value.slice(0, -1) : null;
  return stripped !== null && audiences.includes(stripped) ? stripped : value;
}

/** Whether a `Content-Type` is a form post, with or without parameters such as `charset`. */
export function isFormContentType(header: string | null): boolean {
  return header?.split(";")[0]?.trim().toLowerCase() === "application/x-www-form-urlencoded";
}

/** Rewrites `resource` entries in a URLSearchParams copy, or null when none changed. */
function rewriteResourceParams(
  params: URLSearchParams,
  audiences: readonly string[],
): URLSearchParams | null {
  let changed = false;
  const entries: Array<[string, string]> = [];
  for (const [key, value] of params.entries()) {
    if (key === "resource") {
      const canonical = canonicalResource(value, audiences);
      changed ||= canonical !== value;
      entries.push([key, canonical]);
    } else {
      entries.push([key, value]);
    }
  }
  if (!changed) return null;
  const rewritten = new URLSearchParams();
  for (const [key, value] of entries) rewritten.append(key, value);
  return rewritten;
}

/**
 * The authorize URL with every `resource` value mapped to its configured audience, or
 * null when nothing changed. Parameter order is kept, so a request the plugin already
 * signed keeps its signature.
 */
export function normalizeAuthorizeUrl(url: string, audiences: readonly string[]): string | null {
  const parsed = new URL(url);
  const rewritten = rewriteResourceParams(parsed.searchParams, audiences);
  if (rewritten === null) return null;
  parsed.search = rewritten.toString();
  return parsed.href;
}

/**
 * A form body (`application/x-www-form-urlencoded`) with every `resource` value mapped
 * to its configured audience, or null when nothing changed. The token endpoint takes the
 * same parameter on the authorization-code exchange and the refresh grant.
 */
export function normalizeResourceForm(body: string, audiences: readonly string[]): string | null {
  const rewritten = rewriteResourceParams(new URLSearchParams(body), audiences);
  return rewritten === null ? null : rewritten.toString();
}

interface OpenRegistration {
  readonly token_endpoint_auth_method?: unknown;
  readonly application_type?: unknown;
  readonly redirect_uris?: unknown;
}

/**
 * Why an open client registration is refused, or null when it may pass to the plugin,
 * which validates the rest (grants, scopes, private-use URI shapes, `skip_consent`,
 * which it never accepts from a registration).
 *
 * `token_endpoint_auth_method` must be stated, not defaulted: the plugin would otherwise
 * issue a secret. The MCP TypeScript SDK and every RFC 7591 public client sends "none".
 */
export function openRegistrationProblem(metadata: unknown): string | null {
  if (typeof metadata !== "object" || metadata === null) {
    return "the request body must be a JSON client metadata document.";
  }
  const client = metadata as OpenRegistration;
  if (client.token_endpoint_auth_method !== "none") {
    return 'token_endpoint_auth_method must be "none": open registration is for public clients only.';
  }
  if (client.application_type !== undefined && client.application_type !== "native") {
    return 'application_type must be "native".';
  }
  const uris = client.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0) {
    return "redirect_uris must list at least one redirect URI.";
  }
  if (uris.length > MAX_OPEN_REGISTRATION_REDIRECT_URIS) {
    return `at most ${MAX_OPEN_REGISTRATION_REDIRECT_URIS} redirect URIs are accepted.`;
  }
  for (const uri of uris) {
    if (typeof uri !== "string") return "every redirect URI must be a string.";
    const problem = nativeRedirectProblem(uri);
    if (problem !== null) return problem;
  }
  return null;
}

/**
 * Why a redirect URI is not allowed for an openly registered client. `http` is accepted
 * on the exact loopback hosts only (RFC 8252 §7.3, which MCP clients use), private-use
 * schemes pass through to the plugin's own native rules, and `https` is refused: a
 * public native client has no business on a remote web server.
 */
function nativeRedirectProblem(uri: string): string | null {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return `redirect URI must be an absolute URI: ${truncate(uri)}.`;
  }
  if (url.protocol === "http:") {
    const loopback =
      url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
    return loopback
      ? null
      : "http redirect URIs are accepted on the loopback hosts only (localhost, 127.0.0.1, [::1]).";
  }
  if (url.protocol === "https:") {
    return "https redirect URIs are not accepted for open registration; use a loopback http URI or a private-use scheme.";
  }
  return null;
}

/** Keeps a refused value out of the response body: an attacker chose it. */
function truncate(value: string): string {
  return value.length <= 60 ? value : `${value.slice(0, 60)}…`;
}
