// Mock Mastodon instances for tests (M6 S5). Each `*.mastodon.test` host is its own
// instance with Mastodon 4.3's OAuth: authorization server metadata, app registration
// (`POST /api/v1/apps`), the authorization page, the token endpoint with PKCE (S256),
// `verify_credentials` and token revocation. It checks what a real instance checks for
// Bouncer's flow: the client id and secret, the registered redirect URI and scope, the
// PKCE verifier, and codes and tokens used once.
//
// Apps are stateless: the client id carries the registration and the secret is an HMAC of it
// under a fixed key. So an app registered in an earlier run is still known, as it would be
// on a real instance whose database persists, and the smoke test can run again against a
// local server that kept its stored apps. `forgetApps` removes every app registered so far.
//
// Account ids are counted per instance from a base that differs per run, so two instances
// hand out the same id, as real ones can (Bouncer must key on (host, id), D18), while a
// local server that kept an earlier run's accounts never sees an id twice.
//
// `handle(request)` answers one request; unit tests pass `fetch` as the client's fetch,
// and smoke-m6.ts serves it on localhost for the auth server's mock mode
// (AUTH_MASTODON_MOCK_URL). Plain TypeScript with Web APIs only, so Node runs it directly.

/** Must match server/mastodon-config.ts. Repeated so this file stays standalone. */
const DOMAIN = "mastodon.test";
const MOCK_HOST_HEADER = "x-mock-mastodon-host";

export interface MockMastodonAccount {
  readonly host: string;
  readonly id: string;
  readonly username: string;
}

interface App {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly redirectUris: readonly string[];
  readonly scopes: readonly string[];
}

/** What a client id carries. `t` orders registrations against `forgetApps`. */
interface AppClaims {
  readonly h: string;
  readonly t: number;
  readonly n: string;
  readonly r: readonly string[];
  readonly s: readonly string[];
}

const APP_KEY = "mock-mastodon-app-key";

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

async function appSecret(clientId: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(APP_KEY),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(clientId));
  return base64url(new Uint8Array(mac));
}

interface Grant {
  readonly host: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly challenge: string;
  readonly account: MockMastodonAccount;
}

/** What the next person to reach an authorization page does. */
export type MockMastodonNext =
  | { readonly account: MockMastodonAccount }
  | { readonly deny: true }
  | null;

