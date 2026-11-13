import { describe, expect, it, vi } from "vite-plus/test";
import { createKit, ErrorCode, type Principal } from "../src/index.ts";
import { findCredential } from "../src/credentials.ts";
import { originAllowed } from "../src/csrf.ts";

const APP = "https://app.example.com";
const AUTH = "https://auth.example.com";
const SESSION = "__Secure-better-auth.session_token";

const principal: Principal = {
  id: "user-1",
  name: "Ada",
  kind: "user",
  credentialKind: "session",
  credentialId: "session-1",
  ownerUserId: null,
  orgId: "org-1",
  roles: ["member"],
  permissions: ["demo:read"],
};

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

function fakeAuth(handler: Handler = () => Response.json({ principal })) {
  const fetch = vi.fn((input: URL, init?: RequestInit) =>
    Promise.resolve(handler(input.href, init ?? {})),
  );
  const kit = createKit({
    authUrl: AUTH,
    issuer: `${AUTH}/api/auth`,
    audience: APP,
    allowedOrigins: ["https://other.example.com"],
    fetch: fetch as unknown as typeof globalThis.fetch,
  });
  return { kit, fetch };
}

function request(init: { method?: string; headers?: Record<string, string> } = {}): Request {
  return new Request(`${APP}/things`, init);
}

const withSession = { cookie: `theme=dark; ${SESSION}=abc.def; other=1` };
const KEY = "bnc_abcdefghijklmnop";
const keyPrincipal: Principal = {
  ...principal,
  kind: "apiKey",
  credentialKind: "apiKey",
  credentialId: "key-1",
  ownerUserId: "user-1",
};

describe("findCredential", () => {
  it("prefers Bearer over the session cookie, and tells keys from tokens by prefix", () => {
    const cookie = `${SESSION}=s`;
    expect(findCredential(request({ headers: { authorization: "Bearer eyJx", cookie } }))).toEqual({
      kind: "bearer",
      token: "eyJx",
    });
    expect(
      findCredential(request({ headers: { authorization: `Bearer ${KEY}`, cookie } })),
    ).toEqual({ kind: "apiKey", key: KEY });
    expect(findCredential(request({ headers: { cookie } }))?.kind).toBe("session");
    expect(findCredential(request())).toBeNull();
  });

  it("does not read x-api-key (D16)", () => {
    expect(findCredential(request({ headers: { "x-api-key": KEY } }))).toBeNull();
  });

  it("reads the Bearer scheme case-insensitively and ignores other schemes", () => {
    expect(findCredential(request({ headers: { authorization: "bearer tok" } }))).toEqual({
      kind: "bearer",
      token: "tok",
    });
    expect(findCredential(request({ headers: { authorization: "Basic dTpw" } }))).toBeNull();
  });

  it("forwards only the session cookie", () => {
    expect(findCredential(request({ headers: withSession }))).toEqual({
      kind: "session",
      cookie: `${SESSION}=abc.def`,
    });
    expect(findCredential(request({ headers: { cookie: "better-auth.session_token=x" } }))).toEqual(
      { kind: "session", cookie: "better-auth.session_token=x" },
    );
  });

  it("ignores unrelated and empty cookies", () => {
    expect(findCredential(request({ headers: { cookie: "theme=dark" } }))).toBeNull();
    expect(findCredential(request({ headers: { cookie: `${SESSION}=` } }))).toBeNull();
  });
});

