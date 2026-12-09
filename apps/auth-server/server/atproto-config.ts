// Atmosphere (atproto OAuth) client setup for M6 S3 (SPEC 17). Builds the
// `@atcute/oauth-node-client` client the plugin (atproto-plugin.ts) uses. Kept free of
// Better Auth imports so the rules are easy to unit test.
//
// atproto OAuth needs DPoP, pushed authorization requests, PKCE and a client id that is
// an https URL serving the client metadata. The library does all of that, and after the
// token exchange it re-resolves the returned `sub` DID and checks that it maps back to
// the same authorization server (`verifyIssuer`, uncached). Bouncer only needs that
// identity proof, so it keeps no atproto session afterwards (D24).

import {
  AtprotoWebDidDocumentResolver,
  CompositeDidDocumentResolver,
  CompositeHandleResolver,
  DohJsonHandleResolver,
  LocalActorResolver,
  PlcDidDocumentResolver,
  WellKnownHandleResolver,
} from "@atcute/identity-resolver";
import {
  type ClientAssertionPrivateJwk,
  MemoryStore,
  OAuthClient,
  type StateStore,
  type StoredSession,
} from "@atcute/oauth-node-client";
import { AuthSettingsError } from "./auth-settings.ts";

/** The `account.providerId` of Atmosphere identities. The `accountId` is the DID (D18). */
export const ATPROTO_PROVIDER_ID = "atproto";

/** Better Auth mounts plugin endpoints under this path. */
const AUTH_BASE_PATH = "/api/auth";

/** The plugin's endpoint paths, relative to AUTH_BASE_PATH. */
export const ATPROTO_PATHS = {
  /** The client metadata document. Its URL is the client id. */
  metadata: "/atproto/client-metadata.json",
  /** The public half of AUTH_ATPROTO_PRIVATE_KEY. */
  jwks: "/atproto/jwks.json",
  callback: "/atproto/callback",
  /** Server-only starts (their HTTP paths are disabled in auth-options.ts). */
  signIn: "/sign-in/atproto",
  link: "/atproto/link",
} as const;

/**
 * Only the `atproto` scope: it proves the account's DID and grants no access to its data.
 * Bouncer signs people in and asks for nothing else (D17, D24).
 */
export const ATPROTO_SCOPE = "atproto";

/** Handles are resolved over DNS over HTTPS (TXT `_atproto.<handle>`) and over HTTPS. */
const DOH_URL = "https://cloudflare-dns.com/dns-query";

/**
 * The smoke test's mock network. With AUTH_ATPROTO_MOCK_URL set, every fetch the client
 * makes must be to this domain (handles, PLC, DNS over HTTPS, the authorization server),
 * and goes to the localhost mock instead. Any other host is refused, so the mock can never
 * reach a real service. `.test` is reserved and never resolves (RFC 2606).
 */
export const MOCK_ATPROTO_DOMAIN = "atproto.test";
/** Tells the mock which `*.atproto.test` host a request was for. */
export const MOCK_HOST_HEADER = "x-mock-atproto-host";

/** `http://localhost`, `127.0.0.1` or `[::1]`: local development, a loopback client. */
export function isLoopbackOrigin(origin: string): boolean {
  const url = new URL(origin);
  return (
    url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]")
  );
}

/**
 * Reads AUTH_ATPROTO_PRIVATE_KEY: one ES256 private JWK with a `kid`, or a JSON array of
 * them (several during a key rotation). Null when unset. Throws on a malformed value,
 * naming the setting, never the value.
 *
 * `pnpm run secrets gen-jwk AUTH_ATPROTO_PRIVATE_KEY` makes one and stores it in Infisical.
 */
export function readAtprotoKeys(value: unknown): ClientAssertionPrivateJwk[] | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw keyError();
  if (value.trim() === "") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw keyError();
  }
  const list: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  if (list.length === 0) throw keyError();
  const kids = new Set<string>();
  for (const key of list) {
    if (!isEs256PrivateJwk(key) || kids.has(key.kid)) throw keyError();
    kids.add(key.kid);
  }
  return list as ClientAssertionPrivateJwk[];
}