export interface MockMastodon {
  /** A new account on `host` (which must end in `.mastodon.test`). */
  addAccount(host: string, username: string): MockMastodonAccount;
  /** Who signs in (or cancels) at the next authorization page. */
  setNext(next: MockMastodonNext): void;
  /** Answers like an instance older than 4.3.0: no OAuth metadata. */
  setOld(host: string): void;
  /** Deletes every app on `host`, as an instance administrator could. */
  forgetApps(host: string): void;
  /** Answers one request to any `*.mastodon.test` host. */
  handle(request: Request): Promise<Response>;
  /** A fetch that answers from this mock, for a client under test. */
  fetch: typeof fetch;
  readonly stats: {
    registrations: number;
    tokensIssued: number;
    revocations: number;
    accountReads: number;
  };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function random(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256url(text: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
  );
  let binary = "";
  for (const byte of digest) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function createMockMastodon(): MockMastodon {
  /** When each instance last forgot its apps. */
  const forgotten = new Map<string, number>();
  let clock = Date.now();
  const idBase = Math.floor(Date.now() / 1000);
  const accounts = new Map<string, MockMastodonAccount[]>();
  const grants = new Map<string, Grant>();
  const tokens = new Map<
    string,
    { host: string; clientId: string; account: MockMastodonAccount }
  >();
  const old = new Set<string>();
  let next: MockMastodonNext = null;
  const stats = { registrations: 0, tokensIssued: 0, revocations: 0, accountReads: 0 };

  async function register(
    host: string,
    redirectUris: readonly string[],
    scopes: readonly string[],
  ): Promise<App> {
    clock = Math.max(clock + 1, Date.now());
    const claims: AppClaims = { h: host, t: clock, n: random(), r: redirectUris, s: scopes };
    const clientId = base64url(new TextEncoder().encode(JSON.stringify(claims)));
    return { clientId, clientSecret: await appSecret(clientId), redirectUris, scopes };
  }

  /** The app a client id names on this host, unless it was forgotten or is not ours. */
  async function findApp(host: string, clientId: string): Promise<App | null> {
    try {
      const bytes = Uint8Array.from(atob(clientId.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
        c.charCodeAt(0),
      );
      const claims = JSON.parse(new TextDecoder().decode(bytes)) as AppClaims;
      if (claims.h !== host || claims.t <= (forgotten.get(host) ?? 0)) return null;
      return {
        clientId,
        clientSecret: await appSecret(clientId),
        redirectUris: claims.r,
        scopes: claims.s,
      };
    } catch {
      return null;
    }
  }

  async function client(host: string, params: URLSearchParams): Promise<App | null> {
    const app = await findApp(host, params.get("client_id") ?? "");
    return app !== null && app.clientSecret === params.get("client_secret") ? app : null;
  }

  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const host = request.headers.get(MOCK_HOST_HEADER) ?? url.hostname;
    if (!host.endsWith(`.${DOMAIN}`)) return json(404, { error: "unknown host" });
    const base = `https://${host}`;
    const path = url.pathname;

    if (path === "/.well-known/oauth-authorization-server") {
      if (old.has(host)) return json(404, { error: "Not Found" });
      return json(200, {
        issuer: `${base}/`,
        authorization_endpoint: `${base}/oauth/authorize`,
        token_endpoint: `${base}/oauth/token`,
        revocation_endpoint: `${base}/oauth/revoke`,
        app_registration_endpoint: `${base}/api/v1/apps`,
        scopes_supported: ["read", "profile", "write"],
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "client_credentials"],
        token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"],
        code_challenge_methods_supported: ["S256"],
      });
    }

    if (path === "/api/v1/apps" && request.method === "POST") {
      const body = (await request.json().catch(() => null)) as {
        client_name?: unknown;
        redirect_uris?: unknown;
        scopes?: unknown;
      } | null;
      const redirectUris = Array.isArray(body?.redirect_uris)
        ? body.redirect_uris.filter((uri): uri is string => typeof uri === "string")
        : typeof body?.redirect_uris === "string"
          ? [body.redirect_uris]
          : [];
      if (typeof body?.client_name !== "string" || redirectUris.length === 0) {
        return json(422, { error: "Validation failed" });
      }
      const app = await register(
        host,
        redirectUris,
        typeof body.scopes === "string" ? body.scopes.split(" ") : ["read"],
      );
      stats.registrations++;
      return json(200, {
        id: String(stats.registrations),
        name: body.client_name,
        redirect_uris: app.redirectUris,
        scopes: app.scopes,
        client_id: app.clientId,
        client_secret: app.clientSecret,
        client_secret_expires_at: 0,
      });
    }

    if (path === "/oauth/authorize") {
      const params = url.searchParams;
      const app = await findApp(host, params.get("client_id") ?? "");
      const redirectUri = params.get("redirect_uri") ?? "";
      const scopes = (params.get("scope") ?? "read").split(" ");
      // A real instance shows an error page here, without redirecting.
      if (
        app === null ||
        !app.redirectUris.includes(redirectUri) ||
        !scopes.every((scope) => app.scopes.includes(scope)) ||
        params.get("response_type") !== "code" ||
        params.get("code_challenge_method") !== "S256" ||
        (params.get("code_challenge") ?? "") === "" ||
        next === null
      ) {
        return json(400, { error: "invalid_request" });
      }
      const target = new URL(redirectUri);
      const state = params.get("state");
      if (state !== null) target.searchParams.set("state", state);
      if ("deny" in next) {
        target.searchParams.set("error", "access_denied");
        target.searchParams.set("error_description", "The resource owner denied the request.");
      } else {
        if (next.account.host !== host) return json(400, { error: "account is not on this host" });
        const code = random();
        grants.set(code, {
          host,
          clientId: app.clientId,
          redirectUri,
          challenge: params.get("code_challenge") ?? "",
          account: next.account,
        });
        target.searchParams.set("code", code);
      }
      next = null;
      return new Response(null, { status: 302, headers: { location: target.href } });
    }

    if (path === "/oauth/token" && request.method === "POST") {
      const params = new URLSearchParams(await request.text());
      const app = await client(host, params);
      if (app === null) return json(401, { error: "invalid_client" });
      const code = params.get("code") ?? "";
      const grant = grants.get(code);
      grants.delete(code);
      if (
        params.get("grant_type") !== "authorization_code" ||
        grant === undefined ||
        grant.host !== host ||
        grant.clientId !== app.clientId ||
        grant.redirectUri !== params.get("redirect_uri") ||
        grant.challenge !== (await sha256url(params.get("code_verifier") ?? ""))
      ) {
        return json(400, { error: "invalid_grant" });
      }
      const token = random();
      tokens.set(token, { host, clientId: app.clientId, account: grant.account });
      stats.tokensIssued++;
      return json(200, {
        access_token: token,
        token_type: "Bearer",
        scope: "profile",
        created_at: Math.floor(Date.now() / 1000),
      });
    }

    if (path === "/api/v1/accounts/verify_credentials") {
      const token = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
      const entry = tokens.get(token);
      if (entry === undefined || entry.host !== host) {
        return json(401, { error: "The access token is invalid" });
      }
      stats.accountReads++;
      const { account } = entry;
      return json(200, {
        id: account.id,
        username: account.username,
        acct: account.username,
        display_name: account.username,
        url: `${base}/@${account.username}`,
        // Mastodon never returns a verified email here; a mock email would be ignored anyway.
      });
    }

    if (path === "/oauth/revoke" && request.method === "POST") {
      const params = new URLSearchParams(await request.text());
      const app = await client(host, params);
      if (app === null) return json(403, { error: "unauthorized_client" });
      const token = params.get("token") ?? "";
      if (tokens.get(token)?.clientId === app.clientId) {
        tokens.delete(token);
        stats.revocations++;
      }
      return json(200, {});
    }

    return json(404, { error: "Not Found" });
  }

  const mockFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    handle(new Request(input, init));

  return {
    addAccount(host, username) {
      if (!host.endsWith(`.${DOMAIN}`))
        throw new Error(`mock mastodon: ${host} is not a mock host`);
      const list = accounts.get(host) ?? [];
      const account = { host, id: String(idBase + list.length), username };
      list.push(account);
      accounts.set(host, list);
      return account;
    },
    setNext(value) {
      next = value;
    },
    setOld(host) {
      old.add(host);
    },
    forgetApps(host) {
      forgotten.set(host, clock);
    },
    handle,
    fetch: mockFetch as typeof fetch,
    stats,
  };
}
