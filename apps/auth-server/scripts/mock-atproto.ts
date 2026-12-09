// A mock Atmosphere network for tests: handle resolution, a PLC directory, DNS over HTTPS
// and two PDS hosts that are their own atproto OAuth authorization servers. It checks
// what a real authorization server checks for Bouncer's flow: pushed authorization
// requests, PKCE (S256), DPoP proofs (signature, method, URL, server nonce, same key from
// the request to the token), the redirect URI, the `iss` response parameter and, for a
// confidential client, a `private_key_jwt` client assertion.
//
// Everything lives under `*.atproto.test` (server/atproto-config.ts, MOCK_ATPROTO_DOMAIN).
// `handle(request)` answers one request; unit tests pass it as the client's fetch, and
// smoke-m6.ts serves it on localhost for the auth server's mock mode.
//
// Plain TypeScript with Web APIs only, so Node runs it directly (smoke) and Vitest imports
// it (unit tests).

/** Must match server/atproto-config.ts. Repeated so this file stays standalone. */
const DOMAIN = "atproto.test";
const MOCK_HOST_HEADER = "x-mock-atproto-host";

/** The two authorization servers. A DID on `pds2` must never sign in through `pds`. */
export type MockPds = "pds" | "pds2";

export interface MockIdentity {
  readonly handle: string;
  readonly did: string;
  readonly pds: MockPds;
}

interface PushedRequest {
  readonly issuer: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly state: string;
  readonly challenge: string;
  readonly loginHint: string | null;
  readonly dpopKey: string;
}

interface IssuedCode extends PushedRequest {
  readonly sub: string;
}

/** What the next person to reach an authorization page does. */
export interface MockNextSignIn {
  /** Report this DID as `sub` instead of the account the request was for. */
  readonly sub?: string;
  /** Cancel at the authorization server (`access_denied`). */
  readonly deny?: boolean;
}

export interface MockAtproto {
  /** A new account on the given PDS; its handle is `<name>.atproto.test`. */
  addIdentity(name: string, pds?: MockPds): MockIdentity;
  /** Changes what the next authorization does (see MockNextSignIn). */
  setNext(next: MockNextSignIn): void;
  /** Answers one request to any `*.atproto.test` host. */
  handle(request: Request): Promise<Response>;
  /** A fetch that answers from this mock, for a client under test. */
  fetch: typeof fetch;
  readonly stats: {
    pushedRequests: number;
    tokenRequests: number;
    tokensIssued: number;
    clientAssertions: number;
    revocations: number;
  };
}

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

function randomText(length: number, alphabet = BASE32): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function base64UrlDecode(text: string): Uint8Array<ArrayBuffer> {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function decodeJwtPart(part: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(base64UrlDecode(part))) as Record<string, unknown>;
}

/** Verifies an ES256 JWS against a public JWK. */
async function verifyEs256(jwt: string, jwk: JsonWebKey): Promise<boolean> {
  const [header = "", payload = "", signature = ""] = jwt.split(".");
  try {
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y } as JsonWebKey,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      base64UrlDecode(signature),
      new TextEncoder().encode(`${header}.${payload}`),
    );
  } catch {
    return false;
  }
}

