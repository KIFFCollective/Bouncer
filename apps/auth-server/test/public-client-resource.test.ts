import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { jwt } from "better-auth/plugins";
import { oauthProvider } from "@better-auth/oauth-provider";
import { describe, expect, it } from "vite-plus/test";
import { MISSING_RESOURCE, publicClientResource } from "../server/public-client-resource.ts";

// The real provider plugin over an in-memory database, so the refusal is the one a client
// gets. What the code exchange and refresh may name is pinned end to end by smoke-p3.ts.

const baseURL = "http://localhost:5180";
const audience = "https://demo.example.com";
const redirectUri = "http://localhost:59999/callback";

function server() {
  const client = (clientId: string, tokenEndpointAuthMethod: string) => ({
    id: clientId,
    clientId,
    tokenEndpointAuthMethod,
    applicationType: "native",
    redirectUris: [redirectUri],
    grantTypes: ["authorization_code"],
    responseTypes: ["code"],
    scopes: ["openid"],
    public: tokenEndpointAuthMethod === "none",
  });
  const database: Record<string, Record<string, unknown>[]> = {
    user: [],
    session: [],
    account: [],
    verification: [],
    jwks: [],
    oauthClient: [client("public", "none"), client("confidential", "client_secret_basic")],
    oauthResource: [{ id: "demo", identifier: audience, name: "demo", disabled: false }],
    oauthClientResource: ["public", "confidential"].map((clientId) => ({
      id: `${clientId}-demo`,
      clientId,
      resourceId: audience,
    })),
  };
  return betterAuth({
    baseURL,
    secret: "test-secret-test-secret-test-secret",
    database: memoryAdapter(database),
    logger: { disabled: true },
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      oauthProvider({
        loginPage: "/login",
        consentPage: "/consent",
        resources: [audience],
        silenceWarnings: { oauthAuthServerConfig: true, openidConfig: true },
      }),
      publicClientResource(),
    ],
  });
}

async function authorize(
  clientId: string,
  extra: Record<string, string> = {},
  method: "GET" | "POST" = "GET",
): Promise<URL> {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "openid",
    state: "s1",
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    code_challenge_method: "S256",
    ...extra,
  });
  const endpoint = `${baseURL}/api/auth/oauth2/authorize`;
  const response = await server().handler(
    method === "GET"
      ? new Request(`${endpoint}?${params.toString()}`)
      : new Request(endpoint, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", origin: baseURL },
          body: params.toString(),
        }),
  );
  const body = (await response
    .clone()
    .json()
    .catch(() => null)) as { url?: string } | null;
  return new URL(response.headers.get("location") ?? body?.url ?? "", baseURL);
}

describe("publicClientResource (D57)", () => {
  it.each(["GET", "POST"] as const)(
    "refuses a public client that names no resource with invalid_target (%s)",
    async (method) => {
      const target = await authorize("public", {}, method);
      expect(`${target.origin}${target.pathname}`).toBe(redirectUri);
      expect(target.searchParams.get("error")).toBe("invalid_target");
      expect(target.searchParams.get("state")).toBe("s1");
      expect(target.searchParams.get("error_description")).toContain(MISSING_RESOURCE);
    },
  );

  it("refuses an empty resource too", async () => {
    const target = await authorize("public", { resource: "" });
    expect(target.searchParams.get("error")).toBe("invalid_target");
  });

  it("never redirects to an unregistered redirect URI", async () => {
    const target = await authorize("public", { redirect_uri: "https://evil.example.com/cb" });
    expect(target.host).not.toBe("evil.example.com");
  });

  it("lets a public client that names a resource go on to sign in", async () => {
    const target = await authorize("public", { resource: audience });
    expect(target.searchParams.get("error")).toBeNull();
    expect(target.pathname).toBe("/login");
  });

  it("leaves a confidential client free to name none", async () => {
    const target = await authorize("confidential");
    expect(target.searchParams.get("error")).toBeNull();
    expect(target.pathname).toBe("/login");
  });
});
