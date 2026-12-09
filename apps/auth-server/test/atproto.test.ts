import {
  generateClientAssertionKey,
  MemoryStore,
  type StoredState,
} from "@atcute/oauth-node-client";
import { describe, expect, it } from "vite-plus/test";
import { createMockAtproto } from "../scripts/mock-atproto.ts";
import {
  atprotoClientSetup,
  createAtprotoClient,
  isLoopbackOrigin,
  loopbackBounce,
  mockAtprotoFetch,
  normalizeAtprotoIdentifier,
  readAtprotoKeys,
} from "../server/atproto-config.ts";
import { AuthSettingsError } from "../server/auth-settings.ts";

const ORIGIN = "https://auth.example.org";

async function newKey(kid = "k1") {
  return generateClientAssertionKey(kid, "ES256");
}

describe("AUTH_ATPROTO_PRIVATE_KEY", () => {
  it("is optional", () => {
    expect(readAtprotoKeys(undefined)).toBeNull();
    expect(readAtprotoKeys("  ")).toBeNull();
  });

  it("takes one ES256 private JWK or an array of them", async () => {
    const one = await newKey("a");
    const two = await newKey("b");
    expect(readAtprotoKeys(JSON.stringify(one))).toEqual([one]);
    expect(readAtprotoKeys(JSON.stringify([one, two]))).toEqual([one, two]);
  });

  it("refuses public keys, other curves, missing or repeated kids, and bad JSON", async () => {
    const key = await newKey();
    const { d: _d, ...publicOnly } = key as typeof key & { d: string };
    const bad = [
      "not json",
      JSON.stringify(publicOnly),
      JSON.stringify({ ...key, kid: "" }),
      JSON.stringify({ ...key, crv: "P-384" }),
      JSON.stringify({ ...key, alg: "RS256" }),
      JSON.stringify([key, key]),
      JSON.stringify([]),
    ];
    for (const value of bad) {
      expect(() => readAtprotoKeys(value)).toThrow(AuthSettingsError);
    }
  });

  it("never puts the key in the error message", async () => {
    const key = await newKey();
    const value = JSON.stringify({ ...key, crv: "P-384" });
    try {
      readAtprotoKeys(value);
    } catch (error) {
      expect(String(error)).not.toContain((key as { d?: string }).d);
    }
  });
});

describe("client metadata", () => {
  it("is a confidential client on a public origin", async () => {
    const key = await newKey();
    const setup = atprotoClientSetup(ORIGIN, [key]);
    expect(setup.kind).toBe("confidential");
    expect(setup.metadata).toMatchObject({
      client_id: `${ORIGIN}/api/auth/atproto/client-metadata.json`,
      redirect_uris: [`${ORIGIN}/api/auth/atproto/callback`],
      jwks_uri: `${ORIGIN}/api/auth/atproto/jwks.json`,
      scope: "atproto",
    });
  });

  it("serves what atproto requires, and only public keys", async () => {
    const key = await newKey();
    const client = createAtprotoClient({
      origin: ORIGIN,
      keys: [key],
      mockUrl: null,
      states: new MemoryStore<string, StoredState>(),
    });
    expect(client.metadata).toMatchObject({
      client_id: `${ORIGIN}/api/auth/atproto/client-metadata.json`,
      application_type: "web",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "private_key_jwt",
      token_endpoint_auth_signing_alg: "ES256",
      dpop_bound_access_tokens: true,
      scope: "atproto",
    });
    const jwks = client.jwks as unknown as { keys: Record<string, unknown>[] };
    expect(jwks.keys).toHaveLength(1);
    expect(jwks.keys[0]).toMatchObject({ kid: "k1", kty: "EC", crv: "P-256" });
    expect(jwks.keys[0]).not.toHaveProperty("d");
  });

  it("refuses to run on a public origin without a key (fail closed)", () => {
    expect(() => atprotoClientSetup(ORIGIN, null)).toThrow(AuthSettingsError);
  });

  it("is a loopback client locally, redirecting to 127.0.0.1", () => {
    expect(isLoopbackOrigin("http://localhost:5180")).toBe(true);
    expect(isLoopbackOrigin("https://localhost:5180")).toBe(false);
    const setup = atprotoClientSetup("http://localhost:5180", null);
    expect(setup).toEqual({
      kind: "loopback",
      metadata: {
        redirect_uris: ["http://127.0.0.1:5180/api/auth/atproto/callback"],
        scope: "atproto",
      },
    });
  });

  it("bounces a loopback callback back to localhost, keeping the query", () => {
    expect(loopbackBounce("http://127.0.0.1:5180/api/auth/atproto/callback?code=a&state=b")).toBe(
      "http://localhost:5180/api/auth/atproto/callback?code=a&state=b",
    );
    expect(loopbackBounce("http://localhost:5180/api/auth/atproto/callback")).toBeNull();
    expect(loopbackBounce("https://auth.example.org/api/auth/atproto/callback")).toBeNull();
  });
});

