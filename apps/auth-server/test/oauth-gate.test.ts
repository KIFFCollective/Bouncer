import { describe, expect, it } from "vite-plus/test";
import {
  canonicalResource,
  isFormContentType,
  MAX_OPEN_REGISTRATION_REDIRECT_URIS,
  normalizeAuthorizeUrl,
  normalizeResourceForm,
  openRegistrationProblem,
} from "../server/oauth-gate.ts";

// The audiences a deployment configures; `http://localhost:5181` is demo-app in local dev.
const audiences = ["https://demo.example.com", "http://localhost:5181"];

describe("canonicalResource", () => {
  it("maps an audience with a trailing slash to the audience, as URL normalization does", () => {
    expect(canonicalResource("https://demo.example.com/", audiences)).toBe(
      "https://demo.example.com",
    );
    expect(canonicalResource("http://localhost:5181/", audiences)).toBe("http://localhost:5181");
  });

  it("keeps a configured audience and every other identifier exactly", () => {
    // The plugin matches identifiers exactly (its resolveResourcePolicy, 1.7.29), so
    // anything not named here fails closed with invalid_target, unchanged.
    expect(canonicalResource("https://demo.example.com", audiences)).toBe(
      "https://demo.example.com",
    );
    expect(canonicalResource("https://demo.example.com/api", audiences)).toBe(
      "https://demo.example.com/api",
    );
    expect(canonicalResource("https://demo.example.com///", audiences)).toBe(
      "https://demo.example.com///",
    );
    expect(canonicalResource("https://other.example.com/", audiences)).toBe(
      "https://other.example.com/",
    );
  });
});

describe("normalizeAuthorizeUrl", () => {
  it("rewrites only the mismatched resource and keeps every parameter and its order", () => {
    const url =
      "http://localhost:5180/api/auth/oauth2/authorize?response_type=code&client_id=abc" +
      "&resource=https%3A%2F%2Fdemo.example.com%2F&scope=openid&resource=http%3A%2F%2Flocalhost%3A5181" +
      "&code_challenge=xyz";
    expect(normalizeAuthorizeUrl(url, audiences)).toBe(
      "http://localhost:5180/api/auth/oauth2/authorize?response_type=code&client_id=abc" +
        "&resource=https%3A%2F%2Fdemo.example.com&scope=openid&resource=http%3A%2F%2Flocalhost%3A5181" +
        "&code_challenge=xyz",
    );
  });

  it("returns null when nothing needs rewriting", () => {
    const url =
      "http://localhost:5180/api/auth/oauth2/authorize?client_id=abc" +
      "&resource=https%3A%2F%2Fdemo.example.com&sig=unchanged";
    expect(normalizeAuthorizeUrl(url, audiences)).toBeNull();
    // A page URL with a signature the plugin must verify byte for byte.
    expect(normalizeAuthorizeUrl("http://localhost:5180/consent?sig=abc", audiences)).toBeNull();
    expect(normalizeAuthorizeUrl("http://localhost:5180/api/auth/oauth2/token", [])).toBeNull();
  });
});

describe("isFormContentType", () => {
  it("accepts a form post with or without a charset, and nothing else", () => {
    expect(isFormContentType("application/x-www-form-urlencoded")).toBe(true);
    // What `fetch` sends for a URLSearchParams body.
    expect(isFormContentType("application/x-www-form-urlencoded;charset=UTF-8")).toBe(true);
    expect(isFormContentType("Application/X-WWW-Form-Urlencoded ; charset=utf-8")).toBe(true);
    expect(isFormContentType("application/json")).toBe(false);
    expect(isFormContentType(null)).toBe(false);
  });
});