function isEs256PrivateJwk(key: unknown): key is ClientAssertionPrivateJwk & { kid: string } {
  if (typeof key !== "object" || key === null) return false;
  const k = key as Record<string, unknown>;
  return (
    k.kty === "EC" &&
    k.crv === "P-256" &&
    k.alg === "ES256" &&
    typeof k.kid === "string" &&
    k.kid !== "" &&
    typeof k.x === "string" &&
    typeof k.y === "string" &&
    typeof k.d === "string"
  );
}

function keyError(): AuthSettingsError {
  return new AuthSettingsError(
    "AUTH_ATPROTO_PRIVATE_KEY must be an ES256 private JWK with a kid (kty EC, crv P-256), " +
      "or a JSON array of them with different kids",
  );
}

/** The client metadata Bouncer gives the library for this origin. */
export type AtprotoClientSetup =
  | {
      readonly kind: "confidential";
      readonly metadata: {
        client_id: string;
        client_name: string;
        client_uri: string;
        redirect_uris: [string];
        scope: string;
        jwks_uri: string;
      };
      readonly keys: ClientAssertionPrivateJwk[];
    }
  | {
      readonly kind: "loopback";
      readonly metadata: { redirect_uris: [string]; scope: string };
    };

/**
 * The client for this server's origin.
 *
 * A public https origin is a confidential client: its client id is the URL of its
 * metadata document, it authenticates with `private_key_jwt` using
 * AUTH_ATPROTO_PRIVATE_KEY, and its public keys are served at `jwks_uri`. That gives
 * longer-lived grants and is what atproto expects of a web service. Without a key it
 * refuses to run (fail closed).
 *
 * A loopback origin (local development) is a public loopback client with no key. atproto
 * only allows `127.0.0.1` (not `localhost`) in its redirect URI, so the callback bounces
 * to the `localhost` origin, where the cookies are (`loopbackBounce`).
 */
export function atprotoClientSetup(
  origin: string,
  keys: ClientAssertionPrivateJwk[] | null,
): AtprotoClientSetup {
  if (isLoopbackOrigin(origin)) {
    const port = new URL(origin).port;
    const host = port === "" ? "127.0.0.1" : `127.0.0.1:${port}`;
    return {
      kind: "loopback",
      metadata: {
        redirect_uris: [`http://${host}${AUTH_BASE_PATH}${ATPROTO_PATHS.callback}`],
        scope: ATPROTO_SCOPE,
      },
    };
  }
  if (keys === null) {
    throw new AuthSettingsError(
      "AUTH_OUTSIDE_PROVIDERS lists atproto, so AUTH_ATPROTO_PRIVATE_KEY must be set on a " +
        "public origin (`pnpm run secrets gen-jwk AUTH_ATPROTO_PRIVATE_KEY`)",
    );
  }
  const base = `${origin}${AUTH_BASE_PATH}`;
  return {
    kind: "confidential",
    metadata: {
      client_id: `${base}${ATPROTO_PATHS.metadata}`,
      client_name: new URL(origin).hostname,
      client_uri: origin,
      redirect_uris: [`${base}${ATPROTO_PATHS.callback}`],
      scope: ATPROTO_SCOPE,
      jwks_uri: `${base}${ATPROTO_PATHS.jwks}`,
    },
    keys,
  };
}

/**
 * Where a loopback callback that arrived on `127.0.0.1` should go instead: the same path
 * and query on `localhost`, where the browser holds this server's cookies. Null when the
 * request is already on the right host.
 */
export function loopbackBounce(requestUrl: string): string | null {
  const url = new URL(requestUrl);
  if (url.protocol !== "http:" || (url.hostname !== "127.0.0.1" && url.hostname !== "[::1]")) {
    return null;
  }
  url.hostname = "localhost";
  return url.href;
}