describe("normalizeAtprotoIdentifier", () => {
  it("accepts handles with or without @, and DIDs", () => {
    expect(normalizeAtprotoIdentifier(" @Alice.bsky.social ")).toBe("alice.bsky.social");
    expect(normalizeAtprotoIdentifier("did:plc:abcdefghijklmnopqrstuvwx")).toBe(
      "did:plc:abcdefghijklmnopqrstuvwx",
    );
    expect(normalizeAtprotoIdentifier("did:web:example.com")).toBe("did:web:example.com");
  });

  it("refuses anything else", () => {
    for (const value of ["", "alice", "https://bsky.app/profile/alice", "a..b", "did:plc:short"]) {
      expect(normalizeAtprotoIdentifier(value)).toBeNull();
    }
  });
});

describe("mock network mode", () => {
  it("refuses every host outside the mock domain, before any request", async () => {
    const mockFetch = mockAtprotoFetch("http://localhost:5191");
    await expect(mockFetch("https://bsky.social/xrpc/x")).rejects.toThrow(/refusing/);
    await expect(mockFetch("https://plc.directory/did:plc:x")).rejects.toThrow(/refusing/);
    await expect(mockFetch("http://pds.atproto.test/")).rejects.toThrow(/refusing/);
  });
});

/**
 * The whole flow against the mock: handle to DID to PDS to authorization server, the
 * pushed request with DPoP and PKCE, the person's redirect, and the callback's token
 * exchange with the `sub` check.
 */
async function runFlow(options: {
  confidential: boolean;
  next?: Parameters<ReturnType<typeof createMockAtproto>["setNext"]>[0];
  identifier?: (alice: { handle: string; did: string }) => string;
}) {
  const network = createMockAtproto();
  const alice = network.addIdentity("alice");
  const states = new MemoryStore<string, StoredState>();
  const client = createAtprotoClient({
    origin: options.confidential ? ORIGIN : "http://localhost:5180",
    keys: options.confidential ? [await newKey()] : null,
    mockUrl: null,
    states,
    fetch: network.fetch,
  });
  const { url } = await client.authorize({
    target: {
      type: "account",
      identifier: (options.identifier?.(alice) ?? alice.handle) as `${string}.${string}`,
    },
    state: { returnTo: "/account" },
  });
  if (options.next !== undefined) network.setNext(options.next);
  const redirect = await network.handle(new Request(url));
  const location = new URL(redirect.headers.get("location") ?? "");
  return { network, alice, client, location };
}

