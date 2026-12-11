import { describe, expect, it } from "vite-plus/test";
import { createMockMastodon } from "../scripts/mock-mastodon.ts";
import {
  authorizationUrl,
  completeSignIn,
  discoverInstance,
  getOrRegisterApp,
  type MastodonApp,
  type MastodonAppStore,
  MastodonError,
  mastodonRedirectUri,
  mockMastodonFetch,
  normalizeInstance,
  pkceChallenge,
  randomToken,
} from "../server/mastodon-config.ts";

const ORIGIN = "https://auth.example.org";
const REDIRECT = mastodonRedirectUri(ORIGIN);

const urlOf = (input: RequestInfo | URL) =>
  input instanceof Request ? input.url : input.toString();

type Mock = ReturnType<typeof createMockMastodon>;

function memoryStore(): MastodonAppStore {
  const apps = new Map<string, MastodonApp>();
  const key = (host: string, uri: string) => `${host} ${uri}`;
  return {
    get: async (host, uri) => apps.get(key(host, uri)) ?? null,
    add: async (app) => {
      const kept = apps.get(key(app.host, app.redirectUri)) ?? app;
      apps.set(key(app.host, app.redirectUri), kept);
      return kept;
    },
    remove: async (host, uri) => {
      apps.delete(key(host, uri));
    },
  };
}

/** The person's side: the instance's authorization page, then the redirect back. */
async function authorize(mock: Mock, url: string) {
  const response = await mock.handle(new Request(url));
  const back = new URL(response.headers.get("location") ?? "https://nowhere.invalid");
  return {
    code: back.searchParams.get("code"),
    state: back.searchParams.get("state"),
    error: back.searchParams.get("error"),
  };
}

describe("instance host names", () => {
  it("accepts plain host names, lowercased", () => {
    expect(normalizeInstance(" Mastodon.Social ")).toBe("mastodon.social");
    expect(normalizeInstance("social.example.co.uk.")).toBe("social.example.co.uk");
  });

  it("refuses anything else", () => {
    for (const bad of [
      "",
      "localhost",
      "https://mastodon.social",
      "mastodon.social/@alice",
      "mastodon.social:443",
      "user@mastodon.social",
      "127.0.0.1",
      "a b.social",
      "-a.social",
    ]) {
      expect(normalizeInstance(bad)).toBeNull();
    }
  });
});

describe("discoverInstance", () => {
  it("reads Mastodon 4.3 metadata and keeps every endpoint on the instance", async () => {
    const mock = createMockMastodon();
    expect(await discoverInstance("a.mastodon.test", mock.fetch)).toEqual({
      host: "a.mastodon.test",
      authorizationEndpoint: "https://a.mastodon.test/oauth/authorize",
      tokenEndpoint: "https://a.mastodon.test/oauth/token",
      registrationEndpoint: "https://a.mastodon.test/api/v1/apps",
      revocationEndpoint: "https://a.mastodon.test/oauth/revoke",
    });
  });

  it("refuses an instance older than 4.3.0 (no metadata)", async () => {
    const mock = createMockMastodon();
    mock.setOld("old.mastodon.test");
    await expect(discoverInstance("old.mastodon.test", mock.fetch)).rejects.toMatchObject({
      code: "unsupported",
    });
  });

  it("refuses metadata that points elsewhere or lacks PKCE", async () => {
    const mock = createMockMastodon();
    const real = await mock.handle(
      new Request("https://a.mastodon.test/.well-known/oauth-authorization-server"),
    );
    const meta = (await real.json()) as Record<string, unknown>;
    const cases: Record<string, unknown>[] = [
      { ...meta, issuer: "https://evil.example/" },
      { ...meta, token_endpoint: "https://evil.example/oauth/token" },
      { ...meta, authorization_endpoint: "http://a.mastodon.test/oauth/authorize" },
      { ...meta, app_registration_endpoint: "https://evil.example/api/v1/apps" },
      { ...meta, code_challenge_methods_supported: ["plain"] },
      { ...meta, code_challenge_methods_supported: undefined },
      { ...meta, scopes_supported: ["read"] },
    ];
    for (const changed of cases) {
      const fetchChanged = (async () => Response.json(changed)) as unknown as typeof fetch;
      await expect(discoverInstance("a.mastodon.test", fetchChanged)).rejects.toThrow(
        MastodonError,
      );
    }
  });

  it("reports an unreachable instance", async () => {
    const down = (async () => {
      throw new TypeError("connection refused");
    }) as unknown as typeof fetch;
    await expect(discoverInstance("a.mastodon.test", down)).rejects.toMatchObject({
      code: "unreachable",
    });
  });
});

describe("mockMastodonFetch", () => {
  it("never reaches anything but the mock domain", async () => {
    const guarded = mockMastodonFetch("http://localhost:1");
    for (const url of ["https://mastodon.social/api/v1/apps", "http://a.mastodon.test/x"]) {
      await expect(guarded(url)).rejects.toThrow(TypeError);
    }
  });
});