/**
 * What a person typed as their account: a handle (`alice.bsky.social`, with or without
 * `@`) or a DID. Returns the normalised identifier, or null when it cannot be one.
 */
export function normalizeAtprotoIdentifier(input: string): string | null {
  let value = input.trim();
  if (value.startsWith("@")) value = value.slice(1);
  if (/^did:plc:[a-z2-7]{24}$/.test(value)) return value;
  if (/^did:web:[a-zA-Z0-9.-]+(%3[aA][0-9]+)?$/.test(value)) return value;
  value = value.toLowerCase();
  const label = "[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?";
  const handle = new RegExp(`^(${label}\\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$`);
  return value.length <= 253 && handle.test(value) ? value : null;
}

/** True for a host in the mock network. */
function isMockHost(hostname: string): boolean {
  return hostname === MOCK_ATPROTO_DOMAIN || hostname.endsWith(`.${MOCK_ATPROTO_DOMAIN}`);
}

/**
 * A fetch that sends `https://*.atproto.test/...` to the localhost mock and refuses every
 * other URL, so a mock-mode server can never call a real atproto service.
 */
export function mockAtprotoFetch(mockUrl: string): typeof fetch {
  const mockFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.protocol !== "https:" || !isMockHost(url.hostname)) {
      throw new TypeError(`mock atproto network: refusing ${url.origin}`);
    }
    const headers = new Headers(request.headers);
    headers.set(MOCK_HOST_HEADER, url.host);
    const hasBody = request.method !== "GET" && request.method !== "HEAD";
    return fetch(new URL(url.pathname + url.search, mockUrl), {
      method: request.method,
      headers,
      body: hasBody ? await request.text() : null,
      redirect: "manual",
    });
  };
  return mockFetch as typeof fetch;
}

export interface AtprotoClientOptions {
  /** This server's origin, for example `https://auth.kiff.website`. */
  readonly origin: string;
  readonly keys: ClientAssertionPrivateJwk[] | null;
  /** AUTH_ATPROTO_MOCK_URL, or null for the real network. */
  readonly mockUrl: string | null;
  /** Authorization state for about ten minutes, shared by every Worker instance (D1). */
  readonly states: StateStore;
  /** For tests: replaces the network. */
  readonly fetch?: typeof fetch;
}

/**
 * A client for one request. Workers keep no memory between requests, so the state store
 * is the database; the session store is in memory and dies with the request, because
 * Bouncer keeps no atproto session after the callback (D24).
 */
export function createAtprotoClient(options: AtprotoClientOptions): OAuthClient {
  const setup = atprotoClientSetup(options.origin, options.keys);
  const fetchImpl =
    options.fetch ?? (options.mockUrl === null ? undefined : mockAtprotoFetch(options.mockUrl));
  const mock = options.mockUrl !== null || options.fetch !== undefined;
  const withFetch = fetchImpl === undefined ? {} : { fetch: fetchImpl };
  const actorResolver = new LocalActorResolver({
    handleResolver: new CompositeHandleResolver({
      methods: {
        dns: new DohJsonHandleResolver({
          dohUrl: mock ? `https://doh.${MOCK_ATPROTO_DOMAIN}/dns-query` : DOH_URL,
          ...withFetch,
        }),
        http: new WellKnownHandleResolver(withFetch),
      },
    }),
    didDocumentResolver: new CompositeDidDocumentResolver({
      methods: {
        plc: new PlcDidDocumentResolver({
          ...(mock ? { apiUrl: `https://plc.${MOCK_ATPROTO_DOMAIN}` } : {}),
          ...withFetch,
        }),
        web: new AtprotoWebDidDocumentResolver(withFetch),
      },
    }),
  });
  const stores = { sessions: new MemoryStore<string, StoredSession>(), states: options.states };
  if (setup.kind === "confidential") {
    return new OAuthClient({
      metadata: setup.metadata,
      keyset: setup.keys,
      stores,
      actorResolver,
      ...withFetch,
    });
  }
  return new OAuthClient({ metadata: setup.metadata, stores, actorResolver, ...withFetch });
}