describe("atproto sign-in flow (mocked network)", () => {
  for (const confidential of [true, false]) {
    it(`proves the DID as a ${confidential ? "confidential" : "loopback"} client`, async () => {
      const { network, alice, client, location } = await runFlow({ confidential });
      const expectedRedirect = confidential
        ? `${ORIGIN}/api/auth/atproto/callback`
        : "http://127.0.0.1:5180/api/auth/atproto/callback";
      expect(location.origin + location.pathname).toBe(expectedRedirect);
      expect(location.searchParams.get("iss")).toBe("https://pds.atproto.test");
      const result = await client.callback(location.searchParams);
      expect(result.session.did).toBe(alice.did);
      expect(result.state).toEqual({ returnTo: "/account" });
      expect(network.stats.tokensIssued).toBe(1);
      expect(network.stats.clientAssertions > 0).toBe(confidential);
    });
  }

  it("works with a key in the shape `secrets gen-jwk` stores", async () => {
    // scripts/secrets.mjs makeEs256Jwk: Web Crypto, only kty, crv, x, y, d, alg and kid.
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ]);
    const { kty, crv, x, y, d } = await crypto.subtle.exportKey("jwk", pair.privateKey);
    const stored = JSON.stringify({ kty, crv, x, y, d, alg: "ES256", kid: "bouncer-20261208" });
    const network = createMockAtproto();
    const alice = network.addIdentity("alice");
    const client = createAtprotoClient({
      origin: ORIGIN,
      keys: readAtprotoKeys(stored),
      mockUrl: null,
      states: new MemoryStore<string, StoredState>(),
      fetch: network.fetch,
    });
    const { url } = await client.authorize({
      target: { type: "account", identifier: alice.handle as `${string}.${string}` },
    });
    const back = new URL((await network.handle(new Request(url))).headers.get("location") ?? "");
    expect((await client.callback(back.searchParams)).session.did).toBe(alice.did);
    expect(network.stats.clientAssertions).toBeGreaterThan(0);
  });

  it("refuses a sub whose DID resolves to another authorization server", async () => {
    // The sign-in starts at pds's authorization server without naming an account, and
    // that server then reports a DID that lives on pds2. The library re-resolves the DID
    // after the token exchange and must refuse it (SPEC 17 checked facts).
    const network = createMockAtproto();
    const stranger = network.addIdentity("stranger", "pds2");
    const client = createAtprotoClient({
      origin: ORIGIN,
      keys: [await newKey()],
      mockUrl: null,
      states: new MemoryStore<string, StoredState>(),
      fetch: network.fetch,
    });
    const { url } = await client.authorize({
      target: { type: "pds", serviceUrl: "https://pds.atproto.test" },
    });
    network.setNext({ sub: stranger.did });
    const back = new URL((await network.handle(new Request(url))).headers.get("location") ?? "");
    await expect(client.callback(back.searchParams)).rejects.toThrow(/issuer mismatch/);
    // The tokens were revoked, and the state cannot be used again.
    expect(network.stats.revocations).toBe(1);
    await expect(client.callback(back.searchParams)).rejects.toThrow(/unknown state/);
  });

  it("refuses a sub other than the account the sign-in was for", async () => {
    const network = createMockAtproto();
    const alice = network.addIdentity("alice");
    const bob = network.addIdentity("bob");
    const client = createAtprotoClient({
      origin: ORIGIN,
      keys: [await newKey()],
      mockUrl: null,
      states: new MemoryStore<string, StoredState>(),
      fetch: network.fetch,
    });
    const { url } = await client.authorize({
      target: { type: "account", identifier: alice.handle as `${string}.${string}` },
    });
    network.setNext({ sub: bob.did });
    const back = new URL((await network.handle(new Request(url))).headers.get("location") ?? "");
    await expect(client.callback(back.searchParams)).rejects.toThrow(/sub mismatch/);
  });

  it("reports a cancelled sign-in", async () => {
    const { client, location } = await runFlow({ confidential: true, next: { deny: true } });
    await expect(client.callback(location.searchParams)).rejects.toMatchObject({
      error: "access_denied",
    });
  });

  it("refuses an unknown handle before leaving for the provider", async () => {
    await expect(
      runFlow({ confidential: true, identifier: () => "nobody.atproto.test" }),
    ).rejects.toThrow();
  });
});
