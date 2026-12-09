// Mastodon sign-in for M6 S5 (SPEC 17, D28). The protocol steps the plugin
// (mastodon-plugin.ts) runs, kept free of Better Auth imports so they are easy to unit test.
//
// Each Mastodon server (instance) is its own OAuth authorization server, and a client must
// register an app on each one at runtime with the public `POST /api/v1/apps` (not RFC
// 7591). Bouncer supports Mastodon 4.3.0 and later only: that release added PKCE and
// `/.well-known/oauth-authorization-server`, and an instance without that document is
// refused. The identity is the account `id` from `GET /api/v1/accounts/verify_credentials`
// (scope `profile`, which grants no access to posts or follows). An `id` is only unique on
// its own server, so the key is (instance host, id) (D18): `accountId` is `<host>/<id>`.
//
// Instances are allowlisted (D28, AUTH_MASTODON_INSTANCES); nothing else is ever fetched.
// Mastodon returns no verified email, and Bouncer would not use one anyway: every outside
// identity gets OUTSIDE_PLACEHOLDER_EMAIL (outside-providers.ts).

import { AuthSettingsError } from "./auth-settings.ts";

/** The `account.providerId` of Mastodon identities. The `accountId` is `<host>/<id>`. */
export const MASTODON_PROVIDER_ID = "mastodon";

/** Only the account's own profile. No posts, follows or writes (D17, D24). */
export const MASTODON_SCOPE = "profile";

/** Better Auth mounts plugin endpoints under this path. */
const AUTH_BASE_PATH = "/api/auth";

/** The plugin's endpoint paths, relative to AUTH_BASE_PATH. */
export const MASTODON_PATHS = {
  callback: "/mastodon/callback",
  /** Server-only starts (their HTTP paths are disabled in auth-options.ts). */
  signIn: "/sign-in/mastodon",
  link: "/mastodon/link",
} as const;

/** The redirect URI registered with every instance for this server's origin. */
export function mastodonRedirectUri(origin: string): string {
  return `${origin}${AUTH_BASE_PATH}${MASTODON_PATHS.callback}`;
}

/**
 * The smoke test's mock instances. With AUTH_MASTODON_MOCK_URL set, every instance must
 * be under this domain, and every fetch goes to the localhost mock instead. Any other host
 * is refused, so the mock can never reach a real server. `.test` never resolves (RFC 2606).
 */
export const MOCK_MASTODON_DOMAIN = "mastodon.test";
/** Tells the mock which `*.mastodon.test` instance a request was for. */
export const MOCK_MASTODON_HOST_HEADER = "x-mock-mastodon-host";

/** A plain DNS host name: lowercase labels, at least one dot, no port, path or scheme. */
const HOST_PATTERN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/;

/** An instance host as typed or configured, lowercased, or null if it is not a host name. */
export function normalizeInstance(value: string): string | null {
  const host = value.trim().toLowerCase().replace(/\.$/, "");
  return HOST_PATTERN.test(host) ? host : null;
}

/**
 * Reads AUTH_MASTODON_INSTANCES, the allowlist (D28): host names separated by commas, for
 * example `mastodon.social`. Empty by default, and AUTH_OUTSIDE_PROVIDERS cannot list
 * `mastodon` without it (fail closed). In mock mode every host must be a mock one.
 */
export function readMastodonInstances(value: unknown, mock: boolean): string[] {
  const text = typeof value === "string" ? value : "";
  const hosts: string[] = [];
  for (const item of text.split(",")) {
    if (item.trim() === "") continue;
    const host = normalizeInstance(item);
    if (host === null) {
      throw new AuthSettingsError(
        `AUTH_MASTODON_INSTANCES entries must be host names such as mastodon.social, got "${item.trim()}"`,
      );
    }
    if (mock !== host.endsWith(`.${MOCK_MASTODON_DOMAIN}`)) {
      throw new AuthSettingsError(
        mock
          ? `AUTH_MASTODON_MOCK_URL is set, so every AUTH_MASTODON_INSTANCES entry must end in .${MOCK_MASTODON_DOMAIN}`
          : `AUTH_MASTODON_INSTANCES cannot list the mock domain .${MOCK_MASTODON_DOMAIN}`,
      );
    }
    if (!hosts.includes(host)) hosts.push(host);
  }
  if (hosts.length === 0) {
    throw new AuthSettingsError(
      "AUTH_OUTSIDE_PROVIDERS lists mastodon, so AUTH_MASTODON_INSTANCES must list the allowed servers (D28)",
    );
  }
  return hosts;
}

/** The account key (D18): the instance host and the account id. */
export function mastodonAccountId(host: string, id: string): string {
  return `${host}/${id}`;
}

/**
 * A fetch that sends `https://*.mastodon.test/...` to the localhost mock and refuses every
 * other URL, so a mock-mode server can never call a real Mastodon server.
 */