describe("app registration", () => {
  it("registers once per instance and redirect URI, then reuses the app", async () => {
    const mock = createMockMastodon();
    const store = memoryStore();
    const a = await discoverInstance("a.mastodon.test", mock.fetch);
    const first = await getOrRegisterApp(store, a, REDIRECT, ORIGIN, mock.fetch);
    const again = await getOrRegisterApp(store, a, REDIRECT, ORIGIN, mock.fetch);
    expect(again).toEqual(first);
    expect(mock.stats.registrations).toBe(1);
    const b = await discoverInstance("b.mastodon.test", mock.fetch);
    const second = await getOrRegisterApp(store, b, REDIRECT, ORIGIN, mock.fetch);
    expect(second.clientId).not.toBe(first.clientId);
    expect(mock.stats.registrations).toBe(2);
  });

  it("asks only for the profile scope", async () => {
    const mock = createMockMastodon();
    const sent: unknown[] = [];
    const spy = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (urlOf(input).endsWith("/api/v1/apps")) sent.push(JSON.parse(init?.body as string));
      return mock.fetch(input, init);
    }) as typeof fetch;
    const server = await discoverInstance("a.mastodon.test", spy);
    await getOrRegisterApp(memoryStore(), server, REDIRECT, ORIGIN, spy);
    expect(sent).toEqual([
      {
        client_name: "Bouncer (auth.example.org)",
        redirect_uris: [REDIRECT],
        scopes: "profile",
        website: ORIGIN,
      },
    ]);
  });

  it("refuses an instance that will not register an app", async () => {
    const mock = createMockMastodon();
    const refusing = (async (input: RequestInfo | URL, init?: RequestInit) =>
      urlOf(input).endsWith("/api/v1/apps")
        ? Response.json({ error: "no" }, { status: 422 })
        : mock.fetch(input, init)) as typeof fetch;
    const server = await discoverInstance("a.mastodon.test", refusing);
    await expect(
      getOrRegisterApp(memoryStore(), server, REDIRECT, ORIGIN, refusing),
    ).rejects.toMatchObject({ code: "refused" });
  });
});

describe("sign-in", () => {
  async function begin(mock: Mock, host: string) {
    const server = await discoverInstance(host, mock.fetch);
    const app = await getOrRegisterApp(memoryStore(), server, REDIRECT, ORIGIN, mock.fetch);
    const state = randomToken();
    const verifier = randomToken();
    const url = await authorizationUrl(server, app, state, verifier);
    return { server, app, state, verifier, url };
  }

  it("proves the account and keys it on the instance host and id (D18)", async () => {
    const mock = createMockMastodon();
    const alice = mock.addAccount("a.mastodon.test", "alice");
    const { server, app, state, verifier, url } = await begin(mock, "a.mastodon.test");
    expect(new URL(url).searchParams.get("scope")).toBe("profile");
    expect(new URL(url).searchParams.get("code_challenge")).toBe(await pkceChallenge(verifier));
    mock.setNext({ account: alice });
    const back = await authorize(mock, url);
    expect(back.state).toBe(state);
    const identity = await completeSignIn(server, app, back.code ?? "", verifier, mock.fetch);
    expect(identity).toEqual({
      accountId: `a.mastodon.test/${alice.id}`,
      name: "@alice@a.mastodon.test",
    });
    // Only the proof is kept (D24): the token is revoked after the account is read.
    expect(mock.stats.revocations).toBe(1);
  });

  it("gives accounts with the same id on two instances different keys", async () => {
    const mock = createMockMastodon();
    const keys: string[] = [];
    let first: { id: string } | undefined;
    for (const host of ["a.mastodon.test", "b.mastodon.test"]) {
      const account = mock.addAccount(host, "alice");
      expect(account.id).toBe(first?.id ?? account.id);
      first ??= account;
      const { server, app, verifier, url } = await begin(mock, host);
      mock.setNext({ account });
      const back = await authorize(mock, url);
      const identity = await completeSignIn(server, app, back.code ?? "", verifier, mock.fetch);
      keys.push(identity.accountId);
    }
    expect(keys).toEqual([`a.mastodon.test/${first?.id}`, `b.mastodon.test/${first?.id}`]);
  });

  it("refuses a wrong PKCE verifier, and a code used twice", async () => {
    const mock = createMockMastodon();
    const account = mock.addAccount("a.mastodon.test", "alice");
    const { server, app, verifier, url } = await begin(mock, "a.mastodon.test");
    mock.setNext({ account });
    const { code } = await authorize(mock, url);
    await expect(
      completeSignIn(server, app, code ?? "", randomToken(), mock.fetch),
    ).rejects.toMatchObject({ code: "refused" });
    // The failed attempt used the code up.
    await expect(completeSignIn(server, app, code ?? "", verifier, mock.fetch)).rejects.toThrow(
      MastodonError,
    );
    expect(mock.stats.tokensIssued).toBe(0);
  });

  it("reports a cancelled sign-in as the instance's error, with no code", async () => {
    const mock = createMockMastodon();
    const { url } = await begin(mock, "a.mastodon.test");
    mock.setNext({ deny: true });
    expect(await authorize(mock, url)).toMatchObject({ code: null, error: "access_denied" });
  });

  it("tells the caller when the instance no longer knows the app (invalid_client)", async () => {
    const mock = createMockMastodon();
    const account = mock.addAccount("a.mastodon.test", "alice");
    const { server, app, verifier, url } = await begin(mock, "a.mastodon.test");
    mock.setNext({ account });
    const { code } = await authorize(mock, url);
    mock.forgetApps("a.mastodon.test");
    await expect(
      completeSignIn(server, app, code ?? "", verifier, mock.fetch),
    ).rejects.toMatchObject({ code: "invalid_client" });
  });

  it("never puts the client secret in an error message", async () => {
    const mock = createMockMastodon();
    const { server, app } = await begin(mock, "a.mastodon.test");
    await expect(
      completeSignIn(server, app, "bad-code", "bad-verifier", mock.fetch),
    ).rejects.toSatisfy((error: Error) => !String(error).includes(app.clientSecret));
  });
});
