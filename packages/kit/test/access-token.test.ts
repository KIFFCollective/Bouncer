import { describe, expect, it, vi } from "vite-plus/test";
import { exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";
import { createKit, ErrorCode } from "../src/index.ts";

const APP = "https://app.example.com";
const AUTH = "https://auth.example.com";

const { privateKey, publicKey } = await generateKeyPair("EdDSA", { crv: "Ed25519" });
const other = await generateKeyPair("EdDSA", { crv: "Ed25519" });
const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "EdDSA", use: "sig" };

function setup(jwks: () => Response = () => Response.json({ keys: [jwk] })) {
  const fetch = vi.fn((input: string | URL) =>
    Promise.resolve(
      new URL(input).pathname === "/api/auth/jwks" ? jwks() : new Response(null, { status: 404 }),
    ),
  );
  const kit = createKit({
    authUrl: AUTH,
    issuer: AUTH,
    audience: APP,
    fetch: fetch as unknown as typeof globalThis.fetch,
  });
  return { kit, fetch };
}

const userClaims: JWTPayload = {
  sub: "user-1",
  client_id: "client-1",
  azp: "client-1",
  scope: "openid demo:read demo:write",
  name: "Ada",
  org_id: "org-1",
  roles: ["member"],
  entitlements: ["demo:read"],
};

async function token(
  claims: JWTPayload = userClaims,
  options: { typ?: string; aud?: string; iss?: string; exp?: string; key?: CryptoKey } = {},
): Promise<string> {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "EdDSA", kid: "k1", typ: options.typ ?? "at+jwt" })
    .setIssuer(options.iss ?? AUTH)
    .setAudience(options.aud ?? APP)
    .setIssuedAt()
    .setExpirationTime(options.exp ?? "15m")
    .sign(options.key ?? privateKey);
}

function bearer(value: string, extra: Record<string, string> = {}): Request {
  return new Request(`${APP}/things`, { headers: { authorization: `Bearer ${value}`, ...extra } });
}

describe("access tokens", () => {
  it("turns a user token into a principal narrowed to the role", async () => {
    const { kit, fetch } = setup();
    expect(await kit.authenticate(bearer(await token()))).toEqual({
      principal: {
        id: "user-1",
        name: "Ada",
        kind: "user",
        credentialKind: "accessToken",
        credentialId: "client-1",
        ownerUserId: null,
        orgId: "org-1",
        roles: ["member"],
        // `demo:write` was in scope, but the member role does not allow it (SPEC 10).
        permissions: ["demo:read"],
      },
      error: null,
    });
    expect(String(fetch.mock.calls[0]?.[0])).toBe(`${AUTH}/api/auth/jwks`);
  });

  it("turns a machine token into a client principal with its scopes", async () => {
    const { kit } = setup();
    const machine = await token({
      sub: "client-9",
      client_id: "client-9",
      azp: "client-9",
      scope: "demo:read",
      bouncer_machine: true,
    });
    expect((await kit.authenticate(bearer(machine))).principal).toEqual({
      id: "client-9",
      name: null,
      kind: "client",
      credentialKind: "accessToken",
      credentialId: "client-9",
      ownerUserId: null,
      orgId: null,
      roles: [],
      permissions: ["demo:read"],
    });
  });

  it("refuses a machine marker on a token whose subject is not its client", async () => {
    const { kit } = setup();
    const forged = await token({ ...userClaims, bouncer_machine: true });
    expect((await kit.authenticate(bearer(forged))).error).toBe(ErrorCode.InvalidCredential);
  });

  it("rejects a token for another app with wrong_audience", async () => {
    const { kit } = setup();
    const result = await kit.authenticate(
      bearer(await token(userClaims, { aud: "https://other.example.com" })),
    );
    expect(result).toEqual({ principal: null, error: ErrorCode.WrongAudience });
  });

  it("rejects the wrong issuer, type, expiry, signature, and missing claims", async () => {
    const { kit } = setup();
    const { client_id: _c, ...noClient } = userClaims;
    const bad = [
      await token(userClaims, { iss: "https://evil.example.com" }),
      // A session JWT or ID token, not an access token (SPEC 9, rule 3).
      await token(userClaims, { typ: "JWT" }),
      await token(userClaims, { exp: "-1m" }),
      await token(userClaims, { key: other.privateKey }),
      await token(noClient),
      "opaque-token-value",
      "eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.",
    ];
    for (const value of bad) {
      const result = await kit.authenticate(bearer(value));
      expect(result.principal).toBeNull();
      expect(result.error).toBe(ErrorCode.InvalidCredential);
    }
  });

  it("fails closed when the JWKS cannot be fetched", async () => {
    const { kit } = setup(() => new Response("down", { status: 503 }));
    expect((await kit.authenticate(bearer(await token()))).error).toBe(ErrorCode.AuthUnavailable);
  });

  it("drops scopes that are not permissions and needs no origin check", async () => {
    const { kit } = setup();
    const result = await kit.authenticate(
      new Request(`${APP}/things`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${await token({ ...userClaims, scope: "openid email", entitlements: ["demo:read"] })}`,
          origin: "https://evil.example.com",
        },
      }),
    );
    expect(result.principal?.permissions).toEqual([]);
  });

  it("never falls through to the session cookie", async () => {
    const { kit, fetch } = setup();
    const result = await kit.authenticate(
      bearer("not-a-jwt", { cookie: "__Secure-better-auth.session_token=s" }),
    );
    expect(result.error).toBe(ErrorCode.InvalidCredential);
    expect(fetch.mock.calls.some(([url]) => new URL(url).pathname === "/api/principal")).toBe(
      false,
    );
  });
});
