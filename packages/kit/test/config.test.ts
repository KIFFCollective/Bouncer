import { describe, expect, it } from "vite-plus/test";
import { createKit, KitConfigError } from "../src/index.ts";

const valid = {
  authUrl: "https://auth.example.com",
  issuer: "https://auth.example.com/api/auth",
  audience: "https://app.example.com",
};

describe("createKit", () => {
  it("resolves a valid config", () => {
    const fakeFetch = (() => Promise.resolve(new Response())) as typeof fetch;
    const kit = createKit({
      ...valid,
      allowedOrigins: ["https://other.example.com"],
      fetch: fakeFetch,
    });
    expect(kit.config.authUrl.href).toBe("https://auth.example.com/");
    expect(kit.config.allowedOrigins.has("https://other.example.com")).toBe(true);
    expect(kit.config.jwksUrl).toBeNull();
    expect(kit.config.fetch).toBe(fakeFetch);
  });

  it("requires issuer and audience", () => {
    expect(() => createKit({ ...valid, issuer: "" })).toThrow(KitConfigError);
    expect(() => createKit({ ...valid, audience: "  " })).toThrow(KitConfigError);
  });

  it("rejects bad URLs", () => {
    expect(() => createKit({ ...valid, authUrl: "auth.example.com" })).toThrow(KitConfigError);
    expect(() => createKit({ ...valid, authUrl: "ftp://auth.example.com" })).toThrow(
      KitConfigError,
    );
  });

  it("rejects allowed origins with a path", () => {
    expect(() => createKit({ ...valid, allowedOrigins: ["https://other.example.com/"] })).toThrow(
      KitConfigError,
    );
  });
});