describe("originAllowed", () => {
  const allowed = new Set(["https://other.example.com"]);
  const post = (headers: Record<string, string>) => request({ method: "POST", headers });

  it("accepts the request's own origin", () => {
    expect(originAllowed(post({ origin: APP }), allowed)).toBe(true);
  });

  it("accepts a configured origin", () => {
    expect(originAllowed(post({ origin: "https://other.example.com" }), allowed)).toBe(true);
  });

  it("rejects any other origin, including a sibling subdomain and null", () => {
    expect(originAllowed(post({ origin: "https://evil.example.com" }), allowed)).toBe(false);
    expect(originAllowed(post({ origin: "http://app.example.com" }), allowed)).toBe(false);
    expect(originAllowed(post({ origin: "null" }), allowed)).toBe(false);
  });

  it("an Origin header wins over Sec-Fetch-Site", () => {
    expect(
      originAllowed(
        post({ origin: "https://evil.example.com", "sec-fetch-site": "same-origin" }),
        allowed,
      ),
    ).toBe(false);
  });

  it("without Origin, needs Sec-Fetch-Site: same-origin", () => {
    expect(originAllowed(post({ "sec-fetch-site": "same-origin" }), allowed)).toBe(true);
    expect(originAllowed(post({ "sec-fetch-site": "same-site" }), allowed)).toBe(false);
    expect(originAllowed(post({ "sec-fetch-site": "cross-site" }), allowed)).toBe(false);
    expect(originAllowed(post({}), allowed)).toBe(false);
  });
});

