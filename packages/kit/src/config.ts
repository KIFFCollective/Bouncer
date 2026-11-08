/** Settings for one app. Checked once by `createKit`, so mistakes fail at startup. */
export interface KitConfig {
  /** Base URL of the auth server, for example `https://auth.company.com`. */
  readonly authUrl: string;
  /** Expected `iss` of access tokens. Always checked, never defaulted. */
  readonly issuer: string;
  /** This app's audience. Access tokens for any other audience are rejected. */
  readonly audience: string;
  /** Extra origins allowed to send cookie-authenticated writes. The app's own origin is always allowed. */
  readonly allowedOrigins?: readonly string[];
  /** JWKS location. Defaults to the auth server's JWKS endpoint. */
  readonly jwksUrl?: string;
  /** Replaces global `fetch`, for example with a service binding's `fetch`. */
  readonly fetch?: typeof fetch;
}

export interface ResolvedKitConfig {
  readonly authUrl: URL;
  readonly issuer: string;
  readonly audience: string;
  readonly allowedOrigins: ReadonlySet<string>;
  readonly jwksUrl: URL | null;
  readonly fetch: typeof fetch;
}

/** Thrown for a bad `KitConfig`. Plain checks instead of zod keep the kit dependency-free (SPEC D9). */
export class KitConfigError extends Error {
  override name = "KitConfigError";
}

export function resolveConfig(config: KitConfig): ResolvedKitConfig {
  const authUrl = parseHttpUrl(config.authUrl, "authUrl");
  requireNonEmpty(config.issuer, "issuer");
  requireNonEmpty(config.audience, "audience");

  const allowedOrigins = new Set<string>();
  for (const origin of config.allowedOrigins ?? []) {
    const url = parseHttpUrl(origin, "allowedOrigins");
    // Compare origins only, so a stray path or trailing slash cannot widen or break the check.
    if (url.origin !== origin) {
      throw new KitConfigError(`allowedOrigins entries must be bare origins, got "${origin}"`);
    }
    allowedOrigins.add(url.origin);
  }

  return {
    authUrl,
    issuer: config.issuer,
    audience: config.audience,
    allowedOrigins,
    jwksUrl: config.jwksUrl === undefined ? null : parseHttpUrl(config.jwksUrl, "jwksUrl"),
    // Bind so a bare global fetch does not lose its `this` inside the Workers runtime.
    fetch: config.fetch ?? globalThis.fetch.bind(globalThis),
  };
}

function requireNonEmpty(value: string, field: string): void {
  if (typeof value !== "string" || value.trim() === "") {
    throw new KitConfigError(`${field} is required`);
  }
}

function parseHttpUrl(value: string, field: string): URL {
  requireNonEmpty(value, field);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new KitConfigError(`${field} must be an absolute URL, got "${value}"`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new KitConfigError(`${field} must use http or https, got "${value}"`);
  }
  return url;
}