export function mockMastodonFetch(mockUrl: string): typeof fetch {
  const mockFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.protocol !== "https:" || !url.hostname.endsWith(`.${MOCK_MASTODON_DOMAIN}`)) {
      throw new TypeError(`mock mastodon: refusing ${url.origin}`);
    }
    const headers = new Headers(init?.headers);
    headers.set(MOCK_MASTODON_HOST_HEADER, url.hostname);
    return fetch(new URL(url.pathname + url.search, mockUrl), { ...init, headers });
  };
  return mockFetch as typeof fetch;
}

/** Why an instance could not be used. The message never holds a secret. */
export class MastodonError extends Error {
  override name = "MastodonError";
  constructor(
    message: string,
    /** `invalid_client`: the stored app is gone; the next attempt registers a new one. */
    readonly code: "unreachable" | "unsupported" | "refused" | "invalid_client" = "unreachable",
  ) {
    super(message);
  }
}

/** What Bouncer uses from an instance's authorization server metadata (RFC 8414). */
export interface MastodonServer {
  readonly host: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly registrationEndpoint: string;
  readonly revocationEndpoint: string | null;
}

const TIMEOUT_MS = 10_000;
/** Responses larger than this are refused. Metadata, apps, tokens and accounts are small. */
const MAX_BODY_BYTES = 256 * 1024;

/** One request to the instance. Never follows a redirect: the host is the allowlisted one. */
async function call(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit = {},
): Promise<{ status: number; body: unknown }> {
  let response: Response;
  try {
    const headers = new Headers(init.headers);
    headers.set("accept", "application/json");
    response = await fetchImpl(url, {
      ...init,
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers,
    });
  } catch (error) {
    throw new MastodonError(`could not reach ${new URL(url).host}: ${describe(error)}`);
  }
  const text = await response.text();
  if (text.length > MAX_BODY_BYTES) throw new MastodonError(`${url}: response too large`);
  let body: unknown = null;
  try {
    body = text === "" ? null : JSON.parse(text);
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

function describe(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : "unknown error";
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** An endpoint from the metadata, which must be https on the instance itself. */
function endpointOn(host: string, value: unknown, name: string): string {
  let url: URL | null = null;
  try {
    url = typeof value === "string" ? new URL(value) : null;
  } catch {
    url = null;
  }
  if (url === null || url.protocol !== "https:" || url.host !== host) {
    throw new MastodonError(`${host}: ${name} is missing or not on the instance`, "unsupported");
  }
  return url.href;
}

/**
 * Reads `https://<host>/.well-known/oauth-authorization-server` and checks it: the issuer
 * is the instance itself, every endpoint is on the instance, and PKCE (S256) and the
 * `profile` scope are supported. Missing metadata means Mastodon older than 4.3.0.
 */
export async function discoverInstance(
  host: string,
  fetchImpl: typeof fetch,
): Promise<MastodonServer> {
  const { status, body } = await call(
    fetchImpl,
    `https://${host}/.well-known/oauth-authorization-server`,
  );
  if (status !== 200) {
    throw new MastodonError(`${host}: no OAuth metadata (Mastodon 4.3.0 or later)`, "unsupported");
  }
  const meta = record(body);
  const issuer = typeof meta.issuer === "string" ? meta.issuer.replace(/\/$/, "") : "";
  if (issuer !== `https://${host}`) {
    throw new MastodonError(`${host}: metadata issuer is not the instance`, "unsupported");
  }
  const methods = meta.code_challenge_methods_supported;
  if (!Array.isArray(methods) || !methods.includes("S256")) {
    throw new MastodonError(`${host}: no PKCE (S256)`, "unsupported");
  }
  const scopes = meta.scopes_supported;
  if (Array.isArray(scopes) && !scopes.includes(MASTODON_SCOPE)) {
    throw new MastodonError(`${host}: no ${MASTODON_SCOPE} scope`, "unsupported");
  }
  return {
    host,
    authorizationEndpoint: endpointOn(host, meta.authorization_endpoint, "authorization_endpoint"),
    tokenEndpoint: endpointOn(host, meta.token_endpoint, "token_endpoint"),
    // Mastodon 4.3 lists it; the documented path is the fallback.
    registrationEndpoint: endpointOn(
      host,
      meta.app_registration_endpoint ?? `https://${host}/api/v1/apps`,
      "app_registration_endpoint",
    ),
    revocationEndpoint:
      meta.revocation_endpoint === undefined
        ? null
        : endpointOn(host, meta.revocation_endpoint, "revocation_endpoint"),
  };
}

/** Bouncer's app on one instance, for one redirect URI. The secret is never logged. */
export interface MastodonApp {
  readonly host: string;
  readonly redirectUri: string;
  readonly clientId: string;
  readonly clientSecret: string;
}

/** Where registered apps are kept (mastodon-plugin.ts keeps them in D1, secret encrypted). */
export interface MastodonAppStore {
  get(host: string, redirectUri: string): Promise<MastodonApp | null>;
  /** Keeps `app` unless one is stored already, and returns the stored one. */
  add(app: MastodonApp): Promise<MastodonApp>;
  remove(host: string, redirectUri: string): Promise<void>;
}

/**
 * The app for this instance and redirect URI, registered on first use. Two first uses at
 * once may both register; `add` keeps the first, so every flow uses the same app. The
 * other app stays unused on the instance.
 */
export async function getOrRegisterApp(
  store: MastodonAppStore,
  server: MastodonServer,
  redirectUri: string,
  website: string,
  fetchImpl: typeof fetch,
): Promise<MastodonApp> {
  const stored = await store.get(server.host, redirectUri);
  if (stored !== null) return stored;
  const { status, body } = await call(fetchImpl, server.registrationEndpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: `Bouncer (${new URL(website).host})`,
      redirect_uris: [redirectUri],
      scopes: MASTODON_SCOPE,
      website,
    }),
  });
  const app = record(body);
  if (
    status !== 200 ||
    typeof app.client_id !== "string" ||
    app.client_id === "" ||
    typeof app.client_secret !== "string" ||
    app.client_secret === ""
  ) {
    throw new MastodonError(`${server.host}: app registration refused (${status})`, "refused");
  }
  return store.add({
    host: server.host,
    redirectUri,
    clientId: app.client_id,
    clientSecret: app.client_secret,
  });
}