async function sha256Base64Url(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function createMockAtproto(): MockAtproto {
  const identities = new Map<string, MockIdentity>();
  const handles = new Map<string, string>();
  const pushed = new Map<string, PushedRequest>();
  const codes = new Map<string, IssuedCode>();
  const nonces = new Map<string, string>();
  const usedJti = new Set<string>();
  let next: MockNextSignIn = {};
  const stats = {
    pushedRequests: 0,
    tokenRequests: 0,
    tokensIssued: 0,
    clientAssertions: 0,
    revocations: 0,
  };

  const issuerOf = (pds: MockPds) => `https://${pds}.${DOMAIN}`;

  function addIdentity(name: string, pds: MockPds = "pds"): MockIdentity {
    const identity = { handle: `${name}.${DOMAIN}`, did: `did:plc:${randomText(24)}`, pds };
    identities.set(identity.did, identity);
    handles.set(identity.handle, identity.did);
    return identity;
  }

  function didDocument(identity: MockIdentity) {
    return {
      "@context": ["https://www.w3.org/ns/did/v1"],
      id: identity.did,
      alsoKnownAs: [`at://${identity.handle}`],
      verificationMethod: [],
      service: [
        {
          id: "#atproto_pds",
          type: "AtprotoPersonalDataServer",
          serviceEndpoint: issuerOf(identity.pds),
        },
      ],
    };
  }

  function serverMetadata(issuer: string) {
    return {
      issuer,
      authorization_endpoint: `${issuer}/oauth/authorize`,
      token_endpoint: `${issuer}/oauth/token`,
      pushed_authorization_request_endpoint: `${issuer}/oauth/par`,
      require_pushed_authorization_requests: true,
      revocation_endpoint: `${issuer}/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      scopes_supported: ["atproto", "transition:generic"],
      token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
      token_endpoint_auth_signing_alg_values_supported: ["ES256"],
      dpop_signing_alg_values_supported: ["ES256"],
      authorization_response_iss_parameter_supported: true,
      client_id_metadata_document_supported: true,
      protected_resources: [issuer],
    };
  }

  /**
   * Checks a DPoP proof for this endpoint. Returns the proof key as JSON, or a response
   * to send instead (a fresh nonce, or a refusal).
   */
  async function checkDpop(request: Request, issuer: string, url: URL): Promise<string | Response> {
    const proof = request.headers.get("dpop");
    if (proof === null) return json(400, { error: "invalid_dpop_proof" });
    const [headerPart = "", payloadPart = ""] = proof.split(".");
    let header: Record<string, unknown>;
    let payload: Record<string, unknown>;
    try {
      header = decodeJwtPart(headerPart);
      payload = decodeJwtPart(payloadPart);
    } catch {
      return json(400, { error: "invalid_dpop_proof" });
    }
    const jwk = header.jwk as JsonWebKey | undefined;
    if (
      header.typ !== "dpop+jwt" ||
      header.alg !== "ES256" ||
      jwk === undefined ||
      !(await verifyEs256(proof, jwk)) ||
      payload.htm !== request.method ||
      payload.htu !== `${issuer}${url.pathname}` ||
      typeof payload.jti !== "string" ||
      usedJti.has(payload.jti)
    ) {
      return json(400, { error: "invalid_dpop_proof" });
    }
    let nonce = nonces.get(issuer);
    if (nonce === undefined) {
      nonce = randomText(16);
      nonces.set(issuer, nonce);
    }
    if (payload.nonce !== nonce) {
      // atproto servers require their nonce; the client retries with it.
      return json(400, { error: "use_dpop_nonce" }, { "dpop-nonce": nonce });
    }
    usedJti.add(payload.jti);
    return JSON.stringify({ x: jwk.x, y: jwk.y });
  }

  /** `private_key_jwt` for an https client id; none for a loopback client. */
  function checkClientAuth(form: URLSearchParams, issuer: string, clientId: string): boolean {
    if (clientId.startsWith("http://localhost")) return !form.has("client_assertion");
    const assertion = form.get("client_assertion");
    if (
      form.get("client_assertion_type") !==
        "urn:ietf:params:oauth:client-assertion-type:jwt-bearer" ||
      assertion === null
    ) {
      return false;
    }
    try {
      const [headerPart = "", payloadPart = ""] = assertion.split(".");
      const header = decodeJwtPart(headerPart);
      const claims = decodeJwtPart(payloadPart);
      stats.clientAssertions++;
      return (
        header.alg === "ES256" &&
        typeof header.kid === "string" &&
        claims.iss === clientId &&
        claims.sub === clientId &&
        claims.aud === issuer
      );
    } catch {
      return false;
    }
  }

  async function authorizationServer(request: Request, pds: MockPds, url: URL): Promise<Response> {
    const issuer = issuerOf(pds);
    const path = url.pathname;
    if (path === "/.well-known/oauth-protected-resource") {
      return json(200, { resource: issuer, authorization_servers: [issuer] });
    }
    if (path === "/.well-known/oauth-authorization-server")
      return json(200, serverMetadata(issuer));

    if (path === "/oauth/par" && request.method === "POST") {
      const dpop = await checkDpop(request, issuer, url);
      if (dpop instanceof Response) return dpop;
      const form = new URLSearchParams(await request.text());
      const clientId = form.get("client_id") ?? "";
      if (
        form.get("response_type") !== "code" ||
        form.get("code_challenge_method") !== "S256" ||
        !(form.get("scope") ?? "").split(" ").includes("atproto") ||
        !form.get("code_challenge") ||
        !form.get("state") ||
        !form.get("redirect_uri") ||
        !checkClientAuth(form, issuer, clientId)
      ) {
        return json(400, { error: "invalid_request" });
      }
      stats.pushedRequests++;
      const requestUri = `urn:ietf:params:oauth:request_uri:req-${randomText(20)}`;
      pushed.set(requestUri, {
        issuer,
        clientId,
        redirectUri: form.get("redirect_uri") ?? "",
        state: form.get("state") ?? "",
        challenge: form.get("code_challenge") ?? "",
        loginHint: form.get("login_hint"),
        dpopKey: dpop,
      });
      return json(201, { request_uri: requestUri, expires_in: 300 });
    }

    // The person's browser arrives here. The mock "signs in" the account named in the
    // login hint, unless setNext() said otherwise.
    if (path === "/oauth/authorize" && request.method === "GET") {
      const entry = pushed.get(url.searchParams.get("request_uri") ?? "");
      pushed.delete(url.searchParams.get("request_uri") ?? "");
      if (entry === undefined || entry.clientId !== url.searchParams.get("client_id")) {
        return json(400, { error: "invalid_request" });
      }
      const target = new URL(entry.redirectUri);
      target.searchParams.set("state", entry.state);
      target.searchParams.set("iss", issuer);
      const outcome = next;
      next = {};
      const hinted = entry.loginHint === null ? undefined : handles.get(entry.loginHint);
      const sub = outcome.sub ?? (entry.loginHint?.startsWith("did:") ? entry.loginHint : hinted);
      if (outcome.deny === true || sub === undefined) {
        target.searchParams.set("error", "access_denied");
      } else {
        const code = `cod-${randomText(24)}`;
        codes.set(code, { ...entry, sub });
        target.searchParams.set("code", code);
      }
      return new Response(null, { status: 302, headers: { location: target.href } });
    }

    if (path === "/oauth/token" && request.method === "POST") {
      stats.tokenRequests++;
      const dpop = await checkDpop(request, issuer, url);
      if (dpop instanceof Response) return dpop;
      const form = new URLSearchParams(await request.text());
      const entry = codes.get(form.get("code") ?? "");
      codes.delete(form.get("code") ?? "");
      if (
        entry === undefined ||
        form.get("grant_type") !== "authorization_code" ||
        entry.issuer !== issuer ||
        entry.clientId !== form.get("client_id") ||
        entry.redirectUri !== form.get("redirect_uri") ||
        entry.dpopKey !== dpop ||
        (await sha256Base64Url(form.get("code_verifier") ?? "")) !== entry.challenge ||
        !checkClientAuth(form, issuer, entry.clientId)
      ) {
        return json(400, { error: "invalid_grant" });
      }
      stats.tokensIssued++;
      return json(200, {
        access_token: `acc-${randomText(32)}`,
        refresh_token: `ref-${randomText(32)}`,
        token_type: "DPoP",
        scope: "atproto",
        sub: entry.sub,
        expires_in: 3600,
      });
    }

    if (path === "/oauth/revoke" && request.method === "POST") {
      stats.revocations++;
      return new Response(null, { status: 200 });
    }
    return json(404, { error: "not_found" });
  }

  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const host = (request.headers.get(MOCK_HOST_HEADER) ?? url.host).toLowerCase();

    if (host === `plc.${DOMAIN}`) {
      const identity = identities.get(decodeURIComponent(url.pathname.slice(1)));
      return identity === undefined
        ? json(404, { message: "DID not registered" })
        : json(200, didDocument(identity));
    }
    // No DNS records: handles resolve over HTTPS only.
    if (host === `doh.${DOMAIN}`) return json(200, { Status: 3 });
    if (host === `pds.${DOMAIN}`) return authorizationServer(request, "pds", url);
    if (host === `pds2.${DOMAIN}`) return authorizationServer(request, "pds2", url);
    if (url.pathname === "/.well-known/atproto-did") {
      const did = handles.get(host);
      return did === undefined
        ? new Response("not found", { status: 404 })
        : new Response(did, { status: 200, headers: { "content-type": "text/plain" } });
    }
    return json(404, { error: "not_found" });
  }

  const mockFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const host = new URL(request.url).hostname;
    if (host !== DOMAIN && !host.endsWith(`.${DOMAIN}`)) {
      throw new TypeError(`mock atproto: refusing ${request.url}`);
    }
    return handle(request);
  };

  return {
    addIdentity,
    setNext: (value) => {
      next = value;
    },
    handle,
    fetch: mockFetch as typeof fetch,
    stats,
  };
}