describe("authenticate with a session cookie", () => {
  it("returns the principal from the auth server", async () => {
    const { kit, fetch } = fakeAuth();
    const result = await kit.authenticate(request({ headers: withSession }));
    expect(result).toEqual({ principal, error: null });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url?.href).toBe(`${AUTH}/api/principal`);
    expect(new Headers(init?.headers).get("cookie")).toBe(`${SESSION}=abc.def`);
    expect(init?.redirect).toBe("manual");
  });

  it("reads a missing or empty name as null", async () => {
    const { name: _name, ...noName } = principal;
    for (const body of [noName, { ...principal, name: "" }, { ...principal, name: null }]) {
      const { kit } = fakeAuth(() => Response.json({ principal: body }));
      const result = await kit.verify(request({ headers: withSession }));
      expect(result).toEqual({ ...principal, name: null });
    }
  });

  it("is anonymous without a credential and does not call auth", async () => {
    const { kit, fetch } = fakeAuth();
    expect(await kit.authenticate(request())).toEqual({ principal: null, error: null });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("calls auth once per request", async () => {
    const { kit, fetch } = fakeAuth();
    const req = request({ headers: withSession });
    await kit.verify(req);
    await kit.verify(req);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("fails on a rejected session", async () => {
    const { kit } = fakeAuth(() => Response.json({ error: "unauthenticated" }, { status: 401 }));
    expect(await kit.authenticate(request({ headers: withSession }))).toEqual({
      principal: null,
      error: ErrorCode.InvalidCredential,
    });
  });

  it("fails closed when auth is down, slow, odd or redirects", async () => {
    const answers: Handler[] = [
      () => {
        throw new TypeError("network down");
      },
      () => new Response("oops", { status: 500 }),
      () => new Response(null, { status: 302, headers: { location: "/login" } }),
      () => new Response("not json", { status: 200 }),
      () => Response.json({ principal: { ...principal, permissions: ["bad"] } }),
      () => Response.json({ principal: { ...principal, name: 42 } }),
      () => Response.json({ principal: { ...principal, credentialKind: "apiKey" } }),
      () => Response.json({ nobody: true }),
    ];
    for (const answer of answers) {
      const { kit } = fakeAuth(answer);
      const result = await kit.authenticate(request({ headers: withSession }));
      expect(result).toEqual({ principal: null, error: ErrorCode.AuthUnavailable });
    }
  });

  it("lets safe methods through without an Origin", async () => {
    const { kit } = fakeAuth();
    for (const method of ["GET", "HEAD", "OPTIONS"]) {
      expect(await kit.verify(request({ method, headers: withSession }))).toEqual(principal);
    }
  });

  it("checks the origin of writes before asking auth", async () => {
    const { kit, fetch } = fakeAuth();
    const forged = request({
      method: "POST",
      headers: { ...withSession, origin: "https://evil.example.com" },
    });
    expect(await kit.authenticate(forged)).toEqual({
      principal: null,
      error: ErrorCode.OriginNotAllowed,
    });
    expect(fetch).not.toHaveBeenCalled();

    const sameOrigin = request({ method: "POST", headers: { ...withSession, origin: APP } });
    expect(await kit.verify(sameOrigin)).toEqual(principal);
  });
});

describe("authenticate with an API key", () => {
  it("sends the key as Bearer and returns the key principal", async () => {
    const { kit, fetch } = fakeAuth(() => Response.json({ principal: keyPrincipal }));
    const result = await kit.authenticate(
      request({ headers: { ...withSession, authorization: `Bearer ${KEY}` } }),
    );
    expect(result).toEqual({ principal: keyPrincipal, error: null });
    const init = fetch.mock.calls[0]?.[1];
    const headers = new Headers(init?.headers);
    expect(headers.get("authorization")).toBe(`Bearer ${KEY}`);
    // The cookie stays behind: the key alone decides.
    expect(headers.get("cookie")).toBeNull();
  });

  it("skips the origin check, because browsers never attach it on their own", async () => {
    const { kit } = fakeAuth(() => Response.json({ principal: keyPrincipal }));
    const post = request({
      method: "POST",
      headers: { authorization: `Bearer ${KEY}`, origin: "https://evil.example.com" },
    });
    expect(await kit.verify(post)).toEqual(keyPrincipal);
  });

  it("fails on a revoked key, and on a rate-limited one", async () => {
    const revoked = fakeAuth(() => new Response(null, { status: 401 })).kit;
    const limited = fakeAuth(() => new Response(null, { status: 429 })).kit;
    const req = () => request({ headers: { authorization: `Bearer ${KEY}` } });
    expect((await revoked.authenticate(req())).error).toBe(ErrorCode.InvalidCredential);
    expect((await limited.authenticate(req())).error).toBe(ErrorCode.RateLimited);
  });

  it("refuses a session principal returned for a key", async () => {
    const { kit } = fakeAuth();
    const result = await kit.authenticate(request({ headers: { authorization: `Bearer ${KEY}` } }));
    expect(result.error).toBe(ErrorCode.AuthUnavailable);
  });
});

describe("access tokens not yet supported", () => {
  it("fail without falling through to the session cookie", async () => {
    const { kit, fetch } = fakeAuth();
    for (const headers of [
      { ...withSession, authorization: "Bearer eyJtok" },
      { ...withSession, authorization: "Bearer" },
    ]) {
      expect(await kit.authenticate(request({ headers }))).toEqual({
        principal: null,
        error: ErrorCode.InvalidCredential,
      });
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("requirePermission", () => {
  async function run(kit: ReturnType<typeof fakeAuth>["kit"], req: Request, action: string) {
    let reached = false;
    const response = await kit.requirePermission("demo", action)({ req: { raw: req } }, () => {
      reached = true;
      return Promise.resolve();
    });
    return { response, reached };
  }

  it("calls the handler when the permission is held", async () => {
    const { kit } = fakeAuth();
    const { response, reached } = await run(kit, request({ headers: withSession }), "read");
    expect(response).toBeUndefined();
    expect(reached).toBe(true);
  });

  it("answers 403 without the permission", async () => {
    const { kit } = fakeAuth();
    const { response, reached } = await run(kit, request({ headers: withSession }), "write");
    expect(reached).toBe(false);
    expect(response?.status).toBe(403);
    expect(await response?.json()).toEqual({ error: "forbidden" });
  });

  it("answers 401 for anonymous requests and 503 when auth is down", async () => {
    const { kit } = fakeAuth(() => new Response(null, { status: 500 }));
    expect((await run(kit, request(), "read")).response?.status).toBe(401);
    expect((await run(kit, request({ headers: withSession }), "read")).response?.status).toBe(503);
  });

  it("answers 429 for a rate-limited key", async () => {
    const { kit } = fakeAuth(() => new Response(null, { status: 429 }));
    const req = request({ headers: { authorization: `Bearer ${KEY}` } });
    const { response } = await run(kit, req, "read");
    expect(response?.status).toBe(429);
    expect(await response?.json()).toEqual({ error: "rate_limited" });
  });

  it("answers 403 for a forged write", async () => {
    const { kit } = fakeAuth();
    const forged = request({
      method: "POST",
      headers: { ...withSession, origin: "https://evil.example.com" },
    });
    const { response } = await run(kit, forged, "read");
    expect(response?.status).toBe(403);
    expect(await response?.json()).toEqual({ error: "origin_not_allowed" });
  });
});