/** A random URL-safe string, for `state` and the PKCE verifier. */
export function randomToken(bytes = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** The PKCE S256 challenge for a verifier (RFC 7636). */
export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

function base64url(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** The instance's authorization page for this flow. */
export async function authorizationUrl(
  server: MastodonServer,
  app: MastodonApp,
  state: string,
  verifier: string,
): Promise<string> {
  const url = new URL(server.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", app.clientId);
  url.searchParams.set("redirect_uri", app.redirectUri);
  url.searchParams.set("scope", MASTODON_SCOPE);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", await pkceChallenge(verifier));
  url.searchParams.set("code_challenge_method", "S256");
  return url.href;
}

/** The proven account: the key (D18) and a name for a new user. */
export interface MastodonIdentity {
  /** `<host>/<id>`. */
  readonly accountId: string;
  /** `@username@host`, shown as a new user's name. */
  readonly name: string;
}

/** Mastodon ids are strings of digits today, but documented only as opaque strings. */
const ACCOUNT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/** Only the display name uses it, so an odd one falls back to the key instead of refusing. */
const USERNAME_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/;

/**
 * Exchanges the code (with the PKCE verifier) for an access token, reads the account with
 * it, then revokes the token (D24: only the proof is needed). Throws MastodonError when
 * the instance refuses, with code `invalid_client` when it no longer knows the app.
 */
export async function completeSignIn(
  server: MastodonServer,
  app: MastodonApp,
  code: string,
  verifier: string,
  fetchImpl: typeof fetch,
): Promise<MastodonIdentity> {
  const form = {
    client_id: app.clientId,
    client_secret: app.clientSecret,
  };
  const token = await call(fetchImpl, server.tokenEndpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      ...form,
      grant_type: "authorization_code",
      code,
      redirect_uri: app.redirectUri,
      code_verifier: verifier,
      scope: MASTODON_SCOPE,
    }).toString(),
  });
  const tokenBody = record(token.body);
  if (token.status !== 200 || typeof tokenBody.access_token !== "string") {
    const error = typeof tokenBody.error === "string" ? tokenBody.error : `status ${token.status}`;
    throw new MastodonError(
      `${server.host}: token request refused (${error.slice(0, 64)})`,
      error === "invalid_client" ? "invalid_client" : "refused",
    );
  }
  const accessToken = tokenBody.access_token;
  try {
    const account = await call(
      fetchImpl,
      `https://${server.host}/api/v1/accounts/verify_credentials`,
      {
        headers: { authorization: `Bearer ${accessToken}` },
      },
    );
    const body = record(account.body);
    if (
      account.status !== 200 ||
      typeof body.id !== "string" ||
      !ACCOUNT_ID_PATTERN.test(body.id)
    ) {
      throw new MastodonError(
        `${server.host}: account could not be read (${account.status})`,
        "refused",
      );
    }
    return {
      accountId: mastodonAccountId(server.host, body.id),
      name:
        typeof body.username === "string" && USERNAME_PATTERN.test(body.username)
          ? `@${body.username}@${server.host}`
          : `${server.host} account`,
    };
  } finally {
    // Best effort; the token is never stored either way.
    if (server.revocationEndpoint !== null) {
      await call(fetchImpl, server.revocationEndpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ ...form, token: accessToken }).toString(),
      }).catch(() => undefined);
    }
  }
}