describe("normalizeResourceForm", () => {
  it("rewrites the resource of a token request, keeping the rest of the body", () => {
    expect(
      normalizeResourceForm(
        "grant_type=authorization_code&code=abc&resource=https%3A%2F%2Fdemo.example.com%2F&code_verifier=v",
        audiences,
      ),
    ).toBe(
      "grant_type=authorization_code&code=abc&resource=https%3A%2F%2Fdemo.example.com&code_verifier=v",
    );
    expect(
      normalizeResourceForm(
        "grant_type=refresh_token&refresh_token=r&resource=http%3A%2F%2Flocalhost%3A5181%2F",
        audiences,
      ),
    ).toBe("grant_type=refresh_token&refresh_token=r&resource=http%3A%2F%2Flocalhost%3A5181");
  });

  it("returns null when there is nothing to rewrite", () => {
    expect(
      normalizeResourceForm("grant_type=client_credentials&scope=demo:read", audiences),
    ).toBeNull();
    expect(
      normalizeResourceForm(
        "grant_type=authorization_code&code=abc&resource=https%3A%2F%2Fdemo.example.com",
        audiences,
      ),
    ).toBeNull();
  });
});

describe("openRegistrationProblem", () => {
  const publicClient = {
    client_name: "An MCP client",
    redirect_uris: ["http://127.0.0.1:59999/callback"],
    grant_types: ["authorization_code", "refresh_token"],
    token_endpoint_auth_method: "none",
    scope: "openid offline_access demo:read",
  };

  it("accepts a public native client", () => {
    expect(openRegistrationProblem(publicClient)).toBeNull();
    expect(
      openRegistrationProblem({
        ...publicClient,
        // The plugin's "infer" default needs an `application_type` to be absent or native.
        application_type: "native",
        redirect_uris: ["http://localhost:59999/callback", "http://[::1]:59999/callback"],
      }),
    ).toBeNull();
    // A private-use scheme passes; the plugin's own native rules shape-check it after.
    expect(
      openRegistrationProblem({ ...publicClient, redirect_uris: ["com.example.mcp:/callback"] }),
    ).toBeNull();
  });

  it("refuses everything that is not a public native client", () => {
    // No method stated: the plugin would default to client_secret_basic and issue a secret.
    const { token_endpoint_auth_method: _absent, ...noMethod } = publicClient;
    expect(openRegistrationProblem(noMethod)).toMatch(/token_endpoint_auth_method/);
    expect(
      openRegistrationProblem({
        ...publicClient,
        token_endpoint_auth_method: "client_secret_basic",
      }),
    ).toMatch(/public clients only/);
    expect(openRegistrationProblem({ ...publicClient, application_type: "web" })).toMatch(
      /application_type/,
    );
    expect(
      openRegistrationProblem({
        ...publicClient,
        redirect_uris: ["https://client.example.com/callback"],
      }),
    ).toMatch(/https redirect URIs/);
    expect(
      openRegistrationProblem({
        ...publicClient,
        redirect_uris: ["http://192.168.1.4:59999/callback"],
      }),
    ).toMatch(/loopback hosts/);
    expect(openRegistrationProblem({ ...publicClient, redirect_uris: [] })).toMatch(
      /redirect_uris/,
    );
    expect(
      openRegistrationProblem({
        ...publicClient,
        redirect_uris: [
          "http://localhost:1/c",
          ...Array.from(
            { length: MAX_OPEN_REGISTRATION_REDIRECT_URIS },
            (_, i) => `http://localhost:${i + 2}/c`,
          ),
        ],
      }),
    ).toMatch(/at most/);
  });

  it("refuses a body that is not a JSON client metadata document", () => {
    expect(openRegistrationProblem(null)).toMatch(/JSON/);
    expect(openRegistrationProblem("text")).toMatch(/JSON/);
    expect(openRegistrationProblem({ ...publicClient, redirect_uris: [42] })).toMatch(
      /redirect URI/,
    );
    expect(openRegistrationProblem({ ...publicClient, redirect_uris: ["not a uri"] })).toMatch(
      /absolute URI/,
    );
  });
});
